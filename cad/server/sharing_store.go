package main

import (
	"context"
	"database/sql"
)

type projectMember struct {
	Account string `json:"account"`
	Email   string `json:"email"`
	Role    string `json:"role"`
}

type publication struct {
	Token    string `json:"token"`
	Revision int64  `json:"revision"`
}

type projectSharing struct {
	Members     []projectMember `json:"members"`
	Publication *publication    `json:"publication"`
}

type sharedProject struct {
	project
	Role string `json:"role"`
}

func (s *store) sharedProjects(ctx context.Context, account string) ([]sharedProject, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT p.id, p.name, p.latest, m.role FROM project_members m
		JOIN projects p ON p.id = m.project_id WHERE m.account_id = ? AND p.deleted = 0 ORDER BY p.name, p.id`, account)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []sharedProject{}
	for rows.Next() {
		var p sharedProject
		if err := rows.Scan(&p.ID, &p.Name, &p.Latest, &p.Role); err != nil {
			return nil, err
		}
		result = append(result, p)
	}
	return result, rows.Err()
}

func (s *store) sharing(ctx context.Context, owner, project string) (projectSharing, error) {
	result := projectSharing{Members: []projectMember{}}
	rows, err := s.db.QueryContext(ctx, `SELECT pp.token, pp.revision, a.id, a.email, m.role
		FROM projects p JOIN folders f ON f.id = p.folder_id
		LEFT JOIN project_publications pp ON pp.project_id = p.id
		LEFT JOIN project_members m ON m.project_id = p.id
		LEFT JOIN accounts a ON a.id = m.account_id
		WHERE p.id = ? AND f.owner_id = ? AND p.deleted = 0 ORDER BY a.email`, project, owner)
	if err != nil {
		return result, err
	}
	defer rows.Close()
	found := false
	for rows.Next() {
		found = true
		var token, id, email, role sql.NullString
		var revision sql.NullInt64
		if err := rows.Scan(&token, &revision, &id, &email, &role); err != nil {
			return result, err
		}
		if token.Valid {
			result.Publication = &publication{Token: token.String, Revision: revision.Int64}
		}
		if id.Valid {
			result.Members = append(result.Members, projectMember{Account: id.String, Email: email.String, Role: role.String})
		}
	}
	if err := rows.Err(); err != nil {
		return result, err
	}
	if !found {
		return result, sql.ErrNoRows
	}
	return result, nil
}

func (s *store) grantProject(ctx context.Context, owner, project, email, role string) error {
	var recipient string
	return s.db.QueryRowContext(ctx, `INSERT INTO project_members (project_id, account_id, role)
		SELECT p.id, a.id, ? FROM projects p JOIN folders f ON f.id = p.folder_id
		JOIN accounts a ON a.email = ? AND a.id <> f.owner_id AND a.blocked = 0
		WHERE p.id = ? AND p.deleted = 0 AND f.owner_id = ?
		ON CONFLICT (project_id, account_id) DO UPDATE SET role = excluded.role
		RETURNING account_id`, role, email, project, owner).Scan(&recipient)
}

func (s *store) revokeProject(ctx context.Context, owner, project, recipient string) error {
	var removed string
	return s.db.QueryRowContext(ctx, `DELETE FROM project_members WHERE project_id = ? AND account_id = ?
		AND EXISTS (SELECT 1 FROM projects p JOIN folders f ON f.id = p.folder_id
		WHERE p.id = project_members.project_id AND p.deleted = 0 AND f.owner_id = ?)
		RETURNING account_id`, project, recipient, owner).Scan(&removed)
}

func (s *store) publishVersion(ctx context.Context, owner, project string, revision int64) (publication, error) {
	token, err := newAccountToken()
	if err != nil {
		return publication{}, err
	}
	var result publication
	err = s.db.QueryRowContext(ctx, `INSERT INTO project_publications (project_id, revision, token)
		SELECT p.id, v.revision, ? FROM projects p JOIN folders f ON f.id = p.folder_id
		JOIN versions v ON v.project_id = p.id AND v.revision = ?
		WHERE p.id = ? AND p.deleted = 0 AND f.owner_id = ?
		ON CONFLICT (project_id) DO UPDATE SET revision = excluded.revision, token = excluded.token
		RETURNING token, revision`, token, revision, project, owner).Scan(&result.Token, &result.Revision)
	return result, err
}

func (s *store) unpublishVersion(ctx context.Context, owner, project string) error {
	var removed string
	return s.db.QueryRowContext(ctx, `DELETE FROM project_publications WHERE project_id = ?
		AND EXISTS (SELECT 1 FROM projects p JOIN folders f ON f.id = p.folder_id
		WHERE p.id = project_publications.project_id AND f.owner_id = ?)
		RETURNING project_id`, project, owner).Scan(&removed)
}

type publicProject struct {
	Name     string `json:"name"`
	Revision int64  `json:"revision"`
}

func (s *store) publicInfo(ctx context.Context, token string) (publicProject, error) {
	var result publicProject
	err := s.db.QueryRowContext(ctx, `SELECT p.name, pp.revision FROM project_publications pp
		JOIN projects p ON p.id = pp.project_id WHERE pp.token = ? AND p.deleted = 0`, token).
		Scan(&result.Name, &result.Revision)
	return result, err
}

func (s *store) publicFile(ctx context.Context, token string) (name string, content []byte, err error) {
	err = s.db.QueryRowContext(ctx, `SELECT p.name, v.content FROM project_publications pp
		JOIN projects p ON p.id = pp.project_id JOIN versions v ON v.project_id = p.id AND v.revision = pp.revision
		WHERE pp.token = ? AND p.deleted = 0`, token).Scan(&name, &content)
	return name, content, err
}

func (s *store) copyPublication(ctx context.Context, owner, folderID, token string) (project, error) {
	id, err := newID()
	if err != nil {
		return project{}, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return project{}, err
	}
	defer tx.Rollback()
	result := project{ID: id, Latest: 1}
	err = tx.QueryRowContext(ctx, `INSERT INTO projects (id, folder_id, name, latest)
		SELECT ?, f.id, p.name, 1 FROM folders f CROSS JOIN project_publications pp
		JOIN projects p ON p.id = pp.project_id AND p.deleted = 0
		WHERE f.id = ? AND f.owner_id = ? AND pp.token = ? RETURNING name`, id, folderID, owner, token).Scan(&result.Name)
	if err != nil {
		return project{}, err
	}
	// Copy only the published bytes. Membership, history and publication stay with the source.
	_, err = tx.ExecContext(ctx, `INSERT INTO versions (project_id, revision, created_at, content)
		SELECT ?, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), v.content FROM project_publications pp
		JOIN versions v ON v.project_id = pp.project_id AND v.revision = pp.revision WHERE pp.token = ?`, id, token)
	if err != nil {
		return project{}, err
	}
	return result, tx.Commit()
}
