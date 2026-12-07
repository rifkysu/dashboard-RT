// PDF formulir peminjaman kendaraan dinas, meniru formulir kertas "format pinjam mobil.jpeg":
//   Merk/Type Mobil, Nomor TNKB, Keperluan, Tanggal pemakaian + pukul s.d, lalu tabel pengembalian
//   (kondisi | Peminjam Kendaraan Dinas: Dikembalikan | Pemakai Kendaraan Dinas: Diterima).
// Ruang di atas "( nama )" sengaja dikosongkan untuk tanda tangan basah (tanda tangan digital menyusul).
// jsPDF baru diunduh saat tombol PDF diklik (dynamic import), dibuat di browser tanpa eval -> aman untuk CSP.

const BULAN = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];
const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', "Jum'at", 'Sabtu'];

// 'YYYY-MM-DD' -> 'Senin, 8 Desember 2026'
function tanggalPanjang(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || '');
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return `${HARI[d.getDay()]}, ${d.getDate()} ${BULAN[d.getMonth()]} ${d.getFullYear()}`;
}
// 'YYYY-MM-DD' -> '08/12/2026'
const tanggalPendek = (v) => (v ? `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}` : '');

export async function unduhPdfPinjam(vehicle, pinjam) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.setProperties({ title: `Peminjaman Kendaraan Dinas ${vehicle.plate || ''}`.trim() });
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(20, 20, 20);
  doc.setDrawColor(40, 40, 40);

  // Judul
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('FORMULIR PEMINJAMAN KENDARAAN DINAS', 105, 24, { align: 'center' });
  doc.setLineWidth(0.4);
  doc.line(20, 28, 190, 28);

  // Bagian atas: label, titik dua, isi.
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  const xLabel = 25;
  const xColon = 92;
  const xIsi = 96;
  const lebarIsi = 190 - xIsi;
  const tinggiBaris = (doc.getLineHeight() / doc.internal.scaleFactor) || 4.5; // mm, sesuai ukuran font
  let y = 42;
  const isian = (label, nilai) => {
    doc.text(label, xLabel, y);
    doc.text(':', xColon, y);
    const lines = doc.splitTextToSize(nilai || '', lebarIsi);
    doc.text(lines.length ? lines : [''], xIsi, y);
    y += (Math.max(1, lines.length) - 1) * tinggiBaris + 9;
  };
  isian(
    'Merk/Type Mobil',
    [vehicle.merk, vehicle.tipe].filter(Boolean).join(' / ') || vehicle.nama_barang,
  );
  isian('Nomor TNKB', [vehicle.plate, vehicle.plat_khusus].filter(Boolean).join(' / '));
  isian('Keperluan', pinjam.keperluan);
  isian('Tanggal pemakaian', tanggalPanjang(pinjam.tanggal_pakai));
  // Jam selesai = pukul dikembalikan (form pengembalian); tanggal ikut ditulis bila beda hari.
  const sampai = pinjam.jam_kembali
    ? `${pinjam.tanggal_kembali && pinjam.tanggal_kembali !== pinjam.tanggal_pakai ? `${tanggalPendek(pinjam.tanggal_kembali)} ` : ''}${pinjam.jam_kembali}`
    : '.....';
  doc.text(`pukul   ${pinjam.jam_mulai || '.....'}   s.d   ${sampai}`, xIsi, y);
  y += 14;

  // Tabel pengembalian: 3 kolom (kondisi | peminjam | pemakai).
  const kiri = { x1: 25, x2: 84 };
  const tengah = { x1: 88, x2: 136 };
  const kanan = { x1: 140, x2: 190 };
  const top = y;
  const tengahX = (c) => (c.x1 + c.x2) / 2;

  // Kepala kolom tengah & kanan + garis bawahnya.
  doc.text('Peminjam', tengahX(tengah), top, { align: 'center' });
  doc.text('Kendaraan Dinas', tengahX(tengah), top + 6, { align: 'center' });
  doc.text('Pemakai', tengahX(kanan), top, { align: 'center' });
  doc.text('Kendaraan Dinas', tengahX(kanan), top + 6, { align: 'center' });
  doc.setLineWidth(0.3);
  doc.line(tengah.x1, top + 9, kanan.x2, top + 9);

  // Paragraf kiri, rata kiri-kanan seperti formulir kertas.
  const paragraf =
    'Kendaraan operasional tersebut diatas telah selesai digunakan dan dikembalikan kepada ' +
    'penanggung jawab kendaraan dinas dalam kondisi';
  doc.text(paragraf, kiri.x1, top + 3, {
    maxWidth: kiri.x2 - kiri.x1,
    align: 'justify',
    lineHeightFactor: 1.6,
  });

  // Isi kolom tengah & kanan.
  const yIsi = top + 16;
  const kolom = (c, judul, tanggal, jam) => {
    doc.text(judul, c.x1 + 1, yIsi);
    doc.text('Tanggal', c.x1 + 1, yIsi + 7);
    doc.text(tanggalPendek(tanggal), c.x1 + 19, yIsi + 7);
    doc.text('Pukul', c.x1 + 1, yIsi + 14);
    doc.text(jam || '', c.x1 + 19, yIsi + 14);
  };
  kolom(tengah, 'Dikembalikan', pinjam.tanggal_kembali, pinjam.jam_kembali);
  kolom(kanan, 'Diterima', pinjam.tanggal_terima, pinjam.jam_terima);

  // Baris nama "( ... )" -- ruang di atasnya untuk tanda tangan.
  const yNama = yIsi + 14 + 26;
  const kurung = (c, isi) => {
    doc.text('(', c.x1 + 1, yNama);
    doc.text(')', c.x2 - 1, yNama, { align: 'right' });
    if (isi) {
      const muat = doc.splitTextToSize(isi, c.x2 - c.x1 - 8)[0];
      doc.text(muat, tengahX(c), yNama, { align: 'center' });
    }
  };
  kurung(kiri, pinjam.kondisi);
  kurung(tengah, pinjam.nama_peminjam);
  kurung(kanan, pinjam.nama_pemakai);

  // Garis pemisah kolom tengah | kanan dan garis penutup bawah.
  doc.line(kanan.x1 - 2, top - 5, kanan.x1 - 2, yNama + 3);
  doc.setLineWidth(0.4);
  doc.line(20, yNama + 5, 190, yNama + 5);

  const aman = (s) => String(s || '').replace(/[^A-Za-z0-9-]+/g, '_').replace(/^_+|_+$/g, '');
  doc.save(`peminjaman_kendaraan_${aman(vehicle.plate)}_${pinjam.tanggal_pakai || ''}.pdf`);
}
