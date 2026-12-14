package repository

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"ticketing-it/backend/internal/model"
)

var ErrTicketNotFound = errors.New("tiket tidak ditemukan")
var ErrTicketAlreadyClaimed = errors.New("tiket sudah diklaim staf lain atau tidak dalam status yang bisa diklaim")
var ErrTicketNotResolvable = errors.New("tiket tidak dalam status 'claimed' atau kamu bukan staf yang mengklaim tiket ini")

type TicketRepository struct {
	db *pgxpool.Pool
}

func NewTicketRepository(db *pgxpool.Pool) *TicketRepository {
	return &TicketRepository{db: db}
}

// Create menyimpan tiket baru. Status dan assigned_* sudah ditentukan
// oleh service SEBELUM sampai di sini (repository tidak berisi logika bisnis,
// hanya mengeksekusi query).
//
// Kode tiket (SIMRS-00019) dibuat di dalam transaksi yang sama dengan INSERT:
// penomoran memakai UPDATE ... RETURNING pada ticket_code_counters, yang
// bersifat atomik, jadi dua tiket yang dibuat bersamaan tidak akan pernah
// mendapat nomor yang sama.
func (r *TicketRepository) Create(ctx context.Context, t *model.Ticket) error {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	var prefix string
	// Prefix diambil dari kategori. Kalau kategori tidak ditemukan, INSERT
	// di bawah akan gagal pada foreign key dan transaksi di-rollback.
	err = tx.QueryRow(ctx, `SELECT code FROM categories WHERE id = $1`, t.CategoryID).Scan(&prefix)
	if err != nil {
		return err
	}

	var lastNumber int
	err = tx.QueryRow(ctx, `
		INSERT INTO ticket_code_counters (prefix, last_number)
		VALUES ($1, 1)
		ON CONFLICT (prefix) DO UPDATE
			SET last_number = ticket_code_counters.last_number + 1
		RETURNING last_number
	`, prefix).Scan(&lastNumber)
	if err != nil {
		return err
	}

	t.TicketCode = fmt.Sprintf("%s-%05d", prefix, lastNumber)

	query := `
		INSERT INTO tickets (
			ticket_code, title, description, category_id, priority, status,
			created_by, created_for, assigned_to, assigned_by, assigned_at, sla_deadline,
			ticket_type, project_status, start_date, target_date
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
		RETURNING id, reopen_count, created_at
	`
	err = tx.QueryRow(ctx, query,
		t.TicketCode, t.Title, t.Description, t.CategoryID, t.Priority, t.Status,
		t.CreatedBy, t.CreatedFor, t.AssignedTo, t.AssignedBy, t.AssignedAt, t.SLADeadline,
		t.TicketType, t.ProjectStatus, t.StartDate, t.TargetDate,
	).Scan(&t.ID, &t.ReopenCount, &t.CreatedAt)
	if err != nil {
		return err
	}

	// Penugasan utama (assigned_to) dicatat juga di ticket_assignees supaya
	// daftar assignee selalu lengkap, termasuk untuk tiket yang dibuat
	// langsung dengan assigned_to.
	if t.AssignedTo != nil && *t.AssignedTo != "" {
		if _, err := tx.Exec(ctx, `
			INSERT INTO ticket_assignees (ticket_id, user_id, assigned_by, assigned_at)
			VALUES ($1, $2, $3, COALESCE($4, NOW()))
			ON CONFLICT (ticket_id, user_id) DO NOTHING
		`, t.ID, *t.AssignedTo, t.AssignedBy, t.AssignedAt); err != nil {
			return err
		}
	}
	for _, a := range t.Assignees {
		if _, err := tx.Exec(ctx, `
			INSERT INTO ticket_assignees (ticket_id, user_id, assigned_by, assigned_at)
			VALUES ($1, $2, $3, NOW())
			ON CONFLICT (ticket_id, user_id) DO NOTHING
		`, t.ID, a.UserID, t.AssignedBy); err != nil {
			return err
		}
	}

	return tx.Commit(ctx)
}

