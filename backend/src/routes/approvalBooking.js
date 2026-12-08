const express = require('express');
const prisma = require('../prisma');
const logger = require('../logger');
const live = require('../live');
const { catat } = require('../audit');
const { requireAuth } = require('../middleware/auth');
const { emailBooking, rincianBooking } = require('../bookingMail');
const { isMailConfigured } = require('../mailer');
const { nowLocal } = require('../clock');
const { booking: B } = require('./ruangRapat');
const {
  AKSI_APPROVAL,
  bolehApprove,
  ruanganKelola,
  pemberiApproval,
  catatApproval,
  pemohonDari,
  pemohonInclude,
} = require('../approvalBooking');

// =====================================================================
// Approval per booking ruang rapat (lihat src/approvalBooking.js), menu "Approval Booking".
// - GET  /jumlah             badge sidebar: { menunggu (perlu diputus akun ini), baru (keputusan baru utk booking saya) }
// - GET  /kelola?status=     antrean & keputusan ruangan yang dikelola (Pengelola biro / Admin/Kabag)
// - PUT  /:id/keputusan      setujui / tolak satu pengajuan (seluruh tanggal yang masih menunggu, satu booking_group)
// - GET  /saya               status booking milik akun ini (+ alasan penolakan)
// - PUT  /saya/dilihat       tandai keputusan sudah dibaca (badge hilang)
// - GET  /riwayat?lingkup=   riwayat approval (saya | kelola), filter booking_group / aksi
// =====================================================================

const router = express.Router();
router.use(requireAuth);

const DAY = B.DAY;
const fmtDate = (d) => d.toISOString().slice(0, 10);
const jamOf = (d) => d.toISOString().slice(11, 16);
const hariIni = () => new Date(`${nowLocal().date}T00:00:00Z`);
const TAMPIL_HARI = 120; // keputusan yang ditampilkan di tabel persetujuan: 120 hari terakhir
const MAX_ALASAN = 500;

const includeBaris = {
  ...pemohonInclude,
  createdBy: { select: { nama_lengkap: true, email: true, no_hp: true, unit_kerja: true } },
  approvalOleh: { select: { nama_lengkap: true } },
};

async function petaBiro() {
  const rows = await prisma.ruangProfil.findMany({ select: { room: true, satuan_kerja: true } });
  return new Map(rows.map((r) => [r.room, r.satuan_kerja?.trim() || '']));
}

// Baris booking -> satu item per pengajuan (booking_group; data lama tanpa grup = per baris).
function kelompokkan(rows, biro) {
  const map = new Map();
  for (const r of rows) {
    const key = r.booking_group || `id:${r.id}`;
    let g = map.get(key);
    if (!g) {
      const p = pemohonDari(r);
      g = {
        key,
        id: r.id,
        booking_group: r.booking_group,
        agenda: r.agenda,
        room: r.room,
        satuan_kerja: biro.get(r.room) || '',
        pic: r.pic,
        pic_phone: r.pic_phone,
        nomor_surat: r.nomor_surat,
        pemohon_id: r.created_by,
        pemohon_nama: p.nama,
        pemohon_email: p.email,
        pemohon_hp: r.createdBy?.no_hp || null,
        pemohon_unit: r.createdBy?.unit_kerja || null,
        tamu: !!r.guest,
        created_at: r.created_at,
        slots: [],
        status: null,
        approval_oleh_name: null,
        approval_at: null,
        approval_catatan: null,
        baru: false,
        _aktifMenunggu: null,
      };
      map.set(key, g);
    }
    if (r.created_at < g.created_at) g.created_at = r.created_at;
    g.slots.push({
      id: r.id,
      date: fmtDate(r.booking_date),
      end_date: fmtDate(r.end_date),
      start: jamOf(r.start_time),
      end: jamOf(r.end_time),
      status: r.status_approval,
      cancelled: !!r.cancelled_at,
    });
    if (r.status_approval === 'menunggu' && !r.cancelled_at && g._aktifMenunggu == null)
      g._aktifMenunggu = r.id;
    if (r.approval_at && (!g.approval_at || r.approval_at > g.approval_at)) {
      g.approval_at = r.approval_at;
      g.approval_oleh_name = r.approvalOleh?.nama_lengkap || null;
      g.approval_catatan = r.approval_catatan;
    }
    if (r.approval_at && !r.approval_dilihat_at) g.baru = true;
  }
  return [...map.values()].map(({ _aktifMenunggu, ...g }) => {
    g.slots.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const aktif = g.slots.filter((s) => !s.cancelled);
    g.status = aktif.some((s) => s.status === 'menunggu')
      ? 'menunggu'
      : g.slots.some((s) => s.status === 'ditolak')
        ? 'ditolak'
        : !aktif.length
          ? 'batal'
          : 'disetujui';
    // Baris yang dipakai tombol keputusan: tanggal aktif yang masih menunggu, atau tanggal aktif pertama.
    g.id = _aktifMenunggu ?? aktif[0]?.id ?? g.id;
    g.tanggal_awal = (aktif[0] || g.slots[0])?.date;
    g.tanggal_akhir = (aktif.at(-1) || g.slots.at(-1))?.end_date;
    g.jumlah_hari = aktif.reduce(
      (n, s) => n + (Date.parse(s.end_date) - Date.parse(s.date)) / DAY + 1,
      0,
    );
    return g;
  });
}

