-- Tiket bisa ditugaskan ke lebih dari satu staf sekaligus (maks 2).
-- tickets.assigned_to tetap dipakai sebagai penugasan utama (kompatibilitas
-- alur lama: filter, claim, notifikasi), tabel ini menyimpan daftar lengkapnya.
CREATE TABLE IF NOT EXISTS ticket_assignees (
    ticket_id   UUID NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (ticket_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_ticket_assignees_user ON ticket_assignees(user_id);

INSERT INTO ticket_assignees (ticket_id, user_id, assigned_by, assigned_at)
SELECT id, assigned_to, assigned_by, COALESCE(assigned_at, NOW())
FROM tickets
WHERE assigned_to IS NOT NULL
ON CONFLICT DO NOTHING;
