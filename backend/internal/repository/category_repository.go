package repository

import (
	"context"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"

	"ticketing-it/backend/internal/model"
)

var ErrCategoryInUse = errors.New("kategori masih dipakai tiket")

type CategoryRepository struct {
	db *pgxpool.Pool
}

func NewCategoryRepository(db *pgxpool.Pool) *CategoryRepository {
	return &CategoryRepository{db: db}
}

func (r *CategoryRepository) List(ctx context.Context) ([]model.Category, error) {
	rows, err := r.db.Query(ctx, `SELECT id, name, COALESCE(description, ''), COALESCE(code, ''), requires_analysis_approval FROM categories ORDER BY name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var categories []model.Category
	for rows.Next() {
		var c model.Category
		if err := rows.Scan(&c.ID, &c.Name, &c.Description, &c.Code, &c.RequiresAnalysisApproval); err != nil {
			return nil, err
		}
		categories = append(categories, c)
	}
	return categories, rows.Err()
}

// UpdateApprovalGate mengubah default gate persetujuan analisa untuk satu
// kategori. Override per tiket (tickets.analysis_approval_required) tetap
// berlaku kalau diisi.
func (r *CategoryRepository) UpdateApprovalGate(ctx context.Context, id string, required bool) (*model.Category, error) {
	var c model.Category
	err := r.db.QueryRow(ctx, `
		UPDATE categories SET requires_analysis_approval = $2
		WHERE id = $1::uuid
		RETURNING id, name, COALESCE(description, ''), COALESCE(code, ''), requires_analysis_approval`,
		id, required).Scan(
		&c.ID, &c.Name, &c.Description, &c.Code, &c.RequiresAnalysisApproval,
	)
	return &c, err
}

// Create menambah kategori baru. Code diisi admin atau di-auto dari nama.
func (r *CategoryRepository) Create(ctx context.Context, name, description, code string) (*model.Category, error) {
	if code == "" {
		// fallback: 5 karakter pertama nama, uppercase, no symbols
		code = genCodeFromName(name)
	}
	var c model.Category
	err := r.db.QueryRow(ctx, `
		INSERT INTO categories (name, description, code, requires_analysis_approval)
		VALUES ($1, $2, $3, false)
		RETURNING id, name, COALESCE(description, ''), COALESCE(code, ''), requires_analysis_approval`,
		name, description, code).Scan(
		&c.ID, &c.Name, &c.Description, &c.Code, &c.RequiresAnalysisApproval,
	)
	return &c, err
}

// Update mengubah nama dan deskripsi kategori. Code tidak bisa diubah (konsistensi kode tiket).
func (r *CategoryRepository) Update(ctx context.Context, id, name, description string) (*model.Category, error) {
	var c model.Category
	err := r.db.QueryRow(ctx, `
		UPDATE categories SET name = $2, description = $3
		WHERE id = $1::uuid
		RETURNING id, name, COALESCE(description, ''), COALESCE(code, ''), requires_analysis_approval`,
		id, name, description).Scan(
		&c.ID, &c.Name, &c.Description, &c.Code, &c.RequiresAnalysisApproval,
	)
	return &c, err
}

// Delete menghapus kategori jika tidak ada tiket yang pakai.
func (r *CategoryRepository) Delete(ctx context.Context, id string) error {
	tag, err := r.db.Exec(ctx, `
		DELETE FROM categories
		WHERE id = $1::uuid AND id NOT IN (SELECT DISTINCT category_id FROM tickets WHERE deleted_at IS NULL)`,
		id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrCategoryInUse
	}
	return nil
}

func genCodeFromName(name string) string {
	// 5 karakter pertama, uppercase, hanya alphanumeric
	code := ""
	for _, ch := range name {
		if (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') {
			code += string(ch)
			if len(code) == 5 {
				break
			}
		}
	}
	return strings.ToUpper(code)
}
