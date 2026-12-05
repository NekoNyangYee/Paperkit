use super::files::AppState;
use base64::{engine::general_purpose::STANDARD, Engine};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::Path,
};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    Manager,
};
use uuid::Uuid;

const MAX_BYTES: usize = 32 * 1024 * 1024;

#[tauri::command]
pub async fn read_import_pdf(
    file_id: String,
    state: tauri::State<'_, AppState>,
) -> Result<Response, String> {
    let path = state
        .1
        .lock()
        .map_err(|_| "selection unavailable")?
        .get(&file_id)
        .cloned()
        .ok_or("selection expired")?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut bytes = Vec::new();
        fs::File::open(path)
            .and_then(|file| file.take(MAX_BYTES as u64 + 1).read_to_end(&mut bytes))
            .map_err(|_| "file unavailable")?;
        if bytes.len() > MAX_BYTES {
            return Err("librarySize".into());
        }
        Ok(Response::new(bytes))
    })
    .await
    .map_err(|_| "read failed")?
}

fn cache_name(name: &str) -> &str {
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_uppercase();
    if name.len() > 240
        || !name.to_ascii_lowercase().ends_with(".pdf")
        || name
            .chars()
            .any(|c| c.is_control() || r#"\/:"*?<>|"#.contains(c))
        || matches!(
            stem.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        )
        || stem
            .strip_prefix("COM")
            .or_else(|| stem.strip_prefix("LPT"))
            .is_some_and(|n| {
                matches!(
                    n,
                    "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
    {
        "document.pdf"
    } else {
        name
    }
}

#[tauri::command]
pub async fn cache_library_pdf(
    app: tauri::AppHandle,
    request: Request<'_>,
) -> Result<String, String> {
    let header = |key: &str| {
        request
            .headers()
            .get(key)
            .and_then(|v| v.to_str().ok())
            .ok_or("invalid header")
    };
    let owner = Uuid::parse_str(header("x-owner")?).map_err(|_| "invalid owner")?;
    let id = Uuid::parse_str(header("x-document")?).map_err(|_| "invalid document")?;
    let name = STANDARD
        .decode(header("x-name")?)
        .map_err(|_| "invalid name")?;
    let name = std::str::from_utf8(&name).map_err(|_| "invalid name")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected PDF".into());
    };
    if bytes.is_empty()
        || bytes.len() > MAX_BYTES
        || format!("{:x}", Sha256::digest(bytes)) != header("x-hash")?
    {
        return Err("invalid original".into());
    }
    let directory = app
        .path()
        .app_cache_dir()
        .map_err(|_| "cache unavailable")?
        .join("library")
        .join(owner.to_string())
        .join(id.to_string())
        .join(format!("{:x}", Sha256::digest(bytes)));
    let path = directory.join(cache_name(name));
    write_copy(&directory, &path, bytes).map_err(|_| "cache write failed")?;
    Ok(path.to_string_lossy().into_owned())
}

fn write_copy(directory: &Path, path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    fs::create_dir_all(directory)?;
    let mut tmp = tempfile::NamedTempFile::new_in(directory)?;
    tmp.write_all(bytes)?;
    tmp.persist(path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn caches_the_exact_original_under_a_safe_pdf_name() {
        assert_eq!(cache_name("company.pdf"), "company.pdf");
        for name in ["../outside.pdf", "LPT1.pdf", "C:outside.pdf", "script.exe"] {
            assert_eq!(cache_name(name), "document.pdf");
        }
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("document");
        let path = dir.join(cache_name("견적서.pdf"));
        let bytes = b"%PDF-1.7\\ncontent";
        write_copy(&dir, &path, bytes).unwrap();
        write_copy(&dir, &path, bytes).unwrap();
        assert_eq!(fs::read(path).unwrap(), bytes);
    }
}
