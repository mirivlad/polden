ALTER TABLE folders ADD COLUMN owner_id TEXT NOT NULL DEFAULT '';
CREATE INDEX folders_by_owner ON folders (owner_id, name, id);