// ticketListSelect adalah SELECT + JOIN dasar untuk semua query daftar/detail
// tiket. Dipakai bersama supaya urutan kolom yang di-Scan selalu sinkron
// dengan queryTickets/FindByID.
const ticketListSelect = `
	SELECT t.id, COALESCE(t.ticket_code, ''), t.title, t.description, t.category_id, t.priority, t.status,
		t.created_by, creator.name,
		t.updated_by, updater.name, t.updated_at,
		COALESCE(t.analysis_notes, ''), t.analysis_by, analyst.name, t.analysis_approval_required,
		t.created_for, creator2.name,
		t.assigned_to, assignee.name, t.assigned_by, t.assigned_at,
		t.claimed_by, claimer.name, t.claimed_at, t.claim_type,
		t.sla_deadline, t.last_resolved_at, t.reopen_count,
		t.ticket_type, t.project_status, t.start_date, t.target_date,
		t.closed_by, closer.name, t.closed_at, t.created_at,
	EXISTS (SELECT 1 FROM ticket_signoffs s WHERE s.ticket_id = t.id) AS has_signoff
	FROM tickets t
	LEFT JOIN users creator ON creator.id = t.created_by
	LEFT JOIN users updater ON updater.id = t.updated_by
	LEFT JOIN users analyst ON analyst.id = t.analysis_by
	LEFT JOIN users creator2 ON creator2.id = t.created_for
	LEFT JOIN users assignee ON assignee.id = t.assigned_to
	LEFT JOIN users claimer ON claimer.id = t.claimed_by
	LEFT JOIN users closer ON closer.id = t.closed_by
`

// List mengambil daftar tiket, opsional difilter berdasarkan status.
// Filter status kosong ("") berarti ambil semua tiket.
//
// LEFT JOIN (bukan JOIN biasa) dipakai karena claimed_by/closed_by boleh
// NULL (tiket yang belum diklaim/ditutup) — kalau pakai JOIN biasa, baris
// tiket yang belum diklaim akan HILANG dari hasil sama sekali.
func (r *TicketRepository) List(ctx context.Context, statusFilter string) ([]model.Ticket, error) {
	return r.ListFiltered(ctx, TicketFilter{Status: statusFilter})
}

// TicketFilter menampung semua filter daftar tiket. Kosong ("") berarti
// tidak memfilter kolom tersebut. ReporterID mencocokkan pelapor (created_by)
// ATAU pihak yang ditiketkan (created_for) — dari sudut pandang helpdesk,
// keduanya adalah "unit pelapor".
type TicketFilter struct {
	Status     string
	ReporterID string
	AssigneeID string
	AtRisk     bool
	Overdue    bool
}

// buildFilterClause menyusun potongan WHERE + args secara berurutan, supaya
// penomoran $1/$2 dst tidak perlu dihitung manual di tiap query.
func (f TicketFilter) buildFilterClause(startIdx int) (string, []interface{}) {
	clause := ""
	args := []interface{}{}
	idx := startIdx

	if f.Status != "" {
		idx++
		clause += " AND t.status = $" + itoa(idx)
		args = append(args, f.Status)
	}
	if f.ReporterID != "" {
		idx++
		clause += " AND (t.created_by = $" + itoa(idx) + " OR t.created_for = $" + itoa(idx) + ")"
		args = append(args, f.ReporterID)
	}
	if f.AssigneeID != "" {
		idx++
		clause += " AND (t.claimed_by = $" + itoa(idx) + " OR t.assigned_to = $" + itoa(idx) +
			" OR EXISTS (SELECT 1 FROM ticket_assignees ta WHERE ta.ticket_id = t.id AND ta.user_id = $" + itoa(idx) + "))"
		args = append(args, f.AssigneeID)
	}
	if f.AtRisk {
		// Sumber kebenaran yang sama dengan count kartu & widget at-risk.
		clause += " AND " + ticketListAtRiskWhere
	}
	if f.Overdue {
		// Tiket dengan deadline SLA sudah lewat dan belum resolved/closed
		clause += " AND t.sla_deadline IS NOT NULL AND NOW() > t.sla_deadline AND t.status NOT IN ('resolved', 'closed')"
	}
	return clause, args
}

func itoa(n int) string {
	return strconv.Itoa(n)
}

