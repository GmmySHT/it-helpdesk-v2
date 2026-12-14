package model

import "time"

type TicketAttachment struct {
	ID         string    `json:"id"`
	TicketID   string    `json:"ticket_id"`
	FileName   string    `json:"file_name"`
	FilePath   string    `json:"-"` // Jangan expose path ke client
	FileSize   int64     `json:"file_size"`
	MimeType   string    `json:"mime_type"`
	UploadedBy string    `json:"uploaded_by"`
	UploadedAt time.Time `json:"uploaded_at"`
}

type TicketAttachmentUpload struct {
	TicketID string
	FileName string
	FilePath string
	FileSize int64
	MimeType string
	UploadedBy string
}
