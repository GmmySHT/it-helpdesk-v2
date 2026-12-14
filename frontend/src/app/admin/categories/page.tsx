"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import PageHeader from "@/components/page-header";
import { Sidebar } from "@/components/sidebar";
import {
  Category,
  listCategories,
  updateCategoryApprovalGate,
  createCategory,
  updateCategory,
  deleteCategory,
} from "@/lib/api";
import { Plus, Pencil, Trash2, X, Check } from "lucide-react";

export default function AdminCategoriesPage() {
  const router = useRouter();
  const { user, token, isLoading } = useAuth();
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);

  // modal state
  const [showModal, setShowModal] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [formName, setFormName] = useState("");
  const [formDesc, setFormDesc] = useState("");
  const [formCode, setFormCode] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) router.push("/login");
  }, [isLoading, user, router]);

  useEffect(() => {
    if (!token) return;
    listCategories(token)
      .then((d) => setCategories(d || []))
      .catch((err) => setError(err instanceof Error ? err.message : "Gagal memuat kategori"));
  }, [token]);

  async function toggleGate(cat: Category) {
    if (!token) return;
    setSavingId(cat.id);
    setError("");
    try {
      const updated = await updateCategoryApprovalGate(token, cat.id, !cat.requires_analysis_approval);
      setCategories((prev) => prev.map((c) => (c.id === cat.id ? updated : c)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan pengaturan");
    } finally {
      setSavingId(null);
    }
  }

  function openCreate() {
    setEditId(null);
    setFormName("");
    setFormDesc("");
    setFormCode("");
    setShowModal(true);
  }

  function openEdit(cat: Category) {
    setEditId(cat.id);
    setFormName(cat.name);
    setFormDesc(cat.description || "");
    setFormCode(cat.code || "");
    setShowModal(true);
  }

  async function handleSave() {
    if (!token || !formName.trim()) return;
    setSaving(true);
    setError("");
    try {
      if (editId) {
        const updated = await updateCategory(token, editId, formName, formDesc);
        setCategories((prev) => prev.map((c) => (c.id === editId ? updated : c)));
      } else {
        const created = await createCategory(token, formName, formDesc, formCode);
        setCategories((prev) => [...prev, created]);
      }
      setShowModal(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan kategori");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(cat: Category) {
    if (!token) return;
    if (!confirm(`Hapus kategori "${cat.name}"? Tidak bisa dibatalkan.`)) return;
    setSavingId(cat.id);
    setError("");
    try {
      await deleteCategory(token, cat.id);
      setCategories((prev) => prev.filter((c) => c.id !== cat.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menghapus kategori");
    } finally {
      setSavingId(null);
    }
  }

  return (
    <div className="flex h-screen bg-transparent">
      <Sidebar />
      <main className="flex-1 overflow-y-auto px-6 py-8 slim-scroll">
        <PageHeader
          title="Pengaturan Kategori"
          subtitle="Kelola kategori tiket dan default persetujuan analisa."
        />

        {error && (
          <p className="mb-4 rounded-md border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-600">
            {error}
          </p>
        )}

        <div className="mb-4 flex justify-end">
          <button
            onClick={openCreate}
            className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white transition hover:bg-accent/90"
          >
            <Plus className="h-4 w-4" />
            Tambah Kategori
          </button>
        </div>

        <div className="overflow-hidden rounded-lg border border-border bg-card/80">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-card-hover/60 text-xs uppercase tracking-wide text-text-muted">
              <tr>
                <th className="px-4 py-3">Kode</th>
                <th className="px-4 py-3">Nama Kategori</th>
                <th className="px-4 py-3">Deskripsi</th>
                <th className="px-4 py-3">Wajib Persetujuan Analisa</th>
                <th className="px-4 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {categories.map((cat) => (
                <tr key={cat.id} className="border-b border-border/60 last:border-0">
                  <td className="px-4 py-3 font-[family-name:var(--font-display)] text-accent">
                    {cat.code || "-"}
                  </td>
                  <td className="px-4 py-3">{cat.name}</td>
                  <td className="px-4 py-3 text-text-muted max-w-xs truncate">{cat.description || "-"}</td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={Boolean(cat.requires_analysis_approval)}
                      aria-label={`Wajibkan persetujuan analisa untuk ${cat.name}`}
                      disabled={savingId === cat.id}
                      onClick={() => toggleGate(cat)}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 disabled:opacity-50 ${
                        cat.requires_analysis_approval ? "bg-accent" : "bg-border"
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform duration-200 ${
                          cat.requires_analysis_approval ? "translate-x-5" : "translate-x-0.5"
                        }`}
                      />
                    </button>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-1">
                      <button
                        onClick={() => openEdit(cat)}
                        disabled={savingId === cat.id}
                        className="inline-flex items-center justify-center rounded p-1.5 text-text-muted hover:bg-card-hover hover:text-text-primary disabled:opacity-50"
                        title="Edit"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => handleDelete(cat)}
                        disabled={savingId === cat.id}
                        className="inline-flex items-center justify-center rounded p-1.5 text-text-muted hover:bg-red-500/10 hover:text-red-500 disabled:opacity-50"
                        title="Hapus"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {categories.length === 0 && !error && (
            <p className="px-4 py-6 text-center text-sm text-text-muted">Belum ada kategori.</p>
          )}
        </div>

        <p className="mt-4 text-xs text-text-muted">
          Toggle ini adalah default untuk tiket baru di kategori tersebut. Ticketing
          individual tetap bisa dioverride lewat form Analisa di halaman tiket.
        </p>

        {/* Modal Create/Edit */}
        {showModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
            <div className="w-full max-w-md rounded-lg border border-border bg-card p-6 shadow-xl">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-lg font-semibold">
                  {editId ? "Edit Kategori" : "Tambah Kategori"}
                </h3>
                <button onClick={() => setShowModal(false)} className="text-text-muted hover:text-text-primary">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-text-muted">Nama Kategori *</label>
                  <input
                    type="text"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="w-full rounded-md border border-border bg-card-hover px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
                    placeholder="Contoh: Jaringan"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-text-muted">Deskripsi</label>
                  <input
                    type="text"
                    value={formDesc}
                    onChange={(e) => setFormDesc(e.target.value)}
                    className="w-full rounded-md border border-border bg-card-hover px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
                    placeholder="Opsional"
                  />
                </div>
                {!editId && (
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-text-muted">Kode (Prefix)</label>
                    <input
                      type="text"
                      value={formCode}
                      onChange={(e) => setFormCode(e.target.value.toUpperCase())}
                      maxLength={10}
                      className="w-full rounded-md border border-border bg-card-hover px-3 py-2 text-sm font-mono text-text-primary outline-none focus:border-accent"
                      placeholder="AUTO jika kosong"
                    />
                    <p className="mt-1 text-[11px] text-text-muted">
                      Maks 10 karakter, akan jadi prefix kode tiket.
                    </p>
                  </div>
                )}
              </div>
              <div className="mt-6 flex justify-end gap-2">
                <button
                  onClick={() => setShowModal(false)}
                  className="rounded-md border border-border px-4 py-2 text-sm text-text-muted hover:bg-card-hover"
                >
                  Batal
                </button>
                <button
                  onClick={handleSave}
                  disabled={saving || !formName.trim()}
                  className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white transition hover:bg-accent/90 disabled:opacity-50"
                >
                  {saving ? "Menyimpan..." : (
                    <>
                      <Check className="h-4 w-4" />
                      Simpan
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
