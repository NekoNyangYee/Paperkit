//! Replace one complete line. Never paint over unremovable source content.
use crate::{engine::error::EngineError as Error, ocr::Region, text};
use pdfium_render::prelude::*;
use std::path::Path;

pub(super) fn insert(
    pdfium: &Pdfium,
    original: &[u8],
    index: i32,
    region: Region,
    ink_region: Option<Region>,
    text: &str,
    fonts: &Path,
) -> Result<Vec<u8>, Error> {
    match insert_candidate(
        pdfium,
        original,
        index,
        (region, ink_region),
        text,
        fonts,
        true,
    ) {
        Err(Error::FontUnavailable | Error::EditFailed) => insert_candidate(
            pdfium,
            original,
            index,
            (region, ink_region),
            text,
            fonts,
            false,
        ),
        result => result,
    }
}

fn insert_candidate(
    pdfium: &Pdfium,
    original: &[u8],
    index: i32,
    (region, ink_region): (Region, Option<Region>),
    text: &str,
    fonts: &Path,
    preserve_font: bool,
) -> Result<Vec<u8>, Error> {
    let line = text.trim();
    if text.len() > 8192
        || line.is_empty()
        || line.lines().count() != 1
        || text
            .chars()
            .any(|ch| ch.is_control() && !matches!(ch, '\n' | '\r'))
    {
        return Err(Error::UnsupportedText);
    }
    let mut doc = pdfium
        .load_pdf_from_byte_slice(original, None)
        .map_err(|_| Error::EditFailed)?;
    if !doc
        .permissions()
        .can_modify_document_content()
        .unwrap_or(false)
        || !doc.signatures().is_empty()
    {
        return Err(Error::UnsupportedText);
    }
    let page = doc.pages().get(index).map_err(|_| Error::InvalidPage)?;
    let config = PdfRenderConfig::new()
        .set_target_width(1600)
        .set_maximum_height(2200);
    let bitmap = page
        .render_with_config(&config)
        .map_err(|_| Error::EditFailed)?;
    let (bitmap_width, bitmap_height) = (bitmap.width() as u32, bitmap.height() as u32);
    let [left, top, right, bottom] = region
        .pixels(bitmap_width, bitmap_height)
        .ok_or(Error::UnsupportedText)?;
    let original_pixels = bitmap.as_rgba_bytes();
    drop(bitmap);
    let point = |x, y| {
        page.pixels_to_points(x as i32, y as i32, &config)
            .map_err(|_| Error::EditFailed)
    };
    let (x, y) = point(left, bottom)?;
    let (right_x, right_y) = point(right, bottom)?;
    let (top_x, top_y) = point(left, top)?;
    if (right_y.value - y.value).abs() > 0.1
        || (top_x.value - x.value).abs() > 0.1
        || right_x.value <= x.value
        || top_y.value <= y.value
    {
        return Err(Error::UnsupportedText);
    }
    // A selection may abut a neighbouring line. Remove only whole, contained
    // page text objects, allowing two device pixels for coordinate rounding.
    let sx = (right_x.value - x.value) / (right - left) as f32 * 2.0;
    let sy = (top_y.value - y.value) / (bottom - top) as f32 * 2.0;
    let before = text::extract_for_verification(&doc, &page, &config);
    let mut source: Vec<_> = before
        .objects
        .iter()
        .filter(|object| {
            object.bounds.iter().all(|point| {
                point[0] >= x.value - sx
                    && point[0] <= right_x.value + sx
                    && point[1] >= y.value - sy
                    && point[1] <= top_y.value + sy
            })
        })
        .collect();
    source.sort_by_key(|object| object.id);
    // A cropped line must not silently keep clipped glyphs or merge columns.
    let contains = |l: f32, b: f32, r: f32, t: f32| {
        l >= x.value - sx && r <= right_x.value + sx && b >= y.value - sy && t <= top_y.value + sy
    };
    let overlaps = |l: f32, b: f32, r: f32, t: f32| {
        r > x.value + sx && l < right_x.value - sx && t > y.value + sy && b < top_y.value - sy
    };
    let mut form_id = None;
    let mut spans = Vec::new();
    for (id, obj) in page.objects().iter().enumerate() {
        if obj.as_text_object().is_none()
            && obj.as_x_object_form_object().is_none()
            && obj.as_image_object().is_none()
        {
            continue;
        }
        let bounds = obj.bounds().map_err(|_| Error::UnsupportedText)?;
        let (l, b, r, t) = (
            bounds.left().value,
            bounds.bottom().value,
            bounds.right().value,
            bounds.top().value,
        );
        if !overlaps(l, b, r, t) {
            continue;
        }
        if let Some(form) = obj.as_x_object_form_object() {
            // Removing this Do invocation leaves other uses of the same XObject intact.
            if !source.is_empty() || form.len() != 1 || form_id.is_some() {
                return Err(Error::UnsupportedText);
            }
            let child = form.get(0).map_err(|_| Error::UnsupportedText)?;
            let q = child
                .as_text_object()
                .ok_or(Error::UnsupportedText)?
                .bounds()
                .map_err(|_| Error::UnsupportedText)?;
            let m = obj.matrix().map_err(|_| Error::UnsupportedText)?;
            for (px, py) in [
                (q.x1(), q.y1()),
                (q.x2(), q.y2()),
                (q.x3(), q.y3()),
                (q.x4(), q.y4()),
            ] {
                let (cx, cy) = m.apply_to_points(px, py);
                if !contains(cx.value, cy.value, cx.value, cy.value) {
                    return Err(Error::UnsupportedText);
                }
            }
            form_id = Some(id);
        } else if obj.as_image_object().is_some()
            || !contains(l, b, r, t)
            || !source.iter().any(|o| o.id == id)
        {
            return Err(Error::UnsupportedText);
        } else {
            if r > l && t > b {
                spans.push((l, b, r, t));
            }
        }
    }
    if spans.is_empty() && form_id.is_none() {
        return Err(Error::UnsupportedText);
    }
    spans.sort_by(|a, b| a.0.total_cmp(&b.0));
    if spans.windows(2).any(|pair| {
        let [(l1, b1, r1, t1), (l2, b2, _, t2)] = [pair[0], pair[1]];
        b1.max(b2) >= t1.min(t2) || l2 - r1 > 2.0 * (t1 - b1).max(t2 - b2) || l1 >= r1
    }) {
        return Err(Error::UnsupportedText);
    }
    let (x, y, right_x, top_y) = match ink_region
        .filter(|_| source.is_empty())
        .and_then(|ink| ink.pixels(bitmap_width, bitmap_height))
        .filter(|[l, t, r, b]| *l >= left && *t >= top && *r <= right && *b <= bottom)
    {
        Some([l, t, r, b]) => {
            let (x, y) = point(l, b)?;
            let (right_x, _) = point(r, b)?;
            let (_, top_y) = point(l, t)?;
            (x, y, right_x, top_y)
        }
        None => (x, y, right_x, top_y),
    };

    // Do not reuse a fragmented TJ layout: its old per-glyph offsets can
    // overlap after substitution. Build one run fitted to the original ink.
    let needed = line;
    let mut font_choice = None;
    if preserve_font {
        let mut ordered = source.clone();
        ordered.sort_by_key(|item| std::cmp::Reverse(item.text.chars().count()));
        for item in ordered {
            let object = page
                .objects()
                .get(item.id)
                .map_err(|_| Error::StaleObject)?;
            let font = object
                .as_text_object()
                .ok_or(Error::UnsupportedText)?
                .font();
            let reusable = if font.is_embedded().unwrap_or(false) {
                font.data()
                    .ok()
                    .is_some_and(|bytes| crate::fonts::validate_original(&bytes, needed).is_ok())
            } else {
                crate::text::standard_font(&item.font) && needed.is_ascii()
            };
            if reusable {
                font_choice = Some((font.token(), None));
                break;
            }
            if let Ok(bytes) = crate::fonts::preserved_bytes(&doc, &font, needed) {
                font_choice = Some((font.token(), Some(bytes)));
                break;
            }
        }
    }
    drop(page);
    let token = match font_choice {
        Some((token, None)) => token,
        Some((_, Some(bytes))) => doc
            .fonts_mut()
            .load_true_type_from_bytes(&bytes, true)
            .map_err(|_| Error::FontUnavailable)?,
        None => {
            let bytes = crate::fonts::load(fonts, "pretendard", needed)?;
            doc.fonts_mut()
                .load_true_type_from_bytes(&bytes, true)
                .map_err(|_| Error::FontUnavailable)?
        }
    };
    let mut page = if form_id.is_some() {
        doc.pages().get(index).map_err(|_| Error::InvalidPage)?
    } else {
        // Isolate PDFium font encoding from the original page content.
        doc.pages_mut()
            .create_page_at_end(PdfPagePaperSize::a4())
            .map_err(|_| Error::EditFailed)?
    };
    let (mut l, mut b, mut r, mut t) = (x.value, y.value, right_x.value, top_y.value);
    if let Some(first) = spans.first() {
        l = l.max(first.0);
        r = r.min(spans.iter().map(|s| s.2).fold(f32::NEG_INFINITY, f32::max));
        b = b.max(spans.iter().map(|s| s.1).fold(f32::INFINITY, f32::min));
        t = t.min(spans.iter().map(|s| s.3).fold(f32::NEG_INFINITY, f32::max));
    }
    let style = source
        .iter()
        .copied()
        .min_by(|a, b| a.matrix[4].total_cmp(&b.matrix[4]));
    let original_size = style.map_or(t - b, |item| item.font_size * item.matrix[3].abs());
    let probe = PdfPageTextObject::new(&doc, line, token, PdfPoints::new(original_size))
        .map_err(|_| Error::EditFailed)?;
    let q = probe.bounds().map_err(|_| Error::EditFailed)?;
    let scale = 1.0_f32
        .min((r - l) / q.width().value)
        .min((t - b) / q.height().value);
    let size = original_size * scale;
    if !size.is_finite() || size < 4.0 || scale < 0.55 {
        return Err(Error::TextOverflow);
    }
    let left_edge = l - q.left().value * scale;
    let low = b - q.bottom().value * scale;
    let high = (t - q.top().value * scale).max(low);
    let baseline = style.map_or((low + high) * 0.5, |item| item.matrix[5].clamp(low, high));
    drop(probe);
    page.set_content_regeneration_strategy(PdfPageContentRegenerationStrategy::Manual);
    if let Some(id) = form_id {
        page.objects_mut()
            .remove_object_at_index(id)
            .map_err(|_| Error::EditFailed)?;
    }
    let start = page.objects().len();
    let mut object = PdfPageTextObject::new(&doc, line, token, PdfPoints::new(size))
        .map_err(|_| Error::EditFailed)?;
    object
        .reset_matrix(PdfMatrix::new(1.0, 0.0, 0.0, 1.0, left_edge, baseline))
        .map_err(|_| Error::EditFailed)?;
    if let Some(original) = style {
        let [r, g, b, a] = original.color;
        object
            .set_fill_color(PdfColor::new(r, g, b, a))
            .map_err(|_| Error::EditFailed)?;
    }
    page.objects_mut()
        .add_text_object(object)
        .map_err(|_| Error::EditFailed)?;
    page.regenerate_content().map_err(|_| Error::EditFailed)?;
    drop(page);
    let bytes = doc.save_to_bytes().map_err(|_| Error::EditFailed)?;
    let bytes = if form_id.is_none() {
        let ids = source.iter().map(|o| o.id).collect();
        crate::content_stream::text_patch::replace_line(&bytes, index, &before.objects, &ids)
            .ok_or(Error::VerificationFailed)?
    } else {
        bytes
    };
    {
        let check = pdfium
            .load_pdf_from_byte_slice(&bytes, None)
            .map_err(|_| Error::EditFailed)?;
        let page = check.pages().get(index).map_err(|_| Error::EditFailed)?;
        let start = if form_id.is_none() {
            page.objects()
                .len()
                .checked_sub(1)
                .ok_or(Error::VerificationFailed)?
        } else {
            start
        };
        let obj = page.objects().get(start).map_err(|_| Error::EditFailed)?;
        if page.objects().len() != start + 1
            || !obj
                .as_text_object()
                .is_some_and(|actual| actual.text().trim() == line)
        {
            return Err(Error::EditFailed);
        }
        let q = obj.bounds().map_err(|_| Error::VerificationFailed)?;
        if q.left().value < l - sx
            || q.right().value > r + sx
            || q.bottom().value < b - sy
            || q.top().value > t + sy
        {
            return Err(Error::VerificationFailed);
        }
        let rendered = page
            .render_with_config(&config)
            .map_err(|_| Error::VerificationFailed)?;
        if rendered.width() as u32 != bitmap_width || rendered.height() as u32 != bitmap_height {
            return Err(Error::VerificationFailed);
        }
        let after = rendered.as_rgba_bytes();
        for (row, (old, new)) in original_pixels
            .chunks_exact(bitmap_width as usize * 4)
            .zip(after.chunks_exact(bitmap_width as usize * 4))
            .enumerate()
        {
            let outside = row < top.saturating_sub(2) as usize || row >= (bottom + 2) as usize;
            let start = left.saturating_sub(2) as usize * 4;
            let end = (right + 2).min(bitmap_width) as usize * 4;
            if (outside && old != new) || old[..start] != new[..start] || old[end..] != new[end..] {
                return Err(Error::VerificationFailed);
            }
        }
    }
    Ok(bytes)
}
