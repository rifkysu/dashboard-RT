const nodemailer = require('nodemailer');
const logger = require('./logger');

// Pengirim email lewat SMTP (Gmail, email kantor, Brevo, dll -- cukup ganti .env).
// Kalau SMTP_HOST/SMTP_USER/SMTP_PASS belum diisi, isMailConfigured() = false
// dan fitur Lupa Password kembali ke alur manual (notifikasi ke admin).
let transporter = null;

function isMailConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function getTransporter() {
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT) || 465;
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 20000,
    });
  }
  return transporter;
}

const escapeHtml = (v) =>
  String(v).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

async function sendResetPasswordEmail({ to, nama, resetUrl }) {
  const from = process.env.MAIL_FROM || `"Biro Umum" <${process.env.SMTP_USER}>`;
  const text = [
    `Halo ${nama},`,
    '',
    'Kami menerima permintaan untuk mengatur ulang kata sandi akun Aplikasi Biro Umum Anda.',
    'Buka link berikut untuk membuat kata sandi baru (berlaku 1 jam, hanya bisa dipakai sekali):',
    '',
    resetUrl,
    '',
    'Kalau Anda tidak merasa meminta reset kata sandi, abaikan email ini -- kata sandi Anda tidak berubah.',
    '',
    'Biro Umum dan Rumah Tangga',
  ].join('\n');
  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:auto;color:#0f172a">
      <h2 style="margin:0 0 12px">Reset Kata Sandi</h2>
      <p>Halo <b>${escapeHtml(nama)}</b>,</p>
      <p>Kami menerima permintaan untuk mengatur ulang kata sandi akun Aplikasi Biro Umum Anda.</p>
      <p style="margin:24px 0">
        <a href="${escapeHtml(resetUrl)}" style="background:#0f172a;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Buat Kata Sandi Baru</a>
      </p>
      <p style="font-size:13px;color:#475569">Link berlaku 1 jam dan hanya bisa dipakai sekali. Kalau tombol tidak bisa diklik, salin link ini ke browser:<br><span style="word-break:break-all">${escapeHtml(resetUrl)}</span></p>
      <p style="font-size:13px;color:#475569">Kalau Anda tidak merasa meminta reset kata sandi, abaikan email ini &mdash; kata sandi Anda tidak berubah.</p>
      <p style="font-size:13px;color:#475569;margin-top:24px">Biro Umum dan Rumah Tangga</p>
    </div>`;

  await getTransporter().sendMail({
    from,
    to,
    subject: 'Reset Kata Sandi Akun Biro Umum',
    text,
    html,
  });
  logger.info('Email reset password terkirim', { to });
}

// Link verifikasi email setelah Daftar Akun: membuktikan pendaftar benar-benar memegang kotak masuk itu.
async function sendVerifyEmail({ to, nama, verifyUrl }) {
  const from = process.env.MAIL_FROM || `"Biro Umum" <${process.env.SMTP_USER}>`;
  const text = [
    `Halo ${nama},`,
    '',
    'Email ini didaftarkan untuk akun Aplikasi Biro Umum dan Rumah Tangga.',
    'Buka link berikut untuk memverifikasi email dan mengaktifkan akun Anda (berlaku 24 jam).',
    'Anda akan diminta memasukkan kata sandi yang Anda buat saat mendaftar:',
    '',
    verifyUrl,
    '',
    'Kalau Anda tidak merasa mendaftar, abaikan email ini -- akun tidak akan aktif tanpa verifikasi.',
    '',
    'Biro Umum dan Rumah Tangga',
  ].join('\n');
  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:auto;color:#0f172a">
      <h2 style="margin:0 0 12px">Verifikasi Email</h2>
      <p>Halo <b>${escapeHtml(nama)}</b>,</p>
      <p>Email ini didaftarkan untuk akun Aplikasi Biro Umum dan Rumah Tangga. Klik tombol di bawah untuk memverifikasi email dan mengaktifkan akun Anda &mdash; Anda akan diminta memasukkan kata sandi yang Anda buat saat mendaftar.</p>
      <p style="margin:24px 0">
        <a href="${escapeHtml(verifyUrl)}" style="background:#0f172a;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Verifikasi Email Saya</a>
      </p>
      <p style="font-size:13px;color:#475569">Link berlaku 24 jam. Kalau tombol tidak bisa diklik, salin link ini ke browser:<br><span style="word-break:break-all">${escapeHtml(verifyUrl)}</span></p>
      <p style="font-size:13px;color:#475569">Kalau Anda tidak merasa mendaftar, abaikan email ini &mdash; akun tidak akan aktif tanpa verifikasi.</p>
      <p style="font-size:13px;color:#475569;margin-top:24px">Biro Umum dan Rumah Tangga</p>
    </div>`;

  await getTransporter().sendMail({
    from,
    to,
    subject: 'Verifikasi Email Akun Biro Umum',
    text,
    html,
  });
  logger.info('Email verifikasi terkirim', { to });
}

