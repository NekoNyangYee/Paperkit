//! Local OCR runs outside the PDFium worker so recognition never holds a PDF handle.
use std::{
    io::{Cursor, Read, Write},
    path::Path,
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};

#[derive(Debug, PartialEq)]
pub enum OcrError {
    Unavailable,
    Failed,
    Cancelled,
    TimedOut,
}

pub struct Recognition {
    pub text: String,
    pub confidence: f32,
    pub ink_region: Option<Region>,
    ink: Option<[u32; 4]>,
}

pub fn recognize(
    directory: &Path,
    png: &[u8],
    cancelled: &AtomicBool,
    progress: impl Fn(u8),
) -> Result<Recognition, OcrError> {
    recognize_with_layout(directory, png, cancelled, progress, ("3", "6"))
}

#[derive(Clone, Copy, Debug, serde::Deserialize, serde::Serialize)]
pub struct Region(pub [f32; 4]);

impl Region {
    pub(crate) fn pixels(self, width: u32, height: u32) -> Option<[u32; 4]> {
        let [left, top, right, bottom] = self.0;
        if self.0.iter().any(|value| !(0.0..=1.0).contains(value)) || right <= left || bottom <= top
        {
            return None;
        }
        let area = [
            (left * width as f32).floor() as u32,
            (top * height as f32).floor() as u32,
            ((right * width as f32).ceil() as u32).min(width),
            ((bottom * height as f32).ceil() as u32).min(height),
        ];
        (area[2] - area[0] >= 4 && area[3] - area[1] >= 4).then_some(area)
    }
}

pub fn recognize_region(
    directory: &Path,
    png: &[u8],
    region: Region,
    cancelled: &AtomicBool,
    progress: impl Fn(u8),
) -> Result<Recognition, OcrError> {
    let mut reader = png::Decoder::new(Cursor::new(png))
        .read_info()
        .map_err(|_| OcrError::Failed)?;
    let mut pixels = vec![0; reader.output_buffer_size().ok_or(OcrError::Failed)?];
    let info = reader
        .next_frame(&mut pixels)
        .map_err(|_| OcrError::Failed)?;
    if info.color_type != png::ColorType::Rgba || info.bit_depth != png::BitDepth::Eight {
        return Err(OcrError::Failed);
    }
    let [left, top, right, bottom] = region
        .pixels(info.width, info.height)
        .ok_or(OcrError::Failed)?;
    // A white margin helps Tesseract segment text that touches the selected edges.
    const MARGIN: usize = 12;
    let width = (right - left) as usize + 2 * MARGIN;
    let height = (bottom - top) as usize + 2 * MARGIN;
    let mut cropped = vec![255; width * height * 4];
    for (row, y) in (top..bottom).enumerate() {
        let start = (y * info.width + left) as usize * 4;
        let target = ((row + MARGIN) * width + MARGIN) * 4;
        let len = (right - left) as usize * 4;
        cropped[target..target + len].copy_from_slice(&pixels[start..start + len]);
    }
    let mut image = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut image, width as u32, height as u32);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_compression(png::Compression::Fast);
        let mut writer = encoder.write_header().map_err(|_| OcrError::Failed)?;
        writer
            .write_image_data(&cropped)
            .map_err(|_| OcrError::Failed)?;
    }
    // Single-line segmentation for narrow strips, automatic layout for slides.
    let modes = if bottom - top <= 96 && right - left >= 3 * (bottom - top) {
        ("7", "6")
    } else if bottom - top > info.height / 4 {
        ("3", "11")
    } else {
        ("6", "11")
    };
    let mut result = recognize_with_layout(directory, &image, cancelled, progress, modes)?;
    result.ink_region = result.ink.and_then(|[x0, y0, x1, y1]| {
        // OCR measures inside the padded crop. Convert back to the page and
        // leave two pixels around the glyphs for antialiasing and descenders.
        let margin = MARGIN as u32;
        let bounds = [
            left + x0.saturating_sub(margin + 2).min(right - left),
            top + y0.saturating_sub(margin + 2).min(bottom - top),
            left + x1.saturating_sub(margin - 2).min(right - left),
            top + y1.saturating_sub(margin - 2).min(bottom - top),
        ];
        (bounds[2] >= bounds[0] + 4 && bounds[3] >= bounds[1] + 4).then(|| {
            Region([
                bounds[0] as f32 / info.width as f32,
                bounds[1] as f32 / info.height as f32,
                bounds[2] as f32 / info.width as f32,
                bounds[3] as f32 / info.height as f32,
            ])
        })
    });
    Ok(result)
}

fn recognize_with_layout(
    directory: &Path,
    png: &[u8],
    cancelled: &AtomicBool,
    progress: impl Fn(u8),
    (primary, fallback): (&str, &str),
) -> Result<Recognition, OcrError> {
    let deadline = Instant::now() + Duration::from_secs(90);

    progress(10);
    let mut result = pass(directory, png, primary, cancelled, deadline)?;
    if result.text.is_empty() || result.confidence < 65.0 {
        progress(70);
        let alternate = pass(directory, png, fallback, cancelled, deadline)?;
        if !alternate.text.is_empty()
            && (result.text.is_empty() || alternate.confidence > result.confidence)
        {
            result = alternate;
        }
    }
    progress(100);
    Ok(result)
}

