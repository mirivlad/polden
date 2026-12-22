CREATE TABLE project_members (
    project_id TEXT NOT NULL REFERENCES projects(id),
    account_id TEXT NOT NULL REFERENCES accounts(id),
    role TEXT NOT NULL CHECK (role IN ('reader', 'editor')),
    PRIMARY KEY (project_id, account_id)
);
CREATE INDEX project_members_by_account ON project_members (account_id, project_id);

CREATE TABLE project_publications (
    project_id TEXT PRIMARY KEY NOT NULL,
    revision INTEGER NOT NULL,
    token TEXT UNIQUE NOT NULL,
    FOREIGN KEY (project_id, revision) REFERENCES versions(project_id, revision)
);
