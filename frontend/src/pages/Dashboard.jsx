import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api';
import useRuangRapatLive from '../hooks/useRuangRapatLive';
import { useAuth, isAdminRole } from '../context/AuthContext';
import GuestAccounts from '../components/GuestAccounts';
import useLive from '../hooks/useLive';
import visibleInterval from '../utils/visibleInterval';
import { judulRuang } from '../utils/ruang';
import { RuangFotoButton, RuangThumb } from '../components/RuangFoto';

const fallback = {
  pemeliharaan: { pending: 0, on_progress: 0, selesai: 0 },
  pengadaan: { pending: 0, on_progress: 0, selesai: 0 },
  kendaraan: { total: 0, belum_bayar_pajak: 0, pajak_segera: 0, pajak_segera_list: [] },
  ruang_rapat: { jam: '', kosong_sekarang: 0, total_ruang: 0, rooms: [] },
};

// Tampilan bergaya Hummingbird UI (kelas hb-* di src/hb-dashboard.css).
// Warna hanya dipakai untuk arti status, sama dengan halaman Pemeliharaan/Pengadaan:
// merah = perlu tindakan (Pending), kuning = berjalan (On Progress), hijau = beres (Selesai).
const TONE = {
  red: 'hb-tone-danger',
  amber: 'hb-tone-warning',
  emerald: 'hb-tone-success',
  slate: 'hb-tone-neutral',
  blue: 'hb-tone-primary',
};
const statusTone = { pending: 'red', on_progress: 'amber', selesai: 'emerald' };
const statusLabel = { pending: 'Pending', on_progress: 'On Progress', selesai: 'Selesai' };

