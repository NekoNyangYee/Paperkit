use lopdf::{dictionary, Object, Stream};
use pdf_core::{edit::EditAction, EngineError, Paperframe};
use std::{fs, path::PathBuf};

fn pdf(form: bool, text: bool) -> Vec<u8> {
    let mut doc = lopdf::Document::with_version("1.7");
    let pages = doc.new_object_id();
    let font = doc.add_object(
        dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica" },
    );
    let resources = dictionary! { "Font" => dictionary! { "F1" => font } };
    let stream = if text {
        b"BT /F1 32 Tf 40 600 Td (PAPERKIT INVOICE 12345) Tj ET".to_vec()
    } else {
        Vec::new()
    };
    let mut page_resources = resources.clone();
    let content = if form {
        let xobject = doc.add_object(Stream::new(dictionary! {
            "Type" => "XObject", "Subtype" => "Form", "BBox" => vec![0.into(), 0.into(), 600.into(), 800.into()], "Resources" => resources,
        }, stream));
        page_resources.set("XObject", dictionary! { "Form1" => xobject });
        b"q /Form1 Do Q".to_vec()
    } else {
        stream
    };
    let contents = doc.add_object(Stream::new(dictionary! {}, content));
    let page = doc.add_object(dictionary! { "Type" => "Page", "Parent" => pages, "MediaBox" => vec![0.into(), 0.into(), 600.into(), 800.into()], "Contents" => contents, "Resources" => page_resources });
    doc.objects.insert(pages, Object::Dictionary(dictionary! { "Type" => "Pages", "Kids" => vec![Object::Reference(page)], "Count" => 1 }));
    let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages });
    doc.trailer.set("Root", catalog);
    let mut bytes = Vec::new();
    doc.save_to(&mut bytes).unwrap();
    bytes
}

