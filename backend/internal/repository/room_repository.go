package repository

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"ticketing-it/backend/internal/model"
)

var ErrRoomNotFound = errors.New("ruangan tidak ditemukan")
var ErrRoomBookingNotFound = errors.New("booking ruangan tidak ditemukan")
var ErrRoomBookingConflict = errors.New("ruangan sudah dibooking pada waktu tersebut")
var ErrRoomBookingForbidden = errors.New("tidak berhak mengubah booking ini")

type RoomRepository struct {
	db *pgxpool.Pool
}

func NewRoomRepository(db *pgxpool.Pool) *RoomRepository { return &RoomRepository{db: db} }

func (r *RoomRepository) ListRooms(ctx context.Context, includeInactive bool) ([]model.Room, error) {
	q := `SELECT id, name, COALESCE(location,''), COALESCE(description,''), capacity, is_active, created_at, updated_at
	      FROM rooms`
	if !includeInactive {
		q += " WHERE is_active = TRUE"
	}
	q += " ORDER BY name ASC"
	rows, err := r.db.Query(ctx, q)
	if err != nil { return nil, err }
	defer rows.Close()
	out := []model.Room{}
	for rows.Next() {
		var rm model.Room
		if err := rows.Scan(&rm.ID, &rm.Name, &rm.Location, &rm.Description, &rm.Capacity, &rm.IsActive, &rm.CreatedAt, &rm.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, rm)
	}
	return out, rows.Err()
}

func (r *RoomRepository) FindRoomByID(ctx context.Context, id string) (*model.Room, error) {
	var rm model.Room
	err := r.db.QueryRow(ctx, `SELECT id, name, COALESCE(location,''), COALESCE(description,''), capacity, is_active, created_at, updated_at
		FROM rooms WHERE id=$1`, id).
		Scan(&rm.ID, &rm.Name, &rm.Location, &rm.Description, &rm.Capacity, &rm.IsActive, &rm.CreatedAt, &rm.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) { return nil, ErrRoomNotFound }
	if err != nil { return nil, err }
	return &rm, nil
}

func (r *RoomRepository) CreateRoom(ctx context.Context, rm *model.Room) error {
	return r.db.QueryRow(ctx, `INSERT INTO rooms (name, location, description, capacity, is_active)
		VALUES ($1,$2,$3,$4,$5) RETURNING id, created_at, updated_at`,
		strings.TrimSpace(rm.Name), nullIfEmpty(rm.Location), nullIfEmpty(rm.Description), rm.Capacity, rm.IsActive,
	).Scan(&rm.ID, &rm.CreatedAt, &rm.UpdatedAt)
}

func (r *RoomRepository) UpdateRoom(ctx context.Context, rm *model.Room) error {
	tag, err := r.db.Exec(ctx, `UPDATE rooms SET name=$2, location=$3, description=$4, capacity=$5, is_active=$6, updated_at=NOW()
		WHERE id=$1`,
		rm.ID, strings.TrimSpace(rm.Name), nullIfEmpty(rm.Location), nullIfEmpty(rm.Description), rm.Capacity, rm.IsActive)
	if err != nil { return err }
	if tag.RowsAffected() == 0 { return ErrRoomNotFound }
	return nil
}

func (r *RoomRepository) DeleteRoom(ctx context.Context, id string) error {
	tag, err := r.db.Exec(ctx, `DELETE FROM rooms WHERE id=$1`, id)
	if err != nil { return err }
	if tag.RowsAffected() == 0 { return ErrRoomNotFound }
	return nil
}