func (r *TicketRepository) ListFiltered(ctx context.Context, f TicketFilter) ([]model.Ticket, error) {
	query := ticketListSelect + " WHERE t.deleted_at IS NULL AND (t.ticket_type = 'regular' OR t.ticket_type IS NULL)"
	clause, args := f.buildFilterClause(0)
	query += clause + " ORDER BY t.created_at DESC"
	return r.queryTickets(ctx, query, args...)
}

// queryTickets menjalankan query daftar tiket dan memindai hasilnya ke
// []model.Ticket — dipakai bersama oleh List/ListFiltered/ListForUser supaya
// urutan Scan tidak pernah berbeda antar query.
func (r *TicketRepository) queryTickets(ctx context.Context, query string, args ...interface{}) ([]model.Ticket, error) {
	rows, err := r.db.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var tickets []model.Ticket
	for rows.Next() {
		var t model.Ticket
		if err := rows.Scan(
			&t.ID, &t.TicketCode, &t.Title, &t.Description, &t.CategoryID, &t.Priority, &t.Status,
			&t.CreatedBy, &t.CreatedByName,
			&t.UpdatedBy, &t.UpdatedByName, &t.UpdatedAt,
			&t.AnalysisNotes, &t.AnalysisBy, &t.AnalysisByName, &t.AnalysisApprovalRequired,
			&t.CreatedFor, &t.CreatedForName,
			&t.AssignedTo, &t.AssignedToName, &t.AssignedBy, &t.AssignedAt,
			&t.ClaimedBy, &t.ClaimedByName, &t.ClaimedAt, &t.ClaimType,
			&t.SLADeadline, &t.LastResolvedAt, &t.ReopenCount,
			&t.TicketType, &t.ProjectStatus, &t.StartDate, &t.TargetDate,
			&t.ClosedBy, &t.ClosedByName, &t.ClosedAt, &t.CreatedAt,
			&t.HasSignoff,
		); err != nil {
			return nil, err
		}
		tickets = append(tickets, t)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(tickets) > 0 {
		r.attachAssignees(ctx, tickets)
	}
	return tickets, nil
}

// attachAssignees mengisi Ticket.Assignees untuk sekumpulan tiket dalam satu
// query (hindari N+1). Kalau query gagal, daftar assignee dibiarkan kosong —
// informasi penugasan utama (assigned_to) tetap ada, jadi UI tidak rusak.
func (r *TicketRepository) attachAssignees(ctx context.Context, tickets []model.Ticket) {
	ids := make([]string, 0, len(tickets))
	for i := range tickets {
		ids = append(ids, tickets[i].ID)
	}
	rows, err := r.db.Query(ctx, `
		SELECT ta.ticket_id, ta.user_id, COALESCE(u.name, ''), ta.assigned_by, ta.assigned_at
		FROM ticket_assignees ta
		LEFT JOIN users u ON u.id = ta.user_id
		WHERE ta.ticket_id = ANY($1::uuid[])
		ORDER BY ta.assigned_at ASC
	`, ids)
	if err != nil {
		return
	}
	defer rows.Close()
	byTicket := map[string][]model.TicketAssignee{}
	for rows.Next() {
		var ticketID string
		var a model.TicketAssignee
		if err := rows.Scan(&ticketID, &a.UserID, &a.Name, &a.AssignedBy, &a.AssignedAt); err != nil {
			return
		}
		byTicket[ticketID] = append(byTicket[ticketID], a)
	}
	for i := range tickets {
		tickets[i].Assignees = byTicket[tickets[i].ID]
	}
}

// ListForUser returns tickets created by OR for the user (untuk role user biasa).
// Filter status/pelapor/pengerja tetap dihormati: user biasa hanya melihat
// tiketnya sendiri, jadi filter pelapor efektif mengosongkan hasil bila ia
// memilih orang lain — itu perilaku yang benar, bukan bug.
func (r *TicketRepository) ListForUser(ctx context.Context, f TicketFilter, userID string) ([]model.Ticket, error) {
	query := ticketListSelect + `
		WHERE (t.created_by = $1 OR t.created_for = $1)
		AND t.deleted_at IS NULL
		AND (t.ticket_type = 'regular' OR t.ticket_type IS NULL)
	`
	args := []interface{}{userID}
	clause, extra := f.buildFilterClause(1)
	query += clause + " ORDER BY t.created_at DESC"
	args = append(args, extra...)
	return r.queryTickets(ctx, query, args...)
}

func (r *TicketRepository) FindByID(ctx context.Context, id string) (*model.Ticket, error) {
	query := ticketListSelect + " WHERE t.id = $1"
	var t model.Ticket
	err := r.db.QueryRow(ctx, query, id).Scan(
		&t.ID, &t.TicketCode, &t.Title, &t.Description, &t.CategoryID, &t.Priority, &t.Status,
		&t.CreatedBy, &t.CreatedByName,
		&t.UpdatedBy, &t.UpdatedByName, &t.UpdatedAt,
		&t.AnalysisNotes, &t.AnalysisBy, &t.AnalysisByName, &t.AnalysisApprovalRequired,
		&t.CreatedFor, &t.CreatedForName,
		&t.AssignedTo, &t.AssignedToName, &t.AssignedBy, &t.AssignedAt,
		&t.ClaimedBy, &t.ClaimedByName, &t.ClaimedAt, &t.ClaimType,
		&t.SLADeadline, &t.LastResolvedAt, &t.ReopenCount,
		&t.TicketType, &t.ProjectStatus, &t.StartDate, &t.TargetDate,
		&t.ClosedBy, &t.ClosedByName, &t.ClosedAt, &t.CreatedAt,
		&t.HasSignoff,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrTicketNotFound
		}
		return nil, err
	}
	one := []model.Ticket{t}
	r.attachAssignees(ctx, one)
	t.Assignees = one[0].Assignees
	return &t, nil
}

