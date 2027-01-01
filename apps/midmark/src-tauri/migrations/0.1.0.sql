CREATE TABLE notes (
    id TEXT PRIMARY KEY NOT NULL,
    path TEXT NOT NULL,
    text TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    origin TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE attachments (
    id TEXT PRIMARY KEY NOT NULL,
    path TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE disk (
    id TEXT PRIMARY KEY NOT NULL,
    path TEXT NOT NULL,
    size INTEGER NOT NULL,
    modified INTEGER NOT NULL,
    sha256 TEXT NOT NULL
);

CREATE TABLE versions (
    id INTEGER PRIMARY KEY,
    note_id TEXT NOT NULL,
    text TEXT NOT NULL,
    origin TEXT NOT NULL,
    written_at TEXT NOT NULL,
    kept_at TEXT NOT NULL
);
CREATE INDEX versions_note ON versions (note_id, id);

CREATE TRIGGER keep_version BEFORE UPDATE OF text ON notes
WHEN OLD.text <> ''
    AND OLD.text <> NEW.text
    AND OLD.text IS NOT (SELECT text FROM versions WHERE note_id = OLD.id ORDER BY id DESC LIMIT 1)
    AND (
        NEW.deleted = 1
        OR OLD.origin <> NEW.origin
        OR NOT EXISTS (
            SELECT 1 FROM versions
            WHERE note_id = OLD.id AND kept_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-10 minutes')
        )
    )
BEGIN
    INSERT INTO versions (note_id, text, origin, written_at, kept_at)
    VALUES (OLD.id, OLD.text, OLD.origin, OLD.updated_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    DELETE FROM versions
    WHERE note_id = OLD.id
        AND id NOT IN (SELECT id FROM versions WHERE note_id = OLD.id ORDER BY id DESC LIMIT 50);
END;

CREATE TABLE indexed (
    id INTEGER PRIMARY KEY,
    note_id TEXT NOT NULL UNIQUE,
    sha256 TEXT NOT NULL
);
CREATE TABLE links (
    source TEXT NOT NULL,
    name TEXT NOT NULL,
    PRIMARY KEY (source, name)
) WITHOUT ROWID;
CREATE INDEX links_name ON links (name);
CREATE TABLE tags (
    source TEXT NOT NULL,
    tag TEXT NOT NULL,
    PRIMARY KEY (source, tag)
) WITHOUT ROWID;
CREATE VIRTUAL TABLE search USING fts5(title, body, tokenize = 'unicode61 remove_diacritics 2');
