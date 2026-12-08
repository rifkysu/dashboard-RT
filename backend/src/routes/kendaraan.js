const express = require('express');
const prisma = require('../prisma');
const { saveDataUrl, hideFilePaths } = require('../fileStorage');
const { isGenuineDocumentDataUrl, maxDataUrlLength } = require('../fileSignature');
const { requireAuth, requireRole, isAdminRole, ADMIN_ROLES, STAFF_ROLES } = require('../middleware/auth');
const { requireNotInMaintenance } = require('../middleware/maintenance');
const logger = require('../logger');
const { cacheGet } = require('../responseCache');
const { catat, ringkas, pilihKolom } = require('../audit');

const router = express.Router();
router.use(requireAuth, requireRole(STAFF_ROLES));
router.use(requireNotInMaintenance('kendaraan'));

const MAX_PHOTO_BYTES = 4 * 1024 * 1024; // foto sudah dikompres di client, 4MB base64 cukup longgar
const MAX_PHOTOS = 6;
const MAX_DOCUMENT_BYTES = 12 * 1024 * 1024; // dokumen BPKB/STNK (PDF hasil scan)
const STATUS = ['Tersedia', 'Digunakan', 'Servis'];
const JENIS = ['Roda 2', 'Roda 4', 'Roda 6'];
// Kategori "Nama Barang" mengikuti nomenklatur BMN untuk alat angkutan darat bermotor.
const NAMA_BARANG = [
  'Sedan',
  'Jeep',
  'Station Wagon',
  'Micro Bus',
  'Mini Bus',
  'Pick Up',
  'Mobil Ambulance',
  'Kendaraan Bermotor Khusus Lainnya',
  'Sepeda Motor',
];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Dokumen PDF per kendaraan: <prefix>_document_name / _file_data / _file_path.
// Riwayat service + invoice-nya disimpan di tabel kendaraan_service (lihat bagian bawah file).
const DOCUMENTS = [
  { prefix: 'bpkb', label: 'BPKB', folder: 'kendaraan/bpkb' },
  { prefix: 'stnk', label: 'STNK', folder: 'kendaraan/stnk' },
];

const text = (v, m, req = false) =>
  v == null || v === '' ? !req : typeof v === 'string' && v.trim().length > 0 && v.length <= m;
const validDate = (v) => v == null || v === '' || realDate(v); // realDate: tolak tanggal yang tidak ada (2026-02-31, 2026-13-01)
const toDate = (v) => (v == null || v === '' ? null : new Date(`${v}T00:00:00Z`));
const dateOnly = (v) => (v == null ? null : v.toISOString().slice(0, 10));
const todayJakarta = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
// Tanggal YYYY-MM-DD yang benar-benar ada di kalender (tolak 2026-02-31 dsb).
// Tahun dibatasi 1950-2100 (input date di browser bisa mengirim tahun aneh). Sama dengan frontend utils/validation.js.
const realDate = (v) =>
  typeof v === 'string' &&
  DATE_RE.test(v) &&
  !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
  new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v &&
  v >= '1950-01-01' &&
  v <= '2100-12-31';
// Masa berlaku STNK & waktu pajak tidak boleh sebelum tanggal perolehan. Nilai string YYYY-MM-DD / kosong.
function dateOrderError(perolehan, stnk, pajak) {
  if (!perolehan) return null;
  if (stnk && stnk < perolehan) return 'Masa berlaku STNK tidak boleh sebelum tanggal perolehan.';
  if (pajak && pajak < perolehan) return 'Waktu pajak tidak boleh sebelum tanggal perolehan.';
  return null;
}
// Data kendaraan di riwayat aktivitas: kode = nomor polisi, label = merk & tipe.
const refKendaraan = (k) => ({
  id: k.id,
  kode: k.plate,
  label: [k.merk, k.tipe].filter(Boolean).join(' ') || k.nama_barang,
});
const parseId = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : null;
};

function parsePhotos(row) {
  let photos = [];
  try {
    photos = row.photos ? JSON.parse(row.photos) : [];
  } catch {
    photos = [];
  }
  return photos;
}
// Path file di disk tidak pernah dikirim ke client.
const serializeService = (row) =>
  row
    ? {
        ...row,
        tanggal_service: dateOnly(row.tanggal_service),
        invoice_document_file_path: undefined,
      }
    : row;
// Service terakhir + jumlah riwayat, ditampilkan di tabel daftar kendaraan.
// Nama pembuat & pengedit terakhir ikut dikirim untuk keterangan "Terakhir diedit oleh" di Detail.
const WITH_SERVICE_SUMMARY = {
  services: {
    select: { id: true, tanggal_service: true },
    orderBy: [{ tanggal_service: 'desc' }, { id: 'desc' }],
    take: 1,
  },
  _count: { select: { services: true } },
  // Peminjaman yang belum dikembalikan (paling awal dulu) -> badge "Dipinjam" & tombol Kembalikan di tabel.
  pinjam: {
    where: { tanggal_kembali: null },
    select: {
      id: true,
      tanggal_pakai: true,
      jam_mulai: true,
      nama_peminjam: true,
      created_by: true,
    },
    orderBy: [{ tanggal_pakai: 'asc' }, { jam_mulai: 'asc' }, { id: 'asc' }],
    take: 1,
  },
  createdBy: { select: { nama_lengkap: true } },
  updatedBy: { select: { nama_lengkap: true } },
};

// Frontend cuma butuh preview + nama; array asli (dengan base64) tetap dikirim
// supaya galeri foto kendaraan bisa langsung ditampilkan tanpa request tambahan.
const serialize = (row) => {
  if (!row) return row;
  const { services, _count, createdBy, updatedBy, pinjam, ...rest } = row;
  const last = services?.[0];
  const aktif = pinjam?.[0];
  return hideFilePaths({
    ...rest,
    tanggal_perolehan: dateOnly(row.tanggal_perolehan),
    masa_berlaku_stnk: dateOnly(row.masa_berlaku_stnk),
    waktu_pajak: dateOnly(row.waktu_pajak),
    photos: parsePhotos(row),
    photo_file_paths: undefined,
    service_count: _count?.services ?? 0,
    last_service: last ? { id: last.id, tanggal_service: dateOnly(last.tanggal_service) } : null,
    pinjam_aktif: aktif
      ? {
          ...aktif,
          tanggal_pakai: dateOnly(aktif.tanggal_pakai),
          jam_mulai: timeOnly(aktif.jam_mulai),
        }
      : null,
    created_by_name: createdBy?.nama_lengkap || null,
    updated_by_name: updatedBy?.nama_lengkap || null,
  });
};