// Email booking ruang rapat: tamu (kiosk) ajukan / edit / batal / pengingat, dan keputusan approval (pegawai & tamu).
// `rincian` = daftar [label, nilai] yang ditampilkan sebagai tabel; `sebelumnya` (opsional, untuk edit)
// = daftar [label, nilai] data lama supaya tamu melihat apa yang berubah.
const JENIS_BOOKING = {
  baru: {
    subjek: 'Booking Ruang Rapat Berhasil Diajukan',
    judul: 'Booking Berhasil Diajukan',
    warna: '#0f172a',
    intro: 'Booking ruang rapat Anda sudah kami terima dan sedang menunggu persetujuan pengelola ruangan. Berikut rinciannya:',
  },
  // Keputusan approval per booking (routes/approvalBooking.js), untuk pegawai maupun tamu.
  disetujui: {
    subjek: 'Booking Ruang Rapat Disetujui',
    judul: 'Booking Disetujui',
    warna: '#047857',
    intro: 'Booking ruang rapat Anda sudah disetujui pengelola ruangan. Berikut rinciannya:',
  },
  ditolak: {
    subjek: 'Booking Ruang Rapat Ditolak',
    judul: 'Booking Ditolak',
    warna: '#b91c1c',
    intro: 'Mohon maaf, booking ruang rapat Anda ditolak pengelola ruangan. Berikut rinciannya:',
  },
  edit: {
    subjek: 'Booking Ruang Rapat Berhasil Diubah',
    judul: 'Booking Berhasil Diubah',
    warna: '#0f172a',
    intro: 'Perubahan booking ruang rapat Anda sudah tersimpan. Berikut data terbarunya:',
  },
  batal: {
    subjek: 'Booking Ruang Rapat Dibatalkan',
    judul: 'Booking Dibatalkan',
    warna: '#b91c1c',
    intro: 'Booking ruang rapat berikut sudah dibatalkan:',
  },
  'batal-biro': {
    subjek: 'Booking Ruang Rapat Anda Dibatalkan oleh Biro Umum',
    judul: 'Booking Dibatalkan oleh Biro Umum',
    warna: '#b91c1c',
    intro: 'Mohon maaf, booking ruang rapat Anda dibatalkan oleh Biro Umum:',
  },
  'ingat-h1': {
    subjek: 'Pengingat: Booking Ruang Rapat Besok',
    judul: 'Pengingat Booking Besok',
    warna: '#0f172a',
    intro: 'Pengingat: Anda memiliki booking ruang rapat besok.',
  },
  'ingat-jam': {
    subjek: 'Pengingat: Booking Ruang Rapat Segera Dimulai',
    judul: 'Booking Segera Dimulai',
    warna: '#0f172a',
    intro: 'Pengingat: booking ruang rapat Anda akan segera dimulai.',
  },
};

async function sendBookingEmail({ to, nama, jenis, rincian, sebelumnya, catatan }) {
  const j = JENIS_BOOKING[jenis];
  if (!j) throw new Error(`Jenis email booking tidak dikenal: ${jenis}`);
  const from = process.env.MAIL_FROM || `"Biro Umum" <${process.env.SMTP_USER}>`;
  const text = [
    `Halo ${nama},`,
    '',
    j.intro,
    '',
    ...rincian.map(([k, v]) => `${k}: ${v}`),
    ...(sebelumnya?.length
      ? ['', 'Data sebelumnya:', ...sebelumnya.map(([k, v]) => `${k}: ${v}`)]
      : []),
    ...(catatan ? ['', catatan] : []),
    '',
    'Email ini dikirim otomatis, mohon tidak membalas.',
    'Biro Umum dan Rumah Tangga',
  ].join('\n');
  const tabel = (baris) =>
    `<table style="border-collapse:collapse;width:100%;font-size:14px">${baris
      .map(
        ([k, v]) =>
          `<tr><td style="padding:6px 12px 6px 0;color:#475569;vertical-align:top;white-space:nowrap">${escapeHtml(k)}</td><td style="padding:6px 0;font-weight:bold">${escapeHtml(v)}</td></tr>`,
      )
      .join('')}</table>`;
  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:auto;color:#0f172a">
      <h2 style="margin:0 0 12px;color:${j.warna}">${escapeHtml(j.judul)}</h2>
      <p>Halo <b>${escapeHtml(nama)}</b>,</p>
      <p>${escapeHtml(j.intro)}</p>
      ${tabel(rincian)}
      ${sebelumnya?.length ? `<p style="margin:16px 0 4px;font-size:13px;color:#475569">Data sebelumnya:</p>${tabel(sebelumnya)}` : ''}
      ${catatan ? `<p style="font-size:13px;color:#475569">${escapeHtml(catatan)}</p>` : ''}
      <p style="font-size:12px;color:#94a3b8;margin-top:24px">Email ini dikirim otomatis, mohon tidak membalas.<br>Biro Umum dan Rumah Tangga</p>
    </div>`;

  await getTransporter().sendMail({ from, to, subject: j.subjek, text, html });
  logger.info('Email booking tamu terkirim', { to, jenis });
}

module.exports = {
  isMailConfigured,
  sendResetPasswordEmail,
  sendVerifyEmail,
  sendBookingEmail,
};
