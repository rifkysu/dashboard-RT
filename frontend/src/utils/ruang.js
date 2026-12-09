// Daftar ruang rapat diambil dari backend (tabel ruang_profil, dikelola Admin/Kabag di menu
// "Foto & Fasilitas Ruang") lewat useDaftarRuang() di hooks/useRuangInfo.js. RUANG_AWAL hanya
// cadangan selama daftar dari server belum dimuat.
export const RUANG_AWAL = ['BIRO UMUM', 'SETJEN II', 'TRI DHARMA', 'SERBAGUNA', 'GRAHA KEMNAKER'];

// "SETJEN II" -> "Setjen II". Nama yang sudah ditulis dengan huruf kecil (mis. "Ruang Rapat Biro
// Perencanaan", "Ruang Rapat PTSA") dipakai apa adanya.
export const judulRuang = (r) =>
  /[a-z]/.test(r)
    ? r
    : r
        .toLowerCase()
        .replace(/\b\w/g, (c) => c.toUpperCase())
        .replace(/\bIi\b/, 'II');

// "SETJEN II" -> "setjen-ii" (dipakai di URL layar ruangan /ruang/:slug)
export const slugRuang = (r) => r.toLowerCase().trim().replace(/\s+/g, '-');

export const ruangDariSlug = (slug, rooms) =>
  rooms.find((r) => slugRuang(r) === String(slug || '').toLowerCase()) || null;

// Ruangan dikelompokkan per satuan kerja (bagian), urutan grup = urutan ruangan pertamanya.
// -> [{ bagian: 'Biro Umum', rooms: ['BIRO UMUM', ...] }, ...]
export function grupRuang(rooms, info) {
  const out = [];
  for (const room of rooms) {
    const bagian = info?.[room]?.satuan_kerja || 'Lainnya';
    let g = out.find((x) => x.bagian === bagian);
    if (!g) {
      g = { bagian, rooms: [] };
      out.push(g);
    }
    g.rooms.push(room);
  }
  return out;
}

// Warna kartu booking di tabel jadwal (menu Ruang Rapat, kiosk, landing) mengikuti status APPROVAL, bukan surat:
// merah = masih menunggu approval pengelola ruangan, hijau = sudah disetujui. Pengajuan yang ditolak (termasuk
// yang otomatis ditolak karena slotnya disetujui untuk booking lain) ikut dibatalkan, jadi hilang dari tabel.
export const WARNA_APPROVAL = {
  menunggu: {
    label: 'Menunggu Approval',
    card: 'bg-red-50 border-red-300 text-red-900',
    badge: 'bg-red-100 text-red-700 border-red-200',
    dot: 'bg-red-500',
    garis: 'border-l-red-500',
  },
  disetujui: {
    label: 'Disetujui',
    card: 'bg-green-50 border-green-300 text-green-900',
    badge: 'bg-green-100 text-green-700 border-green-200',
    dot: 'bg-green-500',
    garis: 'border-l-green-500',
  },
};
export const warnaApproval = (booking) =>
  WARNA_APPROVAL[booking?.approval === 'menunggu' ? 'menunggu' : 'disetujui'];