// Validasi array foto: maks 6, tiap item {name, data} dan `data`-nya benar-benar
// gambar asli (magic number dicek lewat isGenuineDocumentDataUrl), bukan cuma
// klaim Content-Type dari client.
function validatePhotos(photos) {
  if (photos === undefined) return { ok: true, items: undefined };
  if (!Array.isArray(photos) || photos.length > MAX_PHOTOS) return { ok: false };
  for (const p of photos) {
    if (!p || typeof p.name !== 'string' || p.name.length > 255) return { ok: false };
    // Hanya gambar: isGenuineDocumentDataUrl juga menerima PDF/Word/Excel, yang bukan foto.
    if (typeof p.data !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/i.test(p.data))
      return { ok: false };
    if (!isGenuineDocumentDataUrl(p.data, MAX_PHOTO_BYTES)) return { ok: false };
  }
  return { ok: true, items: photos };
}

// Dokumen BPKB/STNK: kalau `data` dikirim, harus PDF asli (magic number
// dicek lewat isGenuineDocumentDataUrl) dan `name`-nya wajib ada.
function validDocument(name, data) {
  if (data === undefined) return true;
  if (data == null || data === '') return true; // sengaja dikosongkan/dihapus (form kirim '' kalau tidak ada file)
  if (typeof name !== 'string' || !name.trim() || name.length > 255) return false;
  return isGenuineDocumentDataUrl(data, maxDataUrlLength(MAX_DOCUMENT_BYTES));
}

router.get('/', cacheGet(), async (req, res) => {
  try {
    // PDF BPKB/STNK tidak ikut di daftar (bisa belasan MB per kendaraan); diambil lewat GET /:id saat detail dibuka.
    const rows = await prisma.kendaraan.findMany({
      omit: { bpkb_document_file_data: true, stnk_document_file_data: true },
      include: WITH_SERVICE_SUMMARY,
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    });
    res.json({ data: rows.map(serialize) });
  } catch (err) {
    logger.error('GET kendaraan gagal', { error: err });
    res.status(500).json({ message: 'Gagal mengambil data kendaraan.' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ message: 'ID kendaraan tidak valid.' });
    const row = await prisma.kendaraan.findUnique({ where: { id }, include: WITH_SERVICE_SUMMARY });
    if (!row) return res.status(404).json({ message: 'Kendaraan tidak ditemukan.' });
    res.json({ data: serialize(row) });
  } catch (err) {
    logger.error('GET kendaraan detail gagal', { error: err });
    res.status(500).json({ message: 'Gagal mengambil data kendaraan.' });
  }
});

// Tambah/ubah/hapus kendaraan & service hanya Admin/Kabag; karyawan & PIC hanya bisa melihat data dan detail.
router.post('/', requireRole(ADMIN_ROLES), async (req, res) => {
  try {
    const {
      nama_barang,
      merk,
      tipe,
      no_bpkb,
      plate,
      plat_khusus,
      jenis,
      sub,
      status,
      tanggal_perolehan,
      masa_berlaku_stnk,
      waktu_pajak,
      photos,
    } = req.body;

    if (
      !text(nama_barang, 150, true) ||
      !text(merk, 100, true) ||
      !text(tipe, 100, true) ||
      !text(plate, 30, true) ||
      !text(jenis, 30, true)
    ) {
      return res
        .status(400)
        .json({ message: 'Nama barang, merk, tipe, nomor polisi, dan jenis wajib diisi.' });
    }
    if (!NAMA_BARANG.includes(nama_barang))
      return res.status(400).json({ message: 'Nama barang tidak valid.' });
    if (!STATUS.includes(status || 'Tersedia'))
      return res.status(400).json({ message: 'Status kendaraan tidak valid.' });
    if (no_bpkb != null && !text(no_bpkb, 50))
      return res.status(400).json({ message: 'Nomor BPKB tidak valid.' });
    if (plat_khusus != null && !text(plat_khusus, 30))
      return res.status(400).json({ message: 'Plat khusus tidak valid.' });
    if (sub != null && !text(sub, 150))
      return res.status(400).json({ message: 'Keterangan maksimal 150 karakter.' });
    if (!validDate(tanggal_perolehan) || !validDate(masa_berlaku_stnk) || !validDate(waktu_pajak)) {
      return res.status(400).json({ message: 'Format tanggal tidak valid.' });
    }
    if (!JENIS.includes(jenis))
      return res.status(400).json({ message: 'Jenis kendaraan tidak valid.' });
    const orderError = dateOrderError(tanggal_perolehan, masa_berlaku_stnk, waktu_pajak);
    if (orderError) return res.status(400).json({ message: orderError });
    const photoCheck = validatePhotos(photos);
    if (!photoCheck.ok)
      return res
        .status(400)
        .json({ message: 'Foto kendaraan tidak valid (maksimal 6 foto, harus gambar asli).' });
    const photoItems = photoCheck.items || [];
    for (const doc of DOCUMENTS) {
      if (
        !validDocument(
          req.body[`${doc.prefix}_document_name`],
          req.body[`${doc.prefix}_document_file_data`],
        )
      ) {
        return res
          .status(400)
          .json({ message: `Dokumen ${doc.label} tidak valid (harus PDF asli).` });
      }
    }

    // Cek nomor polisi ganda SEBELUM foto/dokumen ditulis ke disk, supaya tidak ada file yatim.
    // (Unique constraint DB tetap jadi pengaman terakhir kalau dua request bersamaan.)
    if (
      await prisma.kendaraan.findUnique({ where: { plate: plate.trim() }, select: { id: true } })
    ) {
      return res.status(409).json({ message: 'Nomor polisi sudah terdaftar.' });
    }

    const savedPaths = [];
    for (const p of photoItems)
      savedPaths.push({ name: p.name, path: await saveDataUrl(p.data, p.name, 'kendaraan') });
    const docData = {};
    for (const doc of DOCUMENTS) {
      const name = req.body[`${doc.prefix}_document_name`];
      const fileData = req.body[`${doc.prefix}_document_file_data`];
      docData[`${doc.prefix}_document_name`] = fileData ? name : null;
      docData[`${doc.prefix}_document_file_data`] = fileData || null;
      docData[`${doc.prefix}_document_file_path`] = fileData
        ? await saveDataUrl(fileData, name, doc.folder)
        : null;
    }

    const row = await prisma.kendaraan.create({
      include: WITH_SERVICE_SUMMARY,
      data: {
        nama_barang: nama_barang.trim(),
        merk: merk.trim(),
        tipe: tipe.trim(),
        no_bpkb: no_bpkb ? no_bpkb.trim() : null,
        plate: plate.trim(),
        plat_khusus: plat_khusus ? plat_khusus.trim() : null,
        jenis: jenis.trim(),
        sub: sub || null,
        status: status || 'Tersedia',
        tanggal_perolehan: toDate(tanggal_perolehan),
        masa_berlaku_stnk: toDate(masa_berlaku_stnk),
        waktu_pajak: toDate(waktu_pajak),
        photos: photoItems.length ? JSON.stringify(photoItems) : null,
        photo_file_paths: savedPaths.length ? JSON.stringify(savedPaths) : null,
        ...docData,
        created_by: req.user.id,
        updated_by: req.user.id,
      },
    });
    await catat(req, {
      modul: 'kendaraan',
      aksi: 'tambah',
      ref: refKendaraan(row),
      perubahan: ringkas('kendaraan', row),
    });
    res.status(201).json({ data: serialize(row) });
  } catch (err) {
    if (err.code === 'P2002')
      return res.status(409).json({ message: 'Nomor polisi sudah terdaftar.' });
    logger.error('POST kendaraan gagal', { error: err });
    res.status(500).json({ message: 'Gagal menambahkan kendaraan.' });
  }
});