// UpdateAnalysis menyimpan analisa/catatan staf IT dan (opsional) override gate.
func (r *TicketRepository) UpdateAnalysis(ctx context.Context, ticketID, notes, actorID string, required *bool) error {
	_, err := r.db.Exec(ctx, `UPDATE tickets SET analysis_notes = $2, analysis_by = $3, analysis_approval_required = $4 WHERE id = $1`, ticketID, notes, actorID, required)
	return err
}

// GateRequired membaca status gate efektif: override tiket bila ada, kalau
// tidak memakai default kategori.
func (r *TicketRepository) GateRequired(ctx context.Context, ticketID string) (bool, error) {
	var required bool
	err := r.db.QueryRow(ctx, `
		SELECT COALESCE(t.analysis_approval_required, c.requires_analysis_approval)
		FROM tickets t JOIN categories c ON c.id = t.category_id WHERE t.id = $1
	`, ticketID).Scan(&required)
	return required, err
}

// HasApprovedAnalysis true bila ada scan persetujuan analisa pada tiket.
func (r *TicketRepository) HasApprovedAnalysis(ctx context.Context, ticketID string) (bool, error) {
	var exists bool
	err := r.db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM ticket_signoffs WHERE ticket_id = $1 AND doc_type = 'analysis')`, ticketID).Scan(&exists)
	return exists, err
}

// Claim menandai tiket sebagai diklaim oleh seorang staf.
//
// Kondisi WHERE di query ini adalah kunci untuk mencegah race condition:
// UPDATE hanya berhasil kalau status tiket MASIH 'unassigned'/'assigned' DAN
// (untuk kasus assigned) staf yang klaim memang staf yang ditunjuk.
// Kalau dua staf klik claim di waktu yang nyaris bersamaan, hanya SATU
// request yang akan mengubah baris (RowsAffected = 1); yang kedua akan
// mendapati RowsAffected = 0 dan kita kembalikan ErrTicketAlreadyClaimed.
// Ini jauh lebih aman dibanding SELECT dulu baru UPDATE terpisah, karena
// antara SELECT dan UPDATE ada celah waktu yang bisa diselip request lain.
// SetAssignees mengganti daftar penugasan tiket (maks 2 orang). Penugasan
// pertama jadi assigned_to, sisanya masuk ticket_assignees. Slice kosong
// berarti tiket dikembalikan ke kondisi terbuka (tanpa assigned_to).
func (r *TicketRepository) SetAssignees(ctx context.Context, ticketID, actorID string, userIDs ...*string) error {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	unique := make([]string, 0, len(userIDs))
	seen := map[string]bool{}
	for _, id := range userIDs {
		if id == nil || *id == "" || seen[*id] {
			continue
		}
		seen[*id] = true
		unique = append(unique, *id)
	}
	if len(unique) > 2 {
		unique = unique[:2]
	}

	if _, err := tx.Exec(ctx, `DELETE FROM ticket_assignees WHERE ticket_id = $1`, ticketID); err != nil {
		return err
	}

	var primary *string
	if len(unique) > 0 {
		primary = &unique[0]
		assignedAt := time.Now()
		if _, err := tx.Exec(ctx, `
			UPDATE tickets SET assigned_to = $2, assigned_by = $3, assigned_at = $4
			WHERE id = $1
		`, ticketID, primary, actorID, assignedAt); err != nil {
			return err
		}
		for _, uid := range unique {
			if _, err := tx.Exec(ctx, `
				INSERT INTO ticket_assignees (ticket_id, user_id, assigned_by, assigned_at)
				VALUES ($1, $2, $3, NOW())
				ON CONFLICT (ticket_id, user_id) DO NOTHING
			`, ticketID, uid, actorID); err != nil {
				return err
			}
		}
	} else {
		if _, err := tx.Exec(ctx, `
			UPDATE tickets SET assigned_to = NULL, assigned_by = NULL, assigned_at = NULL
			WHERE id = $1
		`, ticketID); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

// IsAssignee mencocokkan user dengan penugasan utama MAUPUN daftar assignee
// tambahan — dipakai agar staf kedua tetap boleh mengklaim tiket.
func (r *TicketRepository) IsAssignee(ctx context.Context, ticketID, userID string) (bool, error) {
	var ok bool
	err := r.db.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM tickets WHERE id = $1 AND assigned_to = $2
			UNION ALL
			SELECT 1 FROM ticket_assignees WHERE ticket_id = $1 AND user_id = $2
		)
	`, ticketID, userID).Scan(&ok)
	return ok, err
}

