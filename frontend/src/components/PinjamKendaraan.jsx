import React, { useEffect, useRef, useState } from 'react';
import api from '../api';
import { useAuth } from '../context/AuthContext';
import { useFeedback } from './Feedback';
import useLive from '../hooks/useLive';
import DateInput from './ui/date-input';
import { unduhPdfPinjam } from '../utils/pdfPinjamKendaraan';

// Peminjaman kendaraan dinas per kendaraan, mengikuti formulir kertas "format pinjam mobil":
//  - Form Peminjaman: Merk/Type, Nomor TNKB, Keperluan, Tanggal pemakaian pukul s.d, Peminjam & Pemakai.
//  - Tombol Kembalikan: form Pengembalian (kondisi, dikembalikan, diterima) -> PUT .../kembali.
//  - Export PDF: SATU formulir berisi peminjaman + pengembalian (bagian yang belum diisi dibiarkan kosong).
// Semua pegawai boleh meminjam; ubah/kembalikan/hapus hanya pembuatnya atau Admin/Kabag (dicek juga di
// backend). Tanda tangan diisi manual di PDF (tanda tangan digital menyusul).

const pad = (n) => String(n).padStart(2, '0');
const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const nowTime = () => {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fmtDate = (v) =>
  v
    ? new Date(`${v}T00:00:00`).toLocaleDateString('id-ID', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '-';
const PINJAM_KOSONG = {
  keperluan: '',
  tanggal_pakai: '',
  jam_mulai: '',
  jam_selesai: '',
  nama_peminjam: '',
  nama_pemakai: '',
};
const KEMBALI_KOSONG = {
  kondisi: '',
  tanggal_kembali: '',
  jam_kembali: '',
  tanggal_terima: '',
  jam_terima: '',
};
const ambil = (item, keys) => Object.fromEntries(Object.keys(keys).map((k) => [k, item?.[k] || '']));
const sudahKembali = (item) => Boolean(item.tanggal_kembali);

// Cek yang sama dengan backend, supaya pesan muncul sebelum mengirim.
function cekPinjam(f) {
  if (!f.keperluan.trim()) return 'Keperluan wajib diisi.';
  if (!f.tanggal_pakai) return 'Tanggal pemakaian wajib diisi.';
  if (!f.jam_mulai || !f.jam_selesai) return 'Jam pemakaian (pukul ... s.d ...) wajib diisi.';
  if (f.jam_selesai <= f.jam_mulai) return 'Jam selesai harus setelah jam mulai.';
  if (!f.nama_peminjam.trim()) return 'Nama peminjam wajib diisi.';
  return null;
}
function cekKembali(k, item) {
  if (!k.kondisi.trim()) return 'Kondisi kendaraan saat kembali wajib diisi.';
  if (!k.tanggal_kembali || !k.jam_kembali) return 'Tanggal dan pukul dikembalikan wajib diisi.';
  const today = todayLocal();
  for (const [t, j, label] of [
    [k.tanggal_kembali, k.jam_kembali, 'dikembalikan'],
    [k.tanggal_terima, k.jam_terima, 'diterima'],
  ]) {
    if (j && !t) return `Isi tanggal ${label} bila jamnya diisi.`;
    if (t && t < item.tanggal_pakai) return `Tanggal ${label} tidak boleh sebelum tanggal pemakaian.`;
    if (t && t > today) return `Tanggal ${label} tidak boleh melebihi hari ini.`;
    if (t && j && t === item.tanggal_pakai && j < item.jam_mulai)
      return `Jam ${label} tidak boleh sebelum jam mulai pemakaian (${item.jam_mulai}).`;
  }
  return null;
}

const inputCls =
  'w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900 disabled:bg-slate-100';
const KONDISI_CEPAT = ['Baik', 'Baik, bensin perlu diisi', 'Perlu dicek / ada kerusakan'];

// Satu baris "Label : isian", seperti formulir kertas.
function Baris({ label, wajib, children }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-[150px_12px_1fr] sm:items-start gap-1 sm:gap-2">
      <label className="text-sm text-slate-700 sm:pt-2.5">
        {label} {wajib && <span className="text-red-600">*</span>}
      </label>
      <span className="hidden sm:block pt-2.5 text-slate-500">:</span>
      <div>{children}</div>
    </div>
  );
}

// Tombol kecil seragam di daftar riwayat.
function AksiKecil({ icon, children, tone = 'netral', ...props }) {
  return (
    <button type="button" className={`pinjam-aksi pinjam-aksi--${tone}`} {...props}>
      <span className="material-symbols-outlined">{icon}</span>
      {children}
    </button>
  );
}

export default function PinjamKendaraan({ vehicle, kembalikanId = null, onClose }) {
  const { user, isAdmin } = useAuth();
  const { alert, confirm, toast } = useFeedback();
  const formBaru = () => ({
    ...PINJAM_KOSONG,
    tanggal_pakai: todayLocal(),
    nama_peminjam: user?.nama_lengkap || '',
  });
  const [form, setForm] = useState(formBaru);
  const [editId, setEditId] = useState(null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);
  // Dialog pengembalian: { item, data: KEMBALI_KOSONG }
  const [kembali, setKembali] = useState(null);
  const [savingKembali, setSavingKembali] = useState(false);
  const autoKembali = useRef(kembalikanId);
  const inService = vehicle.status === 'Servis';
  const bolehKelola = (item) => isAdmin || item.created_by === user?.id;
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setK = (k) => (e) =>
    setKembali((s) => ({ ...s, data: { ...s.data, [k]: e.target.value } }));

  async function load(silent = false) {
    try {
      if (!silent) setLoading(true);
      const res = await api.get(`/kendaraan/${vehicle.id}/pinjam`);
      const list = res.data.data || [];
      setItems(list);
      setLoadError('');
      // Dibuka dari tombol "Kembalikan" di tabel -> langsung buka form pengembalian peminjaman itu.
      if (autoKembali.current) {
        const target = list.find((x) => x.id === autoKembali.current);
        autoKembali.current = null;
        if (target && !sudahKembali(target) && bolehKelola(target)) bukaKembali(target);
      }
    } catch (err) {
      if (!silent) setLoadError(err.response?.data?.message || 'Gagal memuat riwayat peminjaman.');
    } finally {
      if (!silent) setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, [vehicle.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Peminjaman dari tab/pengguna lain langsung muncul.
  useLive('kendaraan', () => load(true));

  // Esc: tutup dialog pengembalian dulu, baru modal.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (kembali) {
        if (!savingKembali) setKembali(null);
      } else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, kembali, savingKembali]);

  function mulaiUbah(item) {
    setEditId(item.id);
    setForm(ambil(item, PINJAM_KOSONG));
    document.getElementById('pinjam-form-top')?.scrollIntoView({ behavior: 'smooth' });
  }
  function batalUbah() {
    setEditId(null);
    setForm(formBaru());
  }
  function bukaKembali(item) {
    const isi = ambil(item, KEMBALI_KOSONG);
    if (!sudahKembali(item)) {
      // Default: dikembalikan & diterima sekarang (tetap bisa diubah / dikosongkan bagian diterima).
      const t = todayLocal() < item.tanggal_pakai ? item.tanggal_pakai : todayLocal();
      Object.assign(isi, { tanggal_kembali: t, jam_kembali: nowTime(), tanggal_terima: t, jam_terima: nowTime() });
    }
    setKembali({ item, data: isi });
  }

  async function simpan(e) {
    e.preventDefault();
    const problem = cekPinjam(form);
    if (problem) {
      await alert({ title: 'Data peminjaman belum valid', message: problem, tone: 'warning' });
      return;
    }
    setSaving(true);
    try {
      if (editId) {
        // PUT menerima formulir lengkap: data pengembalian yang sudah ada ikut dikirim apa adanya.
        const lama = items.find((x) => x.id === editId);
        await api.put(`/kendaraan/${vehicle.id}/pinjam/${editId}`, {
          ...ambil(lama, KEMBALI_KOSONG),
          ...form,
        });
        toast('Data peminjaman berhasil diperbarui.');
      } else {
        await api.post(`/kendaraan/${vehicle.id}/pinjam`, form);
        toast(`Peminjaman ${vehicle.plate} tanggal ${fmtDate(form.tanggal_pakai)} berhasil dicatat.`);
      }
      setEditId(null);
      setForm(formBaru());
      await load(true);
    } catch (err) {
      await alert({
        title: 'Gagal menyimpan peminjaman',
        message: err.response?.data?.message || 'Gagal menyimpan peminjaman kendaraan.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  }

  async function simpanKembali(laluPdf) {
    const { item, data } = kembali;
    const problem = cekKembali(data, item);
    if (problem) {
      await alert({ title: 'Data pengembalian belum valid', message: problem, tone: 'warning' });
      return;
    }
    setSavingKembali(true);
    try {
      const res = await api.put(`/kendaraan/${vehicle.id}/pinjam/${item.id}/kembali`, data);
      setKembali(null);
      toast(`Pengembalian ${vehicle.plate} berhasil dicatat.`);
      await load(true);
      if (laluPdf) await pdf(res.data.data);
    } catch (err) {
      await alert({
        title: 'Gagal menyimpan pengembalian',
        message: err.response?.data?.message || 'Gagal menyimpan pengembalian kendaraan.',
        tone: 'error',
      });
    } finally {
      setSavingKembali(false);
    }
  }

  async function hapus(item) {
    const ok = await confirm({
      title: 'Hapus data peminjaman?',
      message: `Peminjaman oleh ${item.nama_peminjam} tanggal ${fmtDate(item.tanggal_pakai)} (${item.jam_mulai}–${item.jam_selesai}) akan dihapus.`,
      confirmText: 'Ya, Hapus',
      tone: 'danger',
    });
    if (!ok) return;
    setBusyId(item.id);
    try {
      await api.delete(`/kendaraan/${vehicle.id}/pinjam/${item.id}`);
      if (editId === item.id) batalUbah();
      toast('Data peminjaman berhasil dihapus.');
      await load(true);
    } catch (err) {
      await alert({
        title: 'Gagal menghapus',
        message: err.response?.data?.message || 'Gagal menghapus data peminjaman.',
        tone: 'error',
      });
    } finally {
      setBusyId(null);
    }
  }

  // Satu PDF = formulir peminjaman + pengembalian (yang belum diisi tercetak kosong untuk ditulis tangan).
  async function pdf(item) {
    setBusyId(item.id);
    try {
      await unduhPdfPinjam(vehicle, item);
    } catch {
      await alert({
        title: 'Gagal membuat PDF',
        message: 'File PDF gagal dibuat. Coba lagi beberapa saat.',
        tone: 'error',
      });
    } finally {
      setBusyId(null);
    }
  }

  const formTerkunci = inService && !editId;
  const sibuk = busyId !== null || saving;
  return (
    <div
      className="fixed inset-0 z-[70] flex overflow-y-auto overscroll-contain p-4 bg-slate-950/75 backdrop-blur-md"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !kembali) onClose();
      }}
    >
      <div className="vehicle-detail-modal m-auto w-full max-w-3xl rounded-3xl shadow-2xl">
        <div className="vehicle-detail-head">
          <div className="flex items-center gap-4">
            <div className="vehicle-detail-icon">
              <span className="material-symbols-outlined">car_rental</span>
            </div>
            <div>
              <div className="text-xs font-bold uppercase tracking-[.16em] opacity-80">
                Peminjaman Kendaraan Dinas
              </div>
              <h2 className="text-2xl font-bold mt-1">{vehicle.nama_barang || 'Kendaraan'}</h2>
              <p className="text-sm opacity-80 mt-1">
                {vehicle.plate || '-'}
                {vehicle.plat_khusus && ` / ${vehicle.plat_khusus}`} · {vehicle.merk} {vehicle.tipe}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="vehicle-close" aria-label="Tutup">
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>

        <div className="p-6 space-y-6">
          <form noValidate onSubmit={simpan} id="pinjam-form-top" className="space-y-4">
            {formTerkunci && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                Kendaraan sedang waktunya service, jadi belum bisa dipinjam.
              </div>
            )}
            <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              {editId ? 'Ubah Data Peminjaman' : 'Formulir Peminjaman'}
            </div>
            <fieldset disabled={formTerkunci || saving} className="space-y-3">
              <Baris label="Merk/Type Mobil">
                <input
                  className={inputCls}
                  disabled
                  value={[vehicle.merk, vehicle.tipe].filter(Boolean).join(' / ')}
                />
              </Baris>
              <Baris label="Nomor TNKB">
                <input
                  className={inputCls}
                  disabled
                  value={[vehicle.plate, vehicle.plat_khusus].filter(Boolean).join(' / ')}
                />
              </Baris>
              <Baris label="Keperluan" wajib>
                <textarea
                  value={form.keperluan}
                  onChange={set('keperluan')}
                  maxLength={500}
                  rows={2}
                  placeholder="Contoh: Mengantar dokumen ke Kementerian Keuangan"
                  className={`${inputCls} h-auto py-2 resize-y`}
                />
              </Baris>
              <Baris label="Tanggal pemakaian" wajib>
                <DateInput value={form.tanggal_pakai} onChange={set('tanggal_pakai')} className={inputCls} />
                <div className="mt-2 flex items-center gap-2 text-sm text-slate-700">
                  <span>pukul</span>
                  <input
                    type="time"
                    value={form.jam_mulai}
                    onChange={set('jam_mulai')}
                    aria-label="Jam mulai pemakaian"
                    className={`${inputCls} w-32`}
                  />
                  <span>s.d</span>
                  <input
                    type="time"
                    value={form.jam_selesai}
                    onChange={set('jam_selesai')}
                    aria-label="Jam selesai pemakaian"
                    className={`${inputCls} w-32`}
                  />
                </div>
              </Baris>
              <Baris label="Peminjam Kendaraan Dinas" wajib>
                <input
                  value={form.nama_peminjam}
                  onChange={set('nama_peminjam')}
                  maxLength={150}
                  placeholder="Nama peminjam"
                  className={inputCls}
                />
              </Baris>
              <Baris label="Pemakai Kendaraan Dinas">
                <input
                  value={form.nama_pemakai}
                  onChange={set('nama_pemakai')}
                  maxLength={150}
                  placeholder="Nama pemakai (opsional, bisa diisi nanti)"
                  className={inputCls}
                />
              </Baris>
            </fieldset>
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] text-slate-500">
                Data pengembalian diisi lewat tombol <b>Kembalikan</b> setelah kendaraan selesai dipakai.
              </p>
              <div className="flex gap-2 shrink-0">
                {editId && (
                  <button
                    type="button"
                    onClick={batalUbah}
                    disabled={saving}
                    className="h-10 px-4 rounded-lg border border-slate-300 text-xs font-semibold disabled:opacity-60"
                  >
                    Batal Ubah
                  </button>
                )}
                <button
                  disabled={saving || formTerkunci}
                  className="h-10 px-5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-60"
                >
                  {saving ? 'Menyimpan...' : editId ? 'Simpan Perubahan' : '＋ Pinjam Kendaraan'}
                </button>
              </div>
            </div>
          </form>

          <div>
            <div className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
              Riwayat Peminjaman ({items.length})
            </div>
            <div className="rounded-xl border border-slate-200 bg-white">
              {loading ? (
                <div className="p-4 text-xs text-slate-500">Memuat riwayat peminjaman...</div>
              ) : loadError ? (
                <div className="p-4 text-xs text-red-700">
                  {loadError}{' '}
                  <button type="button" onClick={() => load()} className="ml-1 font-semibold underline">
                    Coba lagi
                  </button>
                </div>
              ) : items.length === 0 ? (
                <div className="p-4 text-xs text-slate-500">Belum ada peminjaman untuk kendaraan ini.</div>
              ) : (
                <ol className="divide-y divide-slate-100">
                  {items.map((item) => {
                    const balik = sudahKembali(item);
                    const kelola = bolehKelola(item);
                    return (
                      <li
                        key={item.id}
                        className={`p-4 ${editId === item.id ? 'bg-amber-50' : ''}`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-800">
                              {fmtDate(item.tanggal_pakai)} · {item.jam_mulai}–{item.jam_selesai}
                            </div>
                            <div className="text-xs text-slate-700 mt-0.5 break-words">
                              {item.keperluan}
                            </div>
                          </div>
                          <span className={`pinjam-status ${balik ? 'is-kembali' : 'is-dipinjam'}`}>
                            <span className="material-symbols-outlined">
                              {balik ? 'task_alt' : 'schedule'}
                            </span>
                            {balik ? 'Sudah kembali' : 'Belum kembali'}
                          </span>
                        </div>
                        <div className="mt-1.5 text-[11px] text-slate-500 space-y-0.5">
                          <div>
                            Peminjam: <b>{item.nama_peminjam}</b>
                            {item.nama_pemakai && (
                              <>
                                {' '}
                                · Pemakai: <b>{item.nama_pemakai}</b>
                              </>
                            )}
                            {item.createdBy?.nama_lengkap && ` · Dicatat oleh ${item.createdBy.nama_lengkap}`}
                          </div>
                          {balik && (
                            <div>
                              Dikembalikan {fmtDate(item.tanggal_kembali)} {item.jam_kembali}
                              {item.tanggal_terima &&
                                ` · Diterima ${fmtDate(item.tanggal_terima)} ${item.jam_terima || ''}`}
                              {item.kondisi && (
                                <>
                                  {' '}
                                  · Kondisi: <b>{item.kondisi}</b>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {kelola && !balik && (
                            <AksiKecil
                              icon="assignment_return"
                              tone="kembali"
                              disabled={sibuk}
                              onClick={() => bukaKembali(item)}
                            >
                              Kembalikan
                            </AksiKecil>
                          )}
                          <AksiKecil
                            icon="picture_as_pdf"
                            tone="pdf"
                            disabled={sibuk}
                            onClick={() => pdf(item)}
                            title="Formulir peminjaman + pengembalian dalam satu PDF"
                          >
                            {busyId === item.id ? 'Memproses...' : 'Export PDF'}
                          </AksiKecil>
                          {kelola && balik && (
                            <AksiKecil icon="edit_note" disabled={sibuk} onClick={() => bukaKembali(item)}>
                              Ubah Pengembalian
                            </AksiKecil>
                          )}
                          {kelola && (
                            <AksiKecil icon="edit" disabled={sibuk} onClick={() => mulaiUbah(item)}>
                              Ubah
                            </AksiKecil>
                          )}
                          {kelola && (
                            <AksiKecil icon="delete" tone="hapus" disabled={sibuk} onClick={() => hapus(item)}>
                              Hapus
                            </AksiKecil>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </div>
        </div>
      </div>

      {kembali && (
        <div
          className="fixed inset-0 z-[80] flex overflow-y-auto p-4 bg-slate-950/60"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !savingKembali) setKembali(null);
          }}
        >
          <div className="vehicle-detail-modal m-auto w-full max-w-2xl rounded-2xl shadow-2xl">
            <div className="flex items-start justify-between gap-3 px-6 pt-5">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-teal-700">
                  Pengembalian Kendaraan
                </div>
                <div className="text-sm font-semibold text-slate-800 mt-1">
                  {vehicle.plate} · {fmtDate(kembali.item.tanggal_pakai)} {kembali.item.jam_mulai}–
                  {kembali.item.jam_selesai}
                </div>
                <div className="text-xs text-slate-500">Peminjam: {kembali.item.nama_peminjam}</div>
              </div>
              <button
                type="button"
                onClick={() => setKembali(null)}
                disabled={savingKembali}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="Tutup"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <fieldset disabled={savingKembali} className="p-6 space-y-4">
              <div>
                <p className="text-xs text-slate-600 leading-relaxed mb-2">
                  Kendaraan operasional tersebut diatas telah selesai digunakan dan dikembalikan kepada
                  penanggung jawab kendaraan dinas dalam kondisi <span className="text-red-600">*</span>
                </p>
                <input
                  value={kembali.data.kondisi}
                  onChange={setK('kondisi')}
                  maxLength={255}
                  placeholder="Contoh: Baik"
                  className={inputCls}
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {KONDISI_CEPAT.map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setK('kondisi')({ target: { value: k } })}
                      className={`pinjam-chip ${kembali.data.kondisi === k ? 'is-aktif' : ''}`}
                    >
                      {k}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  ['Peminjam Kendaraan Dinas', 'Dikembalikan', 'tanggal_kembali', 'jam_kembali', true],
                  ['Pemakai Kendaraan Dinas', 'Diterima', 'tanggal_terima', 'jam_terima', false],
                ].map(([judul, sub, tgl, jam, wajib]) => (
                  <div key={tgl} className="rounded-xl border border-slate-200 p-3">
                    <div className="text-xs font-semibold text-slate-700 text-center border-b border-slate-200 pb-1.5 mb-2">
                      {judul}
                    </div>
                    <div className="text-xs font-semibold text-slate-500 mb-1.5">
                      {sub} {wajib ? <span className="text-red-600">*</span> : <span className="font-normal">(opsional)</span>}
                    </div>
                    <div className="grid grid-cols-[1fr_110px] gap-2">
                      <DateInput
                        value={kembali.data[tgl]}
                        min={kembali.item.tanggal_pakai}
                        max={todayLocal()}
                        onChange={setK(tgl)}
                        className={inputCls}
                        aria-label={`Tanggal ${sub.toLowerCase()}`}
                      />
                      <input
                        type="time"
                        value={kembali.data[jam]}
                        onChange={setK(jam)}
                        aria-label={`Pukul ${sub.toLowerCase()}`}
                        className={inputCls}
                      />
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setKembali(null)}
                  className="h-10 px-4 rounded-lg border border-slate-300 text-xs font-semibold disabled:opacity-60"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => simpanKembali(true)}
                  className="h-10 px-4 rounded-lg border border-teal-300 bg-teal-50 text-teal-800 text-xs font-semibold disabled:opacity-60"
                >
                  Simpan &amp; Export PDF
                </button>
                <button
                  type="button"
                  onClick={() => simpanKembali(false)}
                  className="h-10 px-5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-60"
                >
                  {savingKembali ? 'Menyimpan...' : 'Simpan Pengembalian'}
                </button>
              </div>
            </fieldset>
          </div>
        </div>
      )}
    </div>
  );
}
