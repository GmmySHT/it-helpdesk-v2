package model

import "time"

type Room struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Location    string    `json:"location,omitempty"`
	Description string    `json:"description,omitempty"`
	Capacity    *int      `json:"capacity,omitempty"`
	IsActive    bool      `json:"is_active"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`

	// Computed untuk tampilan ketersediaan.
	IsOccupied       bool         `json:"is_occupied"`
	CurrentBooking   *RoomBooking `json:"current_booking,omitempty"`
	UpcomingBookings []RoomBooking `json:"upcoming_bookings,omitempty"`
}

type RoomBooking struct {
	ID          string    `json:"id"`
	RoomID      string    `json:"room_id"`
	RoomName    string    `json:"room_name,omitempty"`
	RoomLocation string   `json:"room_location,omitempty"`
	UserID      string    `json:"user_id"`
	UserName    string    `json:"user_name,omitempty"`
	Title       string    `json:"title"`
	Description string    `json:"description,omitempty"`
	StartTime   time.Time `json:"start_time"`
	EndTime     time.Time `json:"end_time"`
	Status      string    `json:"status"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}