// Pengajuan menunggu yang bersaing di slot yang sama (ruangan sama, tanggal & jam beririsan, pengajuan lain).
// Menyetujui salah satunya otomatis menolak yang lain -> ditampilkan di tabel Persetujuan & Booking Saya.
// g.bentrok = jumlah pengajuan lain; g.bentrok_daftar = maks. 5 contoh { agenda, pemohon, tanggal, jam }.
async function tandaiBentrok(groups) {
  const tunggu = groups.filter((g) => g.status === 'menunggu');
  for (const g of groups) {
    g.bentrok = 0;
    g.bentrok_daftar = [];
  }
  if (!tunggu.length) return;
  const rooms = [...new Set(tunggu.map((g) => g.room))];
  const lawan = await prisma.ruangRapat.findMany({
    where: {
      room: { in: rooms },
      status_approval: 'menunggu',
      cancelled_at: null,
      end_date: { gte: hariIni() },
    },
    select: {
      id: true,
      room: true,
      booking_group: true,
      agenda: true,
      booking_date: true,
      end_date: true,
      start_time: true,
      end_time: true,
      ...pemohonInclude,
    },
    take: 5000,
  });
  const perRuang = new Map();
  for (const r of lawan) perRuang.set(r.room, [...(perRuang.get(r.room) || []), r]);
  for (const g of tunggu) {
    const milik = new Set(g.slots.filter((s) => !s.cancelled && s.status === 'menunggu').map((s) => s.id));
    const punyaku = lawan.filter((r) => milik.has(r.id));
    const kunci = new Map();
    for (const r of perRuang.get(g.room) || []) {
      const k = r.booking_group || `id:${r.id}`;
      if (milik.has(r.id) || k === g.key || kunci.has(k)) continue;
      const kena = punyaku.some(
        (m) =>
          m.room === r.room &&
          +r.booking_date <= +m.end_date &&
          +r.end_date >= +m.booking_date &&
          +r.start_time < +m.end_time &&
          +r.end_time > +m.start_time,
      );
      if (kena)
        kunci.set(k, {
          agenda: r.agenda,
          pemohon: pemohonDari(r).nama,
          tanggal: fmtDate(r.booking_date),
          jam: `${jamOf(r.start_time)}–${jamOf(r.end_time)}`,
        });
    }
    g.bentrok = kunci.size;
    g.bentrok_daftar = [...kunci.values()].slice(0, 5);
  }
}

// Batas ruangan untuk akun pemberi approval; null = semua ruangan. Mengirim 403 & mengembalikan false bila bukan.
async function whereRuang(req, res) {
  if (!pemberiApproval(req.user)) {
    res.status(403).json({ message: 'Menu ini khusus Pengelola Ruang Rapat dan Admin/Kabag.' });
    return false;
  }
  const rooms = await ruanganKelola(prisma, req.user);
  return rooms === null ? {} : { room: { in: rooms } };
}

