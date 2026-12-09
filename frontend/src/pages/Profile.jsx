import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api';
import { useAuth, labelRole } from '../context/AuthContext';
import { useFeedback } from '../components/Feedback';
import { NAME_RE, HP_RE, normalizePhone } from '../utils/validation';
import { judulRuang } from '../utils/ruang';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';

// Profil bergaya Hummingbird UI (kelas hb-* di src/hb-dashboard.css): banner + avatar, kartu angka,
// tab Informasi Akun / Booking Mendatang, grafik aktivitas 7 hari, dan heatmap aktivitas 13 minggu.
// Angka & aktivitas dari GET /auth/me/ringkasan (hanya data akun sendiri).

const roleDesc = {
  karyawan: 'Dapat mengajukan permintaan dan memakai menu umum.',
  pic: 'Mengelola permintaan yang menjadi tanggung jawabnya.',
  kabag: 'Memantau dan memproses seluruh permintaan bagian.',
  admin: 'Akses penuh, termasuk Akun & Akses dan Settings.',
  ruang_rapat:
    'Mengelola jadwal ruang rapat, serta menambah, mengubah, dan menghapus ruangan, foto, dan fasilitas milik biro Anda.',
};
// Sama dengan pilihan di halaman Daftar Akun (pages/Register.jsx).
const unitLabel = {
  rt: 'Bagian Rumah Tangga',
  perlengkapan: 'Bagian Perlengkapan & Pengadaan',
  kendaraan: 'Subbag Pengelolaan Kendaraan',
  protokol: 'Subbag Persuratan & Protokoler',
  lainnya: 'Unit Kerja Lainnya',
};
const initials = (nama) =>
  String(nama || 'U')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
const fmtTanggal = (v) =>
  v
    ? new Date(v).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
    : '-';

// Tanggal 'YYYY-MM-DD' dihitung di UTC supaya tidak bergeser oleh zona waktu browser.
const keDate = (s) => new Date(`${s}T00:00:00Z`);
const keStr = (d) => d.toISOString().slice(0, 10);
const tambahHari = (d, n) => new Date(d.getTime() + n * 86400000);
const HARI = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const fmtPendek = (s) =>
  keDate(s).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const fmtHariPanjang = (s) =>
  keDate(s).toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });

function InfoField({ icon, label, value }) {
  return (
    <div className="flex items-start gap-3 hb-inset p-3.5">
      <span className="hb-icon hb-icon-sm hb-tone-primary">
        <span className="material-symbols-outlined text-[18px]">{icon}</span>
      </span>
      <div className="min-w-0">
        <div className="text-xs font-semibold hb-subtle">{label}</div>
        <div className="mt-0.5 text-sm font-semibold break-words hb-text">{value || '-'}</div>
      </div>
    </div>
  );
}

function EditField({ icon, label, value, onChange, error, ...props }) {
  return (
    <label className="block hb-inset p-3.5">
      <span className="flex items-center gap-2 text-xs font-semibold hb-subtle">
        <span className="material-symbols-outlined text-[16px] hb-tone-primary hb-ink">{icon}</span>
        {label}
      </span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`mt-1.5 w-full rounded-lg border px-3 py-2 text-sm font-semibold text-slate-800 bg-white outline-none focus:ring-2 focus:ring-sky-400/40 ${error ? 'border-red-400' : 'border-slate-300'}`}
        {...props}
      />
      {error && <span className="mt-1 block text-xs text-red-600">{error}</span>}
    </label>
  );
}

function validateProfile({ nama_lengkap, no_hp }) {
  const errors = {};
  const nama = nama_lengkap.trim();
  if (nama.length < 3 || !NAME_RE.test(nama))
    errors.nama_lengkap =
      'Minimal 3 karakter; hanya huruf, spasi, titik, koma, apostrof, dan tanda hubung.';
  if (!HP_RE.test(normalizePhone(no_hp)))
    errors.no_hp = 'Contoh: 081234567890 atau +6281234567890.';
  return errors;
}

// Kartu angka berwarna dengan ikon besar samar (null = belum dimuat).
function StatTile({ icon, value, label, hint, tone = 'hb-tone-primary' }) {
  return (
    <div className={`hb-stat-tile ${tone}`}>
      <span className="material-symbols-outlined hb-stat-tile-bg" aria-hidden="true">
        {icon}
      </span>
      <span className="material-symbols-outlined text-[20px] opacity-90">{icon}</span>
      <div className="mt-2 text-[28px] font-bold leading-none tabular-nums">{value ?? '–'}</div>
      <div className="mt-1 text-[13px] font-semibold opacity-95">{label}</div>
      {hint && <div className="text-xs opacity-80">{hint}</div>}
    </div>
  );
}

