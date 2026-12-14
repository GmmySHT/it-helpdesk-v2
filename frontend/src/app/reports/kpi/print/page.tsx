"use client";

/**
 * Dokumen cetak Laporan KPI Staf.
 *
 * Kenapa halaman ini terpisah dari /reports/kpi: halaman itu dashboard
 * (kartu, filter, tombol unduh). Yang dicetak untuk penilaian staf harus
 * berbentuk laporan resmi — kop, identitas staf, ringkasan angka, lalu
 * RINCIAN pekerjaan (nomor tiket + judul, dan setiap daily task beserta
 * solusinya). Karena itu dokumen ini memuat data dari endpoint
 * /reports/kpi/detail, bukan menata ulang tampilan dashboard.
 *
 * Parameter URL: ?from=YYYY-MM-DD&to=YYYY-MM-DD&staff_id=<uuid>
 * Tanpa staff_id = laporan seluruh staf (satu bagian per orang).
 *
 * Halaman ini sengaja tanpa Sidebar dan memakai toolbar ber-class "no-print"
 * supaya hasil cetak bersih.
 */

import { Suspense, useEffect, useState } from "react";
import ReportLetterhead from "@/components/report-letterhead";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Lock } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import {
  getStaffKPIDetail,
  StaffKPIDetailPayload,
  StaffKPIDetail,
  KPITicketRow,
  KPIDailyRow,
  KPIProjectRow,
  KPIProjectTaskRow,
  listCoordinators,
} from "@/lib/api";
import { INSTITUTION_ADDRESS, INSTITUTION_CONTACT } from "@/lib/institution";

const ROLE_LABEL: Record<string, string> = {
  it_support: "IT Support",
  analyst: "Analyst",
  programmer: "Programmer",
  devops: "DevOps",
  leader: "Kepala IT",
  admin: "Koordinator IT",
  pelapor: "Pelapor",
};

const PRIORITY_LABEL: Record<string, string> = {
  low: "Rendah",
  medium: "Sedang",
  high: "Tinggi",
  urgent: "Mendesak",
};

const STATUS_LABEL: Record<string, string> = {
  pending_approval: "Menunggu Persetujuan",
  unassigned: "Belum Ditugaskan",
  assigned: "Menunggu Diklaim",
  claimed: "Sedang Dikerjakan",
  resolved: "Menunggu Review",
  closed: "Selesai",
};

function formatDate(iso?: string) {
  if (!iso) return "-";
  // task_date datang sebagai "YYYY-MM-DD" — jangan diubah lewat new Date()
  // karena akan bergeser satu hari pada zona waktu negatif.
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split("-");
    return `${d}/${m}/${y}`;
  }
  return new Date(iso).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

