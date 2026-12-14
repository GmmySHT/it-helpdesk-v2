package handler

import (
	"strings"
	"encoding/json"
	"errors"
	"mime/multipart"
	"net/http"
	"os"
	"time"

	"github.com/go-chi/chi/v5"

	appmiddleware "ticketing-it/backend/internal/middleware"
	"ticketing-it/backend/internal/model"
	"ticketing-it/backend/internal/repository"
	"ticketing-it/backend/internal/service"
)

type TicketHandler struct {
	ticketService *service.TicketService
}

func NewTicketHandler(ticketService *service.TicketService) *TicketHandler {
	return &TicketHandler{ticketService: ticketService}
}

type createTicketRequest struct {
	Title       string  `json:"title"`
	Description string  `json:"description"`
	CategoryID  string  `json:"category_id"`
	Priority    string  `json:"priority,omitempty"`
	AssignedTo  *string `json:"assigned_to,omitempty"`
	// AssignedTo2 opsional — staf kedua yang ikut ditugaskan (maks 2 orang).
	AssignedTo2 *string `json:"assigned_to_2,omitempty"`
	CreatedFor  *string `json:"created_for,omitempty"`
	// Deadline dikirim sebagai string RFC3339 (format ISO datetime standar
	// yang otomatis dihasilkan oleh <input type="datetime-local"> di frontend
	// setelah dikonversi ke UTC). Opsional — kosong berarti pakai hitungan
	// otomatis dari priority seperti sebelumnya.
	Deadline *string `json:"deadline,omitempty"`
}

func (h *TicketHandler) Create(w http.ResponseWriter, r *http.Request) {
	var req createTicketRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		respondError(w, http.StatusBadRequest, "body request tidak valid")
		return
	}

	if req.Title == "" || req.Description == "" || req.CategoryID == "" {
		respondError(w, http.StatusBadRequest, "title, description, dan category_id wajib diisi")
		return
	}

	// user_id dan role diambil dari context, disisipkan oleh middleware Auth
	// setelah memvalidasi JWT — bukan dari body request.
	userID, _ := r.Context().Value(appmiddleware.ContextUserID).(string)
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)

	var customDeadline *time.Time
	if req.Deadline != nil && *req.Deadline != "" {
		parsed, err := time.Parse(time.RFC3339, *req.Deadline)
		if err != nil {
			respondError(w, http.StatusBadRequest, "format deadline tidak valid, gunakan format ISO datetime")
			return
		}
		customDeadline = &parsed
	}

	ticket, err := h.ticketService.Create(r.Context(), service.CreateTicketInput{
		Title:          req.Title,
		Description:    req.Description,
		CategoryID:     req.CategoryID,
		Priority:       model.TicketPriority(req.Priority),
		CreatedBy:      userID,
		CreatedFor:     req.CreatedFor,
		AssignedTo:     req.AssignedTo,
		RequesterRole:  role,
		CustomDeadline: customDeadline,
	})
	if err != nil {
		if errors.Is(err, service.ErrOnlyLeaderCanAssign) {
			respondError(w, http.StatusForbidden, err.Error())
			return
		}
		if errors.Is(err, service.ErrOnlyLeaderCanSetDeadline) {
			respondError(w, http.StatusForbidden, err.Error())
			return
		}
		respondError(w, http.StatusInternalServerError, "gagal membuat tiket")
		return
	}

	respondJSON(w, http.StatusCreated, ticket)
}

func (h *TicketHandler) List(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	filter := repository.TicketFilter{
		Status:     q.Get("status"),
		ReporterID: q.Get("reporter_id"),
		AssigneeID: q.Get("assignee_id"),
		AtRisk:     q.Get("at_risk") == "1",
		Overdue:    q.Get("overdue") == "1",
	}
	userID := r.Context().Value(appmiddleware.ContextUserID).(string)
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)

	tickets, err := h.ticketService.List(r.Context(), filter, userID, string(role))
	if err != nil {
		respondError(w, http.StatusInternalServerError, "gagal mengambil daftar tiket")
		return
	}
	if tickets == nil {
		tickets = []model.Ticket{}
	}

	respondJSON(w, http.StatusOK, tickets)
}

