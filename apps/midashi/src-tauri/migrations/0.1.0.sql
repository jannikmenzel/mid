CREATE TABLE types (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    icon TEXT,
    template TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE properties (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    options TEXT NOT NULL DEFAULT '[]',
    target TEXT,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE type_properties (
    id TEXT PRIMARY KEY NOT NULL,
    type_id TEXT NOT NULL,
    property_id TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE pages (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    icon TEXT,
    type_id TEXT,
    favourite INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    trashed_at TEXT,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE bodies (
    id TEXT PRIMARY KEY NOT NULL,
    markdown TEXT NOT NULL,
    origin TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE page_values (
    id TEXT PRIMARY KEY NOT NULL,
    page_id TEXT NOT NULL,
    property_id TEXT NOT NULL,
    value TEXT,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX page_values_page ON page_values (page_id);

CREATE TABLE views (
    id TEXT PRIMARY KEY NOT NULL,
    type_id TEXT NOT NULL,
    name TEXT NOT NULL,
    layout TEXT NOT NULL,
    config TEXT NOT NULL DEFAULT '{}',
    position INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE files (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    page_id TEXT NOT NULL,
    markdown TEXT NOT NULL,
    origin TEXT NOT NULL,
    written_at TEXT NOT NULL,
    kept_at TEXT NOT NULL
);
CREATE INDEX versions_page ON versions (page_id, id);

CREATE TRIGGER keep_version BEFORE UPDATE OF markdown ON bodies
WHEN NEW.deleted = 0
    AND OLD.markdown <> ''
    AND OLD.markdown <> NEW.markdown
    AND OLD.markdown IS NOT (SELECT markdown FROM versions WHERE page_id = OLD.id ORDER BY id DESC LIMIT 1)
    AND (
        OLD.origin <> NEW.origin
        OR NOT EXISTS (
            SELECT 1 FROM versions
            WHERE page_id = OLD.id AND kept_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-10 minutes')
        )
    )
BEGIN
    INSERT INTO versions (page_id, markdown, origin, written_at, kept_at)
    VALUES (OLD.id, OLD.markdown, OLD.origin, OLD.updated_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    DELETE FROM versions
    WHERE page_id = OLD.id
        AND id NOT IN (SELECT id FROM versions WHERE page_id = OLD.id ORDER BY id DESC LIMIT 50);
END;

CREATE TABLE indexed (
    id INTEGER PRIMARY KEY,
    page_id TEXT NOT NULL UNIQUE,
    stamp TEXT NOT NULL
);
CREATE TABLE links (
    source TEXT NOT NULL,
    target TEXT NOT NULL,
    PRIMARY KEY (source, target)
) WITHOUT ROWID;
CREATE INDEX links_target ON links (target);
CREATE VIRTUAL TABLE search USING fts5(title, body, tokenize = 'unicode61 remove_diacritics 2');

INSERT INTO types (id, name, icon, position, updated_at) VALUES
    ('day', 'Daily note', '📅', 0, '2000-01-01T00:00:00.000Z'),
    ('task', 'Task', '✅', 1, '2000-01-01T00:00:00.000Z'),
    ('project', 'Project', '📁', 2, '2000-01-01T00:00:00.000Z'),
    ('person', 'Person', '👤', 3, '2000-01-01T00:00:00.000Z');

INSERT INTO properties (id, name, kind, options, target, updated_at) VALUES
    ('status', 'Status', 'select', '[{"id":"todo","name":"To do","color":"neutral"},{"id":"doing","name":"In progress","color":"info"},{"id":"done","name":"Done","color":"pos"}]', NULL, '2000-01-01T00:00:00.000Z'),
    ('due', 'Due', 'date', '[]', NULL, '2000-01-01T00:00:00.000Z'),
    ('project', 'Project', 'relation', '[]', 'project', '2000-01-01T00:00:00.000Z'),
    ('people', 'People', 'relation', '[]', 'person', '2000-01-01T00:00:00.000Z'),
    ('email', 'Email', 'text', '[]', NULL, '2000-01-01T00:00:00.000Z'),
    ('website', 'Website', 'url', '[]', NULL, '2000-01-01T00:00:00.000Z');

INSERT INTO type_properties (id, type_id, property_id, position, updated_at) VALUES
    ('task/status', 'task', 'status', 0, '2000-01-01T00:00:00.000Z'),
    ('task/due', 'task', 'due', 1, '2000-01-01T00:00:00.000Z'),
    ('task/project', 'task', 'project', 2, '2000-01-01T00:00:00.000Z'),
    ('project/status', 'project', 'status', 0, '2000-01-01T00:00:00.000Z'),
    ('project/due', 'project', 'due', 1, '2000-01-01T00:00:00.000Z'),
    ('project/people', 'project', 'people', 2, '2000-01-01T00:00:00.000Z'),
    ('person/email', 'person', 'email', 0, '2000-01-01T00:00:00.000Z'),
    ('person/website', 'person', 'website', 1, '2000-01-01T00:00:00.000Z');

INSERT INTO views (id, type_id, name, layout, config, position, updated_at) VALUES
    ('task/board', 'task', 'Board', 'board', '{"group":"status"}', 0, '2000-01-01T00:00:00.000Z'),
    ('task/table', 'task', 'Table', 'table', '{"sort":{"property":"due","descending":false}}', 1, '2000-01-01T00:00:00.000Z');
