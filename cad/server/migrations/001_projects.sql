CREATE TABLE folders (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL
);

CREATE TABLE projects (
    id TEXT PRIMARY KEY NOT NULL,
    folder_id TEXT NOT NULL REFERENCES folders(id),
    name TEXT NOT NULL,
    latest INTEGER NOT NULL CHECK (latest >= 1),
    deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1))
);

CREATE INDEX projects_by_folder ON projects (folder_id, deleted, name);

CREATE TABLE versions (
    project_id TEXT NOT NULL REFERENCES projects(id),
    revision INTEGER NOT NULL CHECK (revision >= 1),
    created_at TEXT NOT NULL,
    content BLOB NOT NULL,
    PRIMARY KEY (project_id, revision)
);
