//! Replaces text in a selected area, or adds editable text over an image.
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
    let lines: Vec<_> = text.trim().lines().map(str::trim_end).collect();
    if text.len() > 8192
        || lines.is_empty()
        || lines.len() > 40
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
    if let Some(bytes) = source
        .first()
        .filter(|object| {
            preserve_font && source.len() == 1 && lines.len() == 1 && object.text != lines[0]
        })
        .and_then(|object| {
            super::replace_text_object(pdfium, original, index, object.id, Some(lines[0]), None)
                .ok()
        })
    {
        return Ok(bytes);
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
    let area = PdfRect::new(y, x, top_y, right_x);
    let needed = lines.concat();
    if preserve_font && source.len() > 1 {
        let mut layout = text::extract(&doc, &page, &config);
        text::layout::reconstruct(&page, &config, &mut layout);
        let ids: std::collections::BTreeSet<_> = source.iter().map(|item| item.id).collect();
        if let Some(group) = layout.groups.iter().find(|group| {
            group.text != text
                && group
                    .runs
                    .iter()
                    .map(|run| run.object)
                    .collect::<std::collections::BTreeSet<_>>()
                    == ids
        }) {
            let result = if group.can_flow {
                super::flow::replace(
                    pdfium,
                    original,
                    index,
                    &[group.id],
                    Some(text),
                    None,
                    None,
                    fonts,
                    None,
                )
            } else {
                super::replace::replace_group(pdfium, original, index, group.id, text)
            };
            if let Ok(bytes) = result {
                return Ok(bytes);
            }
        }
    }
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
                    .is_some_and(|bytes| crate::fonts::validate_original(&bytes, &needed).is_ok())
            } else {
                crate::text::standard_font(&item.font) && needed.is_ascii()
            };
            if reusable {
                font_choice = Some((font.token(), None));
                break;
            }
            if let Ok(bytes) = crate::fonts::preserved_bytes(&doc, &font, &needed) {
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
            let bytes = crate::fonts::load(fonts, "pretendard", &needed)?;
            doc.fonts_mut()
                .load_true_type_from_bytes(&bytes, true)
                .map_err(|_| Error::FontUnavailable)?
        }
    };
    let mut page = doc.pages().get(index).map_err(|_| Error::InvalidPage)?;
    let leading = (top_y.value - y.value) / lines.len() as f32;
    let original_style = source.iter().copied().max_by(|a, b| {
        a.matrix[5]
            .total_cmp(&b.matrix[5])
            .then_with(|| b.matrix[4].total_cmp(&a.matrix[4]))
    });
    let left_edge = original_style.map_or(x.value + 1.0, |item| item.matrix[4].max(x.value));
    let baseline = original_style.map_or(top_y.value - leading * 0.8, |item| {
        item.matrix[5].clamp(y.value, top_y.value)
    });
    let width = right_x.value - left_edge;
    let original_size = original_style.map_or(24.0, |item| item.font_size * item.matrix[3].abs());
    let mut size = (leading * 0.82).min(original_size);
    for line in lines.iter().filter(|line| !line.trim().is_empty()) {
        let probe = PdfPageTextObject::new(&doc, line, token, PdfPoints::new(size))
            .map_err(|_| Error::EditFailed)?;
        let bounds = probe.bounds().map_err(|_| Error::EditFailed)?;
        let measured = bounds.right().value.max(bounds.width().value);
        if measured > width - 2.0 {
            size *= (width - 2.0) / measured;
        }
    }
    if size < 4.0 {
        return Err(Error::TextOverflow);
    }
    page.set_content_regeneration_strategy(PdfPageContentRegenerationStrategy::Manual);
    if source.is_empty() {
        page.objects_mut()
            .create_path_object_rect(area, None, None, Some(PdfColor::WHITE))
            .map_err(|_| Error::EditFailed)?;
    } else {
        for object in source.iter().rev() {
            page.objects_mut()
                .remove_object_at_index(object.id)
                .map_err(|_| Error::EditFailed)?;
        }
    }
    let start = page.objects().len();
    let mut expected = Vec::new();
    for (row, line) in lines
        .iter()
        .enumerate()
        .filter(|(_, line)| !line.trim().is_empty())
    {
        let mut object = PdfPageTextObject::new(&doc, line, token, PdfPoints::new(size))
            .map_err(|_| Error::EditFailed)?;
        object
            .reset_matrix(PdfMatrix::new(
                1.0,
                0.0,
                0.0,
                1.0,
                left_edge,
                baseline - row as f32 * leading,
            ))
            .map_err(|_| Error::EditFailed)?;
        if let Some(original) = original_style {
            let [r, g, b, a] = original.color;
            object
                .set_fill_color(PdfColor::new(r, g, b, a))
                .map_err(|_| Error::EditFailed)?;
        }
        page.objects_mut()
            .add_text_object(object)
            .map_err(|_| Error::EditFailed)?;
        expected.push(line.trim());
    }
    page.regenerate_content().map_err(|_| Error::EditFailed)?;
    drop(page);
    let bytes = doc.save_to_bytes().map_err(|_| Error::EditFailed)?;
    {
        let check = pdfium
            .load_pdf_from_byte_slice(&bytes, None)
            .map_err(|_| Error::EditFailed)?;
        let page = check.pages().get(index).map_err(|_| Error::EditFailed)?;
        for (offset, text) in expected.into_iter().enumerate() {
            let object = page
                .objects()
                .get(start + offset)
                .map_err(|_| Error::EditFailed)?;
            if !object
                .as_text_object()
                .is_some_and(|actual| actual.text().trim() == text)
            {
                return Err(Error::EditFailed);
            }
        }
    }
    Ok(bytes)
}