func (h *TicketHandler) AtRisk(w http.ResponseWriter, r *http.Request) {
	list, err := h.ticketService.ListAtRisk(r.Context(), 10)
	if err != nil {
		respondError(w, http.StatusInternalServerError, "gagal mengambil tiket berisiko")
		return
	}
	respondJSON(w, http.StatusOK, list)
}

func (h *TicketHandler) GetByID(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")

	ticket, err := h.ticketService.GetByID(r.Context(), id)
	if err != nil {
		if errors.Is(err, repository.ErrTicketNotFound) {
			respondError(w, http.StatusNotFound, "tiket tidak ditemukan")
			return
		}
		respondError(w, http.StatusInternalServerError, "gagal mengambil detail tiket")
		return
	}

	// Pelapor hanya boleh melihat tiketnya sendiri. 404 (bukan 403) supaya
	// keberadaan tiket orang lain tidak terungkap lewat tebakan id.
	userID, _ := r.Context().Value(appmiddleware.ContextUserID).(string)
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)
	if !canAccessTicket(role, userID, ticket) {
		respondError(w, http.StatusNotFound, "tiket tidak ditemukan")
		return
	}

	respondJSON(w, http.StatusOK, ticket)
}

func (h *TicketHandler) Claim(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	userID, _ := r.Context().Value(appmiddleware.ContextUserID).(string)
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)

	ticket, err := h.ticketService.Claim(r.Context(), id, userID, role)
	if err != nil {
		switch {
		case errors.Is(err, repository.ErrTicketNotFound):
			respondError(w, http.StatusNotFound, "tiket tidak ditemukan")
		case errors.Is(err, service.ErrOnlyStaffCanClaim):
			respondError(w, http.StatusForbidden, err.Error())
		case errors.Is(err, service.ErrNotAssignedStaff):
			respondError(w, http.StatusForbidden, err.Error())
		case errors.Is(err, service.ErrTicketNotClaimable):
			respondError(w, http.StatusConflict, err.Error())
		case errors.Is(err, service.ErrAnalysisApprovalRequired):
			respondError(w, http.StatusPreconditionFailed, err.Error())
		case errors.Is(err, repository.ErrTicketAlreadyClaimed):
			respondError(w, http.StatusConflict, err.Error())
		default:
			respondInternal(w, err, "gagal klaim tiket")
		}
		return
	}

	respondJSON(w, http.StatusOK, ticket)
}

// uploadDir adalah folder tempat gambar bukti resolve disimpan di disk lokal.
// Untuk project skala kecil/menengah ini cukup; kalau nanti perlu scale
// (multi-server) baru dipindah ke object storage (S3/MinIO/dst).
const uploadDir = "./uploads"

func (h *TicketHandler) Resolve(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	userID, _ := r.Context().Value(appmiddleware.ContextUserID).(string)

	// 20 << 20 = batas maksimal 20MB dibaca ke memori sebelum sisanya
	// ditulis ke file sementara — mencegah upload super besar membebani RAM server.
	if err := r.ParseMultipartForm(20 << 20); err != nil {
		respondError(w, http.StatusBadRequest, "gagal membaca form upload, pastikan pakai multipart/form-data")
		return
	}

	message := r.FormValue("message")
	files := r.MultipartForm.File["files"]

	// Lampiran TIDAK lagi wajib. Bukti visual tetap dianjurkan dan bisa
	// disisipkan langsung di dalam keterangan lewat editor (gambar inline
	// tersimpan sebagai URL /uploads/...), jadi tidak perlu memaksa upload
	// file terpisah — banyak kasus kecil memang tidak punya screenshot.

	if err := os.MkdirAll(uploadDir, 0755); err != nil {
		respondError(w, http.StatusInternalServerError, "gagal menyiapkan folder upload")
		return
	}

	var savedURLs []string
	for _, fileHeader := range files {
		url, err := saveUploadedFile(fileHeader)
		if err != nil {
			if errors.Is(err, ErrInvalidImage) || errors.Is(err, ErrImageTooLarge) {
				respondError(w, http.StatusBadRequest, fileHeader.Filename+": "+err.Error())
				return
			}
			respondInternal(w, err, "gagal menyimpan file")
			return
		}
		savedURLs = append(savedURLs, url)
	}

	ticket, err := h.ticketService.Resolve(r.Context(), service.ResolveInput{
		TicketID:       id,
		UserID:         userID,
		Message:        message,
		AttachmentURLs: savedURLs,
	})
	if err != nil {
		switch {
		case errors.Is(err, service.ErrNotClaimingStaff):
			respondError(w, http.StatusForbidden, err.Error())
		case errors.Is(err, service.ErrResolveNeedsAttachment):
			respondError(w, http.StatusBadRequest, err.Error())
		default:
			respondInternal(w, err, "gagal resolve tiket")
		}
		return
	}

	respondJSON(w, http.StatusOK, ticket)
}