router.get('/jumlah', async (req, res) => {
  try {
    const today = hariIni();
    const kunci = (rows) => new Set(rows.map((r) => r.booking_group || `id:${r.id}`)).size;
    let menunggu = 0;
    if (pemberiApproval(req.user)) {
      const rooms = await ruanganKelola(prisma, req.user);
      const rows = await prisma.ruangRapat.findMany({
        where: {
          ...(rooms === null ? {} : { room: { in: rooms } }),
          status_approval: 'menunggu',
          cancelled_at: null,
          end_date: { gte: today },
        },
        select: { id: true, booking_group: true },
        take: 5000,
      });
      menunggu = kunci(rows);
    }
    const baruRows = await prisma.ruangRapat.findMany({
      where: { created_by: req.user.id, approval_at: { not: null }, approval_dilihat_at: null },
      select: { id: true, booking_group: true },
      take: 2000,
    });
    res.json({ data: { menunggu, baru: kunci(baruRows), pemberi: pemberiApproval(req.user) } });
  } catch (err) {
    logger.error('GET jumlah approval booking gagal', { error: err });
    res.status(500).json({ message: 'Gagal memuat jumlah approval.' });
  }
});

const STATUS_FILTER = ['menunggu', 'disetujui', 'ditolak', 'semua'];
router.get('/kelola', async (req, res) => {
  try {
    const status = req.query.status ?? 'menunggu';
    if (!STATUS_FILTER.includes(status))
      return res.status(400).json({ message: 'Filter status tidak valid.' });
    const batas = await whereRuang(req, res);
    if (!batas) return;
    const sejak = new Date(Date.now() - TAMPIL_HARI * DAY);
    const kondisi = {
      menunggu: { status_approval: 'menunggu', cancelled_at: null, end_date: { gte: hariIni() } },
      disetujui: { status_approval: 'disetujui', approval_at: { gte: sejak } },
      ditolak: { status_approval: 'ditolak', approval_at: { gte: sejak } },
    };
    const rows = await prisma.ruangRapat.findMany({
      where: {
        ...batas,
        ...(status === 'semua' ? { OR: Object.values(kondisi) } : kondisi[status]),
      },
      omit: { surat_file_data: true },
      include: includeBaris,
      orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
      take: 3000,
    });
    const data = kelompokkan(rows, await petaBiro());
    await tandaiBentrok(data);
    // Menunggu: yang paling dekat tanggalnya di atas; lainnya: keputusan terbaru di atas.
    data.sort((a, b) =>
      status === 'menunggu'
        ? a.tanggal_awal.localeCompare(b.tanggal_awal) || +a.created_at - +b.created_at
        : +(b.approval_at || b.created_at) - +(a.approval_at || a.created_at),
    );
    res.json({ data });
  } catch (err) {
    logger.error('GET antrean approval booking gagal', { error: err });
    res.status(500).json({ message: 'Gagal memuat antrean approval.' });
  }
});