// Claim TIDAK LAGI menyentuh kolom sla_deadline — deadline sudah ditentukan
// sejak tiket dibuat (lihat TicketService.Create), jadi claim tidak boleh
// menggeser/reset deadline itu. Kalau di-reset tiap claim, deadline jadi
// tidak berarti sebagai "batas waktu keseluruhan tiket" seperti yang
// diinginkan untuk sistem reminder SLA.
func (r *TicketRepository) Claim(ctx context.Context, ticketID, claimedBy string, claimType model.ClaimType, assignedTo *string) error {
	query := `
		UPDATE tickets
		SET status = 'claimed',
			claimed_by = $1,
			claimed_at = now(),
			claim_type = $2,
			assigned_to = $3
		WHERE id = $4
			AND status IN ('unassigned', 'assigned')
			AND (assigned_to IS NULL OR assigned_to = $1
				OR EXISTS (SELECT 1 FROM ticket_assignees ta WHERE ta.ticket_id = $4 AND ta.user_id = $1))
	`
	tag, err := r.db.Exec(ctx, query, claimedBy, claimType, assignedTo, ticketID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrTicketAlreadyClaimed
	}
	return nil
}

// Resolve menandai tiket sebagai selesai dikerjakan staf, menunggu review leader.
// WHERE status='claimed' AND claimed_by=$2 memastikan hanya staf yang SEDANG
// mengerjakan tiket ini yang bisa resolve — bukan staf lain, bukan juga
// tiket yang belum diklaim atau sudah lewat tahap resolve.
func (r *TicketRepository) Resolve(ctx context.Context, ticketID, claimedBy string) error {
	query := `
		UPDATE tickets
		SET status = 'resolved',
			last_resolved_at = now()
		WHERE id = $1
			AND status = 'claimed'
			AND claimed_by = $2
	`
	tag, err := r.db.Exec(ctx, query, ticketID, claimedBy)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrTicketNotResolvable
	}
	return nil
}