function formatTime(iso?: string) {
  if (!iso) return "-";
  return new Date(iso).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatMinutes(v?: number | null) {
  if (v === null || v === undefined) return "-";
  const n = Math.round(v);
  if (n < 60) return `${n} mnt`;
  const h = Math.floor(n / 60);
  const m = n % 60;
  return m ? `${h}j ${m}m` : `${h}j`;
}

function KpiPrintInner() {
  const router = useRouter();
  const params = useSearchParams();
  const { user, token, isLoading } = useAuth();

  // Periode default = bulan berjalan. Tanpa ini, membuka halaman cetak
  // langsung (tanpa ?from=&to=) menghasilkan "Semua periode", dan kop
  // laporan tidak menyebut rentang waktu sama sekali — tidak layak cetak.
  const defaultRange = (() => {
    const d = new Date();
    const first = new Date(d.getFullYear(), d.getMonth(), 1);
    const iso = (x: Date) =>
      new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    return { from: iso(first), to: iso(d) };
  })();

  const [from, setFrom] = useState(params.get("from") || defaultRange.from);
  const [to, setTo] = useState(params.get("to") || defaultRange.to);
  const [staffId, setStaffId] = useState(params.get("staff_id") || "");

  const [data, setData] = useState<StaffKPIDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Daftar staf diambil dari laporan ringkas periode yang sama — hanya staf
  // yang punya pekerjaan di periode itu yang perlu muncul di dropdown.
  const [staffOptions, setStaffOptions] = useState<StaffKPIDetail[]>([]);

  // Leader IT diambil dari role leader di sistem, bukan nama hardcode.
  const [leaderName, setLeaderName] = useState("");

  useEffect(() => {
    if (!isLoading && !user) router.push("/login");
  }, [isLoading, user, router]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    listCoordinators(token)
      .then((users) => {
        if (!cancelled && users.length) setLeaderName(users[0].name);
      })
      .catch(() => {
        /* leader belum ada — kolom TTD tetap kosong */
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Daftar pilihan staf harus tetap lengkap meskipun laporan sedang difilter
  // ke satu orang. Kalau diambil dari respons yang sudah difilter, dropdown
  // hanya berisi satu nama dan pengguna tidak bisa pindah staf tanpa kembali
  // ke halaman dashboard.
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    getStaffKPIDetail(token, from || undefined, to || undefined)
      .then((d) => {
        if (!cancelled) setStaffOptions(d.details);
      })
      .catch(() => {
        /* daftar pilihan gagal dimuat — dropdown cukup berisi "Semua staf" */
      });
    return () => {
      cancelled = true;
    };
  }, [token, from, to]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    getStaffKPIDetail(token, from || undefined, to || undefined, staffId || undefined)
      .then((d) => {
        if (cancelled) return;
        setData(d);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Gagal memuat laporan");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, from, to, staffId]);

  if (isLoading || (!data && loading)) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-white">
        <p className="text-sm text-neutral-600">{error || "Memuat laporan..."}</p>
      </main>
    );
  }

  const details = data?.details || [];
  // Cakupan dari server: staf IT hanya boleh melihat dirinya sendiri, jadi
  // pemilih staf tidak ditampilkan. `!== false` menjaga kompatibilitas balasan
  // lama yang belum punya field ini.
  const canViewAll = data?.can_view_all !== false;

  return (
    <div className="min-h-screen bg-white text-black print:bg-white">
      {/* Toolbar — tidak ikut tercetak */}
      <div className="no-print sticky top-0 z-10 flex flex-wrap items-end gap-3 border-b border-neutral-200 bg-neutral-50 px-6 py-3">
        {canViewAll ? (
          <div>
            <label className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-neutral-500">
              Staf
            </label>
            <select
              value={staffId}
              onChange={(e) => setStaffId(e.target.value)}
              className="min-w-[220px] rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">Semua staf</option>
              {staffOptions.map((d) => (
                <option key={d.staff.staff_id} value={d.staff.staff_id}>
                  {d.staff.staff_name}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div>
            <label className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-neutral-500">
              Staf
            </label>
            <div className="flex items-center gap-1.5 rounded-md border border-neutral-300 bg-neutral-100 px-3 py-2 text-sm text-neutral-700">
              <Lock className="h-3.5 w-3.5 text-neutral-500" />
              {user?.name} (Anda)
            </div>
          </div>
        )}
        <div>
          <label className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-neutral-500">
            Dari
          </label>
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-neutral-500">
            Sampai
          </label>
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm"
          />
        </div>
        <button
          onClick={() => window.print()}
          className="rounded-md bg-black px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-800"
        >
          Cetak / Simpan PDF
        </button>
        <Link
          href={`/reports/kpi${from || to || staffId ? "?" + new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}), ...(staffId ? { staff_id: staffId } : {}) }).toString() : ""}`}
          className="rounded-md border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-100"
        >
          ← Kembali
        </Link>
        {error && <span className="text-xs text-red-700">{error}</span>}
      </div>

      <main className="mx-auto max-w-[210mm] px-8 py-10 print:px-0 print:py-0">
        {details.length === 0 && (
          <p className="text-sm text-neutral-600">
            Tidak ada pekerjaan tercatat pada periode ini.
          </p>
        )}

        {details.map((d, idx) => (
          <StaffSection
            key={d.staff.staff_id}
            detail={d}
            period={{ from, to }}
            pageBreak={idx > 0}
            docIndex={idx}
            leaderName={leaderName}
          />
        ))}
      </main>
    </div>
  );
}

function StaffSection({
  detail,
  period,
  pageBreak,
  docIndex,
  leaderName,
}: {
  detail: StaffKPIDetail;
  period: { from: string; to: string };
  pageBreak: boolean;
  docIndex: number;
  leaderName: string;
}) {
  const s = detail.staff;
  const tickets = detail.tickets || [];
  const analyzed = detail.analyzed_tickets || [];
  const created = detail.created_tickets || [];
  const dailies = detail.daily_tasks || [];
  const projects = detail.projects || [];
  const projectTasks = detail.project_tasks || [];
  // A. Rincian Tiket: tiket dikerjakan + tiket dibuat analis (dedupe by ticket_code).
  const ticketMap = new Map<string, KPITicketRow>();
  for (const t of tickets) ticketMap.set(t.ticket_code, t);
  for (const t of created) if (!ticketMap.has(t.ticket_code)) ticketMap.set(t.ticket_code, t);
  const allTickets = Array.from(ticketMap.values());

  const periode =
    period.from && period.to
      ? `${formatDate(period.from)} s.d. ${formatDate(period.to)}`
      : period.from
      ? `Sejak ${formatDate(period.from)}`
      : period.to
      ? `Sampai ${formatDate(period.to)}`
      : "Semua periode";

  return (
    <section className={pageBreak ? "print:break-before-page mb-10" : "mb-10"}>
      {/* Kop dokumen formal — logo instansi + identitas + garis ganda */}
      <ReportLetterhead
        title="Laporan Kinerja (KPI) Staf IT"
        address={INSTITUTION_ADDRESS}
        contact={INSTITUTION_CONTACT}
      />

      {/* Blok identitas dokumen — format laporan formal */}
      <table className="mb-5 w-full border-collapse text-xs">
        <tbody>
          <tr>
            <td className="w-[18%] py-1 font-semibold">Nomor</td>
            <td className="py-1">KPI/{new Date().getFullYear()}/{String(docIndex + 1).padStart(3, "0")}</td>
            <td className="w-[18%] py-1 font-semibold">Perihal</td>
            <td className="py-1">Laporan Kinerja Staf IT</td>
          </tr>
          <tr>
            <td className="py-1 font-semibold">Lampiran</td>
            <td className="py-1">{allTickets.length + analyzed.length + dailies.length} item</td>
            <td className="py-1 font-semibold">Tanggal</td>
            <td className="py-1">{new Date().toLocaleDateString("id-ID", { day: "2-digit", month: "long", year: "numeric" })}</td>
          </tr>
        </tbody>
      </table>

      {/* Identitas staf + periode */}
      <table className="mb-5 w-full border-collapse text-sm">
        <tbody>
          <tr>
            <td className="w-[26%] border border-neutral-300 px-3 py-1.5 font-semibold">
              Nama Staf
            </td>
            <td className="border border-neutral-300 px-3 py-1.5">{s.staff_name}</td>
            <td className="w-[20%] border border-neutral-300 px-3 py-1.5 font-semibold">
              Periode
            </td>
            <td className="border border-neutral-300 px-3 py-1.5">{periode}</td>
          </tr>
          <tr>
            <td className="border border-neutral-300 px-3 py-1.5 font-semibold">Jabatan</td>
            <td className="border border-neutral-300 px-3 py-1.5">
              {ROLE_LABEL[s.role] || s.role}
            </td>
            <td className="border border-neutral-300 px-3 py-1.5 font-semibold">Departemen</td>
            <td className="border border-neutral-300 px-3 py-1.5">{s.department || "-"}</td>
          </tr>
        </tbody>
      </table>

      {/* Ringkasan angka */}
      <h2 className="mb-1.5 text-sm font-bold uppercase tracking-wide">Ringkasan Kinerja</h2>
      <table className="mb-5 w-full border-collapse text-sm">
        <tbody>
          <tr>
            <td className="w-[40%] border border-neutral-300 px-3 py-1.5">Tiket diselesaikan</td>
            <td className="border border-neutral-300 px-3 py-1.5 font-semibold">
              {s.tickets_resolved} tiket
            </td>
            <td className="w-[28%] border border-neutral-300 px-3 py-1.5">
              Rata-rata penyelesaian tiket
            </td>
            <td className="border border-neutral-300 px-3 py-1.5 font-semibold">
              {formatMinutes(s.avg_resolution_minutes)}
            </td>
          </tr>
          <tr>
            <td className="border border-neutral-300 px-3 py-1.5">Tiket dianalisa</td>
            <td className="border border-neutral-300 px-3 py-1.5 font-semibold">
              {s.tickets_analyzed ?? 0} tiket
            </td>
            <td className="border border-neutral-300 px-3 py-1.5">
              Tiket dibuat / diteruskan
            </td>
            <td className="border border-neutral-300 px-3 py-1.5 font-semibold">
              {s.tickets_created ?? 0} tiket
            </td>
          </tr>
          <tr>
            <td className="border border-neutral-300 px-3 py-1.5">Daily task diselesaikan</td>
            <td className="border border-neutral-300 px-3 py-1.5 font-semibold">
              {s.daily_tasks} pekerjaan
            </td>
            <td className="border border-neutral-300 px-3 py-1.5">Rata-rata durasi harian</td>
            <td className="border border-neutral-300 px-3 py-1.5 font-semibold">
              {formatMinutes(s.avg_daily_duration_minutes)}
            </td>
          </tr>
          <tr>
            <td className="border border-neutral-300 px-3 py-1.5">Total item pekerjaan</td>
            <td className="border border-neutral-300 px-3 py-1.5 font-semibold">
              {s.total_work_items} item
            </td>
            <td className="border border-neutral-300 px-3 py-1.5">Rata-rata respon harian</td>
            <td className="border border-neutral-300 px-3 py-1.5 font-semibold">
              {formatMinutes(s.avg_daily_response_minutes)}
            </td>
          </tr>
          <tr>
            <td className="border border-neutral-300 px-3 py-1.5">Kepatuhan SLA</td>
            <td className="border border-neutral-300 px-3 py-1.5 font-semibold">
              {s.sla_compliance_rate.toFixed(0)}%
            </td>
            <td className="border border-neutral-300 px-3 py-1.5">Tiket reopen</td>
            <td className="border border-neutral-300 px-3 py-1.5 font-semibold">
              {s.reopen_count} kali
            </td>
          </tr>
          <tr className="bg-neutral-50">
            <td className="border border-neutral-300 px-3 py-1.5">Project diikuti</td>
            <td className="border border-neutral-300 px-3 py-1.5 font-semibold">
              {s.project_joined ?? 0} project
            </td>
            <td className="border border-neutral-300 px-3 py-1.5">Project sebagai PIC</td>
            <td className="border border-neutral-300 px-3 py-1.5 font-semibold">
              {s.project_as_pic ?? 0} project
            </td>
          </tr>
          <tr className="bg-neutral-50">
            <td className="border border-neutral-300 px-3 py-1.5" colSpan={2}>
              Tugas project selesai (terpisah dari tiket)
            </td>
            <td className="border border-neutral-300 px-3 py-1.5 font-semibold" colSpan={2}>
              {s.project_tasks_done ?? 0} tugas
            </td>
          </tr>
        </tbody>
      </table>

      {/* Rincian tiket */}
      <h2 className="mb-1.5 text-sm font-bold uppercase tracking-wide">
        A. Rincian Tiket ({allTickets.length})
      </h2>
      {allTickets.length === 0 ? (
        <p className="mb-5 border border-neutral-300 px-3 py-2 text-sm text-neutral-600">
          Tidak ada tiket pada periode ini.
        </p>
      ) : (
        <table className="mb-5 w-full border-collapse text-[11px]">
          <thead>
            <tr className="bg-neutral-100">
              <th className="border border-neutral-300 px-2 py-1.5 text-left">No</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Kode</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Judul Pekerjaan</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Kategori</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Prioritas</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Dibuat Oleh</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Diedit Oleh</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Selesai</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-right">Durasi</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-center">SLA</th>
            </tr>
          </thead>
          <tbody>
            {allTickets.map((t: KPITicketRow, i: number) => (
              <tr key={`${t.ticket_code}-${i}`}>
                <td className="border border-neutral-300 px-2 py-1.5">{i + 1}</td>
                <td className="border border-neutral-300 px-2 py-1.5 font-[family-name:var(--font-display)]">
                  {t.ticket_code}
                </td>
                <td className="border border-neutral-300 px-2 py-1.5">{t.title}</td>
                <td className="border border-neutral-300 px-2 py-1.5">{t.category_name}</td>
                <td className="border border-neutral-300 px-2 py-1.5">
                  {PRIORITY_LABEL[t.priority] || t.priority}
                </td>
                <td className="border border-neutral-300 px-2 py-1.5">
                  {t.created_by_name || "-"}
                </td>
                <td className="border border-neutral-300 px-2 py-1.5">
                  {t.updated_by_name || "-"}
                </td>
                <td className="border border-neutral-300 px-2 py-1.5">
                  {formatDate(t.resolved_at)}
                </td>
                <td className="border border-neutral-300 px-2 py-1.5 text-right">
                  {formatMinutes(t.minutes)}
                </td>
                <td className="border border-neutral-300 px-2 py-1.5 text-center">
                  {t.sla_compliant ? "Ya" : "Tidak"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {/* Rincian tiket yang dianalisa — untuk analyst yang tidak mengklaim
          tiket, ini satu-satunya bukti kontribusinya di laporan. */}
      <h2 className="mb-1.5 text-sm font-bold uppercase tracking-wide">
        B. Rincian Tiket Dianalisa ({analyzed.length})
      </h2>
      {analyzed.length === 0 ? (
        <p className="mb-5 border border-neutral-300 px-3 py-2 text-sm text-neutral-600">
          Tidak ada tiket yang dianalisa pada periode ini.
        </p>
      ) : (
        <table className="mb-5 w-full border-collapse text-[11px]">
          <thead>
            <tr className="bg-neutral-100">
              <th className="border border-neutral-300 px-2 py-1.5 text-left">No</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Kode</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Judul Pekerjaan</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Kategori</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Prioritas</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Status</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Dibuat Oleh</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Selesai</th>
            </tr>
          </thead>
          <tbody>
            {analyzed.map((t: KPITicketRow, i: number) => (
              <tr key={`an-${t.ticket_code}-${i}`}>
                <td className="border border-neutral-300 px-2 py-1.5">{i + 1}</td>
                <td className="border border-neutral-300 px-2 py-1.5 font-[family-name:var(--font-display)]">
                  {t.ticket_code}
                </td>
                <td className="border border-neutral-300 px-2 py-1.5">{t.title}</td>
                <td className="border border-neutral-300 px-2 py-1.5">{t.category_name}</td>
                <td className="border border-neutral-300 px-2 py-1.5">
                  {PRIORITY_LABEL[t.priority] || t.priority}
                </td>
                <td className="border border-neutral-300 px-2 py-1.5">
                  {STATUS_LABEL[t.status] || t.status}
                </td>
                <td className="border border-neutral-300 px-2 py-1.5">
                  {t.created_by_name || "-"}
                </td>
                <td className="border border-neutral-300 px-2 py-1.5">
                  {formatDate(t.resolved_at)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {/* Rincian daily task */}
      <h2 className="mb-1.5 text-sm font-bold uppercase tracking-wide">
        C. Rincian Daily Task ({dailies.length})
      </h2>
      {dailies.length === 0 ? (
        <p className="mb-5 border border-neutral-300 px-3 py-2 text-sm text-neutral-600">
          Tidak ada daily task pada periode ini.
        </p>
      ) : (
        <table className="mb-5 w-full border-collapse text-[11px]">
          <thead>
            <tr className="bg-neutral-100">
              <th className="border border-neutral-300 px-2 py-1.5 text-left">No</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Tanggal</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Pelapor / Unit</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Kendala</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Solusi</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-center">Jam</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-right">Respon</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-right">Durasi</th>
            </tr>
          </thead>
          <tbody>
            {dailies.map((d: KPIDailyRow, i: number) => (
              <tr key={`${d.task_date}-${i}`}>
                <td className="border border-neutral-300 px-2 py-1.5">{i + 1}</td>
                <td className="border border-neutral-300 px-2 py-1.5">
                  {formatDate(d.task_date)}
                </td>
                <td className="border border-neutral-300 px-2 py-1.5">
                  {d.reporter_name}
                  {d.unit_name ? (
                    <span className="block text-[10px] text-neutral-600">{d.unit_name}</span>
                  ) : null}
                </td>
                <td className="border border-neutral-300 px-2 py-1.5">
                  {d.issue}
                  {d.detail ? (
                    <span className="block text-[10px] text-neutral-600">{d.detail}</span>
                  ) : null}
                </td>
                <td className="border border-neutral-300 px-2 py-1.5">{d.solution || "-"}</td>
                <td className="border border-neutral-300 px-2 py-1.5 text-center whitespace-nowrap">
                  {formatTime(d.complain_at)}–{formatTime(d.end_at)}
                </td>
                <td className="border border-neutral-300 px-2 py-1.5 text-right">
                  {formatMinutes(d.response_minutes)}
                </td>
                <td className="border border-neutral-300 px-2 py-1.5 text-right">
                  {formatMinutes(d.duration_minutes)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {/* Rincian project — kontribusi project dicatat terpisah dari tiket. */}
      <h2 className="mb-1.5 text-sm font-bold uppercase tracking-wide">
        D. Rincian Project Diikuti ({projects.length})
      </h2>
      {projects.length === 0 ? (
        <p className="mb-5 border border-neutral-300 px-3 py-2 text-sm text-neutral-600">
          Tidak ada project pada periode ini.
        </p>
      ) : (
        <table className="mb-5 w-full border-collapse text-[11px]">
          <thead>
            <tr className="bg-neutral-100">
              <th className="border border-neutral-300 px-2 py-1.5 text-left">No</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Kode</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Judul Project</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Peran</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Status</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-right">Task Selesai</th>
            </tr>
          </thead>
          <tbody>
            {projects.map((pr: KPIProjectRow, i: number) => (
              <tr key={`${pr.ticket_code}-${i}`}>
                <td className="border border-neutral-300 px-2 py-1.5">{i + 1}</td>
                <td className="border border-neutral-300 px-2 py-1.5 font-mono">{pr.ticket_code}</td>
                <td className="border border-neutral-300 px-2 py-1.5">{pr.title}</td>
                <td className="border border-neutral-300 px-2 py-1.5">
                  {pr.member_role === 'pic' ? 'PIC' : 'Anggota'}
                </td>
                <td className="border border-neutral-300 px-2 py-1.5">{pr.project_status}</td>
                <td className="border border-neutral-300 px-2 py-1.5 text-right">{pr.tasks_done}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2 className="mb-1.5 text-sm font-bold uppercase tracking-wide">
        E. Rincian Tugas Project Selesai ({projectTasks.length})
      </h2>
      {projectTasks.length === 0 ? (
        <p className="mb-5 border border-neutral-300 px-3 py-2 text-sm text-neutral-600">
          Tidak ada tugas project selesai pada periode ini.
        </p>
      ) : (
        <table className="mb-5 w-full border-collapse text-[11px]">
          <thead>
            <tr className="bg-neutral-100">
              <th className="border border-neutral-300 px-2 py-1.5 text-left">No</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Project</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Tugas</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Milestone</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Selesai</th>
            </tr>
          </thead>
          <tbody>
            {projectTasks.map((tr: KPIProjectTaskRow, i: number) => (
              <tr key={`${tr.ticket_code}-${tr.title}-${i}`}>
                <td className="border border-neutral-300 px-2 py-1.5">{i + 1}</td>
                <td className="border border-neutral-300 px-2 py-1.5 font-mono">
                  {tr.ticket_code}
                  <span className="block text-[10px] text-neutral-600">{tr.project_title}</span>
                </td>
                <td className="border border-neutral-300 px-2 py-1.5">{tr.title}</td>
                <td className="border border-neutral-300 px-2 py-1.5">{tr.milestone || "-"}</td>
                <td className="border border-neutral-300 px-2 py-1.5">{formatDate(tr.completed_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {/* Tanda tangan — Kepala IT mengetahui, Direktur RS menetapkan. */}
      <div className="mt-8 grid grid-cols-2 gap-10 text-center text-sm">
        <div>
          <p className="mb-32">Mengetahui, Kepala IT</p>
          <p className="border-t border-black pt-1 font-semibold">
            {leaderName || "(...........................)"}
          </p>
        </div>
        <div>
          <p className="mb-32">Menetapkan, Direktur RS</p>
          <p className="border-t border-black pt-1 font-semibold">
            ...........................
          </p>
        </div>
      </div>

      <p className="mt-8 border-t border-neutral-300 pt-2 text-[10px] text-neutral-500">
        Dokumen ini dicetak dari sistem pada {new Date().toLocaleString("id-ID")}. Angka
        ringkasan dihitung dari tiket yang diklaim staf dan daily task yang dicatatnya pada
        periode tersebut. Kontribusi project (bagian D dan E) dicatat terpisah dan tidak
        dimasukkan ke angka tiket, SLA, maupun waktu respon.
      </p>
    </section>
  );
}

export default function KpiPrintPage() {
  // useSearchParams butuh Suspense boundary saat halaman di-prerender.
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-white">
          <p className="text-sm text-neutral-600">Memuat laporan...</p>
        </main>
      }
    >
      <KpiPrintInner />
    </Suspense>
  );
}