router.put('/:id', requireRole(ADMIN_ROLES), async (req, res) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ message: 'ID kendaraan tidak valid.' });
    const body = { ...req.body };

    if (body.status !== undefined && !STATUS.includes(body.status))
      return res.status(400).json({ message: 'Status kendaraan tidak valid.' });
    if (body.no_bpkb !== undefined && body.no_bpkb != null && !text(body.no_bpkb, 50))
      return res.status(400).json({ message: 'Nomor BPKB tidak valid.' });
    if (body.plat_khusus !== undefined && body.plat_khusus != null && !text(body.plat_khusus, 30))
      return res.status(400).json({ message: 'Plat khusus tidak valid.' });
    if (body.sub !== undefined && body.sub != null && !text(body.sub, 150))
      return res.status(400).json({ message: 'Keterangan maksimal 150 karakter.' });
    for (const f of ['tanggal_perolehan', 'masa_berlaku_stnk', 'waktu_pajak']) {
      if (body[f] !== undefined && !validDate(body[f]))
        return res.status(400).json({ message: 'Format tanggal tidak valid.' });
    }
    const photoCheck = validatePhotos(body.photos);
    if (!photoCheck.ok)
      return res
        .status(400)
        .json({ message: 'Foto kendaraan tidak valid (maksimal 6 foto, harus gambar asli).' });
    for (const doc of DOCUMENTS) {
      if (
        !validDocument(
          body[`${doc.prefix}_document_name`],
          body[`${doc.prefix}_document_file_data`],
        )
      ) {
        return res
          .status(400)
          .json({ message: `Dokumen ${doc.label} tidak valid (harus PDF asli).` });
      }
    }

    const data = {};
    for (const f of [
      'nama_barang',
      'merk',
      'tipe',
      'no_bpkb',
      'plate',
      'plat_khusus',
      'jenis',
      'sub',
      'status',
    ]) {
      if (body[f] !== undefined)
        data[f] = typeof body[f] === 'string' ? body[f].trim() || null : body[f];
    }
    for (const f of ['tanggal_perolehan', 'masa_berlaku_stnk', 'waktu_pajak']) {
      if (body[f] !== undefined) data[f] = toDate(body[f]);
    }
    if (
      data.nama_barang !== undefined &&
      (!text(data.nama_barang, 150, true) || !NAMA_BARANG.includes(data.nama_barang))
    )
      return res.status(400).json({ message: 'Nama barang tidak valid.' });
    if (data.merk !== undefined && !text(data.merk, 100, true))
      return res.status(400).json({ message: 'Merk tidak valid.' });
    if (data.tipe !== undefined && !text(data.tipe, 100, true))
      return res.status(400).json({ message: 'Tipe tidak valid.' });
    if (data.plate !== undefined && !text(data.plate, 30, true))
      return res.status(400).json({ message: 'Nomor polisi tidak valid.' });
    if (data.jenis !== undefined && (!text(data.jenis, 30, true) || !JENIS.includes(data.jenis)))
      return res.status(400).json({ message: 'Jenis kendaraan tidak valid.' });

    // Urutan tanggal dicek terhadap nilai yang akan tersimpan (gabungan body + data lama).
    const DATE_FIELDS = ['tanggal_perolehan', 'masa_berlaku_stnk', 'waktu_pajak'];
    if (DATE_FIELDS.some((f) => body[f] !== undefined)) {
      const current = await prisma.kendaraan.findUnique({
        where: { id },
        select: { tanggal_perolehan: true, masa_berlaku_stnk: true, waktu_pajak: true },
      });
      if (!current) return res.status(404).json({ message: 'Kendaraan tidak ditemukan.' });
      const next = Object.fromEntries(
        DATE_FIELDS.map((f) => [f, body[f] !== undefined ? body[f] || null : dateOnly(current[f])]),
      );
      const orderError = dateOrderError(
        next.tanggal_perolehan,
        next.masa_berlaku_stnk,
        next.waktu_pajak,
      );
      if (orderError) return res.status(400).json({ message: orderError });
    }

    // Pastikan kendaraan masih ada SEBELUM foto/dokumen ditulis ke disk, supaya tidak ada file yatim
    // kalau kendaraan ini baru saja dihapus pengguna lain.
    if (!(await prisma.kendaraan.findUnique({ where: { id }, select: { id: true } }))) {
      return res.status(404).json({ message: 'Kendaraan tidak ditemukan.' });
    }
    if (photoCheck.items !== undefined) {
      const savedPaths = [];
      for (const p of photoCheck.items)
        savedPaths.push({ name: p.name, path: await saveDataUrl(p.data, p.name, 'kendaraan') });
      data.photos = photoCheck.items.length ? JSON.stringify(photoCheck.items) : null;
      data.photo_file_paths = savedPaths.length ? JSON.stringify(savedPaths) : null;
    }
    for (const doc of DOCUMENTS) {
      const fileData = body[`${doc.prefix}_document_file_data`];
      if (fileData === undefined) continue;
      const name = body[`${doc.prefix}_document_name`];
      data[`${doc.prefix}_document_name`] = fileData ? name : null;
      data[`${doc.prefix}_document_file_data`] = fileData || null;
      data[`${doc.prefix}_document_file_path`] = fileData
        ? await saveDataUrl(fileData, name, doc.folder)
        : null;
    }

    if (!Object.keys(data).length)
      return res.status(400).json({ message: 'Tidak ada field yang diubah.' });
    data.updated_by = req.user.id;
    // Foto disimpan ulang seluruhnya tiap perubahan -> isi foto lama ikut dibaca supaya riwayat menulis yang benar-benar berubah.
    const sebelum = await prisma.kendaraan.findUnique({
      where: { id },
      select: pilihKolom('kendaraan', {}, { isi: photoCheck.items !== undefined }),
    });
    const row = await prisma.kendaraan.update({
      where: { id },
      data,
      include: WITH_SERVICE_SUMMARY,
    });
    await catat(req, {
      modul: 'kendaraan',
      aksi: 'ubah',
      ref: refKendaraan(row),
      bandingkanDengan: { modul: 'kendaraan', sebelum, sesudah: row },
    });
    res.json({ data: serialize(row) });
  } catch (err) {
    if (err.code === 'P2025')
      return res.status(404).json({ message: 'Kendaraan tidak ditemukan.' });
    if (err.code === 'P2002')
      return res.status(409).json({ message: 'Nomor polisi sudah terdaftar.' });
    logger.error('PUT kendaraan gagal', { error: err });
    res.status(500).json({ message: 'Gagal memperbarui kendaraan.' });
  }
});