// UpdateDetails mengubah title/description/category/priority tiket —
// dipakai leader untuk mengoreksi tiket kalau ada perubahan/kesalahan
// setelah dibuat. Bisa dilakukan KAPAN SAJA selama tiket belum closed
// (validasi status & role dilakukan di service, bukan di sini).
func (r *TicketRepository) UpdateDetails(ctx context.Context, ticketID, title, description, categoryID string, priority model.TicketPriority, updatedBy string) error {
	_, err := r.db.Exec(ctx, `
		UPDATE tickets
		SET title = $1, description = $2, category_id = $3, priority = $4,
			updated_by = $6, updated_at = now()
		WHERE id = $5
	`, title, description, categoryID, priority, ticketID, updatedBy)
	return err
}

// Close menandai tiket sebagai selesai FINAL. Sesuai flowchart, hanya bisa
// AtRiskTicket adalah ringkasan tiket yang mendekati/lewat deadline —
// dipakai widget "Tiket Berisiko" di dashboard leader/admin.
type AtRiskTicket struct {
	ID          string     `json:"id"`
	Title       string     `json:"title"`
	Status      string     `json:"status"`
	SLADeadline *time.Time `json:"sla_deadline"`
	IsOverdue   bool       `json:"is_overdue"`
}

// ListAtRisk mengambil tiket yang masih berjalan (belum resolved/closed)
// dan punya deadline, diurutkan dari yang PALING mendesak (deadline
// terdekat/sudah lewat duluan) — supaya yang paling butuh perhatian
// muncul di paling atas.
// ticketListAtRiskWhere adalah satu-satunya definisi "tiket berisiko".
// Dipakai bersama oleh ListAtRisk (daftar) dan DashboardRepository
// (hitungan) supaya angka kartu tidak pernah berbeda dari isi daftarnya.
const ticketListAtRiskWhere = `t.deleted_at IS NULL
	AND t.ticket_type = 'regular'
	AND t.status NOT IN ('resolved', 'closed')
	AND t.sla_deadline IS NOT NULL`

func (r *TicketRepository) ListAtRisk(ctx context.Context, limit int) ([]AtRiskTicket, error) {
	rows, err := r.db.Query(ctx, `
		SELECT t.id, t.title, t.status, t.sla_deadline
		FROM tickets t
		WHERE `+ticketListAtRiskWhere+`
		ORDER BY t.sla_deadline ASC
		LIMIT $1
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	now := time.Now()
	var list []AtRiskTicket
	for rows.Next() {
		var t AtRiskTicket
		if err := rows.Scan(&t.ID, &t.Title, &t.Status, &t.SLADeadline); err != nil {
			return nil, err
		}
		if t.SLADeadline != nil {
			t.IsOverdue = now.After(*t.SLADeadline)
		}
		list = append(list, t)
	}
	return list, rows.Err()
}

// dilakukan dari status 'resolved' (setelah leader review dan menganggap sesuai) —
// role leader/admin sudah divalidasi di service, di sini tinggal jaga status-nya.
func (r *TicketRepository) Close(ctx context.Context, ticketID, closedBy string) error {
	query := `
		UPDATE tickets
		SET status = 'closed',
			closed_by = $1,
			closed_at = now()
		WHERE id = $2 AND status = 'resolved'
	`
	tag, err := r.db.Exec(ctx, query, closedBy, ticketID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrTicketNotResolvable
	}
	return nil
}

// ListSLACandidates mengambil semua tiket yang MASIH berjalan (belum
// resolved/closed) dan sudah punya sla_deadline — inilah kandidat yang
// dicek berkala oleh background job pengingat SLA.
func (r *TicketRepository) ListSLACandidates(ctx context.Context) ([]model.Ticket, error) {
	rows, err := r.db.Query(ctx, `
		SELECT id, title, status, category_id, priority, created_by,
			assigned_to, claimed_by, sla_deadline, sla_reminder_sent_at, sla_overdue_notified_at
		FROM tickets
		WHERE status NOT IN ('resolved', 'closed') AND sla_deadline IS NOT NULL
		  AND ticket_type = 'regular'
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var tickets []model.Ticket
	for rows.Next() {
		var t model.Ticket
		if err := rows.Scan(
			&t.ID, &t.Title, &t.Status, &t.CategoryID, &t.Priority, &t.CreatedBy,
			&t.AssignedTo, &t.ClaimedBy, &t.SLADeadline, &t.SLAReminderSentAt, &t.SLAOverdueNotifiedAt,
		); err != nil {
			return nil, err
		}
		tickets = append(tickets, t)
	}
	return tickets, rows.Err()
}

func (r *TicketRepository) MarkSLAReminderSent(ctx context.Context, ticketID string) error {
	_, err := r.db.Exec(ctx, `UPDATE tickets SET sla_reminder_sent_at = now() WHERE id = $1`, ticketID)
	return err
}

func (r *TicketRepository) MarkSLAOverdueNotified(ctx context.Context, ticketID string) error {
	_, err := r.db.Exec(ctx, `UPDATE tickets SET sla_overdue_notified_at = now() WHERE id = $1`, ticketID)
	return err
}

// SoftDelete menandai tiket sebagai dihapus oleh admin.
// Tiket tidak benar-benar dihapus dari DB — hanya ditandai deleted_at.
func (r *TicketRepository) SoftDelete(ctx context.Context, ticketID, deletedBy, reason string) error {
	tag, err := r.db.Exec(ctx,
		`UPDATE tickets SET deleted_at = now(), deleted_by = $2, deleted_reason = $3 WHERE id = $1 AND deleted_at IS NULL`,
		ticketID, deletedBy, reason,
	)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("tiket tidak ditemukan atau sudah dihapus")
	}
	return nil
}

