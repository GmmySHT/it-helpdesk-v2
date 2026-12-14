package handler

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	appmiddleware "ticketing-it/backend/internal/middleware"
	"ticketing-it/backend/internal/model"
	"ticketing-it/backend/internal/repository"
)

type CategoryHandler struct {
	categoryRepo *repository.CategoryRepository
}

func NewCategoryHandler(categoryRepo *repository.CategoryRepository) *CategoryHandler {
	return &CategoryHandler{categoryRepo: categoryRepo}
}

// UpdateApprovalGate hanya untuk admin/leader. Mengubah default gate
// kategori; tiket individual masih bisa dioverride dari halaman tiket.
func (h *CategoryHandler) UpdateApprovalGate(w http.ResponseWriter, r *http.Request) {
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)
	if role != model.RoleAdmin && role != model.RoleLeader {
		respondError(w, http.StatusForbidden, "tidak diizinkan mengubah pengaturan kategori")
		return
	}
	var input struct {
		Required bool `json:"required"`
	}
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		respondError(w, http.StatusBadRequest, "body tidak valid")
		return
	}
	cat, err := h.categoryRepo.UpdateApprovalGate(r.Context(), chi.URLParam(r, "id"), input.Required)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			respondError(w, http.StatusNotFound, "kategori tidak ditemukan")
			return
		}
		respondInternal(w, err, "gagal menyimpan pengaturan kategori")
		return
	}
	respondJSON(w, http.StatusOK, cat)
}

func (h *CategoryHandler) List(w http.ResponseWriter, r *http.Request) {
	categories, err := h.categoryRepo.List(r.Context())
	if err != nil {
		respondError(w, http.StatusInternalServerError, "gagal mengambil daftar kategori")
		return
	}
	respondJSON(w, http.StatusOK, categories)
}

// Create menambah kategori baru. Admin/leader saja.
func (h *CategoryHandler) Create(w http.ResponseWriter, r *http.Request) {
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)
	if role != model.RoleAdmin && role != model.RoleLeader {
		respondError(w, http.StatusForbidden, "hanya leader/admin yang bisa membuat kategori")
		return
	}
	var input struct {
		Name        string `json:"name"`
		Description string `json:"description"`
		Code        string `json:"code"`
	}
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		respondError(w, http.StatusBadRequest, "body tidak valid")
		return
	}
	if input.Name == "" {
		respondError(w, http.StatusBadRequest, "nama kategori wajib diisi")
		return
	}
	cat, err := h.categoryRepo.Create(r.Context(), input.Name, input.Description, input.Code)
	if err != nil {
		respondInternal(w, err, "gagal membuat kategori")
		return
	}
	respondJSON(w, http.StatusCreated, cat)
}

// Update mengubah nama dan deskripsi kategori. Admin/leader saja.
func (h *CategoryHandler) Update(w http.ResponseWriter, r *http.Request) {
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)
	if role != model.RoleAdmin && role != model.RoleLeader {
		respondError(w, http.StatusForbidden, "hanya leader/admin yang bisa mengubah kategori")
		return
	}
	id := chi.URLParam(r, "id")
	var input struct {
		Name        string `json:"name"`
		Description string `json:"description"`
	}
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		respondError(w, http.StatusBadRequest, "body tidak valid")
		return
	}
	if input.Name == "" {
		respondError(w, http.StatusBadRequest, "nama kategori wajib diisi")
		return
	}
	cat, err := h.categoryRepo.Update(r.Context(), id, input.Name, input.Description)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			respondError(w, http.StatusNotFound, "kategori tidak ditemukan")
			return
		}
		respondInternal(w, err, "gagal mengubah kategori")
		return
	}
	respondJSON(w, http.StatusOK, cat)
}

// Delete menghapus kategori jika tidak ada tiket. Admin/leader saja.
func (h *CategoryHandler) Delete(w http.ResponseWriter, r *http.Request) {
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)
	if role != model.RoleAdmin && role != model.RoleLeader {
		respondError(w, http.StatusForbidden, "hanya leader/admin yang bisa menghapus kategori")
		return
	}
	id := chi.URLParam(r, "id")
	err := h.categoryRepo.Delete(r.Context(), id)
	if err != nil {
		if errors.Is(err, repository.ErrCategoryInUse) {
			respondError(w, http.StatusConflict, "kategori masih dipakai tiket")
			return
		}
		respondInternal(w, err, "gagal menghapus kategori")
		return
	}
	respondJSON(w, http.StatusOK, map[string]string{"message": "kategori berhasil dihapus"})
}
