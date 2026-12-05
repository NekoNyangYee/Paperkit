ALTER TABLE library_tools ADD COLUMN file_name TEXT;
ALTER TABLE library_tools ADD COLUMN size_bytes INTEGER GENERATED ALWAYS AS (
    CASE WHEN kind IN ('image', 'signature') THEN
        ((length(content) - length('data:image/png;base64,')) / 4) * 3
        - CASE WHEN substr(content, -2) = '==' THEN 2 WHEN substr(content, -1) = '=' THEN 1 ELSE 0 END
    ELSE length(CAST(content AS BLOB)) END
) VIRTUAL;
