package model

import "time"

type TicketStatus string

// TicketType memisahkan tiket regular dari project. Project TIDAK pernah
// masuk status resolved/closed dan tidak dihitung di KPI/SLA.
type TicketType string

const (
	TicketTypeRegular TicketType = "regular"
	TicketTypeProject TicketType = "project"
)

const (
	StatusPendingApproval TicketStatus = "pending_approval"
	StatusUnassigned      TicketStatus = "unassigned"
	StatusAssigned        TicketStatus = "assigned"
	StatusClaimed         TicketStatus = "claimed"
	StatusResolved        TicketStatus = "resolved"
	StatusClosed          TicketStatus = "closed"
)

type TicketPriority string

const (
	PriorityLow    TicketPriority = "low"
	PriorityMedium TicketPriority = "medium"
	PriorityHigh   TicketPriority = "high"
	PriorityUrgent TicketPriority = "urgent"
)

type ClaimType string

const (
	ClaimTypeAssigned     ClaimType = "assigned"
	ClaimTypeSelfClaimed  ClaimType = "self_claimed"
)

// Ticket merepresentasikan baris pada tabel tickets.
// Field bertipe pointer (*string, *time.Time) menandakan kolom yang boleh NULL
// di database — misalnya AssignedTo baru terisi kalau leader meng-assign tiket.
// TicketAssignee satu baris pada tabel ticket_assignees — siapa yang
// ditugaskan mengerjakan tiket, oleh siapa, dan kapan.
type TicketAssignee struct {
	UserID     string    `json:"user_id"`
	Name       string    `json:"name"`
	AssignedBy *string   `json:"assigned_by,omitempty"`
	AssignedAt time.Time `json:"assigned_at"`
}

type Ticket struct {
	ID          string         `json:"id"`
	TicketCode  string         `json:"ticket_code"` // mis. SIMRS-00019
	Title       string         `json:"title"`
	Description string         `json:"description"`
	CategoryID  string         `json:"category_id"`
	Priority    TicketPriority `json:"priority"`
	Status      TicketStatus   `json:"status"`

	CreatedBy     string `json:"created_by"`
	CreatedByName string `json:"created_by_name,omitempty"`

	UpdatedBy     *string    `json:"updated_by,omitempty"`
	UpdatedByName *string    `json:"updated_by_name,omitempty"`
	UpdatedAt     *time.Time `json:"updated_at,omitempty"`

	// Analisa/catatan staf IT + gate persetujuan sebelum klaim.
	AnalysisNotes           string  `json:"analysis_notes"`
	AnalysisBy              *string `json:"analysis_by,omitempty"`
	AnalysisByName          *string `json:"analysis_by_name,omitempty"`
	AnalysisApprovalRequired *bool  `json:"analysis_approval_required,omitempty"`

	CreatedFor     *string `json:"created_for,omitempty"`
	CreatedForName *string `json:"created_for_name,omitempty"`

	AssignedTo     *string    `json:"assigned_to,omitempty"`
	AssignedToName *string    `json:"assigned_to_name,omitempty"`
	AssignedBy     *string    `json:"assigned_by,omitempty"`
	AssignedAt     *time.Time `json:"assigned_at,omitempty"`

	ClaimedBy     *string    `json:"claimed_by,omitempty"`
	ClaimedByName *string    `json:"claimed_by_name,omitempty"`
	ClaimedAt     *time.Time `json:"claimed_at,omitempty"`
	ClaimType     *ClaimType `json:"claim_type,omitempty"`

	SLADeadline    *time.Time `json:"sla_deadline,omitempty"`
	LastResolvedAt *time.Time `json:"last_resolved_at,omitempty"`
	ReopenCount    int        `json:"reopen_count"`

	// Project — tiket tipe project dikerjakan banyak orang dengan satu PIC.
	// Field ini NULL untuk tiket regular (default), sehingga perilaku lama
	// tidak berubah. Status project memakai enum terpisah, bukan ticket_status.
	TicketType    TicketType `json:"ticket_type"`
	ProjectStatus *string    `json:"project_status,omitempty"`
	StartDate     *time.Time `json:"start_date,omitempty"`
	TargetDate    *time.Time `json:"target_date,omitempty"`

	SLAReminderSentAt   *time.Time `json:"sla_reminder_sent_at,omitempty"`
	SLAOverdueNotifiedAt *time.Time `json:"sla_overdue_notified_at,omitempty"`

	ClosedBy     *string    `json:"closed_by,omitempty"`
	ClosedByName *string    `json:"closed_by_name,omitempty"`
	ClosedAt     *time.Time `json:"closed_at,omitempty"`

	// Soft delete — hanya admin yang boleh menghapus tiket
	DeletedAt     *time.Time `json:"deleted_at,omitempty"`
	DeletedBy     *string    `json:"deleted_by,omitempty"`
	DeletedByName *string    `json:"deleted_by_name,omitempty"`
	DeletedReason *string    `json:"deleted_reason,omitempty"`

	CreatedAt time.Time `json:"created_at"`

	// Assignees adalah daftar staf yang ditugaskan. Maksimal 2 orang; kolom
	// assigned_to tetap menyimpan penugasan utama agar alur lama (filter,
	// claim, notifikasi) tidak berubah.
	Assignees []TicketAssignee `json:"assignees,omitempty"`

	// HasSignoff menandai tiket sudah punya scan BAST bertanda tangan.
	// Dihitung di query (EXISTS) supaya daftar tiket bisa menampilkan badge
	// bukti tanpa harus mengambil semua dokumen.
	HasSignoff bool `json:"has_signoff"`
}
