"use client";

import { useEffect, useState, FormEvent, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { isReporter, isSupervisor } from "@/lib/roles";
import { useNotificationsContext } from "@/lib/notifications-context";
import { Sidebar } from "@/components/sidebar";
import PageHeader from "@/components/page-header";
import { AlertTriangle } from "lucide-react";
import { RichTextEditor } from "@/components/rich-text-editor";
import {
  Ticket,
  Category,
  User,
  listTickets,
  listCategories,
  listStaff,
  listReporters,
  listAllUsers,
  createTicket,
  uploadTicketAttachment,
} from "@/lib/api";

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

const STATUS_BADGE: Record<string, string> = {
  pending_approval: "bg-purple/10 text-purple border-purple/30",
  unassigned: "bg-text-muted/10 text-text-muted border-text-muted/30",
  assigned: "bg-amber/10 text-amber border-amber/30",
  claimed: "bg-amber/10 text-amber border-amber/30",
  resolved: "bg-blue/10 text-blue border-blue/30",
  closed: "bg-accent/10 text-accent border-accent/30",
};

const PRIORITY_LABEL: Record<string, string> = {
  low: "Rendah",
  medium: "Sedang",
  high: "Tinggi",
  urgent: "Mendesak",
};

const PRIORITY_BADGE: Record<string, string> = {
  low: "bg-text-muted/15 text-text-secondary border-text-muted/30",
  medium: "bg-blue/15 text-blue border-blue/30",
  high: "bg-amber/15 text-amber border-amber/30",
  urgent: "bg-red-500/15 text-red-400 border-red-500/30",
};

export function TicketsContent() {
  const { user, token, isLoading } = useAuth();
  const { lastMessageAt } = useNotificationsContext();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [staff, setStaff] = useState<User[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [reporters, setReporters] = useState<User[]>([]);
  const [statusFilter, setStatusFilter] = useState(() => searchParams.get("status") || "");
  const [staffFilter, setStaffFilter] = useState("");
  const [reporterFilter, setReporterFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [atRiskOnly, setAtRiskOnly] = useState(() => searchParams.get("at_risk") === "1");
  const [overdueOnly, setOverdueOnly] = useState(() => searchParams.get("overdue") === "1");
  const [viewMode, setViewMode] = useState<"assigned" | "all">("assigned");

  useEffect(() => {
    if (searchParams.get("create") === "1") setShowForm(true);
    const qs = searchParams.get("status") || "";
    setStatusFilter(qs);
    setAtRiskOnly(searchParams.get("at_risk") === "1");
    setOverdueOnly(searchParams.get("overdue") === "1");
  }, [searchParams]);
  const [error, setError] = useState("");

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [priority, setPriority] = useState<"low" | "medium" | "high" | "urgent">("medium");
  const [assignedTo, setAssignedTo] = useState("");
  const [assignedTo2, setAssignedTo2] = useState("");
  const [createdFor, setCreatedFor] = useState("");
  const [deadline, setDeadline] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);

  const isLeaderOrAdmin = isSupervisor(user?.role);
  // Analyst boleh membuat tiket persis seperti leader/admin: pilih pelapor,
  // staf penerima, dan deadline. (Backend juga sudah mengizinkan via canManageTicket.)
  const isFullTicketForm = isLeaderOrAdmin || user?.role === "analyst";

  useEffect(() => {
    if (!isLoading && !user) router.push("/login");
  }, [isLoading, user, router]);

  async function loadTickets() {
    if (!token || !user) return;
    try {
      // Tab "assigned": otomatis tampil tiket untuk user ini saja.
      // Tab "all": gunakan filter staffFilter jika ada (bisa kosong).
      const effectiveStaffFilter = viewMode === "assigned" ? user.id : (staffFilter || undefined);

      const data = await listTickets(token, {
        status: atRiskOnly || overdueOnly ? undefined : (statusFilter || undefined),
        reporterId: reporterFilter || undefined,
        assigneeId: effectiveStaffFilter,
        atRisk: atRiskOnly || undefined,
        overdue: overdueOnly || undefined,
      });
      setTickets(data || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat tiket");
    }
  }

  useEffect(() => {
    if (!token) return;
    loadTickets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, statusFilter, reporterFilter, staffFilter, atRiskOnly, overdueOnly, viewMode]);

  // Data pendukung (kategori, daftar staf, daftar pelapor) tidak bergantung
  // pada filter — dimuat sekali per sesi, bukan setiap kali filter berubah.
  useEffect(() => {
    if (!token) return;
    listCategories(token).then((d) => setCategories(d || [])).catch(() => {});
    listStaff(token).then((d) => setStaff(d || [])).catch(() => {});
    listReporters(token).then((d) => setReporters(d || [])).catch(() => {});
    listAllUsers(token).then((d) => setUsers(d || [])).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    if (!token || lastMessageAt === 0) return;
    loadTickets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastMessageAt]);

  function handleFileSelect(file: File) {
    const MAX_SIZE = 10 * 1024 * 1024; // 10 MB
    if (!file.type.includes("pdf")) {
      setError("Hanya file PDF yang diperbolehkan");
      return;
    }
    if (file.size > MAX_SIZE) {
      setError(`Ukuran file terlalu besar. Maksimal 10 MB, Anda upload ${(file.size / 1024 / 1024).toFixed(1)} MB`);
      return;
    }
    setAttachmentFile(file);
    setError("");
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setError("");

    const plainText = description.replace(/<[^>]*>/g, "").trim();
    if (!plainText) {
      setError("Deskripsi wajib diisi");
      return;
    }

    setIsSubmitting(true);
    try {
      const created = await createTicket(token, {
        title,
        description,
        category_id: categoryId,
        priority,
        assigned_to: assignedTo || undefined,
        assigned_to_2: assignedTo2 || undefined,
        created_for: createdFor || undefined,
        deadline: deadline ? new Date(deadline).toISOString() : undefined,
      });

      // Upload attachment jika ada
      if (attachmentFile && created.id) {
        try {
          await uploadTicketAttachment(created.id, token, attachmentFile);
        } catch (err) {
          console.error("Upload gagal, tapi tiket sudah dibuat:", err);
        }
      }

      setTitle("");
      setDescription("");
      setCategoryId("");
      setPriority("medium");
      setAssignedTo("");
      setAssignedTo2("");
      setCreatedFor("");
      setDeadline("");
      setAttachmentFile(null);
      setUploadProgress(0);
      setShowForm(false);
      loadTickets();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membuat tiket");
    } finally {
      setIsSubmitting(false);
    }
  }

  if (isLoading || !user) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-transparent">
        <p className="text-sm text-text-muted">Memuat...</p>
      </main>
    );
  }

  const inputClass =
    "w-full rounded-md border border-border bg-card-hover px-3.5 py-2.5 text-sm text-text-primary placeholder-text-muted outline-none transition-all duration-150 focus:border-accent";
  const labelClass =
    "mb-1.5 block text-xs font-medium uppercase tracking-wide text-text-muted";

  const filteredTickets = tickets.filter((t) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      t.title.toLowerCase().includes(q) ||
      t.description.toLowerCase().includes(q) ||
      (t.ticket_code || "").toLowerCase().includes(q)
    );
  });

  function formatDateTime(iso?: string) {
    if (!iso) return null;
    return new Date(iso).toLocaleString("id-ID", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  return (
    <div className="relative z-0 flex h-screen bg-transparent font-[family-name:var(--font-body)]">
      <Sidebar />
      <main className="flex-1 overflow-y-auto slim-scroll">
        <PageHeader
          title="Daftar Tiket"
          subtitle="Kelola semua permintaan layanan IT"
          actions={[{
            label: showForm ? "Batal" : "+ Buat Tiket",
            onClick: () => setShowForm(!showForm),
            variant: showForm ? "secondary" as const : "primary" as const,
          }]}
        />
        <div className="w-full px-6 py-6 sm:px-10">

        {error && (
          <div className="mb-5 rounded-md border border-red/30 bg-red/10 px-4 py-2.5 text-sm text-red">
            {error}
          </div>
        )}

        {showForm && (
          <form
            onSubmit={handleCreate}
            className="mb-8 rounded-lg border border-border bg-card p-6"
          >
            <h2 className="mb-4 font-[family-name:var(--font-display)] text-sm font-semibold text-text-primary">
              Buat Tiket Baru
            </h2>

            <div className="mb-4">
              <label className={labelClass}>Judul</label>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className={inputClass}
              />
            </div>

            <div className="mb-4">
              <label className={labelClass}>Deskripsi</label>
              <RichTextEditor
                value={description}
                onChange={setDescription}
                placeholder="Jelaskan masalahnya... bisa sisipkan gambar langsung di sini"
              />
            </div>

            <div className="mb-4">
              <label className={labelClass}>Kategori</label>
              <select
                required
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className={inputClass}
              >
                <option value="">-- Pilih kategori --</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="mb-3">
              <label className={labelClass}>Prioritas</label>
              <select
                value={priority}
                onChange={(e) =>
                  setPriority(e.target.value as "low" | "medium" | "high" | "urgent")
                }
                className={inputClass}
              >
                <option value="low">Rendah</option>
                <option value="medium">Sedang</option>
                <option value="high">Tinggi</option>
                <option value="urgent">Mendesak</option>
              </select>
              <p className="mt-1 text-[11px] text-text-muted/60">
                Menentukan target waktu penyelesaian (SLA) sesuai aturan yang berlaku.
              </p>
            </div>

            {isFullTicketForm && (
              <div className="mb-5">
                <label className={labelClass}>
                  Buat untuk (atas permintaan user, opsional)
                </label>
                <select
                  value={createdFor}
                  onChange={(e) => setCreatedFor(e.target.value)}
                  className={inputClass}
                >
                  <option value="">-- Untuk diri sendiri --</option>
                  {reporters
                    .filter((u) => u.id !== user?.id)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                </select>
                <p className="mt-1 text-xs text-text-muted">
                  Tiket akan terlihat oleh user tersebut di daftar tiketnya.
                </p>
              </div>
            )}

            {isFullTicketForm && (
              <div className="mb-5">
                <label className={labelClass}>
                  Assign langsung ke staf (opsional)
                </label>
                <select
                  value={assignedTo}
                  onChange={(e) => setAssignedTo(e.target.value)}
                  className={inputClass}
                >
                  <option value="">-- Biarkan terbuka (unassigned) --</option>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                {assignedTo && (
                  <>
                    <label className={labelClass + " mt-4"}>
                      Staf kedua (opsional)
                    </label>
                    <select
                      value={assignedTo2}
                      onChange={(e) => setAssignedTo2(e.target.value)}
                      className={inputClass}
                    >
                      <option value="">-- Cukup satu staf --</option>
                      {staff
                        .filter((s) => s.id !== assignedTo)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                    </select>
                    <p className="mt-1 text-[11px] text-text-muted/60">
                      Maksimal 2 staf per tiket. Keduanya bisa mengklaim tiket.
                    </p>
                  </>
                )}
              </div>
            )}

            {isFullTicketForm && (
              <div className="mb-3">
                <label className={labelClass}>Deadline (opsional)</label>
                <input
                  type="datetime-local"
                  value={deadline}
                  onChange={(e) => setDeadline(e.target.value)}
                  className={inputClass}
                />
                <p className="mt-1 text-[11px] text-text-muted/60">
                  Kosongkan untuk hitung otomatis dari prioritas.
                </p>
              </div>
            )}

            <div className="mb-5">
              <label className={labelClass}>Dokumen Pendukung (opsional)</label>
              <div
                className="relative rounded-lg border-2 border-dashed border-border bg-card-hover p-6 text-center transition hover:border-accent/50"
                onDragOver={(e) => {
                  e.preventDefault();
                  e.currentTarget.classList.add("border-accent");
                }}
                onDragLeave={(e) => {
                  e.currentTarget.classList.remove("border-accent");
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.currentTarget.classList.remove("border-accent");
                  const file = e.dataTransfer.files?.[0];
                  if (file) handleFileSelect(file);
                }}
              >
                <input
                  type="file"
                  accept=".pdf"
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    if (file) handleFileSelect(file);
                  }}
                  id="file-upload"
                  className="hidden"
                />
                <label htmlFor="file-upload" className="cursor-pointer">
                  <div className="text-sm text-text-muted">
                    <p className="mb-1 font-medium">Drag & drop file PDF di sini</p>
                    <p className="text-xs">atau</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => document.getElementById("file-upload")?.click()}
                    className="mt-2 inline-block rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-card transition hover:bg-accent/80"
                  >
                    Pilih File
                  </button>
                </label>
                <p className="mt-2 text-[11px] text-text-muted/60">
                  Hanya PDF, maksimal 10 MB
                </p>
              </div>
              {attachmentFile && (
                <div className="mt-3 flex items-center justify-between rounded-lg bg-accent/10 p-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-text-primary">{attachmentFile.name}</p>
                    <p className="text-xs text-text-muted">{(attachmentFile.size / 1024).toFixed(1)} KB</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAttachmentFile(null)}
                    className="ml-2 shrink-0 text-sm font-semibold text-accent transition hover:text-accent/80"
                  >
                    Hapus
                  </button>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-card transition-all duration-150 hover:bg-accent/80 disabled:opacity-50"
            >
              {isSubmitting ? "Menyimpan..." : "Simpan Tiket"}
            </button>
          </form>
        )}

        {/* Tab: Assigned vs All */}
        <div className="mb-5 flex gap-2 border-b border-border">
          <button
            onClick={() => {
              setViewMode("assigned");
              setStaffFilter("");
            }}
            className={`px-4 py-2 text-sm font-medium transition-all ${
              viewMode === "assigned"
                ? "border-b-2 border-accent text-accent"
                : "text-text-muted hover:text-text-secondary"
            }`}
          >
            Tiket Ditugaskan Ke Saya
          </button>
          <button
            onClick={() => setViewMode("all")}
            className={`px-4 py-2 text-sm font-medium transition-all ${
              viewMode === "all"
                ? "border-b-2 border-accent text-accent"
                : "text-text-muted hover:text-text-secondary"
            }`}
          >
            Semua Tiket
          </button>
        </div>

        <div className="mb-4">
          <input
            type="text"
            placeholder="Cari tiket berdasarkan judul atau deskripsi..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className={inputClass}
          />
        </div>

        <div className="mb-5 flex flex-wrap items-center gap-2">
          {["", "pending_approval", "unassigned", "assigned", "claimed", "resolved", "closed"].map(
            (s) => (
              <button
                key={s}
                onClick={() => setStatusFilter(s)}
                className={`rounded-full border px-3 py-1 font-[family-name:var(--font-display)] text-[11px] uppercase tracking-wide transition-all duration-150 ${
                  statusFilter === s
                    ? "border-accent bg-accent/15 text-accent font-semibold"
                    : "border-border text-text-secondary hover:border-text-primary hover:text-text-primary hover:bg-card-hover"
                }`}
              >
                {s === "" ? "Semua" : STATUS_LABEL[s]}
              </button>
            )
          )}

          <button
            onClick={() => setOverdueOnly((v) => !v)}
            aria-pressed={overdueOnly}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-[family-name:var(--font-display)] text-[11px] uppercase tracking-wide transition-all duration-150 ${
              overdueOnly
                ? "border-red-500 bg-red-500/15 text-red-500 font-semibold"
                : "border-border text-text-secondary hover:border-red-500/50 hover:text-red-500 hover:bg-red-500/5"
            }`}
          >
            <AlertTriangle className="h-3 w-3" />
            Overdue
          </button>

          <select
            value={reporterFilter}
            onChange={(e) => setReporterFilter(e.target.value)}
            className="ml-auto rounded-md border border-border bg-card-hover px-3 py-1.5 text-xs text-text-primary outline-none focus:border-accent"
          >
            <option value="">Semua Pelapor</option>
            {reporters.map((u) => (
              <option key={u.id} value={u.id}>
                Pelapor: {u.name}
                {u.department ? ` — ${u.department}` : ""}
              </option>
            ))}
          </select>

          <select
            value={staffFilter}
            onChange={(e) => setStaffFilter(e.target.value)}
            disabled={viewMode === "assigned"}
            className="rounded-md border border-border bg-card-hover px-3 py-1.5 text-xs text-text-primary outline-none focus:border-accent disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <option value="">Semua Staf</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                Dikerjakan oleh: {s.name}
              </option>
            ))}
          </select>

          {(reporterFilter || staffFilter || statusFilter || overdueOnly || atRiskOnly) && (
            <button
              onClick={() => {
                setReporterFilter("");
                setStaffFilter("");
                setStatusFilter("");
                setOverdueOnly(false);
                setAtRiskOnly(false);
              }}
              className="rounded-md border border-border px-3 py-1.5 text-xs text-text-muted transition-all duration-150 hover:border-red/40 hover:text-red"
            >
              Reset filter
            </button>
          )}
        </div>

        <div className="overflow-hidden rounded-lg border border-border bg-card">
          {filteredTickets.length === 0 ? (
            <p className="p-8 text-center text-sm text-text-muted">
              {tickets.length === 0
                ? "Belum ada tiket."
                : "Tidak ada tiket yang cocok dengan pencarian."}
            </p>
          ) : (
            <ul className="divide-y divide-border-subtle">
              {filteredTickets.map((t) => (
                <li key={t.id}>
                  <Link
                    href={`/tickets/${t.id}`}
                    className="flex items-start gap-4 px-5 py-4 transition-all duration-150 hover:bg-card-hover"
                  >
                    <span
                      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[t.status]}`}
                    />
                    <div className="min-w-0 flex-1">
                      {/* Kode tiket (SIMRS-00019) ditampilkan sebelum judul
                          supaya staf & pelapor bisa menyebut satu nomor saat
                          berkomunikasi lewat WA/telepon. */}
                      {t.ticket_code && (
                        <p className="font-[family-name:var(--font-display)] text-[10px] uppercase tracking-wide text-accent">
                          {t.ticket_code}
                        </p>
                      )}
                      <p className="truncate text-sm font-medium text-text-primary">
                        {t.title}
                      </p>
                      <div className="mb-1 mt-1 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-full border px-2 py-0.5 font-[family-name:var(--font-display)] text-[10px] uppercase tracking-wide ${PRIORITY_BADGE[t.priority]}`}
                        >
                          {PRIORITY_LABEL[t.priority] || t.priority}
                        </span>
                        {t.reopen_count > 0 && (
                          <span className="rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 font-[family-name:var(--font-display)] text-[10px] uppercase tracking-wide text-red-400">
                            Reopen {t.reopen_count}x
                          </span>
                        )}
                        {t.created_for_name && (
                          <span className="rounded-full border border-tosca/30 bg-tosca/10 px-2 py-0.5 font-[family-name:var(--font-display)] text-[10px] uppercase tracking-wide text-tosca-light">
                            Untuk: {t.created_for_name}
                          </span>
                        )}
                        {t.has_signoff && (
                          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-[family-name:var(--font-display)] text-[10px] uppercase tracking-wide text-emerald-400">
                            BAST ✓
                          </span>
                        )}
                      </div>
                      {(t.created_by_name || t.claimed_by_name || t.last_resolved_at) && (
                        <p className="font-[family-name:var(--font-display)] text-[11px] text-text-muted">
                          {t.created_by_name && (
                            <>
                              Pelapor <span className="text-text-secondary">{t.created_by_name}</span>
                            </>
                          )}
                          {t.claimed_by_name && (
                            <>
                              {" · "}Dikerjakan oleh <span className="text-text-secondary">{t.claimed_by_name}</span>
                            </>
                          )}
                          {t.claimed_at && (
                            <> · Diklaim {formatDateTime(t.claimed_at)}</>
                          )}
                          {t.last_resolved_at && (
                            <> · Selesai {formatDateTime(t.last_resolved_at)}</>
                          )}
                        </p>
                      )}
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-2.5 py-1 font-[family-name:var(--font-display)] text-[10px] uppercase tracking-wide ${STATUS_BADGE[t.status]}`}
                    >
                      {STATUS_LABEL[t.status]}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
        </div>
      </main>
    </div>
  );
}