const sapaan = () => {
  const h = new Date().getHours();
  return h < 11
    ? 'Selamat pagi'
    : h < 15
      ? 'Selamat siang'
      : h < 18
        ? 'Selamat sore'
        : 'Selamat malam';
};
const fmtShort = (v) =>
  new Date(`${v}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
const fmtTime = (d) => d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
const fmtWaktu = (v) => {
  const d = new Date(v);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? `Hari ini, ${fmtTime(d)}`
    : d.toLocaleString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
};

const fmtJam = (d) =>
  d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }).replace('.', ':');

// Jam berjalan di panel sapaan. Komponen terpisah supaya detaknya tidak me-render ulang seluruh dashboard.
function LiveClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 10000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="hb-clock">
      <span className="material-symbols-outlined text-[18px] hb-subtle">schedule</span>
      <span className="text-lg font-bold tabular-nums leading-none">{fmtJam(now)}</span>
    </div>
  );
}

// Kartu ringkasan. `value` null = data belum pernah termuat, tampil "–" (bukan 0).
// `pct` (0-100, opsional) = bilah kemajuan di bawah angka.
function StatCard({ icon, value, label, hint, tone, to, pct, delay = 0 }) {
  const navigate = useNavigate();
  const Tag = to ? 'button' : 'div';
  const active = Boolean(value);
  return (
    <Tag
      onClick={to ? () => navigate(to) : undefined}
      style={{ '--dash-delay': `${delay}ms` }}
      className={`hb-card hb-rise ${to ? 'hb-card-action' : ''} ${TONE[active ? tone : 'slate']} text-left flex flex-col p-5`}
    >
      <div className="flex items-start justify-between gap-3 w-full">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold hb-muted">{label}</div>
          <div className="mt-2 text-[32px] font-bold leading-none tabular-nums hb-text">
            {value ?? '–'}
          </div>
        </div>
        <span className="hb-icon hb-icon-lg">
          <span className="material-symbols-outlined text-[24px]">{icon}</span>
        </span>
      </div>
      {pct != null && (
        <div className="hb-progress mt-4 w-full" aria-hidden="true">
          <span style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
        </div>
      )}
      {hint && <div className="mt-3 text-xs leading-4 hb-subtle">{hint}</div>}
      {to && (
        <div className="mt-auto pt-4 w-full">
          <span className="inline-flex items-center gap-1 text-xs font-semibold hb-tone-primary hb-ink">
            Lihat detail
            <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
          </span>
        </div>
      )}
    </Tag>
  );
}

function ModuleCard({ icon, title, desc, badge, badgeTone = 'slate', to, delay = 0, children }) {
  const navigate = useNavigate();
  // Bukan <button>: kartu Ruang Rapat berisi tombol foto ruangan, dan tombol di dalam tombol tidak valid
  // (browser bisa memindahkan/menelan klik tombol dalam). Keyboard tetap bisa membuka kartu (Enter/Spasi),
  // tapi hanya saat fokus di kartu itu sendiri, bukan di tombol di dalamnya.
  return (
    <div
      role="link"
      tabIndex={0}
      onClick={() => navigate(to)}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          navigate(to);
        }
      }}
      style={{ '--dash-delay': `${delay}ms` }}
      className="hb-card hb-card-action hb-rise group text-left flex flex-col"
    >
      <div className="hb-card-header">
        <div className="flex items-center gap-3 min-w-0">
          <span className="hb-icon hb-icon-sm hb-tone-primary">
            <span className="material-symbols-outlined text-[20px]">{icon}</span>
          </span>
          <h2 className="hb-card-title truncate">{title}</h2>
        </div>
        {badge && <span className={`hb-badge hb-badge-sm ${TONE[badgeTone]}`}>{badge}</span>}
      </div>
      <div className="hb-card-body flex-1 flex flex-col">
        <p className="text-[13px] leading-5 hb-muted">{desc}</p>
        {children}
      </div>
      <div className="hb-card-footer">
        <span className="flex items-center justify-between text-[13px] font-semibold hb-tone-primary hb-ink">
          Buka {title}
          <span className="material-symbols-outlined text-[18px] transition-transform group-hover:translate-x-1">
            arrow_forward
          </span>
        </span>
      </div>
    </div>
  );
}

// Komposisi status permintaan: cincin donat + jumlah & persentase tiap status.
const RING = { red: 'var(--hb-danger)', amber: 'var(--hb-warning)', emerald: 'var(--hb-success)' };
function StatusMix({ data }) {
  const parts = [
    { k: 'pending', n: data.pending, tone: 'red' },
    { k: 'on_progress', n: data.on_progress, tone: 'amber' },
    { k: 'selesai', n: data.selesai, tone: 'emerald' },
  ];
  const total = parts.reduce((s, p) => s + p.n, 0);
  const R = 30;
  const C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <div className="mt-4 flex items-center gap-4">
      <div className="relative w-[76px] h-[76px] shrink-0">
        <svg viewBox="0 0 76 76" className="w-full h-full -rotate-90" aria-hidden="true">
          <circle cx="38" cy="38" r={R} fill="none" strokeWidth="9" className="hb-ring-track" />
          {total > 0 &&
            parts.map((p) => {
              if (!p.n) return null;
              const len = (p.n / total) * C;
              const el = (
                <circle
                  key={p.k}
                  cx="38"
                  cy="38"
                  r={R}
                  fill="none"
                  style={{ stroke: RING[p.tone] }}
                  strokeWidth="9"
                  strokeDasharray={`${len} ${C - len}`}
                  strokeDashoffset={-offset}
                  className="hb-ring-seg"
                />
              );
              offset += len;
              return el;
            })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-lg font-bold leading-none tabular-nums hb-text">{total}</span>
          <span className="text-[10.5px] font-semibold mt-0.5 hb-subtle">total</span>
        </div>
      </div>
      <ul className="flex-1 min-w-0 space-y-1.5 text-xs">
        {parts.map((p) => (
          <li key={p.k} className="flex items-center gap-2">
            <span className={`hb-dot ${TONE[p.tone]}`}></span>
            <span className="flex-1 truncate hb-muted">{statusLabel[p.k]}</span>
            <b className="tabular-nums hb-text">{p.n}</b>
            <span className="w-8 text-right tabular-nums hb-subtle">
              {total ? Math.round((p.n / total) * 100) : 0}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Peringatan pajak kendaraan jatuh tempo <= 2 minggu (H-14) di kotak Kendaraan.
function PajakSegera({ list }) {
  if (!list.length) {
    return (
      <div className="mt-4 hb-alert hb-tone-success !py-2 !px-3 text-xs font-semibold">
        <span className="material-symbols-outlined text-[16px]">check_circle</span>
        Tidak ada pajak jatuh tempo 2 minggu ke depan
      </div>
    );
  }
  return (
    <div className="mt-4">
      <div className="flex items-center gap-1.5 text-xs font-bold hb-tone-warning hb-ink">
        <span className="material-symbols-outlined text-[16px]">schedule</span>
        {list.length} pajak jatuh tempo ≤ 2 minggu
      </div>
      <ul className="mt-2 hb-inset hb-list">
        {list.slice(0, 3).map((k) => (
          <li key={k.id} className="flex items-center justify-between gap-2 text-xs px-3 py-2">
            <span className="font-semibold truncate hb-text">{k.plate}</span>
            <span className={`hb-badge hb-badge-sm ${k.sisa_hari <= 3 ? TONE.red : TONE.amber}`}>
              {k.sisa_hari === 0 ? 'Hari ini' : `H-${k.sisa_hari}`} · {fmtShort(k.waktu_pajak)}
            </span>
          </li>
        ))}
      </ul>
      {list.length > 3 && (
        <div className="mt-1.5 text-xs hb-subtle">+{list.length - 3} kendaraan lainnya</div>
      )}
    </div>
  );
}

// Status tiap ruang rapat saat ini di kotak Ruang Rapat: Kosong / Dipakai s/d jam X.
function RuangStatus({ info }) {
  if (!info.rooms.length) return null;
  return (
    <ul className="mt-4 hb-inset hb-list max-h-64 overflow-y-auto">
      {info.rooms.map((r) => (
        <li
          key={r.room}
          className="flex items-center justify-between gap-2 text-xs px-3 py-2"
          title={
            r.maintenance
              ? `Maintenance${r.maintenance_ket ? `: ${r.maintenance_ket}` : ''}`
              : r.dipakai
                ? `Dipakai: ${r.agenda}`
                : r.berikutnya
                  ? `Booking berikutnya jam ${r.berikutnya}`
                  : 'Tidak ada booking lagi hari ini'
          }
        >
          <RuangFotoButton
            room={r.room}
            className="group min-w-0 flex items-center gap-2 text-left"
          >
            <RuangThumb
              room={r.room}
              className="w-8 h-8 rounded-full ring-1 ring-black/5"
              iconClass="text-[15px]"
            />
            <span
              className="font-semibold line-clamp-2 leading-snug hb-text group-hover:underline"
              title={judulRuang(r.room)}
            >
              {judulRuang(r.room)}
            </span>
          </RuangFotoButton>
          {r.maintenance ? (
            <span
              className={`hb-badge hb-badge-sm ${TONE.amber}`}
              title={r.maintenance_ket || undefined}
            >
              <span className="material-symbols-outlined text-[13px]">construction</span>Maintenance
            </span>
          ) : r.dipakai ? (
            <span className={`hb-badge hb-badge-sm ${TONE.red}`}>Dipakai s/d {r.sampai}</span>
          ) : (
            <span className={`hb-badge hb-badge-sm ${TONE.emerald}`}>
              Kosong{r.berikutnya ? ` s/d ${r.berikutnya}` : ''}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

// Panel khusus admin/kabag: daftar hal yang menunggu tindakan (bahasa sederhana + tombol langsung ke menunya)
// dan pintasan menu admin beserta penjelasan singkat kegunaannya.
const ADMIN_MENU = [
  {
    to: '/akun',
    icon: 'group',
    title: 'Akun & Akses',
    desc: 'Ubah peran, aktif/nonaktifkan akun, verifikasi email, kirim link reset kata sandi.',
  },
  {
    to: '/riwayat',
    icon: 'history',
    title: 'Riwayat Aktivitas',
    desc: 'Lihat siapa mengubah apa dan kapan. Bisa difilter & diunduh.',
  },
  {
    to: '/foto-ruang',
    icon: 'photo_library',
    title: 'Foto & Fasilitas Ruang',
    desc: 'Atur foto, kapasitas, dan fasilitas tiap ruang rapat.',
  },
  {
    to: '/settings',
    icon: 'settings',
    title: 'Settings',
    desc: 'Tutup sementara (maintenance) menu yang sedang diperbaiki.',
  },
];
const MENU_NAMA = {
  landing: 'Landing Page',
  kiosk: 'Kiosk Jadwal Rapat',
  dashboard: 'Dashboard',
  pemeliharaan: 'Pemeliharaan',
  pengadaan: 'Pengadaan',
  kendaraan: 'Kendaraan',
  'ruang-rapat': 'Ruang Rapat',
};

function TodoItem({ icon, tone, count, title, desc, cta, to }) {
  const navigate = useNavigate();
  return (
    <li className={`flex items-center gap-3 px-5 py-3.5 ${TONE[tone]}`}>
      <span className="hb-icon hb-icon-sm">
        <span className="material-symbols-outlined text-[20px]">{icon}</span>
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-semibold hb-text">
          <span className="tabular-nums font-bold hb-ink">{count}</span> {title}
        </div>
        <div className="text-xs leading-4 mt-0.5 hb-subtle">{desc}</div>
      </div>
      <button
        onClick={() => navigate(to)}
        className="hb-btn hb-btn-sm hb-btn-subtle hb-tone-primary shrink-0"
      >
        <span className="hidden sm:inline">{cta}</span>
        <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
      </button>
    </li>
  );
}

function AdminPanel({ ready, pm, pg, kd }) {
  const navigate = useNavigate();
  const { user, resetRequestCount, maintenance } = useAuth();
  // Hanya menu yang benar-benar maintenance (baris lain di tabel yang sama, mis. 'kiosk-tampil', diabaikan).
  const menuMati = Object.entries(maintenance || {})
    .filter(([k, m]) => m?.is_active && MENU_NAMA[k])
    .map(([k]) => MENU_NAMA[k] || k);
  const todo = [
    pm.pending > 0 && {
      key: 'pm',
      icon: 'build',
      tone: 'red',
      count: pm.pending,
      title: 'permintaan Pemeliharaan belum diproses',
      desc: 'Buka menu, pilih permintaan berstatus Pending, lalu ubah statusnya menjadi On Progress.',
      cta: 'Proses',
      to: '/pemeliharaan',
    },
    pg.pending > 0 && {
      key: 'pg',
      icon: 'shopping_cart',
      tone: 'red',
      count: pg.pending,
      title: 'permintaan Pengadaan belum diproses',
      desc: 'Buka menu, pilih permintaan berstatus Pending, lalu ubah statusnya menjadi On Progress.',
      cta: 'Proses',
      to: '/pengadaan',
    },
    resetRequestCount > 0 && {
      key: 'reset',
      icon: 'lock_reset',
      tone: 'red',
      count: resetRequestCount,
      title: 'permintaan reset kata sandi',
      desc: 'Pegawai lupa kata sandi. Buka Akun & Akses lalu tekan tombol kirim link reset pada akunnya.',
      cta: 'Kirim link',
      to: '/akun',
    },
    kd.belum_bayar_pajak > 0 && {
      key: 'pajak',
      icon: 'receipt_long',
      tone: 'red',
      count: kd.belum_bayar_pajak,
      title: 'kendaraan belum bayar pajak',
      desc: 'Pastikan pajak dibayar, lalu perbarui tanggal pajaknya di menu Kendaraan.',
      cta: 'Lihat',
      to: '/kendaraan',
    },
    kd.pajak_segera > 0 && {
      key: 'segera',
      icon: 'schedule',
      tone: 'amber',
      count: kd.pajak_segera,
      title: 'pajak kendaraan jatuh tempo ≤ 14 hari',
      desc: 'Siapkan pembayaran sebelum jatuh tempo.',
      cta: 'Lihat',
      to: '/kendaraan',
    },
    menuMati.length > 0 && {
      key: 'mt',
      icon: 'construction',
      tone: 'amber',
      count: menuMati.length,
      title: 'menu sedang maintenance',
      desc: `${menuMati.join(', ')} tidak bisa diakses pegawai. Matikan maintenance di Settings bila sudah selesai.`,
      cta: 'Settings',
      to: '/settings',
    },
  ].filter(Boolean);
  const roleNama = user?.role === 'kabag' ? 'Kepala Bagian' : 'Admin';

  return (
    <section className="mb-8 hb-rise" style={{ '--dash-delay': '60ms' }}>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <span className="hb-icon hb-icon-sm hb-tone-secondary">
          <span className="material-symbols-outlined text-[20px]">admin_panel_settings</span>
        </span>
        <div>
          <h2 className="text-lg font-bold leading-tight">Panel {roleNama}</h2>
          <p className="text-xs hb-subtle">
            Hanya terlihat oleh Admin & Kepala Bagian. Mulai dari daftar "Perlu Tindakan Anda".
          </p>
        </div>
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-5 gap-5">
        <div className="xl:col-span-3 hb-card overflow-hidden">
          <div className="hb-card-header">
            <h3 className="hb-card-title flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] hb-tone-warning hb-ink">
                checklist
              </span>
              Perlu Tindakan Anda
            </h3>
            {ready && (
              <span className={`hb-badge ${todo.length ? TONE.red : TONE.emerald}`}>
                {todo.length ? `${todo.length} hal` : 'Beres'}
              </span>
            )}
          </div>
          {!ready ? (
            <p className="px-5 py-10 text-center text-xs hb-subtle">Memuat…</p>
          ) : todo.length ? (
            <ul className="hb-list">
              {todo.map(({ key, ...it }) => (
                <TodoItem key={key} {...it} />
              ))}
            </ul>
          ) : (
            <div className="px-5 py-10 text-center hb-tone-success">
              <span className="hb-icon hb-icon-lg">
                <span className="material-symbols-outlined text-[28px]">task_alt</span>
              </span>
              <p className="mt-3 text-sm font-semibold hb-text">
                Tidak ada yang perlu ditindaklanjuti
              </p>
              <p className="text-xs hb-subtle">
                Semua permintaan sudah diproses dan pajak kendaraan aman.
              </p>
            </div>
          )}
        </div>
        <div className="xl:col-span-2 hb-card overflow-hidden self-start w-full">
          <div className="hb-card-header">
            <h3 className="hb-card-title flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] hb-tone-primary hb-ink">
                apps
              </span>
              Menu Admin
            </h3>
          </div>
          <div className="hb-list flex flex-col">
            {ADMIN_MENU.map((m) => (
              <button
                key={m.to}
                onClick={() => navigate(m.to)}
                className="hb-list-item-action group text-left px-5 py-3.5 flex items-center gap-3"
              >
                <span className="hb-icon hb-icon-sm hb-tone-primary relative">
                  <span className="material-symbols-outlined text-[19px]">{m.icon}</span>
                  {m.to === '/akun' && resetRequestCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[11px] font-bold flex items-center justify-center">
                      {resetRequestCount}
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold hb-text">{m.title}</span>
                  <span className="block text-xs leading-4 hb-subtle">{m.desc}</span>
                </span>
                <span className="material-symbols-outlined text-[18px] hb-subtle transition-transform group-hover:translate-x-0.5">
                  chevron_right
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isAdmin = isAdminRole(user?.role);
  const [summary, setSummary] = useState(fallback);
  const [activities, setActivities] = useState([]);
  // null = belum pernah berhasil dimuat; Date = waktu terakhir berhasil.
  const [loadedAt, setLoadedAt] = useState(null);
  const [summaryError, setSummaryError] = useState(false);
  const [activitiesState, setActivitiesState] = useState('loading');
  const [refreshing, setRefreshing] = useState(false);

  function load() {
    setRefreshing(true);
    const s = api
      .get('/dashboard/summary')
      .then((r) => {
        setSummary({
          ...fallback,
          ...r.data,
          kendaraan: { ...fallback.kendaraan, ...(r.data?.kendaraan || {}) },
          ruang_rapat: { ...fallback.ruang_rapat, ...(r.data?.ruang_rapat || {}) },
        });
        setLoadedAt(new Date());
        setSummaryError(false);
      })
      .catch(() => setSummaryError(true));
    const a = api
      .get('/dashboard/activities')
      .then((r) => {
        setActivities(r.data.data || []);
        setActivitiesState('ok');
      })
      .catch(() => setActivitiesState((prev) => (prev === 'ok' ? 'ok' : 'error')));
    Promise.allSettled([s, a]).then(() => setRefreshing(false));
  }
  useEffect(() => {
    load();
    return visibleInterval(load, 60000);
  }, []);
  useRuangRapatLive(load);
  // Angka & aktivitas Pemeliharaan/Pengadaan/pajak kendaraan ikut realtime.
  useLive(['pemeliharaan', 'pengadaan', 'kendaraan'], load);

  const ready = loadedAt !== null;
  const { pemeliharaan: pm, pengadaan: pg, kendaraan: kd, ruang_rapat: rr } = summary;
  const totalPending = pm.pending + pg.pending;
  const totalProgress = pm.on_progress + pg.on_progress;
  const totalSemua = totalPending + totalProgress + pm.selesai + pg.selesai;
  const pajakTindakan = kd.belum_bayar_pajak + kd.pajak_segera;
  const v = (n) => (ready ? n : null);

  const perluTindakan = totalPending + pajakTindakan;
  const modulIcon = { Pemeliharaan: 'build', Pengadaan: 'shopping_cart' };
  const modulPath = { Pemeliharaan: '/pemeliharaan', Pengadaan: '/pengadaan' };

  return (
    <div className="hb-dash menu-dashboard relative">
      {/* Header halaman: tanggal, sapaan, status singkat, jam & tombol refresh */}
      <div className="hb-rise mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-wider hb-subtle">
            {new Date().toLocaleDateString('id-ID', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })}
          </div>
          <h1 className="mt-1 text-[28px] font-bold leading-tight">
            {sapaan()}
            {user?.nama_lengkap ? `, ${user.nama_lengkap.split(' ')[0]}` : ''} 👋
          </h1>
          <p className="text-sm mt-1 hb-muted">
            Ringkasan permintaan, pajak kendaraan, dan ruang rapat hari ini.
          </p>
          {ready && (
            <div className="mt-3 flex flex-wrap gap-2">
              <span className={`hb-badge ${perluTindakan ? TONE.amber : TONE.emerald}`}>
                <span className="hb-dot"></span>
                {perluTindakan
                  ? `${perluTindakan} hal perlu ditindaklanjuti`
                  : 'Semua beres, tidak ada yang tertunda'}
              </span>
              {rr.total_ruang > 0 && (
                <span className={`hb-badge ${TONE.blue}`}>
                  <span className="material-symbols-outlined text-[14px]">meeting_room</span>
                  {rr.kosong_sekarang} dari {rr.total_ruang} ruang rapat kosong
                </span>
              )}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          <LiveClock />
          <button
            onClick={load}
            disabled={refreshing}
            className="hb-btn hb-btn-primary"
            title={loadedAt ? `Terakhir diperbarui ${fmtTime(loadedAt)}` : undefined}
          >
            <span
              className={`material-symbols-outlined text-[18px] ${refreshing ? 'animate-spin' : ''}`}
            >
              refresh
            </span>
            {refreshing ? 'Memuat…' : 'Refresh'}
          </button>
        </div>
      </div>

      {summaryError && (
        <div role="alert" className={`hb-alert ${TONE.red} mb-5 text-sm`}>
          <span className="material-symbols-outlined text-[20px]">error</span>
          <span className="flex-1 min-w-[200px]">
            {ready
              ? `Gagal memperbarui data. Angka di bawah adalah data terakhir pukul ${fmtTime(loadedAt)}.`
              : 'Gagal memuat data dashboard. Periksa koneksi lalu coba lagi.'}
          </span>
          <button onClick={load} disabled={refreshing} className="hb-btn hb-btn-sm hb-btn-outline">
            {refreshing ? 'Memuat…' : 'Coba lagi'}
          </button>
        </div>
      )}

      {/* Ringkasan: hal yang perlu ditindaklanjuti lebih dulu */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5 mb-8">
        <StatCard
          delay={0}
          icon="pending_actions"
          tone="red"
          value={v(totalPending)}
          label="Permintaan Pending"
          pct={ready && totalSemua ? (totalPending / totalSemua) * 100 : null}
          hint={
            ready ? `Pemeliharaan ${pm.pending} · Pengadaan ${pg.pending}` : 'Menunggu diproses'
          }
        />
        <StatCard
          delay={60}
          icon="autorenew"
          tone="amber"
          value={v(totalProgress)}
          label="On Progress"
          pct={ready && totalSemua ? (totalProgress / totalSemua) * 100 : null}
          hint={ready ? `Dari ${totalSemua} total permintaan` : 'Sedang berjalan'}
        />
        <StatCard
          delay={120}
          icon="receipt_long"
          tone={kd.belum_bayar_pajak ? 'red' : 'amber'}
          value={v(pajakTindakan)}
          label="Pajak Perlu Tindakan"
          hint={
            ready
              ? `${kd.belum_bayar_pajak} belum bayar · ${kd.pajak_segera} jatuh tempo ≤ 14 hari`
              : 'Belum bayar / segera jatuh tempo'
          }
          to="/kendaraan"
        />
        <StatCard
          delay={180}
          icon="meeting_room"
          tone="emerald"
          value={v(rr.kosong_sekarang)}
          label="Ruang Rapat Kosong"
          pct={ready && rr.total_ruang ? (rr.kosong_sekarang / rr.total_ruang) * 100 : null}
          hint={
            ready && rr.total_ruang ? `Dari ${rr.total_ruang} ruang · pukul ${rr.jam}` : 'Saat ini'
          }
          to="/ruang-rapat"
        />
      </div>

      {isAdmin && <AdminPanel ready={ready} pm={pm} pg={pg} kd={kd} />}

      {/* Menu layanan */}
      <div className="mb-4">
        <h2 className="text-lg font-bold">Menu Layanan</h2>
        <p className="text-xs hb-subtle">Pilih menu untuk melihat detail dan mengelola data.</p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
        <ModuleCard
          delay={80}
          icon="build"
          title="Pemeliharaan"
          desc="Permintaan perbaikan gedung dan fasilitas."
          badge={ready ? `${pm.pending} pending` : null}
          badgeTone={pm.pending ? 'red' : 'slate'}
          to="/pemeliharaan"
        >
          <StatusMix data={pm} />
        </ModuleCard>
        <ModuleCard
          delay={140}
          icon="shopping_cart"
          title="Pengadaan"
          desc="Status barang dan jasa dalam proses pengadaan."
          badge={ready ? `${pg.pending} pending` : null}
          badgeTone={pg.pending ? 'red' : 'slate'}
          to="/pengadaan"
        >
          <StatusMix data={pg} />
        </ModuleCard>
        <ModuleCard
          delay={200}
          icon="directions_car"
          title="Kendaraan"
          desc="Data kendaraan dinas dan jadwal pajaknya."
          badge={
            ready
              ? kd.belum_bayar_pajak
                ? `${kd.belum_bayar_pajak} belum bayar pajak`
                : `${kd.total} kendaraan`
              : null
          }
          badgeTone={kd.belum_bayar_pajak ? 'red' : 'slate'}
          to="/kendaraan"
        >
          {ready && <PajakSegera list={kd.pajak_segera_list || []} />}
        </ModuleCard>
        <ModuleCard
          delay={260}
          icon="calendar_month"
          title="Ruang Rapat"
          desc="Jadwal dan status ruang rapat hari ini."
          badge={ready && rr.total_ruang ? `${rr.kosong_sekarang}/${rr.total_ruang} kosong` : null}
          badgeTone={ready && rr.total_ruang && !rr.kosong_sekarang ? 'red' : 'emerald'}
          to="/ruang-rapat"
        >
          {ready && <RuangStatus info={rr} />}
        </ModuleCard>
      </div>

      {/* Daftar akun tamu memakai gaya menu biasa (komponen bersama). */}
      {isAdmin && (
        <div className="menu-page">
          <GuestAccounts limit={5} />
        </div>
      )}

      {/* Aktivitas terbaru */}
      <div className="mt-8 hb-card overflow-hidden">
        <div className="hb-card-header flex-wrap">
          <div className="flex items-center gap-3">
            <span className="hb-icon hb-icon-sm hb-tone-info">
              <span className="material-symbols-outlined text-[19px]">history</span>
            </span>
            <div>
              <h2 className="hb-card-title">Aktivitas Terbaru</h2>
              <p className="text-xs hb-subtle">
                20 perubahan terakhir di Pemeliharaan dan Pengadaan · klik baris untuk membuka
                menunya{loadedAt ? ` · diperbarui ${fmtTime(loadedAt)}` : ''}
              </p>
            </div>
          </div>
        </div>
        {activities.length ? (
          <ul className="hb-list">
            {activities.map((a, i) => (
              <li
                key={`${a.kode}-${i}`}
                onClick={() => modulPath[a.modul] && navigate(modulPath[a.modul])}
                className={`flex items-center gap-3.5 px-5 py-3 ${modulPath[a.modul] ? 'cursor-pointer hb-list-item-action' : ''}`}
              >
                <span
                  className={`hb-icon hb-icon-sm ${a.modul === 'Pengadaan' ? 'hb-tone-secondary' : 'hb-tone-primary'}`}
                >
                  <span className="material-symbols-outlined text-[18px]">
                    {modulIcon[a.modul] || 'description'}
                  </span>
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold truncate hb-text">{a.deskripsi}</div>
                  <div className="text-xs mt-0.5 flex flex-wrap gap-x-2 hb-subtle">
                    <span className="font-semibold hb-muted">{a.modul}</span>
                    <span className="font-mono">{a.kode}</span>
                    <span className="sm:hidden">· {a.waktu ? fmtWaktu(a.waktu) : '-'}</span>
                  </div>
                </div>
                <span className="hidden sm:block shrink-0 text-xs whitespace-nowrap hb-subtle">
                  {a.waktu ? fmtWaktu(a.waktu) : '-'}
                </span>
                <span className={`hb-badge hb-badge-sm ${TONE[statusTone[a.status] || 'red']}`}>
                  {statusLabel[a.status] || a.status}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="px-5 py-12 text-center hb-tone-neutral">
            <span className="hb-icon hb-icon-lg">
              <span className="material-symbols-outlined text-[26px]">
                {activitiesState === 'error' ? 'cloud_off' : 'inbox'}
              </span>
            </span>
            <p className="mt-2 text-xs hb-subtle">
              {activitiesState === 'loading'
                ? 'Memuat aktivitas…'
                : activitiesState === 'error'
                  ? 'Gagal memuat aktivitas. Tekan Refresh untuk mencoba lagi.'
                  : 'Belum ada aktivitas.'}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
