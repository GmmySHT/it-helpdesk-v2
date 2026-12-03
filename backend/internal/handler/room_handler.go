package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"

	appmiddleware "ticketing-it/backend/internal/middleware"
	"ticketing-it/backend/internal/model"
	"ticketing-it/backend/internal/repository"
)

type RoomHandler struct {
	repo *repository.RoomRepository
}

func NewRoomHandler(repo *repository.RoomRepository) *RoomHandler { return &RoomHandler{repo: repo} }

func (h *RoomHandler) ListRooms(w http.ResponseWriter, r *http.Request) {
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)
	includeInactive := r.URL.Query().Get("include_inactive") == "1" && (role == model.RoleAdmin || role == model.RoleLeader)
	rooms, err := h.repo.ListRooms(r.Context(), includeInactive)
	if err != nil { respondInternal(w, err, "gagal mengambil data ruangan"); return }

	now := time.Now()
	from := now.Add(-1 * time.Minute)
	to := now.Add(14 * 24 * time.Hour)
	bookings, err := h.repo.ListBookings(r.Context(), "", &from, &to)
	if err != nil { respondInternal(w, err, "gagal mengambil jadwal ruangan"); return }
	byRoom := map[string][]model.RoomBooking{}
	for _, b := range bookings {
		byRoom[b.RoomID] = append(byRoom[b.RoomID], b)
	}
	for i := range rooms {
		bs := byRoom[rooms[i].ID]
		var upcoming []model.RoomBooking
		upcoming = []model.RoomBooking{}
		for j := range bs {
			b := bs[j]
			if b.StartTime.Before(now) && b.EndTime.After(now) {
				bc := b
				rooms[i].IsOccupied = true
				rooms[i].CurrentBooking = &bc
			}
			if b.EndTime.After(now) {
				upcoming = append(upcoming, b)
			}
		}
		if len(upcoming) > 5 { upcoming = upcoming[:5] }
		rooms[i].UpcomingBookings = upcoming
	}
	respondJSON(w, http.StatusOK, rooms)
}

func (h *RoomHandler) CreateRoom(w http.ResponseWriter, r *http.Request) {
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)
	if role != model.RoleAdmin && role != model.RoleLeader {
		respondError(w, http.StatusForbidden, "hanya admin/leader yang boleh mengelola ruangan")
		return
	}
	var in struct {
		Name        string `json:"name"`
		Location    string `json:"location"`
		Description string `json:"description"`
		Capacity    *int   `json:"capacity"`
		IsActive    *bool  `json:"is_active"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil { respondError(w, http.StatusBadRequest, "body tidak valid"); return }
	if in.Name == "" { respondError(w, http.StatusBadRequest, "nama ruangan wajib diisi"); return }
	active := true
	if in.IsActive != nil { active = *in.IsActive }
	rm := &model.Room{Name: in.Name, Location: in.Location, Description: in.Description, Capacity: in.Capacity, IsActive: active}
	if err := h.repo.CreateRoom(r.Context(), rm); err != nil { respondInternal(w, err, "gagal membuat ruangan"); return }
	respondJSON(w, http.StatusCreated, rm)
}

func (h *RoomHandler) UpdateRoom(w http.ResponseWriter, r *http.Request) {
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)
	if role != model.RoleAdmin && role != model.RoleLeader {
		respondError(w, http.StatusForbidden, "hanya admin/leader yang boleh mengelola ruangan")
		return
	}
	id := chi.URLParam(r, "id")
	existing, err := h.repo.FindRoomByID(r.Context(), id)
	if err != nil {
		if errors.Is(err, repository.ErrRoomNotFound) { respondError(w, http.StatusNotFound, err.Error()); return }
		respondInternal(w, err, "gagal mengambil ruangan"); return
	}
	var in struct {
		Name        *string `json:"name"`
		Location    *string `json:"location"`
		Description *string `json:"description"`
		Capacity    *int    `json:"capacity"`
		IsActive    *bool   `json:"is_active"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil { respondError(w, http.StatusBadRequest, "body tidak valid"); return }
	if in.Name != nil { existing.Name = *in.Name }
	if in.Location != nil { existing.Location = *in.Location }
	if in.Description != nil { existing.Description = *in.Description }
	if in.Capacity != nil { existing.Capacity = in.Capacity }
	if in.IsActive != nil { existing.IsActive = *in.IsActive }
	if existing.Name == "" { respondError(w, http.StatusBadRequest, "nama ruangan wajib diisi"); return }
	if err := h.repo.UpdateRoom(r.Context(), existing); err != nil {
		if errors.Is(err, repository.ErrRoomNotFound) { respondError(w, http.StatusNotFound, err.Error()); return }
		respondInternal(w, err, "gagal memperbarui ruangan"); return
	}
	respondJSON(w, http.StatusOK, existing)
}