#[test]
#[ignore = "requires bundled Windows PDFium and qpdf"]
fn ensemble_reads_forms_routes_scans_checks_revisions_and_preserves_permissions() {
    let resources =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../apps/desktop/src-tauri/resources");
    assert!(
        resources.join("qpdf/bin/qpdf.exe").is_file(),
        "Run pnpm setup:engines"
    );
    let engine =
        Paperframe::start_with_fonts(resources.join("pdfium/pdfium.dll"), resources.join("fonts"))
            .unwrap();
    let workspace = tempfile::tempdir().unwrap();
    let form = workspace.path().join("form.pdf");
    fs::write(&form, pdf(true, true)).unwrap();
    let preview = engine.render("form".into(), form, 0, 800).unwrap();
    assert!(
        preview.text.objects.is_empty(),
        "form text has no editable object IDs"
    );
    let extracted = engine.extract_text("form".into(), 0, 0, false).unwrap();
    assert!(extracted.text.contains("PAPERKIT INVOICE 12345"));
    assert!(
        extracted.png.is_none(),
        "native form text must not start OCR"
    );
    assert!(engine
        .extract_text("form".into(), 0, 0, true)
        .unwrap()
        .png
        .is_some());
    assert!(matches!(
        engine.extract_text("form".into(), 1, 0, false),
        Err(EngineError::StaleObject)
    ));

    let native = workspace.path().join("native.pdf");
    fs::write(&native, pdf(false, true)).unwrap();
    let bitmap = engine
        .render("native".into(), native.clone(), 0, 1600)
        .unwrap()
        .png;
    let scan = workspace.path().join("scan.pdf");
    let original = pdf(false, false);
    fs::write(&scan, &original).unwrap();
    engine.render("scan".into(), scan.clone(), 0, 800).unwrap();
    let state = engine
        .edit(
            "scan".into(),
            0,
            EditAction::PasteImage {
                page: 0,
                png: bitmap.clone(),
            },
        )
        .unwrap();
    let extracted = engine
        .extract_text("scan".into(), state.revision, 0, false)
        .unwrap();
    assert!(extracted.text.trim().is_empty());
    assert!(
        extracted.png.is_some(),
        "image-only page must have a bounded OCR source"
    );
    assert_eq!(
        fs::read(scan).unwrap(),
        original,
        "OCR and edits never overwrite source"
    );
    let ocr = |png: &[u8]| {
        pdf_core::ocr::recognize(&resources.join("ocr"), png, &false.into(), |_| {})
            .unwrap()
            .text
    };
    assert!(ocr(extracted.png.as_ref().unwrap()).contains("PAPERKIT INVOICE 12345"));
    let korean_state = engine
        .edit(
            "native".into(),
            0,
            EditAction::EditWithFallback {
                page: 0,
                group: None,
                object: Some(0),
                text: "한글 문서 확인".into(),
            },
        )
        .unwrap();
    // Body-sized Korean text, representative of a scanned document rather
    // than the 32 pt display heading used by the English geometry fixture.
    engine
        .edit(
            "native".into(),
            korean_state.revision,
            EditAction::ScaleText {
                page: 0,
                objects: vec![0],
                sx: 0.5,
                sy: 0.5,
            },
        )
        .unwrap();
    let korean_png = engine.render("native".into(), native, 0, 1600).unwrap().png;
    assert!(ocr(&korean_png)
        .split_whitespace()
        .collect::<String>()
        .contains("한글문서확인"));
    assert!(matches!(
        pdf_core::ocr::recognize(&resources.join("ocr"), &korean_png, &true.into(), |_| {}),
        Err(pdf_core::ocr::OcrError::Cancelled)
    ));
    if let Some(directory) = std::env::var_os("PAPERKIT_ENSEMBLE_FIXTURES") {
        let directory = PathBuf::from(directory);
        fs::create_dir_all(&directory).unwrap();
        fs::write(directory.join("ocr.png"), bitmap).unwrap();
        fs::write(directory.join("ocr-kor.png"), korean_png).unwrap();
        engine
            .edit(
                "scan".into(),
                state.revision,
                EditAction::Save {
                    path: directory.join("scan.pdf"),
                },
            )
            .or_else(|error| {
                if error == EngineError::TargetExists {
                    Ok(state.clone())
                } else {
                    Err(error)
                }
            })
            .unwrap();
    }
    let restricted =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/restricted.pdf");
    engine
        .render("restricted".into(), restricted, 0, 800)
        .unwrap();
    assert!(matches!(
        engine.extract_text("restricted".into(), 0, 0, true),
        Err(EngineError::UnsupportedText)
    ));
}

#[test]
#[ignore = "requires bundled Windows PDFium, fonts, qpdf, and Tesseract"]
fn region_ocr_can_be_inserted_edited_and_undone_as_pdf_text() {
    let resources =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../apps/desktop/src-tauri/resources");
    let engine =
        Paperframe::start_with_fonts(resources.join("pdfium/pdfium.dll"), resources.join("fonts"))
            .unwrap();
    let workspace = tempfile::tempdir().unwrap();
    let path = workspace.path().join("form.pdf");
    let original = pdf(true, true);
    fs::write(&path, &original).unwrap();
    let id = "ocr-area".to_owned();
    assert!(engine
        .render(id.clone(), path.clone(), 0, 800)
        .unwrap()
        .text
        .objects
        .is_empty());
    let region = pdf_core::ocr::Region([0.04, 0.17, 0.93, 0.30]);
    let png = engine
        .extract_text(id.clone(), 0, 0, true)
        .unwrap()
        .png
        .unwrap();
    let recognized = pdf_core::ocr::recognize_region(
        &resources.join("ocr"),
        &png,
        region,
        &false.into(),
        |_| {},
    )
    .unwrap();
    assert!(
        recognized.text.contains("PAPERKIT INVOICE 12345"),
        "{}",
        recognized.text
    );
    let ink = recognized
        .ink_region
        .expect("region OCR must report measured text bounds")
        .0;
    assert!(ink[0] >= region.0[0] && ink[2] < region.0[2]);
    assert!(ink[1] > region.0[1] && ink[3] < region.0[3]);
    let text = "한글 OCR 12345";
    let inserted = engine
        .edit(
            id.clone(),
            0,
            EditAction::InsertOcrText {
                page: 0,
                region,
                ink_region: recognized.ink_region,
                text: text.into(),
            },
        )
        .unwrap();
    let rendered = engine.render(id.clone(), path.clone(), 0, 800).unwrap();
    assert!(rendered
        .text
        .graphics
        .iter()
        .all(|item| item.kind != "form" && item.kind != "path"));
    let object = rendered
        .text
        .objects
        .iter()
        .find(|object| object.text == text)
        .unwrap();
    let revised = engine
        .edit(
            id.clone(),
            inserted.revision,
            EditAction::Replace {
                page: 0,
                object: object.id,
                text: "한글 OCR 54321".into(),
            },
        )
        .unwrap();
    let undone = engine
        .edit(id.clone(), revised.revision, EditAction::Undo)
        .unwrap();
    engine
        .edit(id.clone(), undone.revision, EditAction::Undo)
        .unwrap();
    assert!(engine
        .render(id, path.clone(), 0, 800)
        .unwrap()
        .text
        .objects
        .is_empty());
    assert_eq!(fs::read(path).unwrap(), original);
}