router.delete('/:id', requireRole(ADMIN_ROLES), async (req, res) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ message: 'ID kendaraan tidak valid.' });
    // Isi terakhir (+ jumlah riwayat service yang ikut terhapus) disimpan di riwayat aktivitas.
    const sebelum = await prisma.kendaraan.findUnique({
      where: { id },
      select: { ...pilihKolom('kendaraan', { id: true }), _count: { select: { services: true } } },
    });
    if (!sebelum) return res.status(404).json({ message: 'Kendaraan tidak ditemukan.' });
    await prisma.kendaraan.delete({ where: { id } });
    const nService = sebelum._count.services;
    await catat(req, {
      modul: 'kendaraan',
      aksi: 'hapus',
      ref: refKendaraan(sebelum),
      perubahan: ringkas('kendaraan', sebelum, 'dari'),
      keterangan: nService ? `${nService} riwayat service ikut terhapus.` : undefined,
    });
    res.json({ message: 'Kendaraan berhasil dihapus.' });
  } catch (err) {
    if (err.code === 'P2025')
      return res.status(404).json({ message: 'Kendaraan tidak ditemukan.' });
    logger.error('DELETE kendaraan gagal', { error: err });
    res.status(500).json({ message: 'Gagal menghapus kendaraan.' });
  }
});

// ---------- Riwayat service ----------
// Catat tanggal kapan kendaraan diservis, bagian apa yang diservis + invoice PDF (opsional).
// PDF tidak ikut di daftar; hanya bisa diambil user yang login lewat
// GET /:id/services/:serviceId (folder uploads tidak di-expose publik).

const SERVICE_FOLDER = 'kendaraan/service';
const SERVICE_RESPONSE = {
  omit: { invoice_document_file_data: true, invoice_document_file_path: true },
  include: { createdBy: { select: { nama_lengkap: true } } },
};

// Perubahan riwayat service juga dihitung sebagai edit kendaraan: updated_by & updated_at
// kendaraan ikut diperbarui supaya keterangan "Terakhir diedit oleh" di Detail ikut berubah.
const touchVehicle = (id, userId) =>
  prisma.kendaraan.update({ where: { id }, data: { updated_by: userId } }).catch(() => {});

// Invoice wajib PDF asli + nama file. Mengembalikan pesan error atau null.
function invoiceError(name, data) {
  if (typeof data !== 'string' || !data) return 'File invoice PDF wajib dipilih.';
  if (!validDocument(name, data))
    return 'Invoice service tidak valid (harus PDF asli, maks. 12MB).';
  return null;
}

router.get('/:id/services', async (req, res) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ message: 'ID kendaraan tidak valid.' });
    const vehicle = await prisma.kendaraan.findUnique({ where: { id }, select: { id: true } });
    if (!vehicle) return res.status(404).json({ message: 'Kendaraan tidak ditemukan.' });
    const rows = await prisma.kendaraanService.findMany({
      where: { kendaraan_id: id },
      ...SERVICE_RESPONSE,
      orderBy: [{ tanggal_service: 'desc' }, { id: 'desc' }],
    });
    res.json({ data: rows.map(serializeService) });
  } catch (err) {
    logger.error('GET riwayat service kendaraan gagal', { error: err });
    res.status(500).json({ message: 'Gagal mengambil riwayat service.' });
  }
});

