ALTER TABLE versions ADD COLUMN base_revision INTEGER NOT NULL DEFAULT 0 CHECK (base_revision >= 0);
ALTER TABLE versions ADD COLUMN conflict INTEGER NOT NULL DEFAULT 0 CHECK (conflict IN (0, 1));
ALTER TABLE versions ADD COLUMN sync_key TEXT;
CREATE UNIQUE INDEX version_sync_key ON versions (project_id, sync_key);