// saveUploadedFile menyimpan satu lampiran. Isinya divalidasi (harus gambar
// sungguhan, maks 10 MB) dan nama file dibuat acak — lihat saveValidatedImage.
func saveUploadedFile(fileHeader *multipart.FileHeader) (string, error) {
	src, err := fileHeader.Open()
	if err != nil {
		return "", err
	}
	defer src.Close()

	return saveValidatedImage(src)
}

func (h *TicketHandler) Close(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	userID, _ := r.Context().Value(appmiddleware.ContextUserID).(string)
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)

	var message string
	var savedURLs []string
	ct := r.Header.Get("Content-Type")
	if strings.HasPrefix(ct, "multipart/form-data") {
		if err := r.ParseMultipartForm(20 << 20); err != nil {
			respondError(w, http.StatusBadRequest, "gagal membaca form upload, pastikan pakai multipart/form-data")
			return
		}
		message = r.FormValue("message")
		files := []*multipart.FileHeader{}
		if r.MultipartForm != nil {
			files = r.MultipartForm.File["files"]
		}
		if len(files) > 0 {
			if err := os.MkdirAll(uploadDir, 0755); err != nil {
				respondError(w, http.StatusInternalServerError, "gagal menyiapkan folder upload")
				return
			}
			for _, fileHeader := range files {
				url, err := saveUploadedFile(fileHeader)
				if err != nil {
					if errors.Is(err, ErrInvalidImage) || errors.Is(err, ErrImageTooLarge) {
						respondError(w, http.StatusBadRequest, fileHeader.Filename+": "+err.Error())
						return
					}
					respondInternal(w, err, "gagal menyimpan file")
					return
				}
				savedURLs = append(savedURLs, url)
			}
		}
	}

	ticket, err := h.ticketService.Close(r.Context(), service.CloseInput{
		TicketID:       id,
		UserID:         userID,
		Role:           role,
		Message:        message,
		AttachmentURLs: savedURLs,
	})
	if err != nil {
		switch {
		case errors.Is(err, repository.ErrTicketNotFound):
			respondError(w, http.StatusNotFound, "tiket tidak ditemukan")
		case errors.Is(err, service.ErrOnlyLeaderCanReview):
			respondError(w, http.StatusForbidden, err.Error())
		case errors.Is(err, repository.ErrTicketNotResolvable):
			respondError(w, http.StatusConflict, "tiket hanya bisa di-close dari status 'resolved'")
		default:
			respondError(w, http.StatusInternalServerError, "gagal close tiket")
		}
		return
	}

	respondJSON(w, http.StatusOK, ticket)
}

type reopenRequest struct {
	Reason string `json:"reason"`
}

