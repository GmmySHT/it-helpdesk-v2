"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import PageHeader from "@/components/page-header";
import { Sidebar } from "@/components/sidebar";
import { useAuth } from "@/lib/auth-context";
import { isSupervisor } from "@/lib/roles";
import {
  Room, RoomBooking,
  listRooms, createRoom, updateRoom, deleteRoom,
  listRoomBookings, createRoomBooking, cancelRoomBooking,
} from "@/lib/api";
import { Calendar, Clock, MapPin, Users, Plus, Pencil, Trash2, X, CheckCircle2, DoorOpen, DoorClosed } from "lucide-react";

const inputClass = "w-full rounded-md border border-border bg-card-hover px-3.5 py-2.5 text-sm text-text-primary placeholder-text-muted outline-none transition-all duration-150 focus:border-accent";
const labelClass = "mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-text-muted";

function toLocalInput(d: Date) {
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 16);
}
function fmtDateTime(iso?: string) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("id-ID", { day:"2-digit", month:"short", year:"numeric", hour:"2-digit", minute:"2-digit" });
}
function fmtTime(iso?: string) {
  if (!iso) return "-";
  const d = new Date(iso);
  return d.toLocaleTimeString("id-ID", { hour:"2-digit", minute:"2-digit" });
}

type RoomForm = { name:string; location:string; description:string; capacity:string; is_active:boolean };
const emptyRoom: RoomForm = { name:"", location:"", description:"", capacity:"", is_active:true };

