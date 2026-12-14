package repository

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"ticketing-it/backend/internal/model"
)

type TicketAttachmentRepository interface {
	Create(ctx context.Context, att *model.TicketAttachmentUpload) (*model.TicketAttachment, error)
	ListByTicketID(ctx context.Context, ticketID string) ([]*model.TicketAttachment, error)
	Delete(ctx context.Context, attachmentID, userID string) error
}

type ticketAttachmentRepository struct {
	db *pgxpool.Pool
}

func NewTicketAttachmentRepository(db *pgxpool.Pool) TicketAttachmentRepository {
	return &ticketAttachmentRepository{db: db}
}

func (r *ticketAttachmentRepository) Create(ctx context.Context, att *model.TicketAttachmentUpload) (*model.TicketAttachment, error) {
	query := `
		INSERT INTO ticket_attachments (ticket_id, file_name, file_path, file_size, mime_type, uploaded_by)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING id, uploaded_at
	`

	var id string
	var uploadedAt time.Time

	err := r.db.QueryRow(ctx, query,
		att.TicketID,
		att.FileName,
		att.FilePath,
		att.FileSize,
		att.MimeType,
		att.UploadedBy,
	).Scan(&id, &uploadedAt)
	if err != nil {
		return nil, err
	}

	return &model.TicketAttachment{
		ID:         id,
		TicketID:   att.TicketID,
		FileName:   att.FileName,
		FilePath:   att.FilePath,
		FileSize:   att.FileSize,
		MimeType:   att.MimeType,
		UploadedBy: att.UploadedBy,
		UploadedAt: uploadedAt,
	}, nil
}

func (r *ticketAttachmentRepository) ListByTicketID(ctx context.Context, ticketID string) ([]*model.TicketAttachment, error) {
	query := `
		SELECT id, ticket_id, file_name, file_size, mime_type, uploaded_by, uploaded_at
		FROM ticket_attachments
		WHERE ticket_id = $1
		ORDER BY uploaded_at DESC
	`

	rows, err := r.db.Query(ctx, query, ticketID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var attachments []*model.TicketAttachment
	for rows.Next() {
		var att model.TicketAttachment
		err := rows.Scan(
			&att.ID,
			&att.TicketID,
			&att.FileName,
			&att.FileSize,
			&att.MimeType,
			&att.UploadedBy,
			&att.UploadedAt,
		)
		if err != nil {
			return nil, err
		}
		attachments = append(attachments, &att)
	}

	if err := rows.Err(); err != nil {
		return nil, err
	}

	return attachments, nil
}

func (r *ticketAttachmentRepository) Delete(ctx context.Context, attachmentID, userID string) error {
	query := `
		DELETE FROM ticket_attachments
		WHERE id = $1 AND uploaded_by = $2
	`
	result, err := r.db.Exec(ctx, query, attachmentID, userID)
	if err != nil {
		return err
	}
	if result.RowsAffected() == 0 {
		return errors.New("attachment not found or not owned by user")
	}
	return nil
}
