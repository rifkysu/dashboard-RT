import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api';
import { useAuth } from '../context/AuthContext';
import { useFeedback } from '../components/Feedback';
import useLive from '../hooks/useLive';
import useKontakRuang from '../hooks/useKontakRuang';
import MenuStats from '../components/MenuStats';
import WebixGrid, { esc } from '../components/WebixGrid';
import { STATUS_APPROVAL, pemberiApproval } from '../hooks/useApprovalBooking';
import { exportExcel, waktuExcel } from '../utils/exportExcel';
import { UNIT_KERJA_LABEL } from '../utils/validation';

// =====================================================================
// Approval Booking Ruang Rapat (pengganti nota dinas).
// - Setiap booking (dari dashboard maupun tamu) menunggu persetujuan Pengelola Ruang Rapat biro pemilik ruangan,
//   atau Admin/Kabag untuk semua ruangan. Booking yang dibuat pemberi approval ruangan itu langsung disetujui.
// - Tab Persetujuan (pemberi approval), Booking Saya (status booking akun ini + alasan penolakan),
//   Riwayat Approval (semua kejadian: diajukan, disetujui, ditolak, jadwal diubah, dibatalkan).
// Aturan server: backend/src/approvalBooking.js & routes/approvalBooking.js.
// =====================================================================

const fmt = (v) =>
  v
    ? new Date(v).toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '-';
const pill =
  'inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-xs font-semibold whitespace-nowrap leading-4';
const chip = (status, teks) => {
  const m = STATUS_APPROVAL[status];
  return m
    ? `<span class="${pill} ${m.cls}"><span class="material-symbols-outlined text-[13px]">${m.icon}</span>${esc(teks || m.pendek)}</span>`
    : '';
};
const tglPendek = (iso) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('id-ID', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
// Rentang tanggal satu slot -> "Sen, 08 Des 2026" / "Sen, 08 Des 2026 – Rab, 10 Des 2026".
const teksSlot = (s) =>
  s.date === s.end_date ? tglPendek(s.date) : `${tglPendek(s.date)} – ${tglPendek(s.end_date)}`;
const slotAktif = (g) => {
  const a = g.slots.filter((s) => !s.cancelled);
  return a.length ? a : g.slots;
};

// ---- Elemen sel tabel (HTML string untuk WebixGrid; semua teks data di-esc) ----
const AVATAR = [
  'bg-sky-100 text-sky-700',
  'bg-emerald-100 text-emerald-700',
  'bg-amber-100 text-amber-800',
  'bg-violet-100 text-violet-700',
  'bg-rose-100 text-rose-700',
  'bg-teal-100 text-teal-700',
  'bg-indigo-100 text-indigo-700',
];
const inisial = (n) =>
  String(n || '')
    .replace(/,.*$/, '') // buang gelar di belakang koma
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] || '')
    .join('')
    .toUpperCase() || '?';