export default function RoomsPage() {
  const router = useRouter();
  const { user, token, isLoading } = useAuth();
  const canManage = isSupervisor(user?.role);

  const [rooms, setRooms] = useState<Room[]>([]);
  const [bookings, setBookings] = useState<RoomBooking[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // booking form
  const [roomId, setRoomId] = useState("");
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [start, setStart] = useState(() => toLocalInput(new Date()));
  const [end, setEnd] = useState(() => toLocalInput(new Date(Date.now()+60*60*1000)));
  const [savingBooking, setSavingBooking] = useState(false);

  // room CRUD
  const [showRoomForm, setShowRoomForm] = useState(false);
  const [editingRoom, setEditingRoom] = useState<Room | null>(null);
  const [roomForm, setRoomForm] = useState<RoomForm>(emptyRoom);
  const [savingRoom, setSavingRoom] = useState(false);

  const [filterRoom, setFilterRoom] = useState("");

  async function load() {
    if (!token) return;
    setLoading(true); setError("");
    try {
      const from = new Date(Date.now() - 24*60*60*1000).toISOString();
      const to = new Date(Date.now() + 14*24*60*60*1000).toISOString();
      const [rms, bks] = await Promise.all([
        listRooms(token, canManage),
        listRoomBookings(token, { from, to }),
      ]);
      const roomList = rms ?? [];
      setRooms(roomList);
      setBookings(bks ?? []);
      if (!roomId && roomList.length > 0) setRoomId(roomList.find(r=>r.is_active)?.id || roomList[0].id);
    } catch (e:any) {
      setError(e?.message || "Gagal memuat data ruangan");
    } finally { setLoading(false); }
  }

  useEffect(() => { if (!isLoading && !token) router.replace("/login"); }, [isLoading, token, router]);
  useEffect(() => { if (token) load(); }, [token]); // eslint-disable-line

  const visibleBookings = useMemo(() => {
    const now = Date.now() - 5*60*1000;
    return (bookings ?? [])
      .filter(b => b.status === "active")
      .filter(b => !filterRoom || b.room_id === filterRoom)
      .filter(b => new Date(b.end_time).getTime() >= now)
      .sort((a,b)=> new Date(a.start_time).getTime()-new Date(b.start_time).getTime());
  }, [bookings, filterRoom]);

  async function submitBooking(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setSavingBooking(true); setError(""); setNotice("");
    try {
      await createRoomBooking(token, {
        room_id: roomId,
        title: title.trim(),
        description: desc.trim(),
        start_time: new Date(start).toISOString(),
        end_time: new Date(end).toISOString(),
      });
      setTitle(""); setDesc("");
      setNotice("Booking berhasil dibuat.");
      await load();
    } catch (e:any) { setError(e?.message || "Gagal membuat booking"); }
    finally { setSavingBooking(false); }
  }

  async function onCancelBooking(b: RoomBooking) {
    if (!token) return;
    if (!confirm(`Batalkan booking "${b.title}"?`)) return;
    setError(""); setNotice("");
    try { await cancelRoomBooking(token, b.id); setNotice("Booking dibatalkan."); await load(); }
    catch(e:any){ setError(e?.message || "Gagal membatalkan booking"); }
  }

  function openCreateRoom() { setEditingRoom(null); setRoomForm(emptyRoom); setShowRoomForm(true); }
  function openEditRoom(rm: Room) {
    setEditingRoom(rm);
    setRoomForm({ name: rm.name, location: rm.location||"", description: rm.description||"", capacity: rm.capacity!=null?String(rm.capacity):"", is_active: rm.is_active });
    setShowRoomForm(true);
  }

  async function submitRoom(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setSavingRoom(true); setError(""); setNotice("");
    try {
      const payload = {
        name: roomForm.name.trim(),
        location: roomForm.location.trim(),
        description: roomForm.description.trim(),
        capacity: roomForm.capacity ? Number(roomForm.capacity) : null,
        is_active: roomForm.is_active,
      };
      if (editingRoom) await updateRoom(token, editingRoom.id, payload);
      else await createRoom(token, payload);
      setShowRoomForm(false); setEditingRoom(null); setRoomForm(emptyRoom);
      setNotice(editingRoom ? "Ruangan diperbarui." : "Ruangan ditambahkan.");
      await load();
    } catch (e:any) { setError(e?.message || "Gagal menyimpan ruangan"); }
    finally { setSavingRoom(false); }
  }

  async function onDeleteRoom(rm: Room) {
    if (!token) return;
    if (!confirm(`Hapus ruangan "${rm.name}"? Semua booking ruangan ini juga terhapus.`)) return;
    setError(""); setNotice("");
    try { await deleteRoom(token, rm.id); setNotice("Ruangan dihapus."); await load(); }
    catch(e:any){ setError(e?.message || "Gagal menghapus ruangan"); }
  }

  if (isLoading || !user) return null;

  return (
    <div className="flex min-h-screen bg-bg">
      <Sidebar />
      <main className="flex-1 overflow-y-auto">
        <PageHeader title="Booking Ruangan" subtitle="Lihat ketersediaan ruangan, buat booking, dan kelola jadwal pemakaian." />
        <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6">
          {error && <div className="rounded-md border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">{error}</div>}
          {notice && <div className="rounded-md border border-accent/30 bg-accent/10 px-4 py-3 text-sm text-accent">{notice}</div>}

          <div className="grid gap-6 xl:grid-cols-[1.3fr_1fr]">
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-[family-name:var(--font-display)] text-sm font-semibold uppercase tracking-wide text-text-primary">Status Ruangan</h2>
                {canManage && (
                  <button onClick={openCreateRoom} className="inline-flex items-center gap-2 rounded-md bg-accent px-3 py-2 text-xs font-semibold text-card hover:bg-accent/85">
                    <Plus className="h-4 w-4" /> Tambah Ruangan
                  </button>
                )}
              </div>

              {showRoomForm && canManage && (
                <form onSubmit={submitRoom} className="rounded-lg border border-border bg-card p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-semibold text-text-primary">{editingRoom ? "Edit Ruangan" : "Ruangan Baru"}</p>
                    <button type="button" onClick={() => { setShowRoomForm(false); setEditingRoom(null); }} className="text-text-muted hover:text-text-primary"><X className="h-4 w-4"/></button>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div><label className={labelClass}>Nama Ruangan</label><input className={inputClass} value={roomForm.name} onChange={e=>setRoomForm({...roomForm,name:e.target.value})} required /></div>
                    <div><label className={labelClass}>Lokasi</label><input className={inputClass} value={roomForm.location} onChange={e=>setRoomForm({...roomForm,location:e.target.value})} /></div>
                    <div><label className={labelClass}>Kapasitas</label><input className={inputClass} type="number" min="0" value={roomForm.capacity} onChange={e=>setRoomForm({...roomForm,capacity:e.target.value})} /></div>
                    <div className="flex items-end pb-2"><label className="inline-flex items-center gap-2 text-sm text-text-secondary"><input type="checkbox" checked={roomForm.is_active} onChange={e=>setRoomForm({...roomForm,is_active:e.target.checked})} /> Aktif</label></div>
                  </div>
                  <div><label className={labelClass}>Deskripsi</label><textarea className={inputClass} rows={2} value={roomForm.description} onChange={e=>setRoomForm({...roomForm,description:e.target.value})} /></div>
                  <div className="flex gap-2">
                    <button disabled={savingRoom} className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-card disabled:opacity-50">{savingRoom?"Menyimpan...":editingRoom?"Simpan Perubahan":"Tambah Ruangan"}</button>
                    <button type="button" onClick={()=>{setShowRoomForm(false);setEditingRoom(null);}} className="rounded-md border border-border px-4 py-2 text-sm text-text-secondary">Batal</button>
                  </div>
                </form>
              )}

              {loading ? <p className="text-sm text-text-muted">Memuat...</p> : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {rooms.map(rm => (
                    <div key={rm.id} className={`rounded-lg border p-4 ${rm.is_occupied ? "border-amber/40 bg-amber/5" : "border-accent/30 bg-accent/5"}`}>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            {rm.is_occupied ? <DoorClosed className="h-4 w-4 text-amber" /> : <DoorOpen className="h-4 w-4 text-accent" />}
                            <h3 className="font-semibold text-text-primary">{rm.name}</h3>
                            {!rm.is_active && <span className="rounded bg-text-muted/20 px-1.5 py-0.5 text-[10px] text-text-muted">Nonaktif</span>}
                          </div>
                          <p className="mt-1 text-xs text-text-muted flex items-center gap-1"><MapPin className="h-3 w-3"/>{rm.location || "-"} {rm.capacity ? `• ${rm.capacity} orang` : ""}</p>
                        </div>
                        <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${rm.is_occupied ? "bg-amber/20 text-amber" : "bg-accent/20 text-accent"}`}>
                          {rm.is_occupied ? "Dipakai" : "Kosong"}
                        </span>
                      </div>
                      {rm.is_occupied && rm.current_booking && (
                        <div className="mt-3 rounded-md border border-amber/20 bg-card/50 px-3 py-2 text-xs text-text-secondary">
                          <p className="font-medium text-text-primary">{rm.current_booking.title}</p>
                          <p>{rm.current_booking.user_name} • {fmtTime(rm.current_booking.start_time)} - {fmtTime(rm.current_booking.end_time)}</p>
                        </div>
                      )}
                      {rm.upcoming_bookings && rm.upcoming_bookings.length > 0 && (
                        <div className="mt-3 space-y-1">
                          <p className="text-[11px] uppercase tracking-wide text-text-muted">Jadwal mendatang</p>
                          {rm.upcoming_bookings.slice(0,3).map(b => (
                            <div key={b.id} className="text-xs text-text-secondary flex items-center gap-2">
                              <Clock className="h-3 w-3 text-text-muted" />
                              <span>{fmtDateTime(b.start_time)} — {b.title}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {canManage && (
                        <div className="mt-3 flex gap-2">
                          <button onClick={()=>openEditRoom(rm)} className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px] text-text-secondary hover:text-text-primary"><Pencil className="h-3 w-3"/>Edit</button>
                          <button onClick={()=>onDeleteRoom(rm)} className="inline-flex items-center gap-1 rounded border border-red-500/30 px-2 py-1 text-[11px] text-red-400 hover:bg-red-500/10"><Trash2 className="h-3 w-3"/>Hapus</button>
                        </div>
                      )}
                    </div>
                  ))}
                  {rooms.length === 0 && <p className="text-sm text-text-muted">Belum ada ruangan.</p>}
                </div>
              )}
            </section>

            <section className="space-y-4">
              <div className="rounded-lg border border-border bg-card p-4">
                <h2 className="mb-4 font-[family-name:var(--font-display)] text-sm font-semibold uppercase tracking-wide text-text-primary">Buat Booking</h2>
                <form onSubmit={submitBooking} className="space-y-3">
                  <div>
                    <label className={labelClass}>Ruangan</label>
                    <select className={inputClass} value={roomId} onChange={e=>setRoomId(e.target.value)} required>
                      <option value="">Pilih ruangan</option>
                      {rooms.filter(r=>r.is_active).map(r=> <option key={r.id} value={r.id}>{r.name}{r.location?` — ${r.location}`:""}</option>)}
                    </select>
                  </div>
                  <div><label className={labelClass}>Keperluan / Judul</label><input className={inputClass} value={title} onChange={e=>setTitle(e.target.value)} required placeholder="Contoh: Rapat tim IT" /></div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div><label className={labelClass}>Mulai</label><input className={inputClass} type="datetime-local" value={start} onChange={e=>setStart(e.target.value)} required /></div>
                    <div><label className={labelClass}>Selesai</label><input className={inputClass} type="datetime-local" value={end} onChange={e=>setEnd(e.target.value)} required /></div>
                  </div>
                  <div><label className={labelClass}>Catatan (opsional)</label><textarea className={inputClass} rows={2} value={desc} onChange={e=>setDesc(e.target.value)} /></div>
                  <button disabled={savingBooking || !roomId} className="w-full rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-card disabled:opacity-50">
                    {savingBooking ? "Menyimpan..." : "Booking Ruangan"}
                  </button>
                </form>
              </div>

              <div className="rounded-lg border border-border bg-card p-4">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h2 className="font-[family-name:var(--font-display)] text-sm font-semibold uppercase tracking-wide text-text-primary">Jadwal Booking</h2>
                  <select className="rounded-md border border-border bg-card-hover px-2 py-1.5 text-xs text-text-secondary" value={filterRoom} onChange={e=>setFilterRoom(e.target.value)}>
                    <option value="">Semua ruangan</option>
                    {rooms.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                </div>
                <div className="max-h-[520px] space-y-2 overflow-auto slim-scroll pr-1">
                  {visibleBookings.map(b => {
                    const mine = b.user_id === user.id;
                    const canCancel = mine || canManage;
                    const activeNow = new Date(b.start_time).getTime() <= Date.now() && new Date(b.end_time).getTime() > Date.now();
                    return (
                      <div key={b.id} className="rounded-md border border-border-subtle bg-card-hover/40 px-3 py-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-medium text-text-primary">{b.title}</p>
                            <p className="text-xs text-text-muted">{b.room_name} • {b.user_name}</p>
                            <p className="mt-1 text-xs text-text-secondary flex items-center gap-1"><Calendar className="h-3 w-3"/>{fmtDateTime(b.start_time)} - {fmtTime(b.end_time)}</p>
                          </div>
                          <div className="flex flex-col items-end gap-2">
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${activeNow?"bg-amber/20 text-amber":"bg-accent/15 text-accent"}`}>{activeNow?"Sedang jalan":"Terjadwal"}</span>
                            {canCancel && <button onClick={()=>onCancelBooking(b)} className="text-[11px] text-red-400 hover:text-red-300">Batalkan</button>}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {visibleBookings.length === 0 && <p className="text-sm text-text-muted">Belum ada booking aktif.</p>}
                </div>
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
