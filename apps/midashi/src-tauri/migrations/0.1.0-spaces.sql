CREATE TABLE spaces (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    icon TEXT,
    home TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE nav (
    id TEXT PRIMARY KEY NOT NULL,
    space_id TEXT NOT NULL,
    parent TEXT,
    kind TEXT NOT NULL,
    target TEXT,
    name TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE pages ADD COLUMN space_id TEXT NOT NULL DEFAULT 'main';
ALTER TABLE types ADD COLUMN space_id TEXT NOT NULL DEFAULT 'main';
ALTER TABLE properties ADD COLUMN space_id TEXT NOT NULL DEFAULT 'main';
ALTER TABLE views ADD COLUMN block_id TEXT;
CREATE INDEX pages_space ON pages (space_id, type_id);

INSERT INTO spaces (id, name, updated_at) VALUES ('main', '', '2000-01-01T00:00:00.000Z');

INSERT INTO nav (id, space_id, kind, target, position, updated_at)
SELECT 'main/' || id, 'main', 'page', id, row_number() OVER (ORDER BY title, id) - 1, '2000-01-01T00:00:00.000Z'
FROM pages WHERE favourite = 1 AND deleted = 0;
ALTER TABLE pages DROP COLUMN favourite;

DELETE FROM types WHERE updated_at = '2000-01-01T00:00:00.000Z'
    AND NOT EXISTS (SELECT 1 FROM pages WHERE pages.type_id = types.id AND pages.deleted = 0)
    AND NOT EXISTS (SELECT 1 FROM type_properties l WHERE l.type_id = types.id AND l.updated_at <> types.updated_at)
    AND NOT EXISTS (SELECT 1 FROM views v WHERE v.type_id = types.id AND v.updated_at <> types.updated_at)
    AND NOT EXISTS (SELECT 1 FROM properties p JOIN page_values v ON v.property_id = p.id AND v.deleted = 0 WHERE p.target = types.id);
DELETE FROM type_properties WHERE updated_at = '2000-01-01T00:00:00.000Z'
    AND type_id NOT IN (SELECT id FROM types);
DELETE FROM views WHERE updated_at = '2000-01-01T00:00:00.000Z'
    AND type_id NOT IN (SELECT id FROM types);
DELETE FROM properties WHERE updated_at = '2000-01-01T00:00:00.000Z'
    AND id NOT IN (SELECT property_id FROM type_properties WHERE deleted = 0)
    AND id NOT IN (SELECT property_id FROM page_values WHERE deleted = 0);

UPDATE types SET icon = CASE icon
    WHEN '✅' THEN 'circle-check:pos'
    WHEN '📁' THEN 'folder'
    WHEN '👤' THEN 'user'
    WHEN '📅' THEN 'calendar-days'
    WHEN '📕' THEN 'book-open:neg'
    WHEN '🗓️' THEN 'calendar-clock:info'
    WHEN '📝' THEN 'file-pen:warn'
    WHEN '🎓' THEN 'graduation-cap'
END;
UPDATE pages SET icon = NULL WHERE icon GLOB '*[^a-z0-9:-]*';

UPDATE views SET config = json_set(
    json_remove(config, '$.sort'),
    '$.sorts',
    CASE WHEN json_type(config, '$.sort') = 'object' THEN json_array(json_extract(config, '$.sort')) ELSE json('[]') END
) WHERE json_valid(config);
