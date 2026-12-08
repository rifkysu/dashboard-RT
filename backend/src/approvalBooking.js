const { isAdminRole, RUANG_ROLE } = require('./middleware/auth');
const { teksTanggal, jam } = require('./bookingMail');

// Approval per BOOKING ruang rapat (migration 0049).
// - Setiap booking baru berstatus 'menunggu' sampai diputus pemberi approval ruangan itu:
//   Pengelola Ruang Rapat (role ruang_rapat) biro pemilik ruangan (ruang_profil.satuan_kerja), atau Admin/Kabag
//   (semua ruangan). Ruangan tanpa biro / milik Biro Umum hanya bisa diputus Admin/Kabag.
// - Booking yang dibuat pemberi approval ruangan itu sendiri langsung 'disetujui' (aksi riwayat 'otomatis').
// - 'ditolak' = booking juga dibatalkan (cancelled_at + cancel_reason = alasan) -> keluar dari jadwal & cek bentrok.
// - 'menunggu' TIDAK mengunci slot: beberapa pengajuan boleh menunggu di ruangan & jam yang sama (ditandai
//   "Menunggu approval"). Yang mengunci slot hanya booking 'disetujui'. Begitu satu pengajuan disetujui (manual
//   maupun otomatis), pengajuan lain yang bentrok otomatis 'ditolak' dengan alasan jadwal bentrok
//   (routes/ruangRapat.js tolakBentrok; hanya tanggal yang bentrok). Booking baru yang bentrok dengan booking
//   yang sudah disetujui tetap ditolak (409).
// - Jadwal booking yang sudah disetujui diubah (tanggal/jam/ruangan) oleh bukan pemberi approval -> 'menunggu' lagi.

const STATUS_APPROVAL = ['menunggu', 'disetujui', 'ditolak'];
const AKSI_APPROVAL = ['ajukan', 'otomatis', 'disetujui', 'ditolak', 'ubah', 'batal'];

const samaBiro = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  !!a.trim() &&
  a.trim().toLowerCase() === b.trim().toLowerCase();

// Biro pemilik ruangan ('' bila belum diisi).
async function biroRuang(db, room) {
  const p = await db.ruangProfil.findUnique({ where: { room }, select: { satuan_kerja: true } });
  return p?.satuan_kerja?.trim() || '';
}

// Boleh menyetujui / menolak booking di ruangan milik biro `satker`?
const bolehApprove = (user, satker) =>
  isAdminRole(user?.role) || (user?.role === RUANG_ROLE && samaBiro(user.ruang_satker, satker));

// Akun ini pemberi approval untuk ruangan mana saja?
// null = semua (Admin/Kabag), [] = bukan pemberi approval, [nama ruangan...] = ruangan biro-nya.
async function ruanganKelola(db, user) {
  if (isAdminRole(user?.role)) return null;
  if (user?.role !== RUANG_ROLE || !user.ruang_satker?.trim()) return [];
  const rows = await db.ruangProfil.findMany({
    where: { satuan_kerja: { equals: user.ruang_satker.trim(), mode: 'insensitive' } },
    select: { room: true },
  });
  return rows.map((r) => r.room);
}
const pemberiApproval = (user) =>
  isAdminRole(user?.role) || (user?.role === RUANG_ROLE && !!user.ruang_satker?.trim());

// Baris booking -> "2026-11-06 09:00–11:00, 2026-11-08 s/d 2026-11-10 13:00–15:00" (maks. 500 karakter).
const teksJadwal = (rows) => {
  const t = rows
    .map((r) => `${teksTanggal([r])} ${jam(r.start_time)}–${jam(r.end_time)}`)
    .join(', ');
  return t.length > 500 ? `${t.slice(0, 497)}...` : t;
};

// Pemohon booking: akun pegawai (createdBy) atau tamu Google (guest).
const pemohonDari = (row) =>
  row.createdBy
    ? { id: row.created_by, nama: row.createdBy.nama_lengkap, email: row.createdBy.email }
    : row.guest
      ? { id: null, nama: `${row.guest.nama} (tamu)`, email: row.guest.email }
      : { id: row.created_by ?? null, nama: null, email: null };
const pemohonInclude = {
  createdBy: { select: { nama_lengkap: true, email: true } },
  guest: { select: { id: true, nama: true, email: true } },
};

// Tulis satu baris riwayat approval untuk satu pengajuan (rows = baris booking yang terkena).
function catatApproval(db, { aksi, rows, satker, catatan, pemohon, oleh, jadwal }) {
  const r0 = rows[0];
  return db.ruangRapatApproval.create({
    data: {
      aksi,
      booking_id: r0.id,
      booking_group: r0.booking_group || null,
      room: r0.room,
      satuan_kerja: satker || '',
      agenda: String(r0.agenda || '').slice(0, 255),
      jadwal: jadwal ? String(jadwal).slice(0, 500) : teksJadwal(rows),
      catatan: catatan || null,
      pemohon_id: pemohon?.id ?? null,
      pemohon_nama: pemohon?.nama ? String(pemohon.nama).slice(0, 150) : null,
      pemohon_email: pemohon?.email || null,
      oleh_id: oleh?.id ?? null,
      oleh_nama: oleh?.nama ? String(oleh.nama).slice(0, 150) : null,
    },
  });
}

// Kolom status approval untuk booking baru / yang jadwalnya diubah.
const dataApproval = (otomatis, user) =>
  otomatis
    ? {
        status_approval: 'disetujui',
        approval_oleh: user.id,
        approval_at: new Date(),
        approval_catatan: null,
        approval_dilihat_at: new Date(), // keputusan sendiri, tidak perlu badge
      }
    : {
        status_approval: 'menunggu',
        approval_oleh: null,
        approval_at: null,
        approval_catatan: null,
        approval_dilihat_at: null,
      };

module.exports = {
  STATUS_APPROVAL,
  AKSI_APPROVAL,
  samaBiro,
  biroRuang,
  bolehApprove,
  ruanganKelola,
  pemberiApproval,
  teksJadwal,
  pemohonDari,
  pemohonInclude,
  catatApproval,
  dataApproval,
};