#[test]
#[ignore = "requires bundled Windows PDFium, fonts and qpdf"]
fn ocr_keeps_adjacent_text_fixed_and_rejects_oversized_replacements() {
    let resources =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../apps/desktop/src-tauri/resources");
    let engine =
        Paperframe::start_with_fonts(resources.join("pdfium/pdfium.dll"), resources.join("fonts"))
            .unwrap();
    let workspace = tempfile::tempdir().unwrap();
    let path = workspace.path().join("adjacent.pdf");
    let mut doc = lopdf::Document::load_mem(&pdf(false, true)).unwrap();
    let stream = doc.get_page_contents(doc.get_pages()[&1])[0];
    // Separate positioned fragments, including a TJ array and a neighbouring field.
    doc.get_object_mut(stream).unwrap().as_stream_mut().unwrap().set_plain_content(
        b"BT /F1 24 Tf 40 600 Td [(A) -20 (B)] TJ ET BT /F1 24 Tf 74 600 Td (C) Tj ET BT /F1 24 Tf 97 600 Td (NEXT) Tj ET".to_vec());
    doc.save(&path).unwrap();
    let id = "ocr-adjacent".to_owned();
    let before = engine.render(id.clone(), path.clone(), 0, 1600).unwrap();
    let neighbour = before
        .text
        .objects
        .iter()
        .find(|item| item.text.trim() == "NEXT")
        .unwrap();
    let action = |value: &str| EditAction::InsertOcrText {
        page: 0,
        region: pdf_core::ocr::Region([0.06, 0.215, 0.158, 0.26]),
        ink_region: None,
        text: value.into(),
    };
    assert!(matches!(
        engine.edit(id.clone(), 0, action("THIS CANNOT FIT IN THE FIELD")),
        Err(EngineError::TextOverflow)
    ));
    engine.edit(id.clone(), 0, action("ABCD")).unwrap();
    let after = engine.render(id, path, 0, 1600).unwrap();
    assert_eq!(after.text.objects.len(), 2);
    let next = after
        .text
        .objects
        .iter()
        .find(|item| item.text.trim() == "NEXT")
        .unwrap();
    assert_eq!(next.screen_bounds, neighbour.screen_bounds);
    let inserted = after
        .text
        .objects
        .iter()
        .find(|item| item.text.trim() == "ABCD")
        .unwrap();
    assert!(
        inserted.screen_bounds.iter().map(|p| p[0]).max().unwrap()
            < next.screen_bounds.iter().map(|p| p[0]).min().unwrap()
    );
}