router.post('/:id/services', requireRole(ADMIN_ROLES), async (req, res) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ message: 'ID kendaraan tidak valid.' });
    const body = req.body || {};
    const tanggal = body.tanggal_service;
    if (!realDate(tanggal))
      return res
        .status(400)
        .json({ message: 'Tanggal service wajib diisi dengan tanggal yang valid.' });
    if (tanggal > todayJakarta())
      return res.status(400).json({ message: 'Tanggal service tidak boleh melebihi hari ini.' });
    if (!text(body.bagian_service, 255, true))
      return res
        .status(400)
        .json({ message: 'Bagian yang diservis wajib diisi (maksimal 255 karakter).' });
    // Invoice opsional saat tambah service; kalau dikirim harus PDF asli.
    const withInvoice =
      body.invoice_document_file_data != null && body.invoice_document_file_data !== '';
    if (withInvoice) {
      const bad = invoiceError(body.invoice_document_name, body.invoice_document_file_data);
      if (bad) return res.status(400).json({ message: bad });
    }
    const vehicle = await prisma.kendaraan.findUnique({
      where: { id },
      select: { id: true, plate: true, merk: true, tipe: true, nama_barang: true },
    });
    if (!vehicle) return res.status(404).json({ message: 'Kendaraan tidak ditemukan.' });
    const duplicate = await prisma.kendaraanService.findFirst({
      where: { kendaraan_id: id, tanggal_service: toDate(tanggal) },
      select: { id: true },
    });
    if (duplicate)
      return res.status(409).json({ message: 'Service pada tanggal tersebut sudah tercatat.' });

    const invoice = withInvoice
      ? {
          invoice_document_name: body.invoice_document_name.trim(),
          invoice_document_file_data: body.invoice_document_file_data,
          invoice_document_file_path: await saveDataUrl(
            body.invoice_document_file_data,
            body.invoice_document_name,
            SERVICE_FOLDER,
          ),
        }
      : {};
    const row = await prisma.kendaraanService.create({
      data: {
        kendaraan_id: id,
        tanggal_service: toDate(tanggal),
        bagian_service: body.bagian_service.trim(),
        ...invoice,
        created_by: req.user.id,
        updated_by: req.user.id,
      },
      ...SERVICE_RESPONSE,
    });
    await touchVehicle(id, req.user.id);
    await catat(req, {
      modul: 'kendaraan',
      aksi: 'service-tambah',
      ref: refKendaraan(vehicle),
      perubahan: ringkas('kendaraan-service', {
        ...row,
        invoice_document_file_path: invoice.invoice_document_file_path,
      }),
    });
    res.status(201).json({ data: serializeService(row) });
  } catch (err) {
    // Kendaraan dihapus di antara pengecekan & insert -> FK gagal.
    if (err.code === 'P2003')
      return res.status(404).json({ message: 'Kendaraan tidak ditemukan.' });
    // Dua request bersamaan untuk tanggal yang sama -> ditahan unique constraint DB.
    if (err.code === 'P2002')
      return res.status(409).json({ message: 'Service pada tanggal tersebut sudah tercatat.' });
    logger.error('POST riwayat service gagal', { error: err });
    res.status(500).json({ message: 'Gagal menambahkan riwayat service.' });
  }
});

// Isi PDF invoice satu riwayat service -- dipanggil saat tombol "Lihat PDF" diklik.
router.get('/:id/services/:serviceId/invoice', async (req, res) => {
  try {
    const id = parseId(req.params.id);
    const serviceId = parseId(req.params.serviceId);
    if (!id || !serviceId) return res.status(400).json({ message: 'ID tidak valid.' });
    const row = await prisma.kendaraanService.findFirst({
      where: { id: serviceId, kendaraan_id: id },
      select: { invoice_document_name: true, invoice_document_file_data: true },
    });
    if (!row) return res.status(404).json({ message: 'Riwayat service tidak ditemukan.' });
    if (!row.invoice_document_file_data)
      return res.status(404).json({ message: 'Riwayat service ini belum punya invoice PDF.' });
    res.set('Cache-Control', 'no-store');
    res.json({ data: row });
  } catch (err) {
    logger.error('GET invoice riwayat service gagal', { error: err });
    res.status(500).json({ message: 'Gagal mengambil invoice service.' });
  }
});

// Upload / ganti invoice PDF untuk riwayat service yang sudah ada.
router.put('/:id/services/:serviceId/invoice', requireRole(ADMIN_ROLES), async (req, res) => {
  try {
    const id = parseId(req.params.id);
    const serviceId = parseId(req.params.serviceId);
    if (!id || !serviceId) return res.status(400).json({ message: 'ID tidak valid.' });
    const { invoice_document_name: name, invoice_document_file_data: data } = req.body || {};
    const bad = invoiceError(name, data);
    if (bad) return res.status(400).json({ message: bad });
    const existing = await prisma.kendaraanService.findFirst({
      where: { id: serviceId, kendaraan_id: id },
      select: {
        ...pilihKolom('kendaraan-service', { id: true }),
        kendaraan: { select: { id: true, plate: true, merk: true, tipe: true, nama_barang: true } },
      },
    });
    if (!existing) return res.status(404).json({ message: 'Riwayat service tidak ditemukan.' });

    const row = await prisma.kendaraanService.update({
      where: { id: serviceId },
      data: {
        invoice_document_name: name.trim(),
        invoice_document_file_data: data,
        invoice_document_file_path: await saveDataUrl(data, name, SERVICE_FOLDER),
        updated_by: req.user.id,
      },
      ...SERVICE_RESPONSE,
    });
    await touchVehicle(id, req.user.id);
    const sesudah = await prisma.kendaraanService.findUnique({
      where: { id: serviceId },
      select: pilihKolom('kendaraan-service'),
    });
    await catat(req, {
      modul: 'kendaraan',
      aksi: 'service-ubah',
      ref: refKendaraan(existing.kendaraan),
      bandingkanDengan: { modul: 'kendaraan-service', sebelum: existing, sesudah },
      keterangan: `Invoice service tanggal ${row.tanggal_service.toISOString().slice(0, 10)}.`,
    });
    res.json({ data: serializeService(row) });
  } catch (err) {
    if (err.code === 'P2025')
      return res.status(404).json({ message: 'Riwayat service tidak ditemukan.' });
    logger.error('PUT invoice riwayat service gagal', { error: err });
    res.status(500).json({ message: 'Gagal menyimpan invoice service.' });
  }
});

