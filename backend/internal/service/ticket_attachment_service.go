package service

import (
	"context"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"os"
	"path/filepath"

	"github.com/google/uuid"

	"ticketing-it/backend/internal/model"
	"ticketing-it/backend/internal/repository"
)

type TicketAttachmentService interface {
	Upload(ctx context.Context, ticketID, userID string, fileHeader *multipart.FileHeader) (*model.TicketAttachment, error)
	List(ctx context.Context, ticketID string) ([]*model.TicketAttachment, error)
	Delete(ctx context.Context, attachmentID, userID string) error
}

type ticketAttachmentService struct {
	attachmentRepo repository.TicketAttachmentRepository
}

func NewTicketAttachmentService(attachmentRepo repository.TicketAttachmentRepository) TicketAttachmentService {
	return &ticketAttachmentService{attachmentRepo: attachmentRepo}
}

const maxUploadSize = 10 * 1024 * 1024 // 10MB

func (s *ticketAttachmentService) Upload(ctx context.Context, ticketID, userID string, fileHeader *multipart.FileHeader) (*model.TicketAttachment, error) {
	if fileHeader.Size > maxUploadSize {
		return nil, errors.New("ukuran file terlalu besar (maksimal 10MB)")
	}

	// Validasi ekstensi
	ext := filepath.Ext(fileHeader.Filename)
	if ext != ".pdf" && ext != ".PDF" {
		return nil, errors.New("hanya file PDF yang diperbolehkan")
	}

	// Validasi signature PDF (%PDF)
	file, err := fileHeader.Open()
	if err != nil {
		return nil, fmt.Errorf("gagal membuka file: %w", err)
	}
	defer file.Close()

	header := make([]byte, 5)
	if _, err := file.Read(header); err != nil {
		return nil, errors.New("file tidak valid")
	}
	if string(header) != "%PDF-" {
		return nil, errors.New("file bukan PDF yang valid")
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return nil, fmt.Errorf("gagal membaca ulang file: %w", err)
	}

	// Buat folder
	uploadDir := "./uploads/tickets"
	if err := os.MkdirAll(uploadDir, 0755); err != nil {
		return nil, fmt.Errorf("gagal membuat folder upload: %w", err)
	}

	fileName := fmt.Sprintf("%s_%s%s", ticketID, uuid.New().String(), ext)
	filePath := filepath.Join(uploadDir, fileName)

	out, err := os.Create(filePath)
	if err != nil {
		return nil, fmt.Errorf("gagal menyimpan file: %w", err)
	}
	defer out.Close()

	if _, err := io.Copy(out, file); err != nil {
		return nil, fmt.Errorf("gagal menulis file: %w", err)
	}

	return s.attachmentRepo.Create(ctx, &model.TicketAttachmentUpload{
		TicketID:   ticketID,
		FileName:   fileHeader.Filename,
		FilePath:   filePath,
		FileSize:   fileHeader.Size,
		MimeType:   "application/pdf",
		UploadedBy: userID,
	})
}

func (s *ticketAttachmentService) List(ctx context.Context, ticketID string) ([]*model.TicketAttachment, error) {
	return s.attachmentRepo.ListByTicketID(ctx, ticketID)
}

func (s *ticketAttachmentService) Delete(ctx context.Context, attachmentID, userID string) error {
	return s.attachmentRepo.Delete(ctx, attachmentID, userID)
}
