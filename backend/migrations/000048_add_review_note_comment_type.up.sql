-- Tambah comment_type 'review_note' untuk catatan/bukti saat leader/analyst
-- me-review dan menutup (close) tiket resolved.
ALTER TYPE comment_type ADD VALUE IF NOT EXISTS 'review_note';