router.delete('/:id/services/:serviceId', requireRole(ADMIN_ROLES), async (req, res) => {
  try {
    const id = parseId(req.params.id);
    const serviceId = parseId(req.params.serviceId);
    if (!id || !serviceId) return res.status(400).json({ message: 'ID tidak valid.' });
    const sebelum = await prisma.kendaraanService.findFirst({
      where: { id: serviceId, kendaraan_id: id },
      select: {
        ...pilihKolom('kendaraan-service'),
        kendaraan: { select: { id: true, plate: true, merk: true, tipe: true, nama_barang: true } },
      },
    });
    const { count } = await prisma.kendaraanService.deleteMany({
      where: { id: serviceId, kendaraan_id: id },
    });
    if (!count) return res.status(404).json({ message: 'Riwayat service tidak ditemukan.' });
    await touchVehicle(id, req.user.id);
    if (sebelum)
      await catat(req, {
        modul: 'kendaraan',
        aksi: 'service-hapus',
        ref: refKendaraan(sebelum.kendaraan),
        perubahan: ringkas('kendaraan-service', sebelum, 'dari'),
      });
    res.json({ message: 'Riwayat service berhasil dihapus.' });
  } catch (err) {
    logger.error('DELETE riwayat service gagal', { error: err });
    res.status(500).json({ message: 'Gagal menghapus riwayat service.' });
  }
});

// ===================== Peminjaman kendaraan =====================
// Isi mengikuti formulir kertas "format pinjam mobil": keperluan, tanggal & jam pemakaian, peminjam &
// pemakai, lalu bagian pengembalian (kondisi, dikembalikan, diterima) yang boleh diisi belakangan.
// Semua pegawai (STAFF_ROLES) boleh meminjam; ubah/hapus hanya pembuatnya atau Admin/Kabag.
// PDF formulir dibuat di browser (frontend utils/pdfPinjamKendaraan.js), server cukup menyimpan datanya.
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const toTime = (v) => (v ? new Date(`1970-01-01T${v}:00Z`) : null);
const timeOnly = (v) => (v == null ? null : v.toISOString().slice(11, 16));
const MAX_PINJAM_LIST = 200;
const PINJAM_RESPONSE = {
  include: { createdBy: { select: { nama_lengkap: true } }, updatedBy: { select: { nama_lengkap: true } } },
};
const serializePinjam = (r) => ({
  ...r,
  tanggal_pakai: dateOnly(r.tanggal_pakai),
  jam_mulai: timeOnly(r.jam_mulai),
  tanggal_kembali: dateOnly(r.tanggal_kembali),
  jam_kembali: timeOnly(r.jam_kembali),
  tanggal_terima: dateOnly(r.tanggal_terima),
  jam_terima: timeOnly(r.jam_terima),
});
const fmtTgl = (v) => `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}`;
const optText = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

// Body -> { data } siap simpan, atau { error }.
function pinjamPayload(b) {
  if (!text(b.keperluan, 500, true)) return { error: 'Keperluan wajib diisi (maksimal 500 karakter).' };
  if (!realDate(b.tanggal_pakai)) return { error: 'Tanggal pemakaian wajib diisi dengan tanggal yang valid.' };
  if (typeof b.jam_mulai !== 'string' || !TIME_RE.test(b.jam_mulai))
    return { error: 'Jam pinjam wajib diisi (format JJ:MM).' };
  if (!text(b.nama_peminjam, 150, true)) return { error: 'Nama peminjam wajib diisi (maksimal 150 karakter).' };
  if (!text(b.nama_pemakai, 150)) return { error: 'Nama pemakai maksimal 150 karakter.' };
  if (!text(b.kondisi, 255)) return { error: 'Kondisi kendaraan maksimal 255 karakter.' };
  // Tanggal & jam pengembalian bebas dipilih (boleh tanggal lampau/mendatang); cukup valid formatnya.
  for (const [tgl, jam, label] of [
    ['tanggal_kembali', 'jam_kembali', 'dikembalikan'],
    ['tanggal_terima', 'jam_terima', 'diterima'],
  ]) {
    const t = b[tgl] || null;
    const j = b[jam] || null;
    if (t != null && !realDate(t)) return { error: `Tanggal ${label} tidak valid.` };
    if (j != null && (typeof j !== 'string' || !TIME_RE.test(j))) return { error: `Jam ${label} tidak valid.` };
    if (j && !t) return { error: `Isi tanggal ${label} bila jamnya diisi.` };
  }
  return {
    data: {
      keperluan: b.keperluan.trim(),
      tanggal_pakai: toDate(b.tanggal_pakai),
      jam_mulai: toTime(b.jam_mulai),
      nama_peminjam: b.nama_peminjam.trim(),
      nama_pemakai: optText(b.nama_pemakai),
      kondisi: optText(b.kondisi),
      tanggal_kembali: toDate(b.tanggal_kembali || null),
      jam_kembali: toTime(b.jam_kembali || null),
      tanggal_terima: toDate(b.tanggal_terima || null),
      jam_terima: toTime(b.jam_terima || null),
    },
  };
}