func (r *RoomRepository) ListBookings(ctx context.Context, roomID string, from, to *time.Time) ([]model.RoomBooking, error) {
	q := `SELECT b.id, b.room_id, rm.name, COALESCE(rm.location,''), b.user_id, u.name, b.title, COALESCE(b.description,''), b.start_time, b.end_time, b.status, b.created_at, b.updated_at
	      FROM room_bookings b
	      JOIN rooms rm ON rm.id=b.room_id
	      JOIN users u ON u.id=b.user_id
	      WHERE b.status='active'`
	args := []any{}
	if roomID != "" {
		args = append(args, roomID)
		q += " AND b.room_id=$" + numStr(len(args))
	}
	if from != nil {
		args = append(args, *from)
		q += " AND b.end_time > $" + numStr(len(args))
	}
	if to != nil {
		args = append(args, *to)
		q += " AND b.start_time < $" + numStr(len(args))
	}
	q += " ORDER BY b.start_time ASC"
	rows, err := r.db.Query(ctx, q, args...)
	if err != nil { return nil, err }
	defer rows.Close()
	out := []model.RoomBooking{}
	for rows.Next() {
		var b model.RoomBooking
		if err := rows.Scan(&b.ID,&b.RoomID,&b.RoomName,&b.RoomLocation,&b.UserID,&b.UserName,&b.Title,&b.Description,&b.StartTime,&b.EndTime,&b.Status,&b.CreatedAt,&b.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

func (r *RoomRepository) HasConflict(ctx context.Context, roomID string, start, end time.Time, excludeID string) (bool, error) {
	q := `SELECT EXISTS(
		SELECT 1 FROM room_bookings
		WHERE room_id=$1 AND status='active'
		  AND start_time < $3 AND end_time > $2`
	args := []any{roomID, start, end}
	if excludeID != "" {
		args = append(args, excludeID)
		q += " AND id <> $4"
	}
	q += ")"
	var exists bool
	err := r.db.QueryRow(ctx, q, args...).Scan(&exists)
	return exists, err
}

func (r *RoomRepository) CreateBooking(ctx context.Context, b *model.RoomBooking) error {
	return r.db.QueryRow(ctx, `INSERT INTO room_bookings (room_id, user_id, title, description, start_time, end_time, status)
		VALUES ($1,$2,$3,$4,$5,$6,'active') RETURNING id, created_at, updated_at`,
		b.RoomID, b.UserID, strings.TrimSpace(b.Title), nullIfEmpty(b.Description), b.StartTime, b.EndTime,
	).Scan(&b.ID, &b.CreatedAt, &b.UpdatedAt)
}

func (r *RoomRepository) FindBookingByID(ctx context.Context, id string) (*model.RoomBooking, error) {
	var b model.RoomBooking
	err := r.db.QueryRow(ctx, `SELECT b.id, b.room_id, rm.name, COALESCE(rm.location,''), b.user_id, u.name, b.title, COALESCE(b.description,''), b.start_time, b.end_time, b.status, b.created_at, b.updated_at
		FROM room_bookings b JOIN rooms rm ON rm.id=b.room_id JOIN users u ON u.id=b.user_id WHERE b.id=$1`, id).
		Scan(&b.ID,&b.RoomID,&b.RoomName,&b.RoomLocation,&b.UserID,&b.UserName,&b.Title,&b.Description,&b.StartTime,&b.EndTime,&b.Status,&b.CreatedAt,&b.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) { return nil, ErrRoomBookingNotFound }
	if err != nil { return nil, err }
	return &b, nil
}

func (r *RoomRepository) CancelBooking(ctx context.Context, id string) error {
	tag, err := r.db.Exec(ctx, `UPDATE room_bookings SET status='cancelled', updated_at=NOW() WHERE id=$1 AND status='active'`, id)
	if err != nil { return err }
	if tag.RowsAffected() == 0 { return ErrRoomBookingNotFound }
	return nil
}

func nullIfEmpty(s string) *string {
	s = strings.TrimSpace(s)
	if s == "" { return nil }
	return &s
}

func numStr(i int) string {
	// small ints only
	if i == 1 { return "1" }
	if i == 2 { return "2" }
	if i == 3 { return "3" }
	if i == 4 { return "4" }
	if i == 5 { return "5" }
	return "6"
}