#[test]
#[ignore = "requires bundled Windows PDFium, fonts, and qpdf"]
fn ocr_replaces_native_fragments_without_duplicate_boxes_and_keeps_the_pdf_font() {
    let resources =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../apps/desktop/src-tauri/resources");
    let engine =
        Paperframe::start_with_fonts(resources.join("pdfium/pdfium.dll"), resources.join("fonts"))
            .unwrap();
    let workspace = tempfile::tempdir().unwrap();
    let path = workspace.path().join("native-fragments.pdf");
    let mut native = lopdf::Document::load_mem(&pdf(false, true)).unwrap();
    let page = native.get_pages()[&1];
    let contents = native.get_page_contents(page)[0];
    native.get_object_mut(contents).unwrap().as_stream_mut().unwrap().set_plain_content(
        b"BT /F1 24 Tf 40 600 Td (PAPERKIT) Tj ET BT /F1 24 Tf 180 600 Td (INVOICE) Tj ET BT /F1 16 Tf 40 570 Td (Keep this line) Tj ET".to_vec()
    );
    let mut original = Vec::new();
    native.save_to(&mut original).unwrap();
    fs::write(&path, &original).unwrap();
    let id = "ocr-native".to_owned();
    let before = engine.render(id.clone(), path.clone(), 0, 800).unwrap();
    // Empty, partially clipped, and two-line selections must leave revision 0 intact.
    for bounds in [
        [0.05, 0.01, 0.53, 0.1],
        [0.055, 0.21, 0.36, 0.26],
        [0.055, 0.21, 0.53, 0.31],
    ] {
        assert!(matches!(
            engine.edit(
                id.clone(),
                0,
                EditAction::InsertOcrText {
                    page: 0,
                    region: pdf_core::ocr::Region(bounds),
                    ink_region: None,
                    text: "Do not overlay".into(),
                }
            ),
            Err(EngineError::UnsupportedText)
        ));
    }
    let font = before
        .text
        .objects
        .iter()
        .find(|item| item.text.trim() == "PAPERKIT")
        .unwrap_or_else(|| panic!("original page objects: {:?}", before.text.objects))
        .font
        .clone();
    let revision = engine
        .edit(
            id.clone(),
            0,
            EditAction::InsertOcrText {
                page: 0,
                region: pdf_core::ocr::Region([0.055, 0.21, 0.53, 0.26]),
                ink_region: None,
                text: "Paperkit Invoice 123".into(),
            },
        )
        .unwrap()
        .revision;
    let after = engine.render(id.clone(), path.clone(), 0, 800).unwrap();
    assert_eq!(after.text.objects.len(), 2, "{:?}", after.text.objects);
    let new = after
        .text
        .objects
        .iter()
        .find(|item| item.text.trim() == "Paperkit Invoice 123")
        .unwrap();
    assert_eq!(new.font, font);
    assert!(after
        .text
        .objects
        .iter()
        .any(|item| item.text.trim() == "Keep this line"));
    let amended = "Paperkit Invoice 54321";
    let revised = engine
        .edit(
            id.clone(),
            revision,
            EditAction::Replace {
                page: 0,
                object: new.id,
                text: amended.into(),
            },
        )
        .unwrap();
    let saved_path = workspace.path().join("saved.pdf");
    let saved = engine
        .edit(
            id.clone(),
            revised.revision,
            EditAction::Save {
                path: saved_path.clone(),
            },
        )
        .unwrap();
    let undone = engine
        .edit(id.clone(), saved.revision, EditAction::Undo)
        .unwrap();
    engine
        .edit(id.clone(), undone.revision, EditAction::Undo)
        .unwrap();
    assert_eq!(
        engine
            .render(id, path.clone(), 0, 800)
            .unwrap()
            .text
            .objects
            .len(),
        3
    );
    assert_eq!(fs::read(path).unwrap(), original);
    let reopened = engine
        .render("reopened-ocr".into(), saved_path, 0, 800)
        .unwrap();
    let restored = reopened
        .text
        .objects
        .iter()
        .find(|item| item.text.trim() == amended)
        .unwrap();
    assert_eq!(restored.font, font);
    assert!(
        restored.edit_blocked.is_none(),
        "{:?}",
        restored.edit_blocked
    );
}