func (h *RoomHandler) DeleteRoom(w http.ResponseWriter, r *http.Request) {
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)
	if role != model.RoleAdmin && role != model.RoleLeader {
		respondError(w, http.StatusForbidden, "hanya admin/leader yang boleh mengelola ruangan")
		return
	}
	id := chi.URLParam(r, "id")
	if err := h.repo.DeleteRoom(r.Context(), id); err != nil {
		if errors.Is(err, repository.ErrRoomNotFound) { respondError(w, http.StatusNotFound, err.Error()); return }
		respondInternal(w, err, "gagal menghapus ruangan"); return
	}
	respondJSON(w, http.StatusOK, map[string]string{"message": "ruangan dihapus"})
}

func (h *RoomHandler) ListBookings(w http.ResponseWriter, r *http.Request) {
	roomID := r.URL.Query().Get("room_id")
	var fromPtr, toPtr *time.Time
	if v := r.URL.Query().Get("from"); v != "" {
		t, err := time.Parse(time.RFC3339, v)
		if err != nil { respondError(w, http.StatusBadRequest, "from harus RFC3339"); return }
		fromPtr = &t
	}
	if v := r.URL.Query().Get("to"); v != "" {
		t, err := time.Parse(time.RFC3339, v)
		if err != nil { respondError(w, http.StatusBadRequest, "to harus RFC3339"); return }
		toPtr = &t
	}
	if fromPtr == nil && toPtr == nil {
		now := time.Now().Add(-24 * time.Hour)
		fromPtr = &now
	}
	items, err := h.repo.ListBookings(r.Context(), roomID, fromPtr, toPtr)
	if err != nil { respondInternal(w, err, "gagal mengambil booking"); return }
	respondJSON(w, http.StatusOK, items)
}

func (h *RoomHandler) CreateBooking(w http.ResponseWriter, r *http.Request) {
	userID, _ := r.Context().Value(appmiddleware.ContextUserID).(string)
	var in struct {
		RoomID      string `json:"room_id"`
		Title       string `json:"title"`
		Description string `json:"description"`
		StartTime   string `json:"start_time"`
		EndTime     string `json:"end_time"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil { respondError(w, http.StatusBadRequest, "body tidak valid"); return }
	if in.RoomID == "" || in.Title == "" || in.StartTime == "" || in.EndTime == "" {
		respondError(w, http.StatusBadRequest, "room_id, title, start_time, end_time wajib diisi"); return
	}
	start, err := time.Parse(time.RFC3339, in.StartTime)
	if err != nil { respondError(w, http.StatusBadRequest, "start_time harus RFC3339"); return }
	end, err := time.Parse(time.RFC3339, in.EndTime)
	if err != nil { respondError(w, http.StatusBadRequest, "end_time harus RFC3339"); return }
	if !end.After(start) { respondError(w, http.StatusBadRequest, "end_time harus setelah start_time"); return }
	room, err := h.repo.FindRoomByID(r.Context(), in.RoomID)
	if err != nil {
		if errors.Is(err, repository.ErrRoomNotFound) { respondError(w, http.StatusNotFound, "ruangan tidak ditemukan"); return }
		respondInternal(w, err, "gagal cek ruangan"); return
	}
	if !room.IsActive { respondError(w, http.StatusBadRequest, "ruangan tidak aktif"); return }
	conflict, err := h.repo.HasConflict(r.Context(), in.RoomID, start, end, "")
	if err != nil { respondInternal(w, err, "gagal cek jadwal"); return }
	if conflict { respondError(w, http.StatusConflict, repository.ErrRoomBookingConflict.Error()); return }
	b := &model.RoomBooking{RoomID: in.RoomID, UserID: userID, Title: in.Title, Description: in.Description, StartTime: start, EndTime: end}
	if err := h.repo.CreateBooking(r.Context(), b); err != nil { respondInternal(w, err, "gagal membuat booking"); return }
	created, err := h.repo.FindBookingByID(r.Context(), b.ID)
	if err != nil { respondJSON(w, http.StatusCreated, b); return }
	respondJSON(w, http.StatusCreated, created)
}

func (h *RoomHandler) CancelBooking(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	userID, _ := r.Context().Value(appmiddleware.ContextUserID).(string)
	role, _ := r.Context().Value(appmiddleware.ContextRole).(model.UserRole)
	b, err := h.repo.FindBookingByID(r.Context(), id)
	if err != nil {
		if errors.Is(err, repository.ErrRoomBookingNotFound) { respondError(w, http.StatusNotFound, err.Error()); return }
		respondInternal(w, err, "gagal mengambil booking"); return
	}
	if b.UserID != userID && role != model.RoleAdmin && role != model.RoleLeader {
		respondError(w, http.StatusForbidden, "hanya pemilik booking atau admin/leader yang boleh membatalkan")
		return
	}
	if err := h.repo.CancelBooking(r.Context(), id); err != nil {
		if errors.Is(err, repository.ErrRoomBookingNotFound) { respondError(w, http.StatusNotFound, err.Error()); return }
		respondInternal(w, err, "gagal membatalkan booking"); return
	}
	respondJSON(w, http.StatusOK, map[string]string{"message": "booking dibatalkan"})
}