func (h *TicketHandler) Reopen(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	userID, _ := r.Context().Value(appmiddleware.ContextUserID).(string)
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)

	var req reopenRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		respondError(w, http.StatusBadRequest, "body request tidak valid")
		return
	}

	ticket, err := h.ticketService.Reopen(r.Context(), service.ReopenInput{
		TicketID:      id,
		ReopenedBy:    userID,
		RequesterRole: role,
		Reason:        req.Reason,
	})
	if err != nil {
		switch {
		case errors.Is(err, repository.ErrTicketNotFound):
			respondError(w, http.StatusNotFound, "tiket tidak ditemukan")
		case errors.Is(err, service.ErrOnlyLeaderCanReview):
			respondError(w, http.StatusForbidden, err.Error())
		case errors.Is(err, service.ErrReopenNeedsReason):
			respondError(w, http.StatusBadRequest, err.Error())
		case errors.Is(err, repository.ErrTicketNotResolvable):
			respondError(w, http.StatusConflict, "tiket hanya bisa direopen dari status 'resolved'")
		default:
			respondInternal(w, err, "gagal reopen tiket")
		}
		return
	}

	respondJSON(w, http.StatusOK, ticket)
}

type reassignRequest struct {
	NewStaffID string `json:"new_staff_id"`
	Reason     string `json:"reason"`
}

func (h *TicketHandler) Reassign(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	userID, _ := r.Context().Value(appmiddleware.ContextUserID).(string)
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)

	var req reassignRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		respondError(w, http.StatusBadRequest, "body request tidak valid")
		return
	}
	if req.NewStaffID == "" {
		respondError(w, http.StatusBadRequest, "new_staff_id wajib diisi")
		return
	}

	ticket, err := h.ticketService.Reassign(r.Context(), service.ReassignInput{
		TicketID:      id,
		NewStaffID:    req.NewStaffID,
		ReassignedBy:  userID,
		RequesterRole: role,
		Reason:        req.Reason,
	})
	if err != nil {
		switch {
		case errors.Is(err, repository.ErrTicketNotFound):
			respondError(w, http.StatusNotFound, "tiket tidak ditemukan")
		case errors.Is(err, service.ErrOnlyLeaderCanReassign):
			respondError(w, http.StatusForbidden, err.Error())
		case errors.Is(err, service.ErrReassignNeedsReason):
			respondError(w, http.StatusBadRequest, err.Error())
		case errors.Is(err, service.ErrTicketNotClaimedYet):
			respondError(w, http.StatusConflict, err.Error())
		default:
			respondInternal(w, err, "gagal reassign tiket")
		}
		return
	}

	respondJSON(w, http.StatusOK, ticket)
}

type approveRequest struct {
	AssignedTo  *string `json:"assigned_to,omitempty"`
	AssignedTo2 *string `json:"assigned_to_2,omitempty"`
	Deadline   *string `json:"deadline,omitempty"`
}

func (h *TicketHandler) Approve(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	userID, _ := r.Context().Value(appmiddleware.ContextUserID).(string)
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)

	var req approveRequest
	// Body boleh kosong (approve tanpa assign staf tertentu), jadi error
	// decode di sini tidak langsung dianggap fatal kalau body memang kosong.
	_ = json.NewDecoder(r.Body).Decode(&req)

	var customDeadline *time.Time
	if req.Deadline != nil && *req.Deadline != "" {
		parsed, err := time.Parse(time.RFC3339, *req.Deadline)
		if err != nil {
			respondError(w, http.StatusBadRequest, "format deadline tidak valid")
			return
		}
		customDeadline = &parsed
	}

	ticket, err := h.ticketService.Approve(r.Context(), service.ApproveInput{
		TicketID:       id,
		ApproverID:     userID,
		Role:           role,
		AssignedTo:     req.AssignedTo,
		AssignedTo2:    req.AssignedTo2,
		CustomDeadline: customDeadline,
	})
	if err != nil {
		switch {
		case errors.Is(err, repository.ErrTicketNotFound):
			respondError(w, http.StatusNotFound, "tiket tidak ditemukan")
		case errors.Is(err, service.ErrOnlyLeaderCanApprove):
			respondError(w, http.StatusForbidden, err.Error())
		case errors.Is(err, service.ErrTicketNotPendingApproval):
			respondError(w, http.StatusConflict, err.Error())
		default:
			respondInternal(w, err, "gagal menyetujui tiket")
		}
		return
	}

	respondJSON(w, http.StatusOK, ticket)
}