router.put('/:id/keputusan', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ message: 'ID booking tidak valid.' });
    const { status } = req.body || {};
    if (!['disetujui', 'ditolak'].includes(status))
      return res.status(400).json({ message: 'Keputusan harus disetujui atau ditolak.' });
    const catatan = typeof req.body.catatan === 'string' ? req.body.catatan.trim() : '';
    if (req.body.catatan != null && typeof req.body.catatan !== 'string')
      return res.status(400).json({ message: 'Catatan tidak valid.' });
    if (catatan.length > MAX_ALASAN)
      return res.status(400).json({ message: `Catatan maksimal ${MAX_ALASAN} karakter.` });
    if (status === 'ditolak' && !catatan)
      return res.status(400).json({ message: 'Alasan penolakan wajib diisi supaya pemohon tahu.' });
    if (!pemberiApproval(req.user))
      return res.status(403).json({ message: 'Hanya Pengelola Ruang Rapat dan Admin/Kabag yang bisa memutus.' });

    const target = await prisma.ruangRapat.findUnique({
      where: { id },
      select: { id: true, booking_group: true },
    });
    if (!target) return res.status(404).json({ message: 'Booking tidak ditemukan.' });
    const grupWhere = {
      ...(target.booking_group ? { booking_group: target.booking_group } : { id }),
      status_approval: 'menunggu',
      cancelled_at: null,
    };
    const biro = await petaBiro();
    const pre = await prisma.ruangRapat.findMany({ where: grupWhere, select: { id: true, room: true } });
    if (!pre.length)
      return res
        .status(409)
        .json({ message: 'Booking ini sudah diputus, dibatalkan, atau tidak menunggu persetujuan.' });
    const rooms = [...new Set(pre.map((r) => r.room))].sort();
    const bukan = rooms.find((r) => !bolehApprove(req.user, biro.get(r) || ''));
    if (bukan)
      return res.status(403).json({
        message: `Ruangan ${bukan} milik ${biro.get(bukan) || 'Biro Umum'}; hanya pengelola ruang rapat biro tersebut atau Admin/Kabag yang bisa memutus.`,
      });

    const sekarang = new Date();
    let tertolak = [];
    const rows = await prisma.$transaction(
      async (tx) => {
        for (const r of rooms) await B.lockRoom(tx, r);
        const cur = await tx.ruangRapat.findMany({
          where: grupWhere,
          include: includeBaris,
          orderBy: { booking_date: 'asc' },
        });
        if (cur.length !== pre.length || !cur.every((c) => pre.some((p) => p.id === c.id)))
          throw new B.HttpError(409, 'Booking baru saja berubah. Muat ulang lalu coba lagi.');
        // Slot sudah dipegang booking lain yang disetujui -> tidak bisa disetujui (pengajuan ini sebaiknya ditolak).
        if (status === 'disetujui')
          for (const r of cur) {
            const c = await tx.ruangRapat.findFirst({
              where: {
                ...B.conflictWhere(r.room, r.booking_date, r.end_date, r.start_time, r.end_time),
                id: { notIn: cur.map((x) => x.id) },
              },
              orderBy: [{ booking_date: 'asc' }, { start_time: 'asc' }],
            });
            if (c)
              throw new B.HttpError(
                409,
                `Tidak bisa disetujui: ${B.conflictMessage(c)} Tolak pengajuan ini atau minta pemohon memilih jadwal lain.`,
              );
          }
        await tx.ruangRapat.updateMany({
          where: { id: { in: cur.map((r) => r.id) } },
          data: {
            status_approval: status,
            approval_oleh: req.user.id,
            approval_at: sekarang,
            approval_catatan: catatan || null,
            approval_dilihat_at: null,
            updated_by: req.user.id,
            // Ditolak = dibatalkan juga, supaya slot kembali kosong & booking hilang dari jadwal.
            ...(status === 'ditolak'
              ? { cancelled_at: sekarang, cancelled_by: req.user.id, cancel_reason: `Ditolak: ${catatan}`.slice(0, 500) }
              : {}),
          },
        });
        await catatApproval(tx, {
          aksi: status,
          rows: cur,
          satker: biro.get(cur[0].room) || '',
          catatan: catatan || null,
          pemohon: pemohonDari(cur[0]),
          oleh: { id: req.user.id, nama: req.user.nama_lengkap },
        });
        // Disetujui -> pengajuan lain yang masih menunggu di slot yang sama otomatis ditolak (jadwal bentrok).
        if (status === 'disetujui') tertolak = await B.tolakBentrok(tx, cur, req.user);
        return cur;
      },
      { timeout: 20000 },
    );
    B.kabariTolakBentrok(req, tertolak);

    const r0 = rows[0];
    await catat(req, {
      modul: 'ruang-rapat',
      aksi: status === 'disetujui' ? 'approval-disetujui' : 'approval-ditolak',
      ref: { id: r0.id, kode: r0.room, label: r0.agenda, grup: r0.booking_group },
      keterangan: `${status === 'disetujui' ? 'Menyetujui' : 'Menolak'} booking ${pemohonDari(r0).nama || ''} (${rows.length} rentang tanggal).${catatan ? ` ${status === 'ditolak' ? 'Alasan' : 'Catatan'}: ${catatan}.` : ''}`,
    });
    B.broadcastChange();
    live.broadcast('ruang-rapat');

    // Umpan balik ke pemohon lewat email (di latar belakang; gagal kirim cukup dicatat di log).
    const p = pemohonDari(r0);
    const penerima = p.email ? { id: r0.guest?.id ?? r0.created_by, email: p.email, nama: r0.guest?.nama || p.nama } : null;
    const emailed = !!penerima && isMailConfigured();
    if (penerima)
      emailBooking(penerima, status, {
        rincian: rincianBooking(rows, [
          [status === 'disetujui' ? 'Disetujui oleh' : 'Ditolak oleh', req.user.nama_lengkap],
          ...(catatan ? [[status === 'disetujui' ? 'Catatan' : 'Alasan', catatan]] : []),
        ]),
        catatan:
          status === 'disetujui'
            ? 'Booking Anda sudah resmi. Sampai jumpa di ruang rapat.'
            : 'Slot ruangan sudah dilepas. Silakan ajukan booking lain atau hubungi PIC ruangan bila ada pertanyaan.',
      });
    const out = kelompokkan(
      await prisma.ruangRapat.findMany({
        where: { id: { in: rows.map((r) => r.id) } },
        omit: { surat_file_data: true },
        include: includeBaris,
      }),
      biro,
    )[0];
    res.json({ data: out, emailed, ditolak_otomatis: tertolak.length });
  } catch (err) {
    if (err instanceof B.HttpError) return res.status(err.status).json({ message: err.message });
    logger.error('PUT keputusan approval booking gagal', { error: err });
    res.status(500).json({ message: 'Gagal menyimpan keputusan.' });
  }
});

