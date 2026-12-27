INSERT INTO types (id, name, icon, position, updated_at) VALUES
    ('task', 'Task', 'circle-check', 0, '2026-01-01T00:00:00.000Z'),
    ('project', 'Project', 'folder', 1, '2026-01-01T00:00:00.000Z'),
    ('person', 'Person', 'user', 2, '2026-01-01T00:00:00.000Z');
INSERT INTO properties (id, name, kind, options, target, updated_at) VALUES
    ('status', 'Status', 'select', '[{"id":"todo","name":"To do","color":"neutral"},{"id":"doing","name":"In progress","color":"info"},{"id":"done","name":"Done","color":"pos"}]', NULL, '2026-01-01T00:00:00.000Z'),
    ('due', 'Due', 'date', '[]', NULL, '2026-01-01T00:00:00.000Z'),
    ('project', 'Project', 'relation', '[]', 'project', '2026-01-01T00:00:00.000Z'),
    ('people', 'People', 'relation', '[]', 'person', '2026-01-01T00:00:00.000Z'),
    ('email', 'Email', 'text', '[]', NULL, '2026-01-01T00:00:00.000Z'),
    ('website', 'Website', 'url', '[]', NULL, '2026-01-01T00:00:00.000Z');
INSERT INTO type_properties (id, type_id, property_id, position, updated_at) VALUES
    ('task/status', 'task', 'status', 0, '2026-01-01T00:00:00.000Z'),
    ('task/due', 'task', 'due', 1, '2026-01-01T00:00:00.000Z'),
    ('task/project', 'task', 'project', 2, '2026-01-01T00:00:00.000Z'),
    ('project/status', 'project', 'status', 0, '2026-01-01T00:00:00.000Z'),
    ('project/due', 'project', 'due', 1, '2026-01-01T00:00:00.000Z'),
    ('project/people', 'project', 'people', 2, '2026-01-01T00:00:00.000Z'),
    ('person/email', 'person', 'email', 0, '2026-01-01T00:00:00.000Z'),
    ('person/website', 'person', 'website', 1, '2026-01-01T00:00:00.000Z');
