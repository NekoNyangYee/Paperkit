//! Desktop startup, managed state and IPC registration.
use crate::commands::{auth, files, library, preview, reading, updates};
use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .manage(files::AppState::default())
        .manage(reading::ReadJobs::default())
        .manage(updates::UpdateState::default())
        .manage(auth::AuthState::default())
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                window.state::<auth::AuthState>().close(None);
            }
        })
        .setup(|app| {
            #[cfg(debug_assertions)]
            let library = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("resources/pdfium/pdfium.dll");
            #[cfg(not(debug_assertions))]
            let library = app.path().resolve(
                "resources/pdfium/pdfium.dll",
                tauri::path::BaseDirectory::Resource,
            )?;
            let font_directory = library
                .parent()
                .and_then(|p| p.parent())
                .ok_or("Invalid resource path")?
                .join("fonts");
            let engine = pdf_core::Paperframe::start_with_fonts(library, font_directory.clone())
                .map_err(|_| std::io::Error::other("Could not start PDFium worker"))?;
            app.manage(preview::PreviewState(engine, font_directory));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            auth::begin_google_login,
            auth::finish_google_login,
            auth::complete_google_login,
            auth::cancel_google_login,
            auth::read_auth_refresh_token,
            auth::write_auth_refresh_token,
            updates::download_update,
            updates::install_update,
            library::read_import_pdf,
            library::cache_library_pdf,
            files::receive_file_input,
            files::synchronize_selection,
            files::clear_selection,
            preview::render_selected_page,
            reading::extract_page_text,
            reading::suggest_ocr_correction,
            reading::cancel_page_read,
            preview::edit_document,
            preview::edited_pdf_snapshot,
            preview::save_masked_copy,
            preview::preview_text_masks,
            preview::list_fonts,
            preview::editor_font,
            preview::document_font,
            preview::copy_graphic,
            preview::import_original_font,
            preview::editing_background,
            preview::release_preview,
            preview::close_file
        ])
        .run(tauri::generate_context!())
        .expect("failed to run Paperkit desktop application");
}