type setAssigneesRequest struct {
	Assignees []string `json:"assignees"`
}

// SetAssignees menetapkan daftar staf pengerja tiket (maks 2 orang).
// Hanya leader/admin — ini aksi penugasan, bukan klaim staf.
func (h *TicketHandler) SetAssignees(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	userID, _ := r.Context().Value(appmiddleware.ContextUserID).(string)
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)

	var req setAssigneesRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		respondError(w, http.StatusBadRequest, "body request tidak valid")
		return
	}

	ticket, err := h.ticketService.SetAssignees(r.Context(), id, userID, role, req.Assignees)
	if err != nil {
		switch {
		case errors.Is(err, repository.ErrTicketNotFound):
			respondError(w, http.StatusNotFound, "tiket tidak ditemukan")
		case errors.Is(err, service.ErrOnlyLeaderCanAssign):
			respondError(w, http.StatusForbidden, err.Error())
		case errors.Is(err, service.ErrTooManyAssignees),
			errors.Is(err, service.ErrAssigneeMustBeStaff),
			errors.Is(err, service.ErrTicketClosedCannotAssign):
			respondError(w, http.StatusBadRequest, err.Error())
		default:
			respondInternal(w, err, "gagal menyimpan penugasan tiket")
		}
		return
	}
	respondJSON(w, http.StatusOK, ticket)
}

type rejectRequest struct {
	Reason string `json:"reason"`
}

func (h *TicketHandler) Reject(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	userID, _ := r.Context().Value(appmiddleware.ContextUserID).(string)
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)

	var req rejectRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		respondError(w, http.StatusBadRequest, "body request tidak valid")
		return
	}

	ticket, err := h.ticketService.Reject(r.Context(), service.RejectInput{
		TicketID:   id,
		ApproverID: userID,
		Role:       role,
		Reason:     req.Reason,
	})
	if err != nil {
		switch {
		case errors.Is(err, repository.ErrTicketNotFound):
			respondError(w, http.StatusNotFound, "tiket tidak ditemukan")
		case errors.Is(err, service.ErrOnlyLeaderCanApprove):
			respondError(w, http.StatusForbidden, err.Error())
		case errors.Is(err, service.ErrRejectNeedsReason):
			respondError(w, http.StatusBadRequest, err.Error())
		case errors.Is(err, service.ErrTicketNotPendingApproval):
			respondError(w, http.StatusConflict, err.Error())
		default:
			respondInternal(w, err, "gagal menolak tiket")
		}
		return
	}

	respondJSON(w, http.StatusOK, ticket)
}

type updateDeadlineRequest struct {
	Deadline string `json:"deadline"`
}

func (h *TicketHandler) UpdateDeadline(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	userID, _ := r.Context().Value(appmiddleware.ContextUserID).(string)
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)

	var req updateDeadlineRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		respondError(w, http.StatusBadRequest, "body request tidak valid")
		return
	}

	deadline, err := time.Parse(time.RFC3339, req.Deadline)
	if err != nil {
		respondError(w, http.StatusBadRequest, "format deadline tidak valid, gunakan format ISO datetime")
		return
	}

	ticket, err := h.ticketService.UpdateDeadline(r.Context(), id, userID, role, deadline)
	if err != nil {
		switch {
		case errors.Is(err, repository.ErrTicketNotFound):
			respondError(w, http.StatusNotFound, "tiket tidak ditemukan")
		case errors.Is(err, service.ErrOnlyLeaderCanSetDeadline):
			respondError(w, http.StatusForbidden, err.Error())
		case errors.Is(err, service.ErrCannotEditClosedTicket):
			respondError(w, http.StatusConflict, err.Error())
		default:
			respondError(w, http.StatusInternalServerError, "gagal mengubah deadline")
		}
		return
	}

	respondJSON(w, http.StatusOK, ticket)
}