const warnaAvatar = (n) => {
  let h = 0;
  for (const c of String(n || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR[h % AVATAR.length];
};
const avatar = (nama, kecil = false) =>
  `<span class="shrink-0 ${kecil ? 'w-7 h-7 text-[10px]' : 'w-9 h-9 text-[12px]'} rounded-full flex items-center justify-center font-bold ${warnaAvatar(nama)}">${esc(inisial(nama))}</span>`;
const orang = (nama, sub) =>
  `<div class="flex items-center gap-3 w-full min-w-0">${avatar(nama)}<div class="min-w-0 leading-tight"><div class="font-semibold text-slate-800 truncate" title="${esc(nama)}">${esc(nama || '-')}</div><div class="text-[11px] text-slate-500 truncate mt-0.5">${esc(sub || '')}</div></div></div>`;
const tgl = (v) => new Date(v).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
const jam = (v) => new Date(v).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
const sejak = (v) => {
  const m = (Date.now() - new Date(v).getTime()) / 60000;
  if (m < 1) return 'baru saja';
  if (m < 60) return `${Math.floor(m)} menit lalu`;
  if (m < 1440) return `${Math.floor(m / 60)} jam lalu`;
  const h = Math.floor(m / 1440);
  return h === 1 ? 'kemarin' : `${h} hari lalu`;
};
const selWaktu = (v) =>
  v
    ? `<div class="leading-tight"><div class="text-xs font-semibold text-slate-800 whitespace-nowrap">${esc(tgl(v))}</div><div class="text-[11px] text-slate-500 whitespace-nowrap mt-0.5">${esc(jam(v))} · ${esc(sejak(v))}</div></div>`
    : '<span class="text-xs text-slate-400">-</span>';
const biroBadge = (b) =>
  `<span class="inline-flex items-center gap-1 max-w-full leading-5 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-semibold"><span class="material-symbols-outlined text-[13px]">apartment</span><span class="truncate">${esc(b)}</span></span>`;
const teksPanjang = (t, baris = 2, label = '') =>
  t
    ? `<div class="text-xs text-slate-700 whitespace-normal leading-snug ${baris === 1 ? 'line-clamp-1' : 'line-clamp-2'}" title="${esc(t)}">${label ? `<span class="text-slate-400">${esc(label)}:</span> ` : ''}${esc(t)}</div>`
    : '<span class="text-xs text-slate-300">—</span>';
const BTN_A =
  'inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-semibold border disabled:opacity-60 whitespace-nowrap transition-colors';
const btnIkon = (act, icon, title) =>
  `<button type="button" data-act="${act}" title="${esc(title)}" aria-label="${esc(title)}" class="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 bg-slate-50 text-slate-500 hover:text-slate-900 hover:bg-slate-50 transition-colors"><span class="material-symbols-outlined text-[17px]">${icon}</span></button>`;
const urutTeks = (f) => (a, b) => String(f(a) || '').localeCompare(String(f(b) || ''), 'id');
// Tinggi tabel mengikuti jumlah baris (min. 4 baris, maks. ~9 baris lalu scroll).
// +18 = ruang scrollbar horizontal di layar sempit, supaya baris terakhir tidak terpotong.
const tinggiTabel = (n, rh) => Math.min(Math.max(n, 4) * rh + 64, 64 + rh * 9);
const cocok = (q, ...f) => !q || f.some((v) => String(v || '').toLowerCase().includes(q));

// Sel "Booking": agenda + ruangan (+ biro bila perlu).
const selBooking = (g, tampilBiro) =>
  `<div class="min-w-0 w-full leading-tight"><div class="font-semibold text-slate-800 truncate" title="${esc(g.agenda)}">${esc(g.agenda)}</div><div class="mt-1 flex items-center gap-1.5 min-w-0"><span class="inline-flex items-center gap-1 text-[11px] text-slate-600 font-semibold truncate"><span class="material-symbols-outlined text-[14px] text-slate-400">meeting_room</span>${esc(g.room)}</span>${tampilBiro && g.satuan_kerja ? `<span class="text-[11px] text-slate-400 truncate">· ${esc(g.satuan_kerja)}</span>` : ''}</div></div>`;
// Sel "Jadwal": tanggal pertama + jam, dan jumlah tanggal lain (semua tanggal di tooltip).
const selJadwal = (g) => {
  const a = slotAktif(g);
  const semua = a.map((s) => `${teksSlot(s)} ${s.start}–${s.end}`).join('\n');
  const lain =
    a.length > 1
      ? ` <span class="ml-1 px-1.5 rounded bg-slate-100 text-slate-600 text-[10px] font-bold">+${a.length - 1} tanggal</span>`
      : '';
  const jamBeda = a.some((s) => s.start !== a[0].start || s.end !== a[0].end)
    ? ' <span class="text-slate-400">· jam beda</span>'
    : '';
  return `<div class="leading-tight min-w-0 w-full" title="${esc(semua)}"><div class="text-xs font-semibold text-slate-800 whitespace-nowrap">${esc(teksSlot(a[0]))}${lain}</div><div class="text-[11px] text-slate-500 mt-0.5 inline-flex items-center gap-1"><span class="material-symbols-outlined text-[13px]">schedule</span>${esc(a[0].start)}–${esc(a[0].end)}${jamBeda}</div></div>`;
};
// Pengajuan lain yang menunggu di slot yang sama: menyetujui salah satunya otomatis menolak yang lain.
const daftarBentrok = (g) =>
  (g.bentrok_daftar || [])
    .map((b) => `"${b.agenda}" (${b.pemohon || 'pemohon'}, ${b.tanggal} ${b.jam})`)
    .join('; ') + (g.bentrok > (g.bentrok_daftar || []).length ? '; …' : '');
const selBentrok = (g) =>
  g.status === 'menunggu' && g.bentrok > 0
    ? `<div class="mt-1 flex w-fit items-center gap-0.5 px-1.5 py-px rounded-full whitespace-nowrap border border-orange-300 bg-orange-50 text-orange-700 text-[10px] font-bold" title="${esc(`Bentrok dengan: ${daftarBentrok(g)}`)}"><span class="material-symbols-outlined text-[12px]">call_split</span>Bentrok ${g.bentrok} pengajuan</div>`
    : '';
const selStatus = (g) => {
  const oleh =
    g.status !== 'menunggu' && g.approval_oleh_name
      ? `<div class="text-[11px] text-slate-500 mt-1 truncate" title="oleh ${esc(g.approval_oleh_name)} · ${esc(fmt(g.approval_at))}">oleh ${esc(g.approval_oleh_name)}</div>`
      : '';
  // Pengajuan menunggu: tanda bentrok lebih penting daripada catatan keputusan tanggal lain.
  if (g.status === 'menunggu' && g.bentrok > 0)
    return `<div class="leading-tight min-w-0 w-full">${chip(g.status)}${selBentrok(g)}</div>`;
  const cat = g.approval_catatan
    ? `<div class="text-[11px] ${g.status === 'ditolak' ? 'text-red-700' : 'text-slate-600'} italic truncate" title="${esc(g.approval_catatan)}">“${esc(g.approval_catatan)}”</div>`
    : '';
  return `<div class="leading-tight min-w-0 w-full">${chip(g.status)}${oleh}${cat}</div>`;
};

// Kotak pencarian di toolbar tabel.
function CariInput({ value, onChange, placeholder }) {
  return (
    <label className="relative block w-full sm:w-72">
      <span className="material-symbols-outlined absolute left-2.5 top-1/2 -translate-y-1/2 text-[18px] text-slate-400 pointer-events-none">
        search
      </span>
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-800 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-300"
      />
    </label>
  );
}

// Tombol filter berbentuk pil (dengan jumlah).
function PilFilter({ items, value, onChange, label }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
      {items.map(([k, teks, n]) => (
        <button
          key={k}
          type="button"
          onClick={() => onChange(k)}
          aria-pressed={value === k}
          className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-semibold border transition-colors ${value === k ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
        >
          {teks}
          {n !== undefined && (
            <span
              className={`min-w-[20px] px-1.5 rounded-full text-[10px] leading-[18px] ${value === k ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'}`}
            >
              {n}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

const kartuTabel = 'bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm';
const tombolAtas =
  'inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';

function DialogTeks({ title, sub, label, placeholder, confirmText, tone, wajib, onClose, onSubmit }) {
  const [teks, setTeks] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && !saving && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [saving, onClose]);
  async function kirim(e) {
    e.preventDefault();
    setSaving(true);
    const ok = await onSubmit(teks.trim());
    if (!ok) setSaving(false);
  }
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-sm flex overflow-y-auto p-4"
      onMouseDown={(e) => e.target === e.currentTarget && !saving && onClose()}
    >
      <form
        onSubmit={kirim}
        className="m-auto w-full max-w-md bg-white rounded-2xl shadow-2xl p-6"
        role="dialog"
        aria-modal="true"
      >
        <h2 className="text-lg font-bold text-slate-900">{title}</h2>
        {sub && <p className="text-xs text-slate-500 mt-1">{sub}</p>}
        <label className="block mt-4">
          <span className="block text-xs font-semibold text-slate-700 mb-1">
            {label}{' '}
            {wajib ? (
              <span className="text-red-600">*</span>
            ) : (
              <span className="font-normal text-slate-500">(opsional)</span>
            )}
          </span>
          <textarea
            autoFocus
            value={teks}
            onChange={(e) => setTeks(e.target.value)}
            maxLength={500}
            rows={3}
            placeholder={placeholder}
            required={wajib}
            className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-dinas focus:ring-2 focus:ring-dinas/15"
          />
        </label>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2.5 rounded-lg border bg-white text-sm font-semibold"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving || (wajib && !teks.trim())}
            className={`px-5 py-2.5 rounded-lg text-white text-sm font-semibold disabled:opacity-60 ${tone || 'bg-dinas hover:bg-dinas-dark'}`}
          >
            {saving ? 'Menyimpan...' : confirmText}
          </button>
        </div>
      </form>
    </div>
  );
}

// ---- Tabel Persetujuan ----
const KOLOM_PERSETUJUAN = (tampilBiro) => [
  {
    id: 'pemohon_nama',
    header: 'Pemohon',
    width: 205,
    sort: 'string',
    html: (g) =>
      orang(
        g.pemohon_nama,
        g.tamu
          ? `${g.pemohon_email || ''} · tamu`
          : g.pemohon_email || UNIT_KERJA_LABEL[g.pemohon_unit] || '',
      ),
  },
  {
    id: 'agenda',
    header: 'Booking',
    minWidth: 190,
    fillspace: true,
    sort: 'string',
    html: (g) => selBooking(g, tampilBiro),
  },
  { id: 'tanggal_awal', header: 'Jadwal', width: 190, sort: 'string', html: selJadwal },
  {
    id: 'created_at',
    header: 'Diajukan',
    width: 120,
    sort: 'string',
    html: (g) => selWaktu(g.created_at),
  },
  { id: 'status', header: 'Status', width: 150, sort: 'string', html: selStatus },
  {
    id: 'aksi',
    header: 'Aksi',
    width: 218,
    html: (g, ctx) => {
      const dis = ctx.busyId === g.id ? ' disabled' : '';
      const riwayat = btnIkon('riwayat', 'manage_history', 'Riwayat approval booking ini');
      if (g.status !== 'menunggu')
        return `<div class="flex items-center gap-1.5"><span class="text-[11px] text-slate-400 italic mr-1">Sudah diputus</span>${riwayat}</div>`;
      const setujui = `<button type="button" data-act="disetujui"${dis} class="${BTN_A} border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700"><span class="material-symbols-outlined text-[16px]">check</span>Setujui</button>`;
      const tolak = `<button type="button" data-act="ditolak"${dis} class="${BTN_A} border-red-200 bg-red-50 text-red-700 hover:bg-red-100"><span class="material-symbols-outlined text-[16px]">close</span>Tolak</button>`;
      return `<div class="flex items-center gap-1.5">${setujui}${tolak}${riwayat}</div>`;
    },
  },
];

const FILTER_STATUS = [
  ['menunggu', 'Menunggu'],
  ['disetujui', 'Disetujui'],
  ['ditolak', 'Ditolak'],
  ['semua', 'Semua'],
];
const KEPUTUSAN = {
  disetujui: {
    title: 'Setujui booking',
    confirmText: 'Setujui',
    tone: 'bg-emerald-600 hover:bg-emerald-700',
    toast: 'Booking disetujui.',
    label: 'Catatan untuk pemohon',
    placeholder: 'mis. Silakan, kunci ruangan diambil di resepsionis',
  },
  ditolak: {
    title: 'Tolak booking',
    confirmText: 'Tolak Booking',
    tone: 'bg-red-600 hover:bg-red-700',
    toast: 'Booking ditolak.',
    label: 'Alasan penolakan (dikirim ke pemohon)',
    placeholder: 'mis. Ruangan dipakai rapat pimpinan, silakan pilih jam lain',
  },
};

export default function ApprovalBooking() {
  const { user, isAdmin, refreshApprovalCount } = useAuth();
  const pemberi = pemberiApproval(user);
  // Riwayat satu pengajuan: { lingkup, booking_group?, booking_id?, judul }.
  const [timeline, setTimeline] = useState(null);
  const tabs = [
    pemberi && ['persetujuan', 'fact_check', 'Persetujuan'],
    !isAdmin && ['saya', 'event_available', 'Booking Saya'],
    ['riwayat', 'history', 'Riwayat Approval'],
  ].filter(Boolean);
  const [tab, setTab] = useState(pemberi ? 'persetujuan' : 'saya');
  const bukaTimeline = (g, lingkup) =>
    setTimeline({
      lingkup,
      booking_group: g.booking_group || undefined,
      booking_id: g.booking_group ? undefined : (g.booking_id ?? g.id),
      judul: `${g.agenda} · ${g.room}`,
    });

  return (
    <div className="menu-page menu-tabel relative">
      <div className="menu-hero mb-6">
        <div>
          <span className="menu-kicker">Ruang Rapat / Approval</span>
          <h1 className="text-2xl font-bold">Approval Booking Ruang Rapat</h1>
          <p className="text-sm mt-1">
            Setiap booking menunggu persetujuan pengelola ruang rapat <b>biro pemilik ruangan</b>{' '}
            (Admin/Kabag: semua ruangan). Beberapa pengajuan boleh menunggu di jam yang sama; begitu
            salah satu disetujui, pengajuan lain yang bentrok otomatis ditolak.
          </p>
        </div>
        <div className="menu-hero-icon">
          <span className="material-symbols-outlined">fact_check</span>
        </div>
      </div>

      <div
        className="flex flex-wrap gap-1.5 mb-5 border-b border-slate-200"
        role="tablist"
        aria-label="Bagian halaman"
      >
        {tabs.map(([k, icon, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 -mb-px border-b-2 text-sm font-semibold ${tab === k ? 'border-dinas text-dinas' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
          >
            <span className="material-symbols-outlined text-[18px]">{icon}</span>
            {label}
          </button>
        ))}
      </div>

      {tab === 'persetujuan' && pemberi && (
        <PanelPersetujuan
          user={user}
          isAdmin={isAdmin}
          onChange={refreshApprovalCount}
          onTimeline={(g) => bukaTimeline(g, 'kelola')}
        />
      )}
      {tab === 'saya' && !isAdmin && (
        <BookingSaya
          onDibaca={refreshApprovalCount}
          onTimeline={(g) => bukaTimeline(g, 'saya')}
        />
      )}
      {tab === 'riwayat' && (
        <RiwayatApproval
          user={user}
          isAdmin={isAdmin}
          pemberi={pemberi}
          onTimeline={bukaTimeline}
        />
      )}

      {timeline && <TimelineDialog {...timeline} onClose={() => setTimeline(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------------
// Persetujuan: antrean booking ruangan yang dikelola akun ini + keputusan 120 hari terakhir.
// ---------------------------------------------------------------------
function PanelPersetujuan({ user, isAdmin, onChange, onTimeline }) {
  const { toast, alert } = useFeedback();
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('menunggu');
  const [cari, setCari] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [putus, setPutus] = useState(null); // { row, status }

  function load(silent = false) {
    if (silent !== true) setLoading(true);
    return api
      .get('/approval-booking/kelola', { params: { status: 'semua' } })
      .then((r) => {
        setData(r.data.data || []);
        setError('');
      })
      .catch((err) => {
        if (silent !== true) setError(err.response?.data?.message || 'Gagal memuat antrean.');
      })
      .finally(() => setLoading(false));
  }
  useEffect(() => {
    load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLive('approval-booking', () => load(true));

  const hari = new Date().toLocaleDateString('sv-SE');
  // "Menunggu" = masih bisa diputus (belum lewat); booking menunggu yang tanggalnya sudah lewat ada di "Semua".
  const cocokStatus = (g, f) =>
    f === 'semua' ||
    (f === 'menunggu' ? g.status === 'menunggu' && g.tanggal_akhir >= hari : g.status === f);
  const hitung = (f) => data.filter((g) => cocokStatus(g, f)).length;
  const rows = useMemo(() => {
    const q = cari.trim().toLowerCase();
    const out = data.filter(
      (g) =>
        cocokStatus(g, filter) &&
        cocok(
          q,
          g.pemohon_nama,
          g.pemohon_email,
          g.agenda,
          g.room,
          g.satuan_kerja,
          g.pic,
          g.approval_catatan,
        ),
    );
    return filter === 'menunggu'
      ? [...out].sort((a, b) => a.tanggal_awal.localeCompare(b.tanggal_awal))
      : out;
  }, [data, filter, cari]); // eslint-disable-line react-hooks/exhaustive-deps
  const biroLabel = isAdmin ? 'semua ruangan' : `ruangan ${user?.ruang_satker || ''}`;

  async function simpanKeputusan(row, status, catatan) {
    setBusyId(row.id);
    try {
      const r = await api.put(`/approval-booking/${row.id}/keputusan`, { status, catatan });
      setData((cur) => cur.map((x) => (x.key === row.key ? { ...r.data.data } : x)));
      toast(
        `${KEPUTUSAN[status].toast} ${r.data.emailed ? 'Pemohon diberi tahu lewat aplikasi & email.' : 'Pemohon diberi tahu lewat aplikasi.'}${r.data.ditolak_otomatis ? ` ${r.data.ditolak_otomatis} pengajuan lain yang bentrok otomatis ditolak.` : ''}`,
      );
      // Pengajuan lain ikut berubah (ditolak otomatis) -> muat ulang daftar.
      if (r.data.ditolak_otomatis) load(true);
      onChange?.();
      return true;
    } catch (err) {
      alert({
        title: 'Gagal menyimpan keputusan',
        message: err.response?.data?.message || 'Coba lagi.',
        tone: 'error',
      });
      load(true);
      return false;
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-dinas">fact_check</span>
          <h2 className="text-lg font-bold">Persetujuan Booking</h2>
          <span className="text-xs text-slate-500">· {biroLabel}</span>
        </div>
        <button type="button" onClick={() => load()} className={tombolAtas}>
          <span className="material-symbols-outlined text-[16px]">refresh</span>Refresh
        </button>
      </div>
      <MenuStats
        items={[
          {
            key: 'menunggu',
            icon: 'hourglass_top',
            label: 'Menunggu',
            value: loading && !data.length ? null : hitung('menunggu'),
            hint: hitung('menunggu') ? 'Perlu diputus' : 'Tidak ada antrean',
            tone: 'amber',
            active: filter === 'menunggu',
            onClick: () => setFilter('menunggu'),
          },
          {
            key: 'disetujui',
            icon: 'verified',
            label: 'Disetujui',
            value: loading && !data.length ? null : hitung('disetujui'),
            hint: '120 hari terakhir',
            tone: 'emerald',
            active: filter === 'disetujui',
            onClick: () => setFilter('disetujui'),
          },
          {
            key: 'ditolak',
            icon: 'block',
            label: 'Ditolak',
            value: loading && !data.length ? null : hitung('ditolak'),
            hint: 'Slot dilepas',
            tone: 'red',
            active: filter === 'ditolak',
            onClick: () => setFilter('ditolak'),
          },
          {
            key: 'semua',
            icon: 'event_note',
            label: 'Total Pengajuan',
            value: loading && !data.length ? null : data.length,
            hint: biroLabel,
            tone: 'dinas',
            active: filter === 'semua',
            onClick: () => setFilter('semua'),
          },
        ]}
      />
      {error && (
        <div className="mb-3 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}
      <div className={kartuTabel}>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200">
          <PilFilter
            label="Filter status"
            value={filter}
            onChange={setFilter}
            items={FILTER_STATUS.map(([k, label]) => [k, label, hitung(k)])}
          />
          <CariInput value={cari} onChange={setCari} placeholder="Cari pemohon, agenda, ruangan…" />
        </div>
        <WebixGrid
          key={isAdmin ? 'admin' : 'biro'}
          css="bu-grid-rapi"
          headerRowHeight={44}
          rows={rows}
          columns={KOLOM_PERSETUJUAN(isAdmin)}
          ctx={{ user, busyId }}
          ctxKey={`${busyId}`}
          onAction={(act, row) =>
            act === 'riwayat'
              ? onTimeline?.(row)
              : KEPUTUSAN[act] && setPutus({ row, status: act })
          }
          loading={loading}
          height={tinggiTabel(rows.length, 68)}
          rowHeight={68}
          emptyText={
            cari.trim()
              ? 'Tidak ada booking yang cocok dengan pencarian.'
              : filter === 'menunggu'
                ? 'Tidak ada booking yang menunggu persetujuan.'
                : 'Belum ada data.'
          }
        />
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-t border-slate-200 bg-slate-50/60 text-[11px] text-slate-500">
          <span>
            Menampilkan <b className="text-slate-700">{rows.length}</b> dari {data.length} pengajuan
          </span>
          <span className="hidden sm:inline">
            Arahkan kursor ke kolom Jadwal untuk melihat semua tanggal
          </span>
        </div>
      </div>
      {putus && (
        <DialogTeks
          title={KEPUTUSAN[putus.status].title}
          sub={`${putus.row.agenda} · ${putus.row.room} — ${putus.row.pemohon_nama || 'Pemohon'}. ${slotAktif(
            putus.row,
          )
            .map((s) => `${teksSlot(s)} ${s.start}–${s.end}`)
            .join('; ')}${
            putus.status === 'disetujui' && putus.row.bentrok > 0
              ? ` ⚠ Menyetujui ini otomatis MENOLAK ${putus.row.bentrok} pengajuan lain yang bentrok: ${daftarBentrok(putus.row)}.`
              : ''
          }`}
          label={KEPUTUSAN[putus.status].label}
          placeholder={KEPUTUSAN[putus.status].placeholder}
          wajib={putus.status === 'ditolak'}
          confirmText={KEPUTUSAN[putus.status].confirmText}
          tone={KEPUTUSAN[putus.status].tone}
          onClose={() => setPutus(null)}
          onSubmit={async (catatan) => {
            const ok = await simpanKeputusan(putus.row, putus.status, catatan);
            if (ok) setPutus(null);
            return ok;
          }}
        />
      )}
    </section>
  );
}

// ---------------------------------------------------------------------
// Booking Saya: status setiap booking akun ini (30 hari terakhir ke depan) + alasan penolakan.
// ---------------------------------------------------------------------
const FILTER_SAYA = [
  ['semua', 'Semua'],
  ['menunggu', 'Menunggu'],
  ['disetujui', 'Disetujui'],
  ['ditolak', 'Ditolak'],
  ['batal', 'Dibatalkan'],
];
const KOLOM_SAYA = [
  {
    id: 'agenda',
    header: 'Booking',
    minWidth: 200,
    fillspace: true,
    sort: 'string',
    html: (g) => selBooking(g, true),
  },
  { id: 'tanggal_awal', header: 'Jadwal', width: 215, sort: 'string', html: selJadwal },
  {
    id: 'status',
    header: 'Status',
    width: 170,
    sort: 'string',
    html: (g, ctx) =>
      `<div class="leading-tight min-w-0 w-full"><div class="flex items-center gap-1.5">${chip(g.status)}${ctx.baru.has(g.key) ? '<span class="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[9px] font-bold leading-3">BARU</span>' : ''}</div>${g.status !== 'menunggu' && g.approval_oleh_name ? `<div class="text-[11px] text-slate-500 mt-1 truncate">oleh ${esc(g.approval_oleh_name)}</div>` : ''}</div>`,
  },
  {
    id: 'approval_catatan',
    header: 'Umpan Balik',
    width: 270,
    html: (g, ctx) => {
      if (g.status === 'menunggu') {
        const k = ctx.kontak?.[g.room];
        const pic =
          k?.pic_nama || k?.pic_hp
            ? `<br><span class="text-sky-800">PIC ruangan: ${esc(k.pic_nama || '')} ${esc(k.pic_hp || '')}</span>`
            : '';
        const saing =
          g.bentrok > 0
            ? `<br><span class="text-orange-700 font-semibold">Ada ${g.bentrok} pengajuan lain di jam yang sama; yang disetujui lebih dulu mendapat slot.</span>`
            : '';
        return `<div class="text-[11px] text-slate-500 leading-snug whitespace-normal">Menunggu persetujuan pengelola ${esc(g.satuan_kerja || 'Biro Umum')}.${saing}${pic}</div>`;
      }
      if (!g.approval_catatan) return '<span class="text-xs text-slate-300">—</span>';
      return teksPanjang(g.approval_catatan, 2, g.status === 'ditolak' ? 'Alasan' : 'Catatan');
    },
  },
  {
    id: 'created_at',
    header: 'Diajukan',
    width: 130,
    sort: 'string',
    html: (g) => selWaktu(g.created_at),
  },
  {
    id: 'timeline',
    header: '',
    width: 60,
    html: () => btnIkon('timeline', 'manage_history', 'Riwayat approval booking ini'),
  },
];

function BookingSaya({ onDibaca, onTimeline }) {
  const kontak = useKontakRuang();
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('semua');
  const [cari, setCari] = useState('');
  // Keputusan baru tetap ditandai "BARU" selama halaman ini terbuka, lalu ditandai sudah dibaca di server.
  const [baru, setBaru] = useState(() => new Set());

  function load(silent = false) {
    if (silent !== true) setLoading(true);
    return api
      .get('/approval-booking/saya')
      .then((r) => {
        const list = r.data.data || [];
        setData(list);
        setError('');
        const b = list.filter((g) => g.baru).map((g) => g.key);
        if (b.length) {
          setBaru((cur) => new Set([...cur, ...b]));
          api
            .put('/approval-booking/saya/dilihat')
            .then(() => onDibaca?.())
            .catch(() => {});
        }
      })
      .catch((err) => {
        if (silent !== true) setError(err.response?.data?.message || 'Gagal memuat booking Anda.');
      })
      .finally(() => setLoading(false));
  }
  useEffect(() => {
    load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLive('approval-booking', () => load(true));

  const hitung = (f) => (f === 'semua' ? data.length : data.filter((g) => g.status === f).length);
  const rows = useMemo(() => {
    const q = cari.trim().toLowerCase();
    return data.filter(
      (g) =>
        (filter === 'semua' || g.status === filter) &&
        cocok(q, g.agenda, g.room, g.satuan_kerja, g.approval_catatan, g.approval_oleh_name),
    );
  }, [data, filter, cari]);
  const ditolakBaru = data.filter((g) => baru.has(g.key) && g.status === 'ditolak');

  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-dinas">event_available</span>
          <h2 className="text-lg font-bold">Booking Saya</h2>
          <span className="text-xs text-slate-500">· 30 hari terakhir & yang akan datang</span>
        </div>
        <div className="flex gap-2">
          <Link to="/ruang-rapat" className={tombolAtas}>
            <span className="material-symbols-outlined text-[16px]">add</span>Booking Baru
          </Link>
          <button type="button" onClick={() => load()} className={tombolAtas}>
            <span className="material-symbols-outlined text-[16px]">refresh</span>Refresh
          </button>
        </div>
      </div>
      {ditolakBaru.length > 0 && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex gap-3">
          <span className="material-symbols-outlined text-red-600">feedback</span>
          <div>
            <b>{ditolakBaru.length} booking Anda ditolak.</b> Alasannya ada di kolom Umpan Balik.
            Bisa karena ditolak pengelola atau karena jadwal bentrok dengan pengajuan lain yang disetujui; silakan ajukan booking lain di menu Jadwal Ruang Rapat.
          </div>
        </div>
      )}
      <MenuStats
        items={[
          {
            key: 'menunggu',
            icon: 'hourglass_top',
            label: 'Menunggu',
            value: loading && !data.length ? null : hitung('menunggu'),
            hint: 'Belum diputus',
            tone: 'amber',
            active: filter === 'menunggu',
            onClick: () => setFilter('menunggu'),
          },
          {
            key: 'disetujui',
            icon: 'verified',
            label: 'Disetujui',
            value: loading && !data.length ? null : hitung('disetujui'),
            hint: 'Booking resmi',
            tone: 'emerald',
            active: filter === 'disetujui',
            onClick: () => setFilter('disetujui'),
          },
          {
            key: 'ditolak',
            icon: 'block',
            label: 'Ditolak',
            value: loading && !data.length ? null : hitung('ditolak'),
            hint: 'Lihat alasannya',
            tone: 'red',
            active: filter === 'ditolak',
            onClick: () => setFilter('ditolak'),
          },
          {
            key: 'semua',
            icon: 'event_note',
            label: 'Total Booking',
            value: loading && !data.length ? null : data.length,
            hint: 'Pengajuan Anda',
            tone: 'dinas',
            active: filter === 'semua',
            onClick: () => setFilter('semua'),
          },
        ]}
      />
      {error && (
        <div className="mb-3 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}
      <div className={kartuTabel}>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200">
          <PilFilter
            label="Filter status"
            value={filter}
            onChange={setFilter}
            items={FILTER_SAYA.map(([k, label]) => [k, label, hitung(k)])}
          />
          <CariInput value={cari} onChange={setCari} placeholder="Cari agenda, ruangan, alasan…" />
        </div>
        <WebixGrid
          css="bu-grid-rapi"
          headerRowHeight={44}
          rows={rows}
          columns={KOLOM_SAYA}
          ctx={{ baru, kontak }}
          ctxKey={`${baru.size}-${kontak ? Object.keys(kontak).length : 0}`}
          onAction={(act, g) => act === 'timeline' && onTimeline(g)}
          loading={loading}
          height={tinggiTabel(rows.length, 68)}
          rowHeight={68}
          emptyText={
            cari.trim() || filter !== 'semua'
              ? 'Tidak ada booking yang cocok dengan filter.'
              : 'Belum ada booking. Buat booking di menu Jadwal Ruang Rapat.'
          }
        />
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-t border-slate-200 bg-slate-50/60 text-[11px] text-slate-500">
          <span>
            Menampilkan <b className="text-slate-700">{rows.length}</b> dari {data.length} booking
          </span>
          <span className="hidden sm:inline">
            Keputusan juga dikirim lewat email bila email aplikasi aktif
          </span>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------
// Riwayat approval (tabel ruang_rapat_approval).
// ---------------------------------------------------------------------
const AKSI_RIWAYAT = {
  ajukan: { label: 'Diajukan', cls: 'bg-sky-50 text-sky-700 border-sky-200', icon: 'send' },
  otomatis: {
    label: 'Disetujui otomatis',
    cls: 'bg-teal-50 text-teal-700 border-teal-200',
    icon: 'bolt',
  },
  disetujui: {
    label: 'Disetujui',
    cls: STATUS_APPROVAL.disetujui.cls,
    icon: STATUS_APPROVAL.disetujui.icon,
  },
  ditolak: { label: 'Ditolak', cls: STATUS_APPROVAL.ditolak.cls, icon: STATUS_APPROVAL.ditolak.icon },
  ubah: {
    label: 'Jadwal diubah',
    cls: 'bg-violet-50 text-violet-700 border-violet-200',
    icon: 'edit_calendar',
  },
  batal: { label: 'Dibatalkan', cls: STATUS_APPROVAL.batal.cls, icon: STATUS_APPROVAL.batal.icon },
};
const chipAksi = (aksi) => {
  const m = AKSI_RIWAYAT[aksi] || {
    label: aksi,
    cls: 'bg-slate-50 text-slate-600 border-slate-200',
    icon: 'info',
  };
  return `<span class="${pill} ${m.cls}"><span class="material-symbols-outlined text-[13px]">${m.icon}</span>${esc(m.label)}</span>`;
};
const labelCatatan = (aksi) =>
  aksi === 'ditolak' ? 'Alasan penolakan' : aksi === 'batal' ? 'Alasan batal' : 'Catatan';
const FILTER_RIWAYAT = [
  ['semua', 'Semua'],
  ['ajukan', 'Diajukan'],
  ['disetujui', 'Disetujui'],
  ['ditolak', 'Ditolak'],
  ['ubah', 'Jadwal diubah'],
  ['batal', 'Dibatalkan'],
];
const cocokAksi = (r, f) =>
  f === 'semua' || r.aksi === f || (f === 'disetujui' && r.aksi === 'otomatis');

const KOLOM_RIWAYAT = (kelola) => [
  {
    id: 'created_at',
    header: 'Waktu',
    width: 140,
    sort: 'string',
    html: (r) => selWaktu(r.created_at),
  },
  ...(kelola
    ? [
        {
          id: 'pemohon_nama',
          header: 'Pemohon',
          width: 210,
          sort: 'string',
          html: (r) => orang(r.pemohon_nama, r.pemohon_email),
        },
      ]
    : []),
  { id: 'agenda', header: 'Booking', width: 210, sort: 'string', html: (r) => selBooking(r, true) },
  { id: 'aksi', header: 'Aksi', width: 170, sort: 'string', html: (r) => chipAksi(r.aksi) },
  {
    id: 'oleh_nama',
    header: 'Oleh',
    width: 165,
    sort: 'string',
    html: (r, ctx) => {
      if (!r.oleh_id && !r.oleh_nama)
        return `<span class="text-xs text-slate-400 italic">${['ajukan', 'batal', 'ubah'].includes(r.aksi) ? 'Pemohon (tamu)' : '-'}</span>`;
      if (r.oleh_id && r.oleh_id === r.pemohon_id && r.oleh_id !== ctx.user?.id)
        return '<span class="text-xs text-slate-400 italic">Pemohon sendiri</span>';
      const anda =
        r.oleh_id && r.oleh_id === ctx.user?.id
          ? '<div class="text-[10px] font-bold text-blue-600 mt-0.5">Anda</div>'
          : '';
      return `<div class="flex items-center gap-2 min-w-0 w-full">${avatar(r.oleh_nama, true)}<div class="min-w-0 leading-tight"><div class="text-xs text-slate-700 truncate" title="${esc(r.oleh_nama || '')}">${esc(r.oleh_nama || '-')}</div>${anda}</div></div>`;
    },
  },
  {
    id: 'catatan',
    header: 'Jadwal / Keterangan',
    minWidth: 180,
    fillspace: true,
    html: (r) =>
      `<div class="min-w-0 w-full leading-snug"><div class="text-[11px] text-slate-500 truncate" title="${esc(r.jadwal || '')}">${esc(r.jadwal || '')}</div>${r.catatan ? teksPanjang(r.catatan, 1, labelCatatan(r.aksi)) : ''}</div>`,
  },
  {
    id: 'timeline',
    header: '',
    width: 60,
    html: () => btnIkon('timeline', 'manage_history', 'Garis waktu booking ini'),
  },
];

function RiwayatApproval({ user, isAdmin, pemberi, onTimeline }) {
  const { alert } = useFeedback();
  const pilihan = [pemberi && 'kelola', !isAdmin && 'saya'].filter(Boolean);
  const [lingkup, setLingkup] = useState(pilihan[0]);
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('semua');
  const [cari, setCari] = useState('');
  const [biro, setBiro] = useState('');
  const kelola = lingkup === 'kelola';
  const daftarBiro = useMemo(
    () =>
      [...new Set(data.map((r) => r.satuan_kerja || 'Biro Umum'))].sort((a, b) =>
        a.localeCompare(b, 'id'),
      ),
    [data],
  );

  function load(silent = false) {
    if (silent !== true) setLoading(true);
    return api
      .get('/approval-booking/riwayat', { params: { lingkup } })
      .then((r) => {
        setData(r.data.data || []);
        setError('');
      })
      .catch((err) => {
        if (silent !== true) setError(err.response?.data?.message || 'Gagal memuat riwayat.');
      })
      .finally(() => setLoading(false));
  }
  useEffect(() => {
    setBiro('');
    load();
  }, [lingkup]); // eslint-disable-line react-hooks/exhaustive-deps
  useLive('approval-booking', () => load(true));

  const rows = useMemo(() => {
    const q = cari.trim().toLowerCase();
    return data.filter(
      (r) =>
        cocokAksi(r, filter) &&
        (!biro || (r.satuan_kerja || 'Biro Umum') === biro) &&
        cocok(q, r.pemohon_nama, r.pemohon_email, r.oleh_nama, r.agenda, r.room, r.jadwal, r.catatan),
    );
  }, [data, filter, cari, biro]);
  const hitung = (a) => data.filter((r) => cocokAksi(r, a)).length;

  async function unduh() {
    try {
      await exportExcel({
        filename: `riwayat_approval_booking_${new Date().toLocaleDateString('sv-SE')}`,
        sheet: 'Riwayat Approval',
        rows,
        columns: [
          {
            header: 'Waktu',
            width: 150,
            type: 'date',
            format: 'dd/mm/yyyy hh:mm:ss',
            value: (x) =>
              waktuExcel(new Date(x.created_at).toLocaleString('sv-SE').replace(' ', 'T')),
          },
          { header: 'Aksi', width: 140, value: (x) => AKSI_RIWAYAT[x.aksi]?.label || x.aksi },
          { header: 'Agenda', width: 220, value: (x) => x.agenda },
          { header: 'Ruangan', width: 160, value: (x) => x.room },
          { header: 'Biro', width: 170, value: (x) => x.satuan_kerja || 'Biro Umum' },
          { header: 'Jadwal', width: 260, value: (x) => x.jadwal || '' },
          { header: 'Pemohon', width: 180, value: (x) => x.pemohon_nama || '' },
          { header: 'Email Pemohon', width: 200, value: (x) => x.pemohon_email || '' },
          { header: 'Oleh', width: 180, value: (x) => x.oleh_nama || '' },
          { header: 'Catatan / Alasan', width: 300, value: (x) => x.catatan || '' },
        ],
      });
    } catch (err) {
      alert({ title: 'Gagal mengunduh', message: err?.message || 'Coba lagi.', tone: 'error' });
    }
  }

  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-dinas">history</span>
          <h2 className="text-lg font-bold">Riwayat Approval</h2>
          <span className="text-xs text-slate-500">
            ·{' '}
            {kelola
              ? isAdmin
                ? 'semua ruangan'
                : `ruangan ${user?.ruang_satker || ''}`
              : 'booking saya'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pilihan.length > 1 && (
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5" role="group">
              {pilihan.map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={lingkup === k}
                  onClick={() => setLingkup(k)}
                  className={`h-8 px-3 rounded-md text-xs font-semibold ${lingkup === k ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
                >
                  {k === 'kelola' ? `Ruangan ${user?.ruang_satker || 'saya'}` : 'Booking saya'}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={unduh}
            disabled={!rows.length}
            className={`${tombolAtas} border-emerald-300 text-emerald-700 hover:bg-emerald-50`}
          >
            <span className="material-symbols-outlined text-[16px]">download</span>Unduh Excel
          </button>
          <button type="button" onClick={() => load()} className={tombolAtas}>
            <span className="material-symbols-outlined text-[16px]">refresh</span>Refresh
          </button>
        </div>
      </div>
      <MenuStats
        items={[
          {
            key: 'ajukan',
            icon: 'send',
            label: 'Diajukan',
            value: loading && !data.length ? null : hitung('ajukan'),
            hint: 'Masuk antrean',
            tone: 'dinas',
            active: filter === 'ajukan',
            onClick: () => setFilter('ajukan'),
          },
          {
            key: 'disetujui',
            icon: 'verified',
            label: 'Disetujui',
            value: loading && !data.length ? null : hitung('disetujui'),
            hint: 'Termasuk otomatis',
            tone: 'emerald',
            active: filter === 'disetujui',
            onClick: () => setFilter('disetujui'),
          },
          {
            key: 'ditolak',
            icon: 'block',
            label: 'Ditolak',
            value: loading && !data.length ? null : hitung('ditolak'),
            hint: 'Dengan alasan',
            tone: 'red',
            active: filter === 'ditolak',
            onClick: () => setFilter('ditolak'),
          },
          {
            key: 'ubah',
            icon: 'edit_calendar',
            label: 'Jadwal Diubah',
            value: loading && !data.length ? null : hitung('ubah'),
            hint: 'Perlu disetujui ulang',
            tone: 'amber',
            active: filter === 'ubah',
            onClick: () => setFilter('ubah'),
          },
        ]}
      />
      {error && (
        <div className="mb-3 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}
      <div className={kartuTabel}>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200">
          <PilFilter
            label="Filter aksi"
            value={filter}
            onChange={setFilter}
            items={FILTER_RIWAYAT.map(([k, label]) => [
              k,
              label,
              k === 'semua' ? data.length : hitung(k),
            ])}
          />
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {daftarBiro.length > 1 && (
              <select
                value={biro}
                onChange={(e) => setBiro(e.target.value)}
                aria-label="Filter biro"
                className="h-9 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-200"
              >
                <option value="">Semua biro</option>
                {daftarBiro.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            )}
            <CariInput value={cari} onChange={setCari} placeholder="Cari pemohon, agenda, alasan…" />
          </div>
        </div>
        <WebixGrid
          key={lingkup}
          css="bu-grid-rapi"
          headerRowHeight={44}
          rows={rows}
          columns={KOLOM_RIWAYAT(kelola)}
          ctx={{ user }}
          onAction={(act, r) => act === 'timeline' && onTimeline(r, kelola ? 'kelola' : 'saya')}
          loading={loading}
          height={tinggiTabel(rows.length, 64)}
          rowHeight={64}
          emptyText={
            cari.trim() || biro || filter !== 'semua'
              ? 'Tidak ada riwayat yang cocok dengan filter.'
              : 'Belum ada riwayat approval.'
          }
        />
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-t border-slate-200 bg-slate-50/60 text-[11px] text-slate-500">
          <span>
            Menampilkan <b className="text-slate-700">{rows.length}</b> dari {data.length} kejadian
          </span>
          <span className="hidden sm:inline">
            Terbaru di atas · klik ikon riwayat untuk garis waktu lengkap
          </span>
        </div>
      </div>
    </section>
  );
}

// Garis waktu lengkap satu pengajuan booking (paling lama di atas).
function TimelineDialog({ lingkup, booking_group, booking_id, judul, onClose }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    api
      .get('/approval-booking/riwayat', {
        params: { lingkup, ...(booking_group ? { booking_group } : { booking_id }) },
      })
      .then((r) => alive && setRows([...(r.data.data || [])].reverse()))
      .catch((err) => alive && setError(err.response?.data?.message || 'Gagal memuat riwayat.'));
    return () => {
      alive = false;
    };
  }, [lingkup, booking_group, booking_id]);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-sm flex overflow-y-auto p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="m-auto w-full max-w-lg bg-white rounded-2xl shadow-2xl"
        role="dialog"
        aria-modal="true"
      >
        <div className="flex items-start justify-between gap-3 px-6 py-5 border-b">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-900">Riwayat Approval</h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">{judul}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-lg hover:bg-slate-100 text-slate-500"
            aria-label="Tutup"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>
        <div className="px-6 py-5 max-h-[70vh] overflow-y-auto">
          {error ? (
            <div className="text-xs text-red-700">{error}</div>
          ) : !rows ? (
            <div className="text-sm text-slate-500">Memuat…</div>
          ) : !rows.length ? (
            <div className="text-sm text-slate-500">Belum ada riwayat.</div>
          ) : (
            <ol className="relative border-l-2 border-slate-200 ml-2 space-y-5">
              {rows.map((r) => {
                const m = AKSI_RIWAYAT[r.aksi] || AKSI_RIWAYAT.ajukan;
                return (
                  <li key={r.id} className="ml-5">
                    <span
                      className={`absolute -left-[13px] w-6 h-6 rounded-full border flex items-center justify-center bg-white ${m.cls}`}
                    >
                      <span className="material-symbols-outlined text-[14px]">{m.icon}</span>
                    </span>
                    <div className="flex flex-wrap items-center gap-x-2">
                      <span className="text-sm font-bold text-slate-900">{m.label}</span>
                      <span className="text-[11px] text-slate-500">{fmt(r.created_at)}</span>
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      oleh {r.oleh_nama || r.pemohon_nama || '-'}
                      {r.oleh_id && r.oleh_id === r.pemohon_id ? ' (pemohon)' : ''}
                    </div>
                    {r.jadwal && <div className="text-[11px] text-slate-500 mt-0.5">{r.jadwal}</div>}
                    {r.catatan && (
                      <div className="mt-1.5 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-700 whitespace-pre-line">
                        <span className="text-slate-400">{labelCatatan(r.aksi)}:</span> {r.catatan}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}
