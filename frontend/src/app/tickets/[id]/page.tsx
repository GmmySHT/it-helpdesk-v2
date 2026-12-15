"use client";

import { useEffect, useRef, useState, FormEvent } from "react";
import type { ReactNode } from "react";
import { useParams, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { canEditTicket, canSignoff, isSupervisor } from "@/lib/roles";
import { useNotificationsContext } from "@/lib/notifications-context";
import { Sidebar } from "@/components/sidebar";
import PageHeader from "@/components/page-header";
import { RichTextEditor } from "@/components/rich-text-editor";
import { SignoffPanel } from "@/components/signoff-panel";
import {
  Ticket,
  User,
  Rating,
  TicketComment,
  Category,
  getTicket,
  claimTicket,
  resolveTicket,
  closeTicket,
  reopenTicket,
  reassignTicket,
  approveTicket,
  setTicketAssignees,
  rejectTicket,
  updateTicketDeadline,
  updateTicketDetails,
  updateTicketAnalysis,
  listStaff,
  listCategories,
  getRating,
  rateTicket,
  listComments,
  createComment,
  getTicketAttachmentUrl,
  listTicketAttachments,
  TicketAttachment,
  softDeleteTicket,
} from "@/lib/api";
import { PdfAttachmentCard } from "@/components/pdf-attachment";

const STATUS_LABEL: Record<string, string> = {
  pending_approval: "Menunggu Persetujuan",
  unassigned: "Belum Ditugaskan",
  assigned: "Menunggu Diklaim",
  claimed: "Sedang Dikerjakan",
  resolved: "Menunggu Review",
  closed: "Selesai",
};

const STATUS_DOT: Record<string, string> = {
  pending_approval: "bg-purple",
  unassigned: "bg-text-muted",
  assigned: "bg-amber",
  claimed: "bg-amber",
  resolved: "bg-blue",
  closed: "bg-accent",
};

const COMMENT_TYPE_LABEL: Record<string, string> = {
  resolve_note: "Resolve",
  reopen_note: "Reopen",
  review_note: "Review",
};

const inputClass =
  "w-full rounded-md border border-border bg-card-hover px-3.5 py-2.5 text-sm text-text-primary placeholder-text-muted outline-none transition-all duration-150 focus:border-accent";

const labelClass = "mb-1 block text-[11px] uppercase tracking-wide text-text-muted";
const formTitleClass =
  "mb-3 font-[family-name:var(--font-display)] text-xs font-semibold uppercase tracking-wide text-text-primary";

function stripHtml(s?: string | null) {
  return (s || "").replace(/<[^>]*>/g, "").trim();
}
function fmtFull(v?: string | null) {
  return v ? new Date(v).toLocaleString("id-ID") : "-";
}
function fmtShort(v?: string | null) {
  if (!v) return "";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
// Warna nama pengirim konsisten per user (kelas .user-0 … .user-7 di globals.css).
function colorIndex(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % 8;
}
function fileBase() {
  return (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080/api/v1").replace(/\/api\/v1\/?$/, "");
}

export default function TicketDetailPage() {
  const params = useParams();
  const ticketId = params.id as string;
  const router = useRouter();
  const { user, token, isLoading } = useAuth();
  const { notifications, lastMessageAt } = useNotificationsContext();

  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [staff, setStaff] = useState<User[]>([]);
  const [error, setError] = useState("");
  const [actionLoading, setActionLoading] = useState(false);

  const [resolveMessage, setResolveMessage] = useState("");
  const [resolveFiles, setResolveFiles] = useState<File[]>([]);
  const [showResolveModal, setShowResolveModal] = useState(false);
  const [reviewMessage, setReviewMessage] = useState("");
  const [reviewFiles, setReviewFiles] = useState<File[]>([]);
  const [reopenReason, setReopenReason] = useState("");
  const [reassignStaffId, setReassignStaffId] = useState("");
  const [reassignReason, setReassignReason] = useState("");

  const [rating, setRating] = useState<Rating | null>(null);
  const [ratingScore, setRatingScore] = useState(0);
  const [ratingComment, setRatingComment] = useState("");
  const [ratingSubmitting, setRatingSubmitting] = useState(false);

  const [approveStaffId, setApproveStaffId] = useState("");
  const [approveStaffId2, setApproveStaffId2] = useState("");
  const [approveDeadline, setApproveDeadline] = useState("");
  // Panel penugasan tim (maks 2 staf) untuk leader/admin.
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [assigneeSaving, setAssigneeSaving] = useState(false);
  const [assigneeMsg, setAssigneeMsg] = useState("");
  const [rejectReason, setRejectReason] = useState("");

  const [showEditDeadline, setShowEditDeadline] = useState(false);
  const [editDeadline, setEditDeadline] = useState("");

  const [comments, setComments] = useState<TicketComment[]>([]);
  const [commentMessage, setCommentMessage] = useState("");
  const [commentSubmitting, setCommentSubmitting] = useState(false);

  const [categories, setCategories] = useState<Category[]>([]);
  const [showEditTicket, setShowEditTicket] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editCategoryId, setEditCategoryId] = useState("");
  const [editPriority, setEditPriority] = useState<
    "low" | "medium" | "high" | "urgent"
  >("medium");

  const isLeaderOrAdmin = isSupervisor(user?.role);
  const isAdmin = user?.role === "admin";
  // Analisa/catatan staf IT + toggle gate persetujuan sebelum klaim.
  const [analysisNotes, setAnalysisNotes] = useState("");
  const [analysisRequired, setAnalysisRequired] = useState<boolean | null>(null);
  const [analysisSaving, setAnalysisSaving] = useState(false);
  const [analysisMsg, setAnalysisMsg] = useState("");
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [attachments, setAttachments] = useState<TicketAttachment[]>([]);

  async function handleDeleteTicket() {
    if (!token || !ticket) return;
    try {
      setDeleting(true);
      await softDeleteTicket(token, ticket.id, deleteReason);
      router.push("/tickets");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menghapus tiket");
      setShowDeleteModal(false);
    } finally {
      setDeleting(false);
    }
  }

  useEffect(() => {
    if (!isLoading && !user) router.push("/login");
  }, [isLoading, user, router]);

  async function loadTicket() {
    if (!token) return;
    try {
      const data = await getTicket(token, ticketId);
      setTicket(data);
      setAssigneeIds((data.assignees || []).map((a) => a.user_id));
      setAnalysisNotes(data.analysis_notes || "");
      setAnalysisRequired(
        data.analysis_approval_required === null || data.analysis_approval_required === undefined
          ? null
          : data.analysis_approval_required
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat tiket");
    }
  }

  async function loadAttachments() {
    if (!token) return;
    try {
      const data = await listTicketAttachments(ticketId, token);
      setAttachments(data || []);
    } catch {
      // ignore
    }
  }

  async function loadComments() {
    if (!token) return;
    try {
      const data = await listComments(token, ticketId);
      const next = data || [];
      // Jangan ganti state kalau isinya sama (jumlah & komentar terakhir
      // identik) — supaya polling berkala tidak membuat tampilan berkedip.
      setComments((prev) =>
        prev.length === next.length &&
        prev[prev.length - 1]?.id === next[next.length - 1]?.id
          ? prev
          : next
      );
    } catch {
      // Riwayat komentar bersifat pelengkap — kalau gagal dimuat, tidak
      // perlu mengganggu tampilan tiket utama dengan pesan error.
    }
  }

  useEffect(() => {
    if (!token) return;
    loadTicket();
    loadComments();
    loadAttachments();
    listCategories(token).then((d) => setCategories(d || [])).catch(() => {});
    if (isLeaderOrAdmin) {
      listStaff(token).then(setStaff).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, ticketId]);

  // Real-time: server mengirim notifikasi lewat WebSocket tiap ada komentar
  // baru / perubahan status pada tiket ini. Komentar dimuat ulang pada SETIAP
  // notifikasi yang masuk (murah: satu GET); data tiket hanya dimuat ulang
  // kalau notifikasinya untuk tiket ini.
  useEffect(() => {
    if (!token || !lastMessageAt) return;
    loadComments();
    if (notifications[0]?.ticket_id === ticketId) {
      loadTicket();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastMessageAt]);

  // Cadangan kalau WebSocket putus atau notifikasi terlewat: periksa
  // komentar tiap 5 detik selama tab terlihat, dan langsung saat tab
  // kembali dibuka.
  useEffect(() => {
    if (!token) return;
    const refresh = () => {
      if (document.visibilityState === "visible") loadComments();
    };
    const timer = setInterval(refresh, 5_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, ticketId]);

  // Rating hanya relevan kalau tiket sudah closed.
  useEffect(() => {
    if (!token || !ticket || ticket.status !== "closed") return;
    getRating(token, ticketId).then(setRating).catch(() => {});
  }, [token, ticket, ticketId]);

  async function handleSubmitRating(e: FormEvent) {
    e.preventDefault();
    if (!token || ratingScore === 0) return;
    setError("");
    setRatingSubmitting(true);
    try {
      const newRating = await rateTicket(token, ticketId, ratingScore, ratingComment);
      setRating(newRating);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengirim rating");
    } finally {
      setRatingSubmitting(false);
    }
  }

  async function submitComment() {
    if (!token || !commentMessage.trim() || commentSubmitting) return;
    setError("");
    setCommentSubmitting(true);
    try {
      await createComment(token, ticketId, commentMessage);
      setCommentMessage("");
      await loadComments();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengirim komentar");
    } finally {
      setCommentSubmitting(false);
    }
  }

  async function handleSaveAnalysis(e: FormEvent) {
    e.preventDefault();
    if (!token || !ticket) return;
    setAnalysisMsg("");
    setAnalysisSaving(true);
    try {
      const updated = await updateTicketAnalysis(token, ticket.id, {
        analysis_notes: analysisNotes,
        analysis_approval_required: analysisRequired,
      });
      setTicket(updated);
      setAnalysisMsg("Analisa tersimpan.");
    } catch (err) {
      setAnalysisMsg(err instanceof Error ? err.message : "Gagal menyimpan analisa");
    } finally {
      setAnalysisSaving(false);
    }
  }

  // Mengembalikan true bila aksi berhasil.
  async function runAction(action: () => Promise<Ticket>) {
    setError("");
    setActionLoading(true);
    try {
      const updated = await action();
      setTicket(updated);
      loadComments();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Aksi gagal dijalankan");
      return false;
    } finally {
      setActionLoading(false);
    }
  }

  function handleClaim() {
    if (!token) return;
    runAction(() => claimTicket(token, ticketId));
  }

  function handleResolve(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    if (!stripHtml(resolveMessage)) {
      setError("Keterangan resolve wajib diisi");
      return;
    }
    runAction(() => resolveTicket(token, ticketId, resolveMessage, resolveFiles)).then((ok) => {
      if (ok) {
        setShowResolveModal(false);
        setResolveMessage("");
        setResolveFiles([]);
      }
    });
  }

  function handleClose(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    runAction(() =>
      closeTicket(token, ticketId, stripHtml(reviewMessage) ? reviewMessage : "", reviewFiles)
    );
  }

  function handleReopen(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    runAction(() => reopenTicket(token, ticketId, reopenReason));
  }

  function handleReassign(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    runAction(() => reassignTicket(token, ticketId, reassignStaffId, reassignReason));
  }

  async function handleSaveAssignees(next: string[]) {
    if (!token) return;
    setAssigneeSaving(true);
    setAssigneeMsg("");
    try {
      const updated = await setTicketAssignees(token, ticketId, next);
      setTicket(updated);
      setAssigneeIds((updated.assignees || []).map((a) => a.user_id));
      setAssigneeMsg("Penugasan disimpan.");
    } catch (err) {
      setAssigneeMsg(err instanceof Error ? err.message : "Gagal menyimpan penugasan");
    } finally {
      setAssigneeSaving(false);
    }
  }

  function handleApprove(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    runAction(() =>
      approveTicket(
        token,
        ticketId,
        approveStaffId || undefined,
        approveDeadline ? new Date(approveDeadline).toISOString() : undefined,
        approveStaffId2 || undefined
      )
    );
  }

  async function handleUpdateDeadline(e: FormEvent) {
    e.preventDefault();
    if (!token || !editDeadline) return;
    const ok = await runAction(() =>
      updateTicketDeadline(token, ticketId, new Date(editDeadline).toISOString())
    );
    if (ok) setShowEditDeadline(false);
  }

  function handleReject(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    runAction(() => rejectTicket(token, ticketId, rejectReason));
  }

  function handleOpenEdit() {
    if (!ticket) return;
    setEditTitle(ticket.title);
    setEditDescription(ticket.description);
    setEditCategoryId(ticket.category_id);
    setEditPriority(ticket.priority);
    setShowEditTicket(true);
  }

  async function handleSubmitEdit(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    if (!editTitle.trim() || !stripHtml(editDescription) || !editCategoryId) {
      setError("Judul, deskripsi, dan kategori wajib diisi");
      return;
    }
    const ok = await runAction(() =>
      updateTicketDetails(token, ticketId, {
        title: editTitle,
        description: editDescription,
        category_id: editCategoryId,
        priority: editPriority,
      })
    );
    if (ok) setShowEditTicket(false);
  }

  if (isLoading || !user || !ticket) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-transparent">
        <p className="text-sm text-text-muted">{error || "Memuat..."}</p>
      </main>
    );
  }

  // Klaim hanya untuk role yang boleh mengedit tiket (staf IT), konsisten
  // dengan validasi backend.
  const canClaim =
    canEditTicket(user.role) &&
    (ticket.status === "unassigned" ||
      (ticket.status === "assigned" &&
        (ticket.assigned_to === user.id ||
          (ticket.assignees || []).some((a) => a.user_id === user.id))));
  const canResolve = ticket.status === "claimed" && ticket.claimed_by === user.id;
  const canReassign = isLeaderOrAdmin && ticket.status === "claimed";
  // Analyst bisa review (close/reopen) sebagai QA — sama seperti leader.
  // Approve/reject pending_approval tetap leader/admin.
  const canReview = (isLeaderOrAdmin || user.role === "analyst") && ticket.status === "resolved";
  const canApprove = isLeaderOrAdmin && ticket.status === "pending_approval";
  // Leader bisa mengatur tim pengerja (maks 2) selama tiket belum selesai.
  const canManageAssignees =
    isLeaderOrAdmin && ticket.status !== "closed" && ticket.status !== "pending_approval";
  const showAnalysis = !!token && canSignoff(user.role) && ticket.status !== "closed";
  const hasAnalysis = !!stripHtml(ticket.analysis_notes);
  const assignedList =
    ticket.assignees && ticket.assignees.length > 0
      ? ticket.assignees.map((a) => ({ id: a.user_id, name: a.name || "-" }))
      : ticket.assigned_to_name
      ? [{ id: ticket.assigned_to || "", name: ticket.assigned_to_name }]
      : [];

  return (
    <div className="relative z-0 flex h-screen bg-transparent font-[family-name:var(--font-body)]">
      <Sidebar />
      <main className="flex-1 overflow-y-auto slim-scroll">
        <PageHeader
          title={ticket.title}
          subtitle={`${ticket.ticket_code ? ticket.ticket_code + " · " : ""}${STATUS_LABEL[ticket.status]}`}
          actions={[
            ...(ticket.ticket_type === "project"
              ? [{ label: "Buka Project", href: `/project/${ticket.id}`, variant: "primary" as const }]
              : []),
            // Cetak dokumen persetujuan analisa — tersedia sebelum tiket
            // diklaim, untuk staf/leader/admin (bukan pelapor).
            ...(ticket.status !== "closed" && canSignoff(user.role)
              ? [{
                  label: "🖨️ Cetak Persetujuan Analisa",
                  href: `/tickets/${ticket.id}/print-analysis`,
                  variant: "secondary" as const,
                }]
              : []),
            // Cetak BAST hanya untuk yang MENERBITKAN dokumen (staf IT/leader/
            // admin). Pelapor memegang hasil scan bertanda tangan yang
            // diunggah balik oleh staf.
            ...(ticket.status === "closed" && canSignoff(user.role)
              ? [{
                  label: "🖨️ Cetak BAST",
                  href: `/tickets/${ticket.id}/print`,
                  variant: "primary" as const,
                }]
              : []),
            ...(isAdmin ? [{ label: "🗑️ Hapus Tiket", onClick: () => setShowDeleteModal(true), variant: "danger" as const }] : []),
            { label: "← Kembali ke Daftar Tiket", href: "/tickets", variant: "secondary" as const },
          ]}
        />

        {/* Modal konfirmasi hapus tiket */}
        {showDeleteModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
            <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-xl">
              <h2 className="mb-2 text-base font-semibold text-text-primary">Hapus Tiket</h2>
              <p className="mb-4 text-sm text-text-muted">
                Tiket tidak akan benar-benar dihapus dari database — hanya ditandai sebagai dihapus dan tersimpan di log admin.
              </p>
              <div className="mb-4">
                <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-text-muted">
                  Alasan penghapusan (opsional)
                </label>
                <textarea
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  rows={3}
                  className="w-full rounded-md border border-border bg-card-hover px-3 py-2 text-sm text-text-primary outline-none focus:border-red-400"
                  placeholder="Masukkan alasan penghapusan..."
                />
              </div>
              <div className="flex justify-end gap-3">
                <button
                  onClick={() => setShowDeleteModal(false)}
                  disabled={deleting}
                  className="rounded-md border border-border bg-card px-4 py-2 text-sm font-medium text-text-primary hover:bg-card-hover disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  onClick={handleDeleteTicket}
                  disabled={deleting}
                  className="rounded-md bg-red-500 px-4 py-2 text-sm font-semibold text-white hover:bg-red-600 disabled:opacity-50"
                >
                  {deleting ? "Menghapus..." : "Ya, Hapus Tiket"}
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="w-full px-6 py-6 sm:px-10">
          {error && (
            <div className="mb-5 rounded-md border border-red/30 bg-red/10 px-4 py-2.5 text-sm text-red">
              {error}
            </div>
          )}

          <div className="ticket-layout">
            {/* ================= Kolom kiri: konten & aksi ================= */}
            <div className="min-w-0 space-y-5">
              {/* ---- Kartu utama tiket ---- */}
              <div className="rounded-lg border border-border bg-card p-6">
                <div className="mb-4 flex items-start justify-between gap-4">
                  <h1 className="font-[family-name:var(--font-display)] text-lg font-semibold text-text-primary">
                    {ticket.title}
                  </h1>
                  <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-border px-3 py-1 font-[family-name:var(--font-display)] text-[11px] uppercase tracking-wide text-text-muted">
                    <span className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[ticket.status]}`} />
                    {STATUS_LABEL[ticket.status]}
                  </span>
                </div>

                <div
                  className="rich-content text-sm leading-relaxed text-text-secondary"
                  dangerouslySetInnerHTML={{ __html: ticket.description }}
                />

                {isLeaderOrAdmin && ticket.status !== "closed" && (
                  <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border pt-4">
                    {!showEditDeadline && (
                      <button
                        onClick={() => {
                          setEditDeadline(
                            ticket.sla_deadline
                              ? new Date(ticket.sla_deadline).toISOString().slice(0, 16)
                              : ""
                          );
                          setShowEditDeadline(true);
                        }}
                        className="text-xs text-accent hover:underline"
                      >
                        Ubah Deadline
                      </button>
                    )}
                    {!showEditTicket && (
                      <button onClick={handleOpenEdit} className="text-xs text-accent hover:underline">
                        ✏️ Edit Tiket
                      </button>
                    )}
                  </div>
                )}

                {showEditDeadline && (
                  <form
                    onSubmit={handleUpdateDeadline}
                    className="mt-4 rounded-md border border-border bg-card-hover p-3"
                  >
                    <input
                      type="datetime-local"
                      required
                      value={editDeadline}
                      onChange={(e) => setEditDeadline(e.target.value)}
                      className={`${inputClass} mb-2`}
                    />
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        disabled={actionLoading}
                        className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-card hover:bg-accent/80 disabled:opacity-50"
                      >
                        Simpan
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowEditDeadline(false)}
                        className="rounded-md border border-border px-3 py-1.5 text-xs text-text-muted"
                      >
                        Batal
                      </button>
                    </div>
                  </form>
                )}

                {showEditTicket && (
                  <form
                    onSubmit={handleSubmitEdit}
                    className="mt-4 rounded-md border border-border bg-card-hover p-4"
                  >
                    <h3 className={formTitleClass}>Edit Tiket</h3>

                    <div className="mb-3">
                      <label className={labelClass}>Judul</label>
                      <input
                        required
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className={inputClass}
                      />
                    </div>

                    <div className="mb-3">
                      <label className={labelClass}>Deskripsi</label>
                      <RichTextEditor
                        value={editDescription}
                        onChange={setEditDescription}
                        placeholder="Deskripsi tiket..."
                      />
                    </div>

                    <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className={labelClass}>Kategori</label>
                        <select
                          required
                          value={editCategoryId}
                          onChange={(e) => setEditCategoryId(e.target.value)}
                          className={inputClass}
                        >
                          {categories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className={labelClass}>Prioritas</label>
                        <select
                          value={editPriority}
                          onChange={(e) =>
                            setEditPriority(e.target.value as "low" | "medium" | "high" | "urgent")
                          }
                          className={inputClass}
                        >
                          <option value="low">Rendah</option>
                          <option value="medium">Sedang</option>
                          <option value="high">Tinggi</option>
                          <option value="urgent">Mendesak</option>
                        </select>
                      </div>
                    </div>

                    <div className="flex gap-2">
                      <button
                        type="submit"
                        disabled={actionLoading}
                        className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-card hover:bg-accent/80 disabled:opacity-50"
                      >
                        Simpan Perubahan
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowEditTicket(false)}
                        className="rounded-md border border-border px-4 py-2 text-xs text-text-muted"
                      >
                        Batal
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* ---- Aksi sesuai status & peran ---- */}
              {canApprove && (
                <div className="grid gap-4 md:grid-cols-2">
                  <form onSubmit={handleApprove} className="rounded-lg border border-accent/20 bg-accent/5 p-5">
                    <h3 className={formTitleClass}>Setujui Tiket</h3>
                    <select
                      value={approveStaffId}
                      onChange={(e) => setApproveStaffId(e.target.value)}
                      className={`${inputClass} mb-3`}
                    >
                      <option value="">-- Biarkan terbuka (unassigned) --</option>
                      {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                    {approveStaffId && (
                      <>
                        <select
                          value={approveStaffId2}
                          onChange={(e) => setApproveStaffId2(e.target.value)}
                          className={`${inputClass} mb-2`}
                        >
                          <option value="">-- Cukup satu staf --</option>
                          {staff.filter((s) => s.id !== approveStaffId).map((s) => (
                            <option key={s.id} value={s.id}>{s.name}</option>
                          ))}
                        </select>
                        <p className="mb-3 text-[11px] text-text-muted/60">
                          Maksimal 2 staf. Keduanya bisa mengklaim tiket ini.
                        </p>
                      </>
                    )}
                    <div className="mb-4">
                      <label className={labelClass}>Deadline (opsional)</label>
                      <input
                        type="datetime-local"
                        value={approveDeadline}
                        onChange={(e) => setApproveDeadline(e.target.value)}
                        className={inputClass}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={actionLoading}
                      className="w-full rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-card hover:bg-accent/80 disabled:opacity-50"
                    >
                      {actionLoading ? "Memproses..." : "Setujui Tiket"}
                    </button>
                  </form>

                  <form onSubmit={handleReject} className="rounded-lg border border-red-900/40 bg-red-950/20 p-5">
                    <h3 className={formTitleClass}>Tolak Tiket</h3>
                    <textarea
                      required
                      placeholder="Alasan penolakan"
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      rows={4}
                      className={`${inputClass} mb-4`}
                    />
                    <button
                      type="submit"
                      disabled={actionLoading}
                      className="w-full rounded-md bg-red-500 px-4 py-2.5 text-sm font-semibold text-text-primary hover:bg-red-400 disabled:opacity-50"
                    >
                      {actionLoading ? "Memproses..." : "Tolak Tiket"}
                    </button>
                  </form>
                </div>
              )}

              {canClaim && (
                <div className="rounded-lg border border-accent/20 bg-accent/5 p-5">
                  <p className="mb-3 text-sm text-text-secondary">
                    Tiket ini siap dikerjakan. Klaim untuk mulai menanganinya.
                  </p>
                  <button
                    onClick={handleClaim}
                    disabled={actionLoading}
                    className="w-full rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-card hover:bg-accent/80 disabled:opacity-50 sm:w-auto"
                  >
                    {actionLoading ? "Memproses..." : "Klaim Tiket Ini"}
                  </button>
                </div>
              )}

              {canResolve && (
                <div className="mb-6">
                  <button
                    onClick={() => setShowResolveModal(true)}
                    className="w-full rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-card transition-all duration-150 hover:bg-accent/80"
                  >
                    Selesaikan Tiket
                  </button>
                </div>
              )}

              {canReassign && (
                <Collapsible title="Reassign Paksa" defaultOpen={false} badge={<span className="text-xs text-amber">Tindakan Admin</span>}>
                  <form onSubmit={handleReassign}>
                    <select
                      required
                      value={reassignStaffId}
                      onChange={(e) => setReassignStaffId(e.target.value)}
                      className={`${inputClass} mb-3`}
                    >
                      <option value="">-- Pilih staf pengganti --</option>
                      {staff
                        .filter((s) => s.id !== ticket.claimed_by)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                    </select>
                    <textarea
                      required
                      placeholder="Alasan reassign (misal: staf berhalangan)"
                      value={reassignReason}
                      onChange={(e) => setReassignReason(e.target.value)}
                      rows={2}
                      className={`${inputClass} mb-4`}
                    />
                    <button
                      type="submit"
                      disabled={actionLoading}
                      className="w-full rounded-md bg-amber px-4 py-2.5 text-sm font-semibold text-card transition-all duration-150 hover:bg-amber/80 disabled:opacity-50"
                    >
                      {actionLoading ? "Memproses..." : "Reassign Sekarang"}
                    </button>
                  </form>
                </Collapsible>
              )}

              {canReview && (
                <div className="grid gap-4 lg:grid-cols-2">
                  <form onSubmit={handleClose} className="rounded-lg border border-accent/30 bg-accent/5 p-5">
                    <h3 className={formTitleClass}>Review Sesuai → Close Tiket</h3>
                    <div className="mb-3">
                      <RichTextEditor
                        value={reviewMessage}
                        onChange={setReviewMessage}
                        placeholder="Catatan review (opsional)..."
                      />
                    </div>
                    <div className="mb-4">
                      <label className="mb-1.5 block text-xs font-medium text-text-muted">
                        Lampiran bukti review (opsional)
                      </label>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => setReviewFiles(Array.from(e.target.files || []))}
                        className="w-full text-sm text-text-secondary file:mr-3 file:rounded-md file:border-0 file:bg-accent/20 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-accent hover:file:bg-accent/30"
                      />
                      {reviewFiles.length > 0 && (
                        <p className="mt-1 text-[11px] text-text-muted">{reviewFiles.length} file dipilih</p>
                      )}
                    </div>
                    <button
                      type="submit"
                      disabled={actionLoading}
                      className="w-full rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-card transition-all duration-150 hover:bg-accent/80 disabled:opacity-50"
                    >
                      {actionLoading ? "Memproses..." : "Sudah Sesuai → Close Tiket"}
                    </button>
                  </form>

                  <form onSubmit={handleReopen} className="rounded-lg border border-red-900/40 bg-red-950/20 p-5">
                    <h3 className={formTitleClass}>Belum Sesuai → Reopen</h3>
                    <textarea
                      required
                      placeholder="Alasan reopen (kenapa hasil belum sesuai)"
                      value={reopenReason}
                      onChange={(e) => setReopenReason(e.target.value)}
                      rows={4}
                      className={`${inputClass} mb-4`}
                    />
                    <button
                      type="submit"
                      disabled={actionLoading}
                      className="w-full rounded-md bg-red-500 px-4 py-2.5 text-sm font-semibold text-text-primary transition-all duration-150 hover:bg-red-400 disabled:opacity-50"
                    >
                      {actionLoading ? "Memproses..." : "Reopen Tiket"}
                    </button>
                  </form>
                </div>
              )}

              {ticket.status === "closed" && (
                <div className="rounded-lg border border-accent/20 bg-accent/5 px-4 py-3 text-sm text-accent">
                  Tiket ini sudah selesai dan ditutup.
                </div>
              )}

              {/* ---- Dokumen pendukung (dropdown) ---- */}
              {attachments.length > 0 && (
                <Collapsible
                  title="Dokumen Pendukung"
                  defaultOpen={false}
                  badge={<span className="text-xs text-text-muted">{attachments.length} berkas</span>}
                >
                  <div className="space-y-3">
                    {attachments.map((att) => (
                      <PdfAttachmentCard
                        key={att.id}
                        attachment={att}
                        fileUrl={getTicketAttachmentUrl(ticket.id, att.id)}
                        token={token || undefined}
                      />
                    ))}
                  </div>
                </Collapsible>
              )}

              {/* ---- Tim pengerja (dropdown) ---- */}
              {canManageAssignees && (
                <Collapsible
                  title="Tim Pengerja"
                  defaultOpen={false}
                  badge={<span className="text-xs text-text-muted">{assigneeIds.length}/2 staf</span>}
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    {[0, 1].map((slot) => (
                      <div key={slot}>
                        <label className={labelClass}>
                          {slot === 0 ? "Staf utama" : "Staf kedua (opsional)"}
                        </label>
                        <select
                          value={assigneeIds[slot] || ""}
                          onChange={(e) => {
                            const next = [...assigneeIds];
                            if (e.target.value) next[slot] = e.target.value;
                            else next.splice(slot, 1);
                            // Buang duplikat & sisakan 2 slot terisi berurutan.
                            const cleaned: string[] = [];
                            for (const id of next) {
                              if (id && !cleaned.includes(id)) cleaned.push(id);
                            }
                            setAssigneeIds(cleaned.slice(0, 2));
                          }}
                          className={inputClass}
                        >
                          <option value="">
                            {slot === 0 ? "-- Belum ditugaskan --" : "-- Kosong --"}
                          </option>
                          {staff
                            .filter((s) => !assigneeIds.includes(s.id) || assigneeIds[slot] === s.id)
                            .map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                        </select>
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => handleSaveAssignees(assigneeIds)}
                      disabled={assigneeSaving}
                      className="rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-card transition-all duration-150 hover:bg-accent/80 disabled:opacity-50"
                    >
                      {assigneeSaving ? "Menyimpan..." : "Simpan Tim Pengerja"}
                    </button>
                    {assigneeMsg && <span className="text-[11px] text-text-muted">{assigneeMsg}</span>}
                  </div>
                </Collapsible>
              )}

              {/* ---- Analisa staf IT (dropdown) + dokumen persetujuan analisa ---- */}
              {showAnalysis && (
                <Collapsible
                  title="Analisa / Catatan Staf IT"
                  defaultOpen={false}
                  badge={
                    <span className={`text-xs ${hasAnalysis ? "text-accent" : "text-text-muted"}`}>
                      {hasAnalysis ? "Terisi" : "Belum diisi"}
                    </span>
                  }
                >
                  <form onSubmit={handleSaveAnalysis}>
                    <p className="mb-3 text-[11px] text-text-muted/80">
                      Isi hasil analisa, lalu cetak dokumen persetujuan lewat tombol di header.
                      Scan bertanda tangan pelapor wajib diunggah sebelum tiket diklaim bila gate aktif.
                    </p>
                    <RichTextEditor
                      value={analysisNotes}
                      onChange={setAnalysisNotes}
                      placeholder="Tuliskan hasil analisa / catatan penanganan..."
                    />
                    <label className="mt-3 flex cursor-pointer items-center gap-2.5 text-xs text-text-secondary">
                      <input
                        type="checkbox"
                        checked={
                          analysisRequired === null
                            ? Boolean(categories.find((c) => c.id === ticket.category_id)?.requires_analysis_approval)
                            : analysisRequired
                        }
                        onChange={(e) => setAnalysisRequired(e.target.checked)}
                        className="h-4 w-4 accent-[var(--accent-teal)]"
                      />
                      Wajibkan persetujuan analisa sebelum klaim
                      {analysisRequired === null && (
                        <span className="text-text-muted">(ikut pengaturan kategori)</span>
                      )}
                    </label>
                    <div className="mt-3 flex items-center gap-3">
                      <button
                        type="submit"
                        disabled={analysisSaving}
                        className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-card transition-all duration-150 hover:bg-accent/80 disabled:opacity-50"
                      >
                        {analysisSaving ? "Menyimpan..." : "Simpan Analisa"}
                      </button>
                      {analysisMsg && <span className="text-xs text-text-muted">{analysisMsg}</span>}
                    </div>
                  </form>

                  <div className="mt-5 border-t border-border pt-5">
                    <SignoffPanel
                      token={token!}
                      ticketId={ticket.id}
                      isClosed={false}
                      reporterName={ticket.created_by_name}
                      canDelete={isAdmin}
                      canUpload={canSignoff(user.role)}
                      docType="analysis"
                      title="Persetujuan Analisa"
                    />
                  </div>
                </Collapsible>
              )}

              {/* Dokumen persetujuan analisa tetap terlihat walau form analisa
                  disembunyikan (tiket closed / bukan staf). */}
              {!!token && !showAnalysis && (
                <Collapsible title="Persetujuan Analisa" defaultOpen={false}>
                  <SignoffPanel
                    token={token}
                    ticketId={ticket.id}
                    isClosed={false}
                    reporterName={ticket.created_by_name}
                    canDelete={isAdmin}
                    canUpload={canSignoff(user.role)}
                    docType="analysis"
                    title="Persetujuan Analisa"
                  />
                </Collapsible>
              )}

              {/* ---- Bukti serah-terima (BAST) ---- */}
              {!!token && (
                <Collapsible title="Bukti Serah-Terima (BAST)" defaultOpen={ticket.status === "closed"}>
                  <SignoffPanel
                    token={token}
                    ticketId={ticket.id}
                    isClosed={ticket.status === "closed"}
                    reporterName={ticket.created_by_name}
                    canDelete={isAdmin}
                    canUpload={canSignoff(user.role)}
                  />
                </Collapsible>
              )}

              {/* ---- Rating: hanya untuk pelapor asli, setelah tiket closed ---- */}
              {ticket.status === "closed" && ticket.created_by === user.id && (
                <div className="rounded-lg border border-border bg-card p-5">
                  {rating ? (
                    <>
                      <p className="mb-2 font-[family-name:var(--font-display)] text-xs uppercase tracking-wide text-text-muted">
                        Penilaian Kamu
                      </p>
                      <div className="mb-2 flex gap-1">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <span key={n} className={n <= rating.score ? "text-amber" : "text-border"}>
                            ★
                          </span>
                        ))}
                      </div>
                      {rating.comment && <p className="text-sm text-text-secondary">{rating.comment}</p>}
                    </>
                  ) : (
                    <form onSubmit={handleSubmitRating}>
                      <h3 className={formTitleClass}>Beri Penilaian</h3>
                      <div className="mb-3 flex gap-1 text-2xl">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <button
                            key={n}
                            type="button"
                            aria-label={`${n} bintang`}
                            onClick={() => setRatingScore(n)}
                            className={n <= ratingScore ? "text-amber" : "text-border hover:text-text-secondary"}
                          >
                            ★
                          </button>
                        ))}
                      </div>
                      <textarea
                        placeholder="Komentar (opsional)"
                        value={ratingComment}
                        onChange={(e) => setRatingComment(e.target.value)}
                        rows={2}
                        className={`${inputClass} mb-3`}
                      />
                      <button
                        type="submit"
                        disabled={ratingSubmitting || ratingScore === 0}
                        className="w-full rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-card transition-all duration-150 hover:bg-accent/80 disabled:opacity-50 sm:w-auto"
                      >
                        {ratingSubmitting ? "Mengirim..." : "Kirim Penilaian"}
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>

            {/* ================= Kolom kanan: komentar / chat ================= */}
            <aside className="ticket-aside" aria-label="Informasi dan komentar tiket">
              {/* ---- Informasi tiket (dropdown) ---- */}
              <Collapsible
                title="Informasi Tiket"
                className="shrink-0"
                bodyClassName="max-h-[40vh] overflow-y-auto slim-scroll"
                badge={<span className="text-xs text-text-muted">{ticket.priority}</span>}
              >
                <dl className="grid grid-cols-2 gap-x-6 gap-y-4 font-[family-name:var(--font-display)] text-xs">
                  <InfoItem label="Kategori" value={categories.find((c) => c.id === ticket.category_id)?.name || "-"} />
                  <InfoItem label="Prioritas" value={ticket.priority} />
                  <InfoItem label="Reopen Count" value={`${ticket.reopen_count}x`} />
                  <InfoItem label="Dibuat Oleh" value={ticket.created_by_name || "-"} sub={fmtFull(ticket.created_at)} />
                  {ticket.created_for_name && (
                    <InfoItem label="Atas Permintaan" value={ticket.created_for_name} />
                  )}
                  {assignedList.length > 0 && (
                    <div>
                      <dt className="mb-0.5 uppercase tracking-wide text-text-muted/60">Ditugaskan Ke</dt>
                      <dd className="space-y-1 text-text-primary">
                        {assignedList.map((a, idx) => (
                          <span key={a.id || idx} className="flex items-center gap-1.5">
                            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-border text-[9px] text-text-primary">
                              {idx + 1}
                            </span>
                            {a.name}
                          </span>
                        ))}
                      </dd>
                      {ticket.assigned_at && (
                        <dd className="text-[10px] text-text-muted/60">{fmtFull(ticket.assigned_at)}</dd>
                      )}
                    </div>
                  )}
                  {ticket.claimed_by_name && (
                    <InfoItem
                      label="Diklaim / Dikerjakan Oleh"
                      value={ticket.claimed_by_name}
                      sub={ticket.claimed_at ? fmtFull(ticket.claimed_at) : undefined}
                    />
                  )}
                  {ticket.sla_deadline && (
                    <InfoItem label="SLA Deadline" value={fmtFull(ticket.sla_deadline)} valueClass="text-amber" />
                  )}
                  {ticket.last_resolved_at && (
                    <InfoItem label="Diselesaikan Pukul" value={fmtFull(ticket.last_resolved_at)} />
                  )}
                  {ticket.closed_by_name && (
                    <InfoItem
                      label="Ditutup Oleh"
                      value={ticket.closed_by_name}
                      sub={ticket.closed_at ? fmtFull(ticket.closed_at) : undefined}
                    />
                  )}
                </dl>
              </Collapsible>

              <div className="ticket-chat">
                <ChatPanel
                  comments={comments}
                  currentUserId={user.id}
                  value={commentMessage}
                  onChange={setCommentMessage}
                  onSend={submitComment}
                  sending={commentSubmitting}
                />
              </div>
            </aside>
          </div>
        </div>
      </main>

      {showResolveModal && canResolve && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setShowResolveModal(false)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
              <div>
                <p className={formTitleClass}>Selesaikan Tiket</p>
                <p className="text-[11px] text-text-muted">Jelaskan penanganan yang sudah dilakukan.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowResolveModal(false)}
                className="rounded-md border border-border p-1.5 text-text-muted transition-colors hover:bg-border hover:text-text-primary"
                aria-label="Tutup"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleResolve} className="flex-1 overflow-y-auto p-5">
              <RichTextEditor
                value={resolveMessage}
                onChange={setResolveMessage}
                placeholder="Jelaskan bagaimana masalah ini diselesaikan... bisa sisipkan gambar langsung di sini"
              />
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => setResolveFiles(Array.from(e.target.files || []))}
                className="mt-3 w-full text-xs text-text-muted file:mr-3 file:rounded-md file:border-0 file:bg-border file:px-3 file:py-2 file:text-xs file:text-text-primary"
              />
              <p className="mb-4 mt-1.5 text-[11px] text-text-muted/60">
                Lampiran opsional. Gambar bukti bisa diunggah di sini atau disisipkan langsung di dalam keterangan lewat tombol 🖼 pada editor.
              </p>
              <button
                type="submit"
                disabled={actionLoading}
                className="w-full rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-card transition-all duration-150 hover:bg-accent/80 disabled:opacity-50"
              >
                {actionLoading ? "Menyimpan..." : "Selesaikan Tiket"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

/* ==========================================================================
   Komponen pendukung
   ========================================================================== */

function InfoItem({ label, value, sub, valueClass }: {
  label: string; value: string; sub?: string; valueClass?: string;
}) {
  return (
    <div>
      <dt className="mb-0.5 uppercase tracking-wide text-text-muted/60">{label}</dt>
      <dd className={valueClass || "text-text-primary"}>{value}</dd>
      {sub && <dd className="text-[10px] text-text-muted/60">{sub}</dd>}
    </div>
  );
}

function Collapsible({ title, badge, defaultOpen = true, className = "", bodyClassName = "", children }: {
  title: string; badge?: ReactNode; defaultOpen?: boolean;
  className?: string; bodyClassName?: string; children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Saat tertutup, isi tidak boleh bisa difokus lewat keyboard.
  useEffect(() => {
    const el = bodyRef.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (el) el.inert = !open;
  }, [open]);

  return (
    <div className={`collapsible rounded-lg border border-border bg-card ${className}`} data-open={open}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
      >
        <span className="font-[family-name:var(--font-display)] text-sm font-semibold text-text-primary">
          {title}
        </span>
        <span className="flex items-center gap-3">
          {badge}
          <span className="collapsible-chevron text-text-muted" aria-hidden="true">▸</span>
        </span>
      </button>
      <div className="collapsible-body">
        <div className="collapsible-inner" ref={bodyRef}>
          <div className={`border-t border-border p-5 ${bodyClassName}`}>{children}</div>
        </div>
      </div>
    </div>
  );
}

function ChatPanel({ comments, currentUserId, value, onChange, onSend, sending }: {
  comments: TicketComment[]; currentUserId: string;
  value: string; onChange: (v: string) => void;
  onSend: () => void; sending: boolean;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const lastCount = useRef(-1);

  // Gulir ke pesan terbaru hanya saat jumlah pesan berubah
  // (pertama kali langsung, selanjutnya halus).
  useEffect(() => {
    if (comments.length === lastCount.current) return;
    const first = lastCount.current === -1;
    lastCount.current = comments.length;
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: first ? "auto" : "smooth" });
  }, [comments.length]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h2 className="font-[family-name:var(--font-display)] text-sm font-semibold text-text-primary">
          Riwayat &amp; Komentar
        </h2>
        <span className="text-xs text-text-muted">{comments.length} pesan</span>
      </div>

      <div ref={listRef} className="slim-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
        {comments.length === 0 && (
          <p className="text-sm text-text-muted">Belum ada komentar. Mulai diskusi tiket di sini.</p>
        )}
        {comments.map((c) => {
          const isOwn = c.user_id === currentUserId;
          const typeLabel =
            c.comment_type && c.comment_type !== "general_comment"
              ? COMMENT_TYPE_LABEL[c.comment_type] || c.comment_type
              : null;
          return (
            <div key={c.id} className={`comment-container${isOwn ? " own" : ""}`}>
              <div className="comment-bubble">
                <div className="comment-header">
                  <span className={`comment-user-name user-${colorIndex(c.user_id)}`}>
                    {isOwn ? "Anda" : c.user_name}
                  </span>
                  <span className="flex items-center gap-2">
                    {typeLabel && (
                      <span className="rounded bg-card-hover px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-text-muted">
                        {typeLabel}
                      </span>
                    )}
                    <span className="comment-timestamp">{fmtShort(c.created_at)}</span>
                  </span>
                </div>
                <div
                  className="comment-message rich-content"
                  dangerouslySetInnerHTML={{ __html: c.message }}
                />
                {c.attachments && c.attachments.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {c.attachments.map((a) => (
                      <a
                        key={a.id}
                        href={fileBase() + a.file_url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={fileBase() + a.file_url}
                          alt="Lampiran"
                          className="h-16 w-16 rounded-md border border-border object-cover"
                        />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <form
        className="flex gap-2 border-t border-border p-3"
        onSubmit={(e) => { e.preventDefault(); onSend(); }}
      >
        <textarea
          className={`${inputClass} resize-none`}
          rows={2}
          placeholder="Tulis komentar…"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              onSend();
            }
          }}
        />
        <button
          type="submit"
          disabled={sending || !value.trim()}
          className="self-end rounded-md bg-accent px-3 py-2.5 text-sm font-medium text-white transition-all duration-150 disabled:opacity-50 hover:enabled:bg-accent/90"
        >
          {sending ? "…" : "Kirim"}
        </button>
      </form>
    </div>
  );
}