// Grafik batang 7 hari terakhir (hari ini paling kanan & disorot).
function AktivitasMingguan({ data }) {
  const hari = useMemo(() => {
    if (!data) return [];
    const peta = new Map(data.aktivitas.map((a) => [a.tanggal, a.n]));
    const kini = keDate(data.hari_ini);
    return Array.from({ length: 7 }, (_, i) => {
      const d = tambahHari(kini, i - 6);
      const s = keStr(d);
      return { s, n: peta.get(s) || 0, label: HARI[d.getUTCDay()], today: i === 6 };
    });
  }, [data]);
  const maks = Math.max(1, ...hari.map((h) => h.n));
  const total = hari.reduce((a, h) => a + h.n, 0);
  const hariIni = hari[6]?.n ?? 0;
  return (
    <section className="hb-card hb-rise" style={{ '--dash-delay': '80ms' }}>
      <div className="hb-card-header">
        <h2 className="hb-card-title">Aktivitas Anda</h2>
        <span className="hb-badge hb-badge-sm hb-tone-neutral">7 hari</span>
      </div>
      <div className="hb-card-body">
        <div className="text-xs font-semibold hb-subtle">Hari ini</div>
        <div className="flex items-baseline gap-2">
          <span className="text-[28px] font-bold leading-tight tabular-nums">
            {data ? hariIni : '–'}
          </span>
          <span className="text-sm hb-muted">aksi</span>
          {data && <span className="ml-auto text-xs hb-subtle">{total} aksi dalam 7 hari</span>}
        </div>
        <div className="mt-4 grid grid-cols-7 gap-2.5 items-end h-36">
          {hari.map((h) => (
            <div
              key={h.s}
              className={`hb-bar h-full ${h.today ? 'is-today' : ''}`}
              title={`${fmtHariPanjang(h.s)}: ${h.n} aksi`}
            >
              <span style={{ height: `${h.n ? Math.max(8, (h.n / maks) * 100) : 0}%` }} />
            </div>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-7 gap-2.5 text-center text-[11px] font-semibold hb-subtle">
          {hari.map((h) => (
            <span key={h.s} className={h.today ? 'hb-tone-primary hb-ink' : ''}>
              {h.label}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}

// Heatmap 13 minggu (kolom = minggu Senin–Minggu, baris = hari). Hari setelah hari ini dikosongkan.
const BARIS_HARI = ['Sen', '', 'Rab', '', 'Jum', '', 'Min'];
function HeatmapAktivitas({ data }) {
  const kolom = useMemo(() => {
    if (!data) return [];
    const peta = new Map(data.aktivitas.map((a) => [a.tanggal, a.n]));
    const kini = keDate(data.hari_ini);
    const senin = tambahHari(kini, -((kini.getUTCDay() + 6) % 7)); // Senin minggu ini
    const mulai = tambahHari(senin, -12 * 7);
    return Array.from({ length: 13 }, (_, w) =>
      Array.from({ length: 7 }, (_, d) => {
        const tgl = tambahHari(mulai, w * 7 + d);
        const s = keStr(tgl);
        const n = peta.get(s) || 0;
        const masaDepan = tgl > kini;
        return {
          s,
          n,
          today: s === data.hari_ini,
          l: masaDepan ? 'x' : n === 0 ? '0' : n <= 2 ? '1' : n <= 5 ? '2' : n <= 10 ? '3' : '4',
        };
      }),
    );
  }, [data]);
  const hariAktif = data?.aktivitas.length ?? 0;
  return (
    <section className="hb-card hb-rise" style={{ '--dash-delay': '140ms' }}>
      <div className="hb-card-header">
        <h2 className="hb-card-title">Riwayat Aktivitas</h2>
        <span className="hb-badge hb-badge-sm hb-tone-neutral">3 bulan terakhir</span>
      </div>
      <div className="hb-card-body">
        {!data ? (
          <p className="py-8 text-center text-xs hb-subtle">Memuat…</p>
        ) : (
          <>
            <div className="flex gap-1.5">
              <div className="grid grid-rows-7 gap-1 text-[10px] font-semibold hb-subtle w-6 shrink-0">
                {BARIS_HARI.map((h, i) => (
                  <span key={i} className="flex items-center leading-none">
                    {h}
                  </span>
                ))}
              </div>
              <div
                className="grid gap-1 flex-1"
                style={{ gridTemplateColumns: 'repeat(13, minmax(0, 1fr))' }}
              >
                {kolom.map((minggu, w) => (
                  <div key={w} className="grid grid-rows-7 gap-1">
                    {minggu.map((c) => (
                      <span
                        key={c.s}
                        data-l={c.l}
                        className={`hb-heat ${c.today ? 'is-today' : ''}`}
                        title={c.l === 'x' ? undefined : `${fmtPendek(c.s)}: ${c.n} aksi`}
                      />
                    ))}
                  </div>
                ))}
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between gap-2 text-[11px] hb-subtle">
              <span>Aktif {hariAktif} hari</span>
              <span className="flex items-center gap-1">
                Sedikit
                {['0', '1', '2', '3', '4'].map((l) => (
                  <span key={l} data-l={l} className="hb-heat !w-3 !h-3" />
                ))}
                Banyak
              </span>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

const APPROVAL = {
  menunggu: { label: 'Menunggu approval', tone: 'hb-tone-warning' },
  disetujui: { label: 'Disetujui', tone: 'hb-tone-success' },
  ditolak: { label: 'Ditolak', tone: 'hb-tone-danger' },
};
function BookingMendatang({ data }) {
  if (!data) return <p className="px-5 py-10 text-center text-xs hb-subtle">Memuat…</p>;
  if (!data.booking.length)
    return (
      <div className="px-5 py-10 text-center hb-tone-neutral">
        <span className="hb-icon hb-icon-lg">
          <span className="material-symbols-outlined text-[26px]">event_available</span>
        </span>
        <p className="mt-2 text-sm font-semibold hb-text">Tidak ada booking mendatang</p>
        <Link to="/ruang-rapat" className="hb-btn hb-btn-sm hb-btn-subtle hb-tone-primary mt-3">
          <span className="material-symbols-outlined text-[16px]">add</span>Booking ruang rapat
        </Link>
      </div>
    );
  return (
    <>
      <ul className="hb-list">
        {data.booking.map((b) => {
          const a = APPROVAL[b.approval] || APPROVAL.menunggu;
          return (
            <li key={b.id} className="flex items-center gap-3 px-5 py-3.5">
              <span className="hb-icon hb-icon-sm hb-tone-info">
                <span className="material-symbols-outlined text-[18px]">calendar_month</span>
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-semibold truncate hb-text">{b.agenda}</div>
                <div className="text-xs hb-subtle">
                  {judulRuang(b.room)} · {fmtPendek(b.date)}
                  {b.end_date !== b.date ? ` – ${fmtPendek(b.end_date)}` : ''} · {b.start}–{b.end}
                </div>
              </div>
              <span className={`hb-badge hb-badge-sm ${a.tone}`}>{a.label}</span>
            </li>
          );
        })}
      </ul>
      <div className="hb-card-footer">
        <Link to="/ruang-rapat" className="text-[13px] font-semibold hb-tone-primary hb-ink">
          Lihat jadwal ruang rapat →
        </Link>
      </div>
    </>
  );
}

export default function Profile() {
  const { user, refreshUser } = useAuth();
  const { toast } = useFeedback();
  const [form, setForm] = useState(null); // null = mode lihat
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState('info');
  const [ringkasan, setRingkasan] = useState(null);
  const [gagal, setGagal] = useState(false);

  useEffect(() => {
    let batal = false;
    api
      .get('/auth/me/ringkasan')
      .then((r) => !batal && setRingkasan(r.data))
      .catch(() => !batal && setGagal(true));
    return () => {
      batal = true;
    };
  }, []);

  const startEdit = () => {
    setTab('info');
    setForm({ nama_lengkap: user?.nama_lengkap || '', no_hp: user?.no_hp || '' });
    setErrors({});
  };
  const set = (key) => (v) => {
    setForm((f) => ({ ...f, [key]: v }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  async function onSave(e) {
    e.preventDefault();
    const errs = validateProfile(form);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      await api.put('/auth/me', {
        nama_lengkap: form.nama_lengkap.trim(),
        no_hp: normalizePhone(form.no_hp),
      });
      await refreshUser();
      setForm(null);
      toast('Profil berhasil disimpan.');
    } catch (err) {
      toast(err.response?.data?.message || 'Gagal menyimpan profil.', 'error');
    } finally {
      setSaving(false);
    }
  }

  const j = ringkasan?.jumlah;
  const unit = unitLabel[user?.unit_kerja] || user?.unit_kerja;

  return (
    <div className="hb-dash menu-profile w-full">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        <div className="lg:col-span-2 space-y-5">
          {/* Banner + identitas */}
          <section className="hb-card overflow-hidden hb-rise">
            <div className="hb-cover" />
            <div className="px-5 sm:px-6 pb-5">
              <div className="flex items-end justify-between gap-3 -mt-12">
                <Avatar className="hb-avatar">
                  <AvatarFallback className="hb-avatar-fallback">
                    {initials(user?.nama_lengkap)}
                  </AvatarFallback>
                </Avatar>
                {!form && (
                  <button type="button" onClick={startEdit} className="hb-btn hb-btn-outline">
                    <span className="material-symbols-outlined text-[18px]">edit</span>Edit profil
                  </button>
                )}
              </div>
              <h1 className="mt-3 text-xl font-bold leading-tight">{user?.nama_lengkap || '-'}</h1>
              <p className="text-sm hb-subtle">{user?.email || '-'}</p>
              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] hb-muted">
                <span className="inline-flex items-center gap-1">
                  <span className="material-symbols-outlined text-[17px]">calendar_today</span>
                  Terdaftar {fmtTanggal(user?.created_at)}
                </span>
                {unit && (
                  <span className="inline-flex items-center gap-1">
                    <span className="material-symbols-outlined text-[17px]">apartment</span>
                    {unit}
                  </span>
                )}
                <span className="hb-badge hb-badge-sm hb-tone-primary">
                  <span className="material-symbols-outlined text-[14px]">verified_user</span>
                  {labelRole(user)}
                </span>
              </div>
              {roleDesc[user?.role] && (
                <p className="mt-3 text-[13px] leading-5 hb-muted">{roleDesc[user.role]}</p>
              )}

              <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
                <StatTile
                  icon="build"
                  value={j?.pemeliharaan}
                  label="Pemeliharaan diajukan"
                  hint={j ? `${j.pemeliharaan_selesai} selesai` : null}
                />
                <StatTile
                  icon="shopping_cart"
                  value={j?.pengadaan}
                  label="Pengadaan diajukan"
                  hint={j ? `${j.pengadaan_selesai} selesai` : null}
                />
                <StatTile
                  icon="meeting_room"
                  value={j?.booking}
                  label="Booking ruang rapat"
                  hint={
                    j
                      ? `${ringkasan.booking.length ? ringkasan.booking.length : 'Tidak ada'} mendatang`
                      : null
                  }
                />
              </div>
              {gagal && (
                <p className="mt-3 text-xs hb-tone-danger hb-ink">
                  Gagal memuat ringkasan aktivitas. Muat ulang halaman untuk mencoba lagi.
                </p>
              )}
            </div>
          </section>

          {/* Tab: Informasi Akun / Booking Mendatang */}
          <section className="hb-card overflow-hidden hb-rise" style={{ '--dash-delay': '60ms' }}>
            <div className="hb-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'info'}
                onClick={() => setTab('info')}
                className="hb-tab"
              >
                Informasi Akun
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'booking'}
                onClick={() => setTab('booking')}
                className="hb-tab"
              >
                Booking Mendatang
                {ringkasan?.booking.length ? (
                  <span className="hb-badge hb-badge-sm hb-tone-primary ml-2">
                    {ringkasan.booking.length}
                  </span>
                ) : null}
              </button>
            </div>
            {tab === 'booking' ? (
              <BookingMendatang data={ringkasan} />
            ) : (
              <form noValidate onSubmit={onSave} className="hb-card-body">
                <div className="grid sm:grid-cols-2 gap-3">
                  {form ? (
                    <EditField
                      icon="person"
                      label="Nama Lengkap"
                      value={form.nama_lengkap}
                      onChange={set('nama_lengkap')}
                      error={errors.nama_lengkap}
                      maxLength={150}
                      autoComplete="name"
                      autoFocus
                    />
                  ) : (
                    <InfoField icon="person" label="Nama Lengkap" value={user?.nama_lengkap} />
                  )}
                  <InfoField icon="mail" label="Email" value={user?.email} />
                  {form ? (
                    <EditField
                      icon="call"
                      label="No. HP"
                      value={form.no_hp}
                      onChange={set('no_hp')}
                      error={errors.no_hp}
                      maxLength={20}
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                    />
                  ) : (
                    <InfoField icon="call" label="No. HP" value={user?.no_hp} />
                  )}
                  <InfoField icon="apartment" label="Unit Kerja" value={unit} />
                  <InfoField
                    icon="login"
                    label="Metode Login"
                    value={user?.sso_provider ? `SSO (${user.sso_provider})` : 'Email & kata sandi'}
                  />
                  <InfoField
                    icon="event"
                    label="Terdaftar Sejak"
                    value={fmtTanggal(user?.created_at)}
                  />
                </div>
                {form && (
                  <div className="mt-4 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setForm(null)}
                      disabled={saving}
                      className="hb-btn hb-btn-outline"
                    >
                      Batal
                    </button>
                    <button type="submit" disabled={saving} className="hb-btn hb-btn-primary">
                      <span className="material-symbols-outlined text-[18px]">save</span>
                      {saving ? 'Menyimpan…' : 'Simpan'}
                    </button>
                  </div>
                )}
              </form>
            )}
          </section>
        </div>

        {/* Kolom kanan: aktivitas */}
        <div className="space-y-5">
          <AktivitasMingguan data={ringkasan} />
          <HeatmapAktivitas data={ringkasan} />
        </div>
      </div>
    </div>
  );
}
