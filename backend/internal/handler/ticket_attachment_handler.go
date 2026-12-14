package handler

import (
	"net/http"

	"github.com/go-chi/chi/v5"

	appmiddleware "ticketing-it/backend/internal/middleware"
	"ticketing-it/backend/internal/model"
	"ticketing-it/backend/internal/service"
)

type TicketAttachmentHandler struct {
	svc service.TicketAttachmentService
}

func NewTicketAttachmentHandler(svc service.TicketAttachmentService) *TicketAttachmentHandler {
	return &TicketAttachmentHandler{svc: svc}
}

// POST /api/tickets/{id}/attachments
func (h *TicketAttachmentHandler) Upload(w http.ResponseWriter, r *http.Request) {
	ticketID := chi.URLParam(r, "id")
	userID, _ := r.Context().Value(appmiddleware.ContextUserID).(string)
	if userID == "" {
		respondJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 11*1024*1024)

	if err := r.ParseMultipartForm(10 * 1024 * 1024); err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "file terlalu besar atau format tidak valid"})
		return
	}

	file, header, err := r.FormFile("file")
	if err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "file wajib diunggah"})
		return
	}
	defer file.Close()

	attachment, err := h.svc.Upload(r.Context(), ticketID, userID, header)
	if err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	respondJSON(w, http.StatusCreated, attachment)
}

// GET /api/tickets/{id}/attachments
func (h *TicketAttachmentHandler) List(w http.ResponseWriter, r *http.Request) {
	ticketID := chi.URLParam(r, "id")

	attachments, err := h.svc.List(r.Context(), ticketID)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": "gagal memuat dokumen"})
		return
	}

	if attachments == nil {
		attachments = []*model.TicketAttachment{}
	}

	respondJSON(w, http.StatusOK, attachments)
}

// GET /api/tickets/{id}/attachments/{attachmentId}/download
func (h *TicketAttachmentHandler) Download(w http.ResponseWriter, r *http.Request) {
	attachmentID := chi.URLParam(r, "attachmentId")
	ticketID := chi.URLParam(r, "id")

	attachments, err := h.svc.List(r.Context(), ticketID)
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": "gagal memuat dokumen"})
		return
	}

	var target *model.TicketAttachment
	for _, att := range attachments {
		if att.ID == attachmentID {
			target = att
			break
		}
	}

	if target == nil {
		respondJSON(w, http.StatusNotFound, map[string]string{"error": "dokumen tidak ditemukan"})
		return
	}

	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", "inline; filename=\""+target.FileName+"\"")
	http.ServeFile(w, r, target.FilePath)
}

// DELETE /api/tickets/{id}/attachments/{attachmentId}
func (h *TicketAttachmentHandler) Delete(w http.ResponseWriter, r *http.Request) {
	attachmentID := chi.URLParam(r, "attachmentId")
	userID, _ := r.Context().Value(appmiddleware.ContextUserID).(string)
	if userID == "" {
		respondJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}

	if err := h.svc.Delete(r.Context(), attachmentID, userID); err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	respondJSON(w, http.StatusOK, map[string]string{"message": "dokumen berhasil dihapus"})
}