class PinjamError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
// Masa pinjam = dari tanggal+jam pinjam s.d tanggal+jam dikembalikan (jam selesai tidak diisi di form
// peminjaman; diambil dari form pengembalian). Belum dikembalikan = masa pinjam masih terbuka.
// Masa pinjam dua peminjaman satu kendaraan tidak boleh beririsan -- jadi selama kendaraan belum dikembalikan,
// tidak bisa dipinjam lagi. Dicek di dalam transaksi dengan kunci per kendaraan, supaya dua pengajuan
// bersamaan tidak lolos berbarengan. Nilai "YYYY-MM-DD HH:MM" bisa dibandingkan sebagai teks.
const TERBUKA = '9999-12-31 23:59';
const masaMulai = (tgl, jam) => `${dateOnly(tgl)} ${timeOnly(jam)}`;
const masaSelesai = (tgl, jam) => (tgl ? `${dateOnly(tgl)} ${jam ? timeOnly(jam) : '23:59'}` : TERBUKA);
const kunciKendaraan = (tx, kendaraanId) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'kendaraan_pinjam:' + kendaraanId}))`;
const KOLOM_PINJAM = ['keperluan', 'tanggal_pakai', 'jam_mulai', 'nama_peminjam', 'nama_pemakai'];
async function cekBentrokPinjam(tx, kendaraanId, data, excludeId) {
  await kunciKendaraan(tx, kendaraanId);
  const mulai = masaMulai(data.tanggal_pakai, data.jam_mulai);
  const selesai = masaSelesai(data.tanggal_kembali, data.jam_kembali);
  const calon = await tx.kendaraanPinjam.findMany({
    where: {
      kendaraan_id: kendaraanId,
      ...(excludeId ? { id: { not: excludeId } } : {}),
      // Penyaring kasar per tanggal; irisan jam dihitung di bawah.
      OR: [{ tanggal_kembali: null }, { tanggal_kembali: { gte: data.tanggal_pakai } }],
      ...(data.tanggal_kembali ? { tanggal_pakai: { lte: data.tanggal_kembali } } : {}),
    },
    select: {
      nama_peminjam: true,
      tanggal_pakai: true,
      jam_mulai: true,
      tanggal_kembali: true,
      jam_kembali: true,
    },
    orderBy: [{ tanggal_pakai: 'asc' }, { jam_mulai: 'asc' }],
  });
  const c = calon.find(
    (x) =>
      masaMulai(x.tanggal_pakai, x.jam_mulai) < selesai &&
      masaSelesai(x.tanggal_kembali, x.jam_kembali) > mulai,
  );
  if (!c) return;
  const sejak = `${fmtTgl(dateOnly(c.tanggal_pakai))} pukul ${timeOnly(c.jam_mulai)}`;
  throw new PinjamError(
    409,
    c.tanggal_kembali
      ? `Kendaraan sedang dipinjam ${c.nama_peminjam} pada ${sejak} s.d ` +
          `${fmtTgl(dateOnly(c.tanggal_kembali))}${c.jam_kembali ? ` pukul ${timeOnly(c.jam_kembali)}` : ''}.`
      : `Kendaraan masih dipinjam ${c.nama_peminjam} sejak ${sejak} dan belum dikembalikan. ` +
          'Catat pengembaliannya dulu.',
  );
}
const bolehKelola = (req, row) => isAdminRole(req.user.role) || row.created_by === req.user.id;
const VEHICLE_REF = { id: true, plate: true, merk: true, tipe: true, nama_barang: true, status: true };

router.get('/:id/pinjam', async (req, res) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ message: 'ID kendaraan tidak valid.' });
    const vehicle = await prisma.kendaraan.findUnique({ where: { id }, select: { id: true } });
    if (!vehicle) return res.status(404).json({ message: 'Kendaraan tidak ditemukan.' });
    const rows = await prisma.kendaraanPinjam.findMany({
      where: { kendaraan_id: id },
      ...PINJAM_RESPONSE,
      orderBy: [{ tanggal_pakai: 'desc' }, { jam_mulai: 'desc' }, { id: 'desc' }],
      take: MAX_PINJAM_LIST,
    });
    res.json({ data: rows.map(serializePinjam) });
  } catch (err) {
    logger.error('GET peminjaman kendaraan gagal', { error: err });
    res.status(500).json({ message: 'Gagal mengambil riwayat peminjaman.' });
  }
});

router.post('/:id/pinjam', async (req, res) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ message: 'ID kendaraan tidak valid.' });
    const { data, error } = pinjamPayload(req.body || {});
    if (error) return res.status(400).json({ message: error });
    const vehicle = await prisma.kendaraan.findUnique({ where: { id }, select: VEHICLE_REF });
    if (!vehicle) return res.status(404).json({ message: 'Kendaraan tidak ditemukan.' });
    if (vehicle.status === 'Servis')
      return res
        .status(409)
        .json({ message: 'Kendaraan sedang waktunya service, tidak bisa dipinjam dulu.' });
    const row = await prisma.$transaction(async (tx) => {
      await cekBentrokPinjam(tx, id, data);
      return tx.kendaraanPinjam.create({
        data: { ...data, kendaraan_id: id, created_by: req.user.id, updated_by: req.user.id },
        ...PINJAM_RESPONSE,
      });
    });
    await catat(req, {
      modul: 'kendaraan',
      aksi: 'pinjam-tambah',
      ref: refKendaraan(vehicle),
      perubahan: ringkas('kendaraan-pinjam', row),
    });
    res.status(201).json({ data: serializePinjam(row) });
  } catch (err) {
    if (err instanceof PinjamError) return res.status(err.status).json({ message: err.message });
    if (err.code === 'P2003') return res.status(404).json({ message: 'Kendaraan tidak ditemukan.' });
    logger.error('POST peminjaman kendaraan gagal', { error: err });
    res.status(500).json({ message: 'Gagal menyimpan peminjaman kendaraan.' });
  }
});

router.put('/:id/pinjam/:pinjamId', async (req, res) => {
  try {
    const id = parseId(req.params.id);
    const pinjamId = parseId(req.params.pinjamId);
    if (!id || !pinjamId) return res.status(400).json({ message: 'ID tidak valid.' });
    const { data, error } = pinjamPayload(req.body || {});
    if (error) return res.status(400).json({ message: error });
    const sebelum = await prisma.kendaraanPinjam.findFirst({
      where: { id: pinjamId, kendaraan_id: id },
      include: { kendaraan: { select: VEHICLE_REF } },
    });
    if (!sebelum) return res.status(404).json({ message: 'Data peminjaman tidak ditemukan.' });
    if (!bolehKelola(req, sebelum))
      return res
        .status(403)
        .json({ message: 'Hanya pembuat peminjaman atau Admin/Kabag yang bisa mengubahnya.' });
    // Hanya bagian peminjaman yang diubah di sini; data pengembalian diubah lewat PUT .../kembali.
    // Jadi form "Ubah" yang dibuka sebelum orang lain mencatat pengembalian tidak menghapus pengembalian itu.
    const isi = Object.fromEntries(KOLOM_PINJAM.map((k) => [k, data[k]]));
    const row = await prisma.$transaction(async (tx) => {
      await kunciKendaraan(tx, id);
      const kini = await tx.kendaraanPinjam.findUnique({
        where: { id: pinjamId },
        select: { tanggal_kembali: true, jam_kembali: true },
      });
      if (!kini) throw new PinjamError(404, 'Data peminjaman tidak ditemukan.');
      await cekBentrokPinjam(tx, id, { ...isi, ...kini }, pinjamId);
      return tx.kendaraanPinjam.update({
        where: { id: pinjamId },
        data: { ...isi, updated_by: req.user.id },
        ...PINJAM_RESPONSE,
      });
    });
    await catat(req, {
      modul: 'kendaraan',
      aksi: 'pinjam-ubah',
      ref: refKendaraan(sebelum.kendaraan),
      bandingkanDengan: { modul: 'kendaraan-pinjam', sebelum, sesudah: row },
    });
    res.json({ data: serializePinjam(row) });
  } catch (err) {
    if (err instanceof PinjamError) return res.status(err.status).json({ message: err.message });
    if (err.code === 'P2025')
      return res.status(404).json({ message: 'Data peminjaman tidak ditemukan.' });
    logger.error('PUT peminjaman kendaraan gagal', { error: err });
    res.status(500).json({ message: 'Gagal menyimpan peminjaman kendaraan.' });
  }
});

// Pengembalian: hanya bagian bawah formulir (kondisi, dikembalikan, diterima). Kondisi & tanggal/jam
// dikembalikan wajib; diterima boleh menyusul. Data peminjaman lain tidak disentuh.
const KOLOM_KEMBALI = ['kondisi', 'tanggal_kembali', 'jam_kembali', 'tanggal_terima', 'jam_terima'];
router.put('/:id/pinjam/:pinjamId/kembali', async (req, res) => {
  try {
    const id = parseId(req.params.id);
    const pinjamId = parseId(req.params.pinjamId);
    if (!id || !pinjamId) return res.status(400).json({ message: 'ID tidak valid.' });
    const b = req.body || {};
    if (!text(b.kondisi, 255, true))
      return res.status(400).json({ message: 'Kondisi kendaraan saat kembali wajib diisi (maksimal 255 karakter).' });
    if (!b.tanggal_kembali || !b.jam_kembali)
      return res.status(400).json({ message: 'Tanggal dan pukul dikembalikan wajib diisi.' });
    const sebelum = await prisma.kendaraanPinjam.findFirst({
      where: { id: pinjamId, kendaraan_id: id },
      include: { kendaraan: { select: VEHICLE_REF } },
    });
    if (!sebelum) return res.status(404).json({ message: 'Data peminjaman tidak ditemukan.' });
    if (!bolehKelola(req, sebelum))
      return res
        .status(403)
        .json({ message: 'Hanya pembuat peminjaman atau Admin/Kabag yang bisa mencatat pengembalian.' });
    const lama = serializePinjam(sebelum);
    const row = await prisma.$transaction(async (tx) => {
      await kunciKendaraan(tx, id);
      // Baca ulang bagian peminjaman terbaru (bisa saja baru diubah orang lain), lalu validasi dengan
      // aturan yang sama dengan form lengkap.
      const kini = await tx.kendaraanPinjam.findUnique({ where: { id: pinjamId } });
      if (!kini) throw new PinjamError(404, 'Data peminjaman tidak ditemukan.');
      const gabung = serializePinjam(kini);
      for (const k of KOLOM_KEMBALI) gabung[k] = b[k] ?? null;
      const { data, error } = pinjamPayload(gabung);
      if (error) throw new PinjamError(400, error);
      // Mengubah jam kembali jadi lebih lambat bisa menabrak peminjaman berikutnya.
      await cekBentrokPinjam(tx, id, data, pinjamId);
      return tx.kendaraanPinjam.update({
        where: { id: pinjamId },
        data: {
          ...Object.fromEntries(KOLOM_KEMBALI.map((k) => [k, data[k]])),
          updated_by: req.user.id,
        },
        ...PINJAM_RESPONSE,
      });
    });
    await catat(req, {
      modul: 'kendaraan',
      aksi: 'pinjam-kembali',
      ref: refKendaraan(sebelum.kendaraan),
      bandingkanDengan: { modul: 'kendaraan-pinjam', sebelum, sesudah: row },
      keterangan: `Pengembalian peminjaman ${fmtTgl(lama.tanggal_pakai)} oleh ${sebelum.nama_peminjam}`,
    });
    res.json({ data: serializePinjam(row) });
  } catch (err) {
    if (err instanceof PinjamError) return res.status(err.status).json({ message: err.message });
    if (err.code === 'P2025')
      return res.status(404).json({ message: 'Data peminjaman tidak ditemukan.' });
    logger.error('PUT pengembalian kendaraan gagal', { error: err });
    res.status(500).json({ message: 'Gagal menyimpan pengembalian kendaraan.' });
  }
});

router.delete('/:id/pinjam/:pinjamId', async (req, res) => {
  try {
    const id = parseId(req.params.id);
    const pinjamId = parseId(req.params.pinjamId);
    if (!id || !pinjamId) return res.status(400).json({ message: 'ID tidak valid.' });
    const sebelum = await prisma.kendaraanPinjam.findFirst({
      where: { id: pinjamId, kendaraan_id: id },
      include: { kendaraan: { select: VEHICLE_REF } },
    });
    if (!sebelum) return res.status(404).json({ message: 'Data peminjaman tidak ditemukan.' });
    if (!bolehKelola(req, sebelum))
      return res
        .status(403)
        .json({ message: 'Hanya pembuat peminjaman atau Admin/Kabag yang bisa menghapusnya.' });
    const { count } = await prisma.kendaraanPinjam.deleteMany({
      where: { id: pinjamId, kendaraan_id: id },
    });
    if (!count) return res.status(404).json({ message: 'Data peminjaman tidak ditemukan.' });
    await catat(req, {
      modul: 'kendaraan',
      aksi: 'pinjam-hapus',
      ref: refKendaraan(sebelum.kendaraan),
      perubahan: ringkas('kendaraan-pinjam', sebelum, 'dari'),
    });
    res.json({ message: 'Data peminjaman berhasil dihapus.' });
  } catch (err) {
    logger.error('DELETE peminjaman kendaraan gagal', { error: err });
    res.status(500).json({ message: 'Gagal menghapus data peminjaman.' });
  }
});

module.exports = router;