// Booking milik akun ini: 30 hari terakhir ke depan, plus keputusan yang belum dibaca.
router.get('/saya', async (req, res) => {
  try {
    const rows = await prisma.ruangRapat.findMany({
      where: {
        created_by: req.user.id,
        OR: [
          { end_date: { gte: new Date(+hariIni() - 30 * DAY) } },
          { approval_at: { not: null }, approval_dilihat_at: null },
        ],
      },
      omit: { surat_file_data: true },
      include: includeBaris,
      orderBy: [{ booking_date: 'asc' }, { id: 'asc' }],
      take: 1500,
    });
    const data = kelompokkan(rows, await petaBiro());
    await tandaiBentrok(data);
    // Yang menunggu & keputusan baru di atas, lalu tanggal terdekat.
    const bobot = (g) => (g.baru ? 0 : g.status === 'menunggu' ? 1 : 2);
    data.sort((a, b) => bobot(a) - bobot(b) || b.tanggal_awal.localeCompare(a.tanggal_awal));
    res.json({ data: data.slice(0, 300) });
  } catch (err) {
    logger.error('GET booking saya (approval) gagal', { error: err });
    res.status(500).json({ message: 'Gagal memuat booking Anda.' });
  }
});

router.put('/saya/dilihat', async (req, res) => {
  try {
    const { count } = await prisma.ruangRapat.updateMany({
      where: { created_by: req.user.id, approval_at: { not: null }, approval_dilihat_at: null },
      data: { approval_dilihat_at: new Date() },
    });
    res.json({ data: { count } });
  } catch (err) {
    logger.error('PUT dilihat approval booking gagal', { error: err });
    res.status(500).json({ message: 'Gagal menandai keputusan sudah dibaca.' });
  }
});

// ?lingkup=saya (default) | kelola; filter opsional: booking_group / booking_id (garis waktu satu pengajuan), aksi.
router.get('/riwayat', async (req, res) => {
  try {
    const q = req.query;
    const where = {};
    if (q.lingkup === 'kelola') {
      if (!pemberiApproval(req.user))
        return res.status(403).json({ message: 'Menu ini khusus Pengelola Ruang Rapat dan Admin/Kabag.' });
      const rooms = await ruanganKelola(prisma, req.user);
      // Pengelola: riwayat biro-nya (biro dicatat saat kejadian) atau ruangan yang sekarang dikelolanya.
      if (rooms !== null)
        where.OR = [
          { satuan_kerja: { equals: req.user.ruang_satker.trim(), mode: 'insensitive' } },
          { room: { in: rooms } },
        ];
    } else if (q.lingkup === undefined || q.lingkup === 'saya') {
      where.pemohon_id = req.user.id;
    } else return res.status(400).json({ message: 'Lingkup riwayat tidak valid.' });
    if (q.booking_group !== undefined) {
      if (typeof q.booking_group !== 'string' || !/^[0-9a-f-]{8,36}$/i.test(q.booking_group))
        return res.status(400).json({ message: 'Filter pengajuan tidak valid.' });
      where.booking_group = q.booking_group;
    }
    if (q.booking_id !== undefined) {
      if (!/^\d{1,10}$/.test(String(q.booking_id)))
        return res.status(400).json({ message: 'Filter booking tidak valid.' });
      where.booking_id = Number(q.booking_id);
    }
    if (q.aksi !== undefined) {
      const list = String(q.aksi).split(',');
      if (!list.every((a) => AKSI_APPROVAL.includes(a)))
        return res.status(400).json({ message: 'Filter aksi tidak valid.' });
      where.aksi = { in: list };
    }
    const rows = await prisma.ruangRapatApproval.findMany({
      where,
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: 3000,
    });
    res.json({ data: rows });
  } catch (err) {
    logger.error('GET riwayat approval booking gagal', { error: err });
    res.status(500).json({ message: 'Gagal memuat riwayat approval.' });
  }
});

module.exports = router;