fn check(cancelled: &AtomicBool, deadline: Instant) -> Result<(), OcrError> {
    if cancelled.load(Ordering::Acquire) {
        Err(OcrError::Cancelled)
    } else if Instant::now() >= deadline {
        Err(OcrError::TimedOut)
    } else {
        Ok(())
    }
}

fn pass(
    directory: &Path,
    png: &[u8],
    segmentation: &str,
    cancelled: &AtomicBool,
    deadline: Instant,
) -> Result<Recognition, OcrError> {
    check(cancelled, deadline)?;
    let mut command = Command::new(directory.join("tesseract.exe"));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    // Relative model names also work in installations with non-ASCII directory names.
    let mut child = command
        .current_dir(directory)
        .args([
            "stdin",
            "stdout",
            "--tessdata-dir",
            ".",
            "-l",
            "kor+eng",
            "--dpi",
            "180",
            "--psm",
            segmentation,
            "-c",
            "tessedit_create_tsv=1",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| OcrError::Unavailable)?;
    let mut stdin = child.stdin.take().expect("piped stdin");
    let stdout = child.stdout.take().expect("piped stdout");
    const LIMIT: u64 = 16 * 1024 * 1024;
    thread::scope(|scope| {
        let writer = scope.spawn(move || stdin.write_all(png));
        let reader = scope.spawn(move || {
            let mut bytes = Vec::new();
            stdout.take(LIMIT + 1).read_to_end(&mut bytes)?;
            Ok::<_, std::io::Error>(bytes)
        });
        let status = loop {
            if let Err(error) = check(cancelled, deadline) {
                break Err(error);
            }
            match child.try_wait() {
                Ok(Some(status)) => break Ok(status),
                Ok(None) => thread::sleep(Duration::from_millis(35)),
                Err(_) => break Err(OcrError::Failed),
            }
        };
        if status.is_err() {
            let _ = child.kill();
            let _ = child.wait();
        }
        if !status?.success() {
            return Err(OcrError::Failed);
        }
        writer
            .join()
            .map_err(|_| OcrError::Failed)?
            .map_err(|_| OcrError::Failed)?;
        let bytes = reader
            .join()
            .map_err(|_| OcrError::Failed)?
            .map_err(|_| OcrError::Failed)?;
        if bytes.len() as u64 > LIMIT {
            return Err(OcrError::Failed);
        }
        parse_tsv(std::str::from_utf8(&bytes).map_err(|_| OcrError::Failed)?)
    })
}

fn parse_tsv(tsv: &str) -> Result<Recognition, OcrError> {
    let mut rows = tsv.lines();
    if rows.next() != Some("level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext") { return Err(OcrError::Failed); }
    let mut text = String::new();
    let mut previous = None;
    let mut sum = 0.0;
    let mut words = 0;
    let mut ink: Option<[u32; 4]> = None;
    for row in rows.filter(|row| row.starts_with("5\t")) {
        let fields: Vec<_> = row.splitn(12, '\t').collect();
        if fields.len() != 12 {
            return Err(OcrError::Failed);
        }
        let word = fields[11].trim();
        if word.is_empty() {
            continue;
        }
        let confidence = fields[10].parse::<f32>().map_err(|_| OcrError::Failed)?;
        if !(0.0..=100.0).contains(&confidence) {
            return Err(OcrError::Failed);
        }
        // Paragraph and line numbers restart within each block.
        let key = ([fields[1], fields[2], fields[3]], fields[4]);
        if let Some((paragraph, number)) = previous {
            text.push_str(if paragraph != key.0 {
                "\n\n"
            } else if number != key.1 {
                "\n"
            } else {
                " "
            });
        }
        previous = Some(key);
        text.push_str(word);
        let number = |index: usize| fields[index].parse::<u32>().map_err(|_| OcrError::Failed);
        let (x, y, width, height) = (number(6)?, number(7)?, number(8)?, number(9)?);
        if width > 0 && height > 0 {
            let right = x.checked_add(width).ok_or(OcrError::Failed)?;
            let bottom = y.checked_add(height).ok_or(OcrError::Failed)?;
            ink = Some(match ink {
                Some([l, t, r, b]) => [l.min(x), t.min(y), r.max(right), b.max(bottom)],
                None => [x, y, right, bottom],
            });
        }
        sum += confidence;
        words += 1;
    }
    if text.encode_utf16().count() > 200_000 {
        return Err(OcrError::Failed);
    }
    Ok(Recognition {
        text,
        ink,
        ink_region: None,
        confidence: if words == 0 { 0.0 } else { sum / words as f32 },
    })
}