type updateDetailsRequest struct {
	Title       string `json:"title"`
	Description string `json:"description"`
	CategoryID  string `json:"category_id"`
	Priority    string `json:"priority"`
}

func (h *TicketHandler) UpdateDetails(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	userID, _ := r.Context().Value(appmiddleware.ContextUserID).(string)
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)

	var req updateDetailsRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		respondError(w, http.StatusBadRequest, "body request tidak valid")
		return
	}
	if req.Title == "" || req.Description == "" || req.CategoryID == "" {
		respondError(w, http.StatusBadRequest, "title, description, dan category_id wajib diisi")
		return
	}

	ticket, err := h.ticketService.UpdateDetails(r.Context(), service.UpdateTicketDetailsInput{
		TicketID:    id,
		UserID:      userID,
		Role:        role,
		Title:       req.Title,
		Description: req.Description,
		CategoryID:  req.CategoryID,
		Priority:    model.TicketPriority(req.Priority),
	})
	if err != nil {
		switch {
		case errors.Is(err, repository.ErrTicketNotFound):
			respondError(w, http.StatusNotFound, "tiket tidak ditemukan")
		case errors.Is(err, service.ErrOnlyLeaderCanAssign):
			respondError(w, http.StatusForbidden, "hanya leader/admin yang boleh mengedit tiket")
		case errors.Is(err, service.ErrCannotEditClosedTicketDetails):
			respondError(w, http.StatusConflict, err.Error())
		default:
			respondError(w, http.StatusInternalServerError, "gagal mengedit tiket")
		}
		return
	}

	respondJSON(w, http.StatusOK, ticket)
}

// UpdateAnalysis — PATCH /tickets/{id}/analysis
// Simpan analisa/catatan staf IT + opsional override gate persetujuan.
func (h *TicketHandler) UpdateAnalysis(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	userID, _ := r.Context().Value(appmiddleware.ContextUserID).(string)
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)

	var req struct {
		AnalysisNotes           string `json:"analysis_notes"`
		AnalysisApprovalRequired *bool  `json:"analysis_approval_required"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		respondError(w, http.StatusBadRequest, "body request tidak valid")
		return
	}

	ticket, err := h.ticketService.UpdateAnalysis(r.Context(), id, req.AnalysisNotes, req.AnalysisApprovalRequired, userID, role)
	if err != nil {
		switch {
		case errors.Is(err, repository.ErrTicketNotFound):
			respondError(w, http.StatusNotFound, "tiket tidak ditemukan")
		case errors.Is(err, service.ErrOnlyLeaderCanAssign):
			respondError(w, http.StatusForbidden, "role ini tidak boleh mengisi analisa tiket")
		default:
			respondInternal(w, err, "gagal menyimpan analisa")
		}
		return
	}
	respondJSON(w, http.StatusOK, ticket)
}

// SoftDelete — hanya admin. Tiket tidak dihapus dari DB, hanya ditandai deleted.
func (h *TicketHandler) SoftDelete(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	adminID, _ := r.Context().Value(appmiddleware.ContextUserID).(string)

	var req struct {
		Reason string `json:"reason"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)

	if err := h.ticketService.SoftDelete(r.Context(), id, adminID, req.Reason); err != nil {
		switch {
		case errors.Is(err, repository.ErrTicketNotFound):
			respondError(w, http.StatusNotFound, "tiket tidak ditemukan")
		default:
			respondError(w, http.StatusInternalServerError, err.Error())
		}
		return
	}
	respondJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// ListDeleted — log tiket yang sudah dihapus (soft delete), hanya admin.
func (h *TicketHandler) ListDeleted(w http.ResponseWriter, r *http.Request) {
	tickets, err := h.ticketService.ListDeleted(r.Context())
	if err != nil {
		respondError(w, http.StatusInternalServerError, "gagal mengambil log tiket dihapus")
		return
	}
	if tickets == nil {
		tickets = []model.Ticket{}
	}
	respondJSON(w, http.StatusOK, tickets)
}
