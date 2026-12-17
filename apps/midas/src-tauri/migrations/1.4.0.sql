CREATE TABLE custom_targets_new (
  security_id TEXT PRIMARY KEY,
  target_bp   INTEGER NOT NULL CHECK (target_bp >= 0 AND target_bp <= 10000)
);
INSERT INTO custom_targets_new (security_id, target_bp) SELECT security_id, target_bp FROM custom_targets;
DROP TABLE custom_targets;
ALTER TABLE custom_targets_new RENAME TO custom_targets;

CREATE TRIGGER custom_targets_follow_securities AFTER DELETE ON securities
BEGIN
  DELETE FROM custom_targets WHERE security_id = OLD.id;
END;