// ListDeleted mengambil semua tiket yang sudah di-soft-delete (log penghapusan).
func (r *TicketRepository) ListDeleted(ctx context.Context) ([]model.Ticket, error) {
	query := `
		SELECT t.id, t.title, t.description, t.category_id, t.priority, t.status,
			t.created_by, creator.name,
			t.updated_by, updater.name, t.updated_at,
			COALESCE(t.analysis_notes, ''), t.analysis_by, analyst.name, t.analysis_approval_required,
			t.created_for, creator2.name,
			t.assigned_to, assignee.name, t.assigned_by, t.assigned_at,
			t.claimed_by, claimer.name, t.claimed_at, t.claim_type,
			t.sla_deadline, t.last_resolved_at, t.reopen_count,
			t.closed_by, closer.name, t.closed_at,
			t.deleted_at, t.deleted_by, deleter.name, t.deleted_reason,
			t.created_at
		FROM tickets t
		LEFT JOIN users creator  ON creator.id  = t.created_by
		LEFT JOIN users updater  ON updater.id  = t.updated_by
		LEFT JOIN users analyst  ON analyst.id  = t.analysis_by
		LEFT JOIN users creator2 ON creator2.id = t.created_for
		LEFT JOIN users assignee ON assignee.id = t.assigned_to
		LEFT JOIN users claimer  ON claimer.id  = t.claimed_by
		LEFT JOIN users closer   ON closer.id   = t.closed_by
		LEFT JOIN users deleter  ON deleter.id  = t.deleted_by
		WHERE t.deleted_at IS NOT NULL
		ORDER BY t.deleted_at DESC
	`
	rows, err := r.db.Query(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var tickets []model.Ticket
	for rows.Next() {
		var t model.Ticket
		if err := rows.Scan(
			&t.ID, &t.Title, &t.Description, &t.CategoryID, &t.Priority, &t.Status,
			&t.CreatedBy, &t.CreatedByName,
			&t.UpdatedBy, &t.UpdatedByName, &t.UpdatedAt,
			&t.AnalysisNotes, &t.AnalysisBy, &t.AnalysisByName, &t.AnalysisApprovalRequired,
			&t.CreatedFor, &t.CreatedForName,
			&t.AssignedTo, &t.AssignedToName, &t.AssignedBy, &t.AssignedAt,
			&t.ClaimedBy, &t.ClaimedByName, &t.ClaimedAt, &t.ClaimType,
			&t.SLADeadline, &t.LastResolvedAt, &t.ReopenCount,
			&t.ClosedBy, &t.ClosedByName, &t.ClosedAt,
			&t.DeletedAt, &t.DeletedBy, &t.DeletedByName, &t.DeletedReason,
			&t.CreatedAt,
		); err != nil {
			return nil, err
		}
		tickets = append(tickets, t)
	}
	return tickets, rows.Err()
}
