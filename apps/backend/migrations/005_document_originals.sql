DROP TRIGGER workspace_tab_owner_insert;
DROP TRIGGER workspace_tab_owner_update;
CREATE TABLE documents_v5 (
    id TEXT PRIMARY KEY NOT NULL,
    source_path TEXT NOT NULL CHECK(length(source_path) BETWEEN 1 AND 4096),
    display_name TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 255),
    size_bytes INTEGER NOT NULL CHECK(size_bytes > 0),
    source_modified_at INTEGER,
    source_hash TEXT CHECK(source_hash IS NULL OR
        (length(source_hash) = 64 AND source_hash NOT GLOB '*[^0-9a-f]*')),
    created_at INTEGER NOT NULL,
    last_opened_at INTEGER NOT NULL,
    owner_id TEXT CHECK(owner_id IS NULL OR length(owner_id) = 36),
    favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0, 1)),
    original_pdf BLOB CHECK(original_pdf IS NULL OR (source_hash IS NOT NULL AND length(original_pdf) = size_bytes AND size_bytes <= 33554432))
) STRICT;
INSERT INTO documents_v5 (id, source_path, display_name, size_bytes, source_modified_at, source_hash, created_at, last_opened_at, owner_id, favorite)
    SELECT id, source_path, display_name, size_bytes, source_modified_at, source_hash, created_at, last_opened_at, owner_id, favorite FROM documents;
DROP TABLE documents;
ALTER TABLE documents_v5 RENAME TO documents;
CREATE INDEX documents_owner_recent ON documents(owner_id, last_opened_at DESC, id);
CREATE UNIQUE INDEX documents_local_path ON documents(owner_id, source_path) WHERE original_pdf IS NULL;
CREATE UNIQUE INDEX documents_import ON documents(owner_id, source_path, source_hash) WHERE original_pdf IS NOT NULL;

CREATE TRIGGER workspace_tab_owner_insert BEFORE INSERT ON workspace_tabs
WHEN NEW.document_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM documents d JOIN workspaces w ON w.id = NEW.workspace_id
    WHERE d.id = NEW.document_id AND d.owner_id IS w.owner_id
)
BEGIN SELECT RAISE(ABORT, 'Document and workspace owners must match'); END;

CREATE TRIGGER workspace_tab_owner_update BEFORE UPDATE ON workspace_tabs
WHEN NEW.document_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM documents d JOIN workspaces w ON w.id = NEW.workspace_id
    WHERE d.id = NEW.document_id AND d.owner_id IS w.owner_id
)
BEGIN SELECT RAISE(ABORT, 'Document and workspace owners must match'); END;
