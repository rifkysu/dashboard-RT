import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import api from '../api';
import { useAuth, ROLE_LABEL, labelRole, isBiroUmum } from '../context/AuthContext';
import { useDaftarRuang } from '../hooks/useRuangInfo';
import { useFeedback } from '../components/Feedback';
import useLive from '../hooks/useLive';
import MenuStats from '../components/MenuStats';
import WebixGrid, { esc } from '../components/WebixGrid';
import GuestAccounts from '../components/GuestAccounts';

const roleLabel = ROLE_LABEL;
const roleBadge = {
  karyawan: 'bg-slate-100 text-slate-700 border border-slate-300',
  pic: 'bg-blue-50 text-blue-700 border border-blue-200',
  kabag: 'bg-violet-50 text-violet-700 border border-violet-200',
  admin: 'bg-amber-50 text-amber-700 border border-amber-200',
  ruang_rapat: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
};

const ROLE_OPTIONS = ['karyawan', 'pic', 'kabag', 'admin'];
// Nilai dropdown role: role biasa, atau "ruang_rapat|<biro>" untuk Pengelola Ruang Rapat per biro.
const nilaiRole = (u) =>
  u.role === 'ruang_rapat' ? `ruang_rapat|${u.ruang_satker || ''}` : u.role;
const bacaNilaiRole = (v) => {
  const i = v.indexOf('|');
  return i < 0
    ? { role: v, ruang_satker: null }
    : { role: v.slice(0, i), ruang_satker: v.slice(i + 1) || null };
};
const avatarTone = {
  karyawan: 'bg-slate-200 text-slate-700',
  pic: 'bg-blue-100 text-blue-700',
  kabag: 'bg-violet-100 text-violet-700',
  admin: 'bg-amber-100 text-amber-700',
  ruang_rapat: 'bg-emerald-100 text-emerald-700',
};
const initials = (nama) =>
  String(nama || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

function fmt(v) {
  return v
    ? new Date(v).toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '-';
}

// Nomor HP lokal (08xx) -> format internasional untuk link wa.me (628xx).
function waNumber(noHp) {
  const digits = String(noHp || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  return digits;
}

// ---- Kolom tabel (Webix). Teks dari data selalu lewat esc(). Class Tailwind sama dengan tabel lama. ----
const BTN = 'px-3 py-1.5 rounded-lg text-xs font-semibold border disabled:opacity-60 whitespace-nowrap';
const pill = 'inline-flex px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap';

function kolomRole(u, ctx) {
  const { user, daftarBiro, busyId } = ctx;
  const isSelf = u.id === user?.id;
  if (isSelf || (u.role === 'admin' && user?.role !== 'admin')) {
    const title = isSelf
      ? 'Role akun sendiri tidak bisa diubah'
      : 'Hanya Admin yang bisa mengubah role Admin';
    return `<span class="${pill} ${roleBadge[u.role] || roleBadge.karyawan}" title="${title}">${esc(labelRole(u))}</span>`;
  }
  const opsi = ROLE_OPTIONS.filter((r) => r !== 'admin' || user?.role === 'admin')
    .map(
      (r) =>
        `<option value="${r}"${nilaiRole(u) === r ? ' selected' : ''}>${esc(roleLabel[r])}</option>`,
    )
    .join('');
  const biro = [
    ...new Set([...daftarBiro, ...(u.role === 'ruang_rapat' ? [u.ruang_satker || ''] : [])]),
  ]
    .map((b) => {
      const v = `ruang_rapat|${b}`;
      const label = b ? `Pengelola Ruang – ${b}` : 'Pengelola Ruang (belum pilih biro)';
      return `<option value="${esc(v)}"${nilaiRole(u) === v ? ' selected' : ''}${b ? '' : ' disabled'}>${esc(label)}</option>`;
    })
    .join('');
  return `<select data-act="role" data-role="${esc(u.role)}"${busyId === u.id ? ' disabled' : ''} aria-label="Role ${esc(u.nama_lengkap)}" title="Ubah role" class="role-select h-8 pl-2.5 pr-7 rounded-full border text-xs font-semibold cursor-pointer disabled:opacity-60">${opsi}<optgroup label="Pengelola Ruang Rapat (per biro)">${biro}</optgroup></select>`;
}

const AKUN_COLUMNS = [
  {
    id: 'nama_lengkap',
    header: 'Nama Lengkap',
    width: 290,
    sort: 'string',
    filter: 'text',
    html: (u, ctx) => {
      const isSelf = u.id === ctx.user?.id;
      const tone = u.is_active ? avatarTone[u.role] || avatarTone.karyawan : 'bg-red-100 text-red-700';
      const reset =
        u.reset_requested_at && u.is_active
          ? `<div class="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-bold whitespace-nowrap"><span class="material-symbols-outlined text-[12px]">lock_reset</span>Minta reset · ${esc(fmt(u.reset_requested_at))}</div>`
          : '';
      return `<div class="flex items-start gap-2.5 font-semibold text-slate-800"><span class="shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold ${tone}">${esc(initials(u.nama_lengkap))}</span><div class="min-w-0"><div class="whitespace-nowrap">${esc(u.nama_lengkap)}${isSelf ? '<span class="ml-1.5 text-[11px] font-bold text-slate-500">(Kamu)</span>' : ''}</div>${reset}</div></div>`;
    },
  },
  { id: 'email', header: 'Email', width: 240, sort: 'string', filter: 'text', html: (u) => esc(u.email) },
  { id: 'role', header: 'Role', width: 250, sort: 'string', html: kolomRole },
  { id: 'no_hp', header: 'No. HP', width: 140, html: (u) => esc(u.no_hp || '-') },
  { id: 'unit_kerja', header: 'Unit Kerja', width: 200, sort: 'string', html: (u) => esc(u.unit_kerja || '-') },
  {
    id: 'sso_provider',
    header: 'Login Via',
    width: 150,
    html: (u) => esc(u.sso_provider ? `SSO (${u.sso_provider})` : 'Email/Password'),
  },
  {
    id: 'is_active',
    header: 'Status',
    width: 200,
    html: (u) => {
      const st = u.is_active
        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
        : 'bg-red-50 text-red-700 border border-red-200';
      const belum = !u.email_verified_at
        ? '<div class="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 text-[11px] font-bold whitespace-nowrap" title="Belum bisa login sampai email diverifikasi"><span class="material-symbols-outlined text-[12px]">mark_email_unread</span>Belum verifikasi email</div>'
        : '';
      return `<div><span class="${pill} ${st}">${u.is_active ? 'Aktif' : 'Di-ban'}</span>${belum}</div>`;
    },
  },
  { id: 'created_at', header: 'Tanggal Daftar', width: 170, sort: 'string', html: (u) => esc(fmt(u.created_at)) },
  {
    id: 'last_login_at',
    header: 'Terakhir Login',
    width: 180,
    sort: 'string',
    html: (u) =>
      u.last_login_at
        ? esc(fmt(u.last_login_at))
        : '<span class="text-slate-400 italic">Belum pernah login</span>',
  },
  {
    id: 'aksi',
    header: 'Aksi',
    width: 340,
    html: (u, ctx) => {
      const { user, busyId } = ctx;
      const isSelf = u.id === user?.id;
      const terkunci = u.role === 'admin' && user?.role !== 'admin';
      const dis = busyId === u.id ? ' disabled' : '';
      const out = [];
      if (terkunci && !isSelf)
        out.push(
          '<span class="text-[11px] text-slate-400 italic whitespace-nowrap" title="Ban, link reset, dan verifikasi akun Admin hanya bisa dilakukan Admin">Dikelola Admin</span>',
        );
      if (!terkunci && u.is_active && !u.email_verified_at)
        out.push(
          `<button type="button" data-act="verify"${dis} title="Verifikasi email akun ini secara manual" class="${BTN} border-sky-300 bg-sky-600 text-white hover:bg-sky-700">Verifikasi</button>`,
        );
      if (!terkunci && u.is_active)
        out.push(
          `<button type="button" data-act="reset"${dis} title="Buat &amp; kirim link reset kata sandi" class="${BTN} ${u.reset_requested_at ? 'border-amber-400 bg-amber-500 text-white hover:bg-amber-600' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}">Kirim Link</button>`,
        );
      if (isSelf) out.push('<span class="text-[11px] text-slate-400 italic">Akun sendiri</span>');
      else if (!terkunci)
        out.push(
          `<button type="button" data-act="ban"${dis} class="${BTN} transition ${u.is_active ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100' : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'}">${busyId === u.id ? 'Memproses...' : u.is_active ? 'Ban Akun' : 'Aktifkan'}</button>`,
        );
      return `<div class="flex items-center gap-2">${out.join('')}</div>`;
    },
  },
];

export default function Akun() {
  const { user, isAdmin, refreshResetRequests } = useAuth();
  // Biro yang punya ruang rapat (dari daftar ruangan), kecuali Biro Umum -> pilihan Pengelola Ruang Rapat.
  const { grup: grupRuang } = useDaftarRuang();
  const daftarBiro = grupRuang
    .map((g) => g.bagian)
    .filter((b) => b && b !== 'Lainnya' && !isBiroUmum(b));
  const { confirm, toast } = useFeedback();
  const [resetLink, setResetLink] = useState(null);
  const [copied, setCopied] = useState(false);
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  // silent = muat ulang dari sinyal live: tanpa status "memuat" dan tanpa pesan error.
  function load(silent = false) {
    if (silent !== true) setLoading(true);
    api
      .get('/users')
      .then((res) => {
        setData(res.data.data || []);
        setError('');
      })
      .catch((err) => {
        if (silent !== true) setError(err.response?.data?.message || 'Gagal memuat daftar akun.');
      })
      .finally(() => {
        if (silent !== true) setLoading(false);
      });
  }
  // Bukan admin -> halaman langsung dialihkan ke Dashboard (lihat bawah), jadi jangan minta daftar akun (pasti 403).
  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin]); // eslint-disable-line react-hooks/exhaustive-deps
  // Realtime: akun baru daftar, login, ban/aktifkan, atau minta reset langsung terlihat.
  useLive('users', () => {
    if (isAdmin) load(true);
  });

  async function toggleBan(target) {
    const nextActive = !target.is_active;
    const ok = nextActive
      ? await confirm({
          title: 'Aktifkan kembali akun?',
          message: `Akun "${target.nama_lengkap}" (${target.email}) akan bisa login dan mengakses sistem lagi.`,
          confirmText: 'Ya, Aktifkan',
          tone: 'success',
          icon: 'how_to_reg',
        })
      : await confirm({
          title: 'Ban akun ini?',
          message: `Akun "${target.nama_lengkap}" (${target.email}) langsung keluar dari sistem dan tidak bisa login sampai diaktifkan kembali.`,
          confirmText: 'Ya, Ban Akun',
          tone: 'danger',
          icon: 'block',
        });
    if (!ok) return;
    setBusyId(target.id);
    setError('');
    try {
      await api.put(`/users/${target.id}/status`, { is_active: nextActive });
      setData((current) =>
        current.map((u) => (u.id === target.id ? { ...u, is_active: nextActive } : u)),
      );
      toast(
        nextActive
          ? `Akun ${target.nama_lengkap} diaktifkan kembali.`
          : `Akun ${target.nama_lengkap} berhasil di-ban.`,
      );
      refreshResetRequests();
    } catch (err) {
      setError(err.response?.data?.message || 'Gagal memperbarui status akun.');
    } finally {
      setBusyId(null);
    }
  }

  // Ubah role langsung dari tabel (pengganti UPDATE manual lewat pgAdmin4).
  async function changeRole(target, nilai) {
    if (!nilai || nilai === nilaiRole(target)) return;
    const next = bacaNilaiRole(nilai);
    const nextRole = next.role;
    const labelBaru = labelRole(next);
    const ok = await confirm({
      title: 'Ubah role akun?',
      message: `Role "${target.nama_lengkap}" diubah dari ${labelRole(target)} menjadi ${labelBaru}. Hak akses barunya langsung berlaku.`,
      confirmText: `Ya, Jadikan ${labelBaru}`,
      tone: 'warning',
      icon: 'manage_accounts',
    });
    if (!ok) return;
    setBusyId(target.id);
    setError('');
    try {
      await api.put(`/users/${target.id}/role`, next);
      setData((current) =>
        current.map((u) =>
          u.id === target.id ? { ...u, role: nextRole, ruang_satker: next.ruang_satker } : u,
        ),
      );
      toast(`Role ${target.nama_lengkap} sekarang ${labelBaru}.`);
    } catch (err) {
      setError(err.response?.data?.message || 'Gagal mengubah role akun.');
    } finally {
      setBusyId(null);
    }
  }

  async function makeResetLink(target) {
    if (
      !(await confirm({
        title: 'Kirim link reset kata sandi?',
        message: `Link reset untuk "${target.nama_lengkap}" (${target.email}) berlaku 1 jam. Pastikan permintaan ini benar dari pemilik akun.`,
        confirmText: 'Ya, Kirim Link',
        tone: 'info',
        icon: 'lock_reset',
      }))
    )
      return;
    setBusyId(target.id);
    setError('');
    try {
      const res = await api.post(`/users/${target.id}/reset-link`);
      setResetLink({
        url: res.data.resetUrl,
        nama: target.nama_lengkap,
        no_hp: target.no_hp,
        email: target.email,
        emailed: res.data.emailed,
        emailError: res.data.email_error,
      });
      setCopied(false);
      // Permintaan dianggap sudah ditangani -> hilangkan penanda & perbarui badge sidebar.
      setData((current) =>
        current.map((u) => (u.id === target.id ? { ...u, reset_requested_at: null } : u)),
      );
      refreshResetRequests();
    } catch (err) {
      setError(err.response?.data?.message || 'Gagal membuat link reset.');
    } finally {
      setBusyId(null);
    }
  }

  // Verifikasi email manual: untuk akun yang tidak menerima email verifikasi (SMTP mati / email tidak masuk).
  async function verifyEmail(target) {
    if (
      !(await confirm({
        title: 'Verifikasi email akun ini?',
        message: `Akun "${target.nama_lengkap}" (${target.email}) akan langsung bisa login. Pastikan dulu akun ini benar didaftarkan oleh pemilik email tersebut (mis. konfirmasi langsung ke pegawainya).`,
        confirmText: 'Ya, Verifikasi',
        tone: 'info',
        icon: 'mark_email_read',
      }))
    )
      return;
    setBusyId(target.id);
    setError('');
    try {
      const res = await api.post(`/users/${target.id}/verify-email`);
      setData((current) =>
        current.map((u) =>
          u.id === target.id ? { ...u, email_verified_at: res.data.email_verified_at } : u,
        ),
      );
      toast(`Email ${target.nama_lengkap} terverifikasi. Akun sekarang bisa login.`);
    } catch (err) {
      setError(err.response?.data?.message || 'Gagal memverifikasi email akun.');
    } finally {
      setBusyId(null);
    }
  }

  async function copyResetLink() {
    try {
      await navigator.clipboard.writeText(resetLink.url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const pendingResets = data.filter((u) => u.reset_requested_at && u.is_active);
  const belumVerifikasi = data.filter((u) => !u.email_verified_at && u.is_active);
  // Tabel Webix memakai virtual scroll (hanya baris yang terlihat digambar), jadi daftar akun
  // ribuan tetap ringan. Data tetap di state `data` di atas -> live update (useLive) tidak berubah.
  const gridCtx = { user, daftarBiro, busyId };
  const gridCtxKey = `${user?.id}|${user?.role}|${busyId}|${daftarBiro.join(',')}`;
  // Ambil baris TERBARU dari state (salinan di Webix bisa tertinggal satu refetch).
  function onGridAction(act, row, value) {
    const target = data.find((u) => u.id === row.id) || row;
    if (act === 'role') changeRole(target, value);
    else if (act === 'verify') verifyEmail(target);
    else if (act === 'reset') makeResetLink(target);
    else if (act === 'ban') toggleBan(target);
  }

  if (user && !isAdmin) return <Navigate to="/dashboard" replace />;

  return (
    <div className="menu-page menu-akun menu-tabel relative">
      <div className="menu-hero mb-6">
        <div>
          <span className="menu-kicker">Biro Umum / Akun &amp; Akses</span>
          <h1 className="text-2xl font-bold">Akun & Akses Pengguna</h1>
          <p className="text-sm mt-1">
            Pantau siapa saja yang punya akses ke sistem, role, dan kapan terakhir login.
          </p>
        </div>
        <div className="menu-hero-icon">
          <span className="material-symbols-outlined">group</span>
        </div>
      </div>

      <MenuStats
        items={[
          {
            key: 'total',
            icon: 'group',
            label: 'Total Akun',
            value: loading && !data.length ? null : data.length,
            hint: `${data.filter((u) => u.role === 'admin').length} admin · ${data.filter((u) => u.role === 'kabag').length} kabag · ${data.filter((u) => u.role === 'pic').length} PIC`,
            tone: 'dinas',
          },
          {
            key: 'aktif',
            icon: 'verified_user',
            label: 'Akun Aktif',
            value: loading && !data.length ? null : data.filter((u) => u.is_active).length,
            hint: 'Bisa login',
            tone: 'emerald',
          },
          {
            key: 'ban',
            icon: 'block',
            label: 'Di-ban',
            value: loading && !data.length ? null : data.filter((u) => !u.is_active).length,
            hint: 'Tidak bisa login',
            tone: 'red',
          },
          {
            key: 'reset',
            icon: 'lock_reset',
            label: 'Minta Reset Sandi',
            value: loading && !data.length ? null : pendingResets.length,
            hint: pendingResets.length ? 'Perlu ditindaklanjuti' : 'Tidak ada permintaan',
            tone: 'amber',
          },
        ]}
      />

      <div className="flex items-center justify-between gap-4 mb-5">
        <div className="text-sm text-slate-600">{data.length} akun terdaftar</div>
        <button
          onClick={load}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <span className="material-symbols-outlined text-[16px]">refresh</span>Refresh
        </button>
      </div>

      {error && (
        <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {belumVerifikasi.length > 0 && (
        <div className="mb-4 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900 flex items-start gap-3">
          <span className="material-symbols-outlined text-sky-600">mark_email_unread</span>
          <div>
            <b>{belumVerifikasi.length} akun belum verifikasi email:</b>{' '}
            {belumVerifikasi.map((u) => u.nama_lengkap).join(', ')}.
            <div className="text-xs mt-0.5">
              Akun ini belum bisa login sampai pemiliknya mengklik link di emailnya. Bila email
              tidak sampai, pastikan akun benar milik pegawai tersebut lalu klik <b>Verifikasi</b>{' '}
              pada barisnya.
            </div>
          </div>
        </div>
      )}

      {pendingResets.length > 0 && (
        <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 flex items-start gap-3">
          <span className="material-symbols-outlined text-amber-600">notifications_active</span>
          <div>
            <b>{pendingResets.length} akun meminta reset kata sandi:</b>{' '}
            {pendingResets.map((u) => u.nama_lengkap).join(', ')}.
            <div className="text-xs mt-0.5">
              Pastikan permintaan memang dari pemilik akun, lalu klik <b>Kirim Link</b> pada
              barisnya.
            </div>
          </div>
        </div>
      )}

      <div className="bg-white border-2 border-slate-200 rounded-2xl overflow-hidden shadow-lg shadow-slate-200/40">
        <WebixGrid
          rows={data}
          columns={AKUN_COLUMNS}
          ctx={gridCtx}
          ctxKey={gridCtxKey}
          onAction={onGridAction}
          loading={loading}
          emptyText="Belum ada akun."
        />
      </div>

      {/* Akun tamu dari login Google di landing page (booking ruang rapat) -- tabel guest_accounts. */}
      <GuestAccounts className="mt-6" />

      {resetLink && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-sm flex overflow-y-auto overscroll-contain p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setResetLink(null);
          }}
        >
          <div className="m-auto w-full max-w-lg bg-white rounded-2xl shadow-2xl p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Link Reset Kata Sandi</h2>
                <p className="text-xs text-slate-500 mt-1">
                  Untuk <b>{resetLink.nama}</b> · berlaku 1 jam · hanya bisa dipakai sekali.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResetLink(null)}
                className="w-9 h-9 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            {resetLink.emailed && (
              <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                ✓ Link sudah dikirim ke email <b>{resetLink.email}</b>. Salin / WhatsApp di bawah
                hanya cadangan kalau email tidak masuk.
              </div>
            )}
            {resetLink.emailError && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {resetLink.emailError}
              </div>
            )}
            <input
              readOnly
              value={resetLink.url}
              onFocus={(e) => e.target.select()}
              className="mt-4 w-full px-3 py-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 outline-none"
            />
            <div className="mt-4 flex flex-wrap gap-2 justify-end">
              <button
                type="button"
                onClick={copyResetLink}
                className="px-4 py-2.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
              >
                {copied ? 'Tersalin ✓' : 'Salin Link'}
              </button>
              {waNumber(resetLink.no_hp) && (
                <a
                  href={`https://wa.me/${waNumber(resetLink.no_hp)}?text=${encodeURIComponent(`Halo ${resetLink.nama}, berikut link untuk mengatur ulang kata sandi akun Biro Umum Anda (berlaku 1 jam):
${resetLink.url}`)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="px-4 py-2.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800"
                >
                  Kirim via WhatsApp ({resetLink.no_hp})
                </a>
              )}
            </div>
            {!waNumber(resetLink.no_hp) && (
              <p className="text-[11px] text-slate-500 mt-3">
                Akun ini belum punya nomor HP, jadi salin link lalu kirim lewat kanal lain
                (Slack/Teams/langsung).
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
