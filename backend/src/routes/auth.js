const express = require('express');
const bcrypt = require('bcryptjs');
const passwordHasher = require('../password'); // hash/cek sandi di worker thread (lihat src/password.js)
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const prisma = require('../prisma');
const {
  requireAuth,
  forgetUser,
  ACCOUNT_BANNED,
  ACCOUNT_BANNED_MESSAGE,
} = require('../middleware/auth');
const {
  createRateLimiter,
  normalizeEmail,
  isSafeText,
  ALLOWED_EMAIL_DOMAIN,
  isAllowedEmailDomain,
} = require('../middleware/security');
const { signToken, hashResetToken, createResetToken, createVerifyToken } = require('../token');
const { isMailConfigured, sendResetPasswordEmail, sendVerifyEmail } = require('../mailer');
const logger = require('../logger');
const { catat, aktorAkun } = require('../audit');
const { nowLocal } = require('../clock');

const router = express.Router();

// Role yang BOLEH dipilih sendiri saat mendaftar.
// "pic" SENGAJA tidak dimasukkan di sini -> tidak muncul & tidak bisa
// dipilih dari form Daftar Akun Baru. Role "pic" hanya bisa diberikan
// oleh admin/kabag langsung lewat pgAdmin4 (lihat README.md).
const SELF_REGISTER_ROLES = ['karyawan'];

// Aturan validasi Daftar Akun -- sama dengan frontend/src/utils/validation.js.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_RE = /^[\p{L}][\p{L} .,'-]*$/u;
const HP_RE = /^(\+?62|0)8\d{7,12}$/;
const UNIT_KERJA = ['rt', 'perlengkapan', 'kendaraan', 'protokol', 'lainnya'];
// Kolom users.email VARCHAR(150) -- lebih panjang dari ini ditolak di validasi, bukan crash 500 di database.
const EMAIL_MAX = 150;
// Cari akun tanpa membedakan huruf besar/kecil: akun yang dibuat/diubah lewat pgAdmin bisa saja tersimpan dengan huruf besar.
const emailWhere = (email) => ({ email: { equals: email, mode: 'insensitive' } });
// Syarat sandi baru (daftar & reset): diawali huruf besar, ada angka, minimal 10 karakter.
// Sama dengan PASSWORD_RULES di frontend/src/utils/validation.js. Login tidak memakai aturan ini (sandi lama tetap sah).
function passwordIssue(pw) {
  if (typeof pw !== 'string' || !pw) return 'Kata sandi wajib diisi.';
  if (pw.length > 128) return 'Kata sandi maksimal 128 karakter.';
  if (!/^[A-Z]/.test(pw)) return 'Kata sandi harus diawali huruf besar (A-Z).';
  if (!/\d/.test(pw)) return 'Kata sandi harus berisi minimal 1 angka.';
  if (pw.length < 10) return 'Kata sandi minimal 10 karakter.';
  return null;
}

// Proteksi spam-klik login: kena timeout tepat 1 menit, tidak berlapis
// dengan limiter lain supaya lama kuncinya selalu konsisten & bisa ditebak.
// Dihitung per IP + email: banyak pegawai satu kantor (IP sama) tetap bisa login bersamaan,
// sedangkan tebak-tebak kata sandi untuk satu akun tetap dikunci setelah 5x per menit.
const loginLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 5,
  message: 'Terlalu banyak percobaan login. Silakan tunggu 1 menit sebelum mencoba lagi.',
  keyFn: (req) => String(normalizeEmail(req.body?.email) || '').slice(0, 254),
});
// Batas per AKUN tanpa melihat IP: penebak yang menyebar percobaan lewat banyak IP (botnet/proxy)
// tetap dibatasi 20x per 15 menit per email. Longgar secukupnya agar pemilik akun yang lupa sandi
// tidak mudah terkunci oleh orang iseng; atur lewat LOGIN_ACCOUNT_MAX_PER_15MIN di .env.
const loginAccountLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.LOGIN_ACCOUNT_MAX_PER_15MIN) || 20,
  message: 'Terlalu banyak percobaan login untuk akun ini. Silakan tunggu beberapa menit.',
  keyFn: (req) => String(normalizeEmail(req.body?.email) || '').slice(0, 254),
  ignoreIp: true,
});
// Batas longgar per IP untuk menahan percobaan banyak email sekaligus dari satu sumber.
// Satu kantor (NAT) = satu IP: batas lama 30/menit membuat pegawai ke-31 yang login di jam masuk
// kantor tertahan 1 menit. 120/menit masih jauh di bawah kemampuan cek sandi server (~3 login/detik
// per core, bcryptjs cost 12 ~300 ms), jadi tetap menahan banjir percobaan login. Atur lewat .env.
const loginIpLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: Number(process.env.LOGIN_IP_MAX_PER_MIN) || 120,
  message: 'Terlalu banyak percobaan login dari jaringan ini. Silakan tunggu 1 menit.',
});

// Longgar karena satu kantor biasanya berbagi satu IP (banyak pegawai mendaftar di hari yang sama).
const registerLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 50,
  message: 'Terlalu banyak percobaan pendaftaran dari alamat ini.',
});

const forgotPasswordLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: 'Terlalu banyak permintaan reset password. Silakan coba lagi nanti.',
});

const resetPasswordLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 20,
  message: 'Terlalu banyak percobaan reset password. Silakan coba lagi nanti.',
});

// Kirim ulang link verifikasi: per email, supaya kotak masuk orang tidak dibanjiri.
const resendVerifyLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: 'Terlalu banyak permintaan kirim ulang link verifikasi. Silakan coba lagi nanti.',
  keyFn: (req) => String(normalizeEmail(req.body?.email) || '').slice(0, 254),
});
const verifyEmailLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 30,
  message: 'Terlalu banyak percobaan verifikasi email. Silakan coba lagi nanti.',
});

// Verifikasi email Daftar Akun: akun baru (email_verified_at null) belum bisa login sampai pemilik email
// mengklik link yang dikirim ke kotak masuknya. Dengan begitu orang lain tidak bisa membuat akun memakai
// alamat @kemnaker.go.id milik orang lain. SMTP belum diisi / gagal kirim -> Admin/Kabag memverifikasi
// manual di menu Akun & Akses (POST /api/users/:id/verify-email).
const EMAIL_UNVERIFIED = 'EMAIL_UNVERIFIED';
// Buat token baru, simpan hash-nya, lalu kirim link. -> true bila email terkirim.
async function kirimLinkVerifikasi(user) {
  const { rawToken, hash, expires } = createVerifyToken();
  await prisma.user.update({
    where: { id: user.id },
    data: { verify_token: hash, verify_token_expires: expires },
  });
  if (!isMailConfigured()) return false;
  try {
    // Token di #fragment: tidak ikut terkirim ke server, jadi tidak tercatat di log Nginx/proxy.
    await sendVerifyEmail({
      to: user.email,
      nama: user.nama_lengkap,
      verifyUrl: `${process.env.FRONTEND_URL}/verifikasi-email#token=${rawToken}`,
    });
    return true;
  } catch (err) {
    logger.error('Kirim email verifikasi gagal', { error: err, user_id: user.id });
    return false;
  }
}

// Hash pembanding untuk email yang tidak terdaftar: bcrypt tetap dijalankan supaya lama
// respons login sama, sehingga orang tidak bisa menebak email mana yang terdaftar dari waktunya.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 12);

function sanitizeUser(user) {
  const {
    password_hash,
    reset_token,
    reset_token_expires,
    reset_requested_at,
    verify_token,
    verify_token_expires,
    ...rest
  } = user;
  return rest;
}

// ---------------------------------------------------------
// POST /api/auth/register
// ---------------------------------------------------------
router.post('/register', registerLimiter, async (req, res) => {
  try {
    // Admin/Kabag bisa menutup Daftar Akun dari Settings (baris maintenance_mode 'daftar-tutup').
    const tutup = await prisma.maintenanceMode.findUnique({
      where: { menu_key: 'daftar-tutup' },
      select: { is_active: true },
    });
    if (tutup?.is_active)
      return res.status(403).json({
        code: 'DAFTAR_TUTUP',
        message: 'Pendaftaran akun sedang ditutup. Hubungi admin Biro Umum untuk dibuatkan akses.',
      });
    const {
      nama_lengkap: rawNama,
      email: rawEmail,
      password,
      no_hp: rawHp,
      unit_kerja,
      role,
    } = req.body;
    const email = normalizeEmail(rawEmail);
    const nama_lengkap = typeof rawNama === 'string' ? rawNama.trim() : rawNama;
    const no_hp = typeof rawHp === 'string' ? rawHp.replace(/[\s-]/g, '') : rawHp;

    if (!isSafeText(nama_lengkap, 150) || nama_lengkap.length < 3 || !NAME_RE.test(nama_lengkap)) {
      return res.status(400).json({
        message:
          'Nama lengkap minimal 3 karakter dan hanya boleh berisi huruf, spasi, titik, koma, apostrof, dan tanda hubung.',
      });
    }
    if (!isSafeText(email, 254) || !EMAIL_RE.test(email)) {
      return res.status(400).json({ message: 'Format email tidak valid.' });
    }
    if (email.length > EMAIL_MAX) {
      return res.status(400).json({ message: `Email maksimal ${EMAIL_MAX} karakter.` });
    }
    if (!isAllowedEmailDomain(email)) {
      return res
        .status(400)
        .json({ message: `Pendaftaran hanya untuk email kedinasan @${ALLOWED_EMAIL_DOMAIN}.` });
    }
    if (typeof no_hp !== 'string' || !HP_RE.test(no_hp)) {
      return res
        .status(400)
        .json({ message: 'Nomor HP tidak valid (contoh: 081234567890 atau +6281234567890).' });
    }
    if (!UNIT_KERJA.includes(unit_kerja)) {
      return res.status(400).json({ message: 'Unit kerja / bagian wajib dipilih.' });
    }
    const pwIssue = passwordIssue(password);
    if (pwIssue) return res.status(400).json({ message: pwIssue });

    // Pertahanan berlapis di server: walaupun request dipaksa mengirim
    // role "pic" langsung ke API, tetap ditolak di sini.
    if (!SELF_REGISTER_ROLES.includes(role)) {
      return res.status(403).json({
        message:
          'Role tersebut tidak dapat dipilih saat pendaftaran mandiri. Role "PIC" hanya bisa diberikan oleh admin melalui database.',
      });
    }

    const existing = await prisma.user.findFirst({
      where: emailWhere(email),
      select: { id: true, email_verified_at: true, is_active: true, role: true },
    });
    // Email sudah dipakai akun yang belum diverifikasi (mis. didaftarkan orang lain): pemilik asli tetap bisa
    // mendaftar -- data & kata sandi akun tertunda itu diganti, dan link verifikasi baru dikirim ke kotak masuk
    // pemilik email. Pendaftar palsu tidak pernah bisa memakainya karena tidak menerima link-nya.
    // Akun yang sudah diverifikasi, di-ban, atau sudah diberi role lain oleh admin tidak disentuh.
    const timpa =
      existing && !existing.email_verified_at && existing.is_active && existing.role === 'karyawan';
    if (existing && !timpa) {
      return res.status(409).json({ message: 'Email sudah terdaftar. Silakan login.' });
    }

    const password_hash = await passwordHasher.hash(password, 12);
    const data = { nama_lengkap, password_hash, no_hp, unit_kerja, role, email_verified_at: null };
    const user = timpa
      ? await prisma.user.update({
          where: { id: existing.id },
          data: { ...data, token_version: { increment: 1 } },
        })
      : await prisma.user.create({ data: { ...data, email } });

    // Sengaja TIDAK mengembalikan token: akun baru bisa login setelah email diverifikasi.
    const terkirim = await kirimLinkVerifikasi(user);
    await catat(req, {
      modul: 'akun',
      aksi: timpa ? 'daftar-ulang' : 'daftar',
      ref: { id: user.id, kode: user.email, label: user.nama_lengkap },
      aktor: aktorAkun(user),
      keterangan: `${timpa ? 'Mendaftar ulang email yang belum diverifikasi (data akun tertunda diganti). ' : ''}${terkirim ? 'Link verifikasi dikirim ke email.' : 'Email verifikasi belum terkirim; menunggu verifikasi admin.'}`,
    });
    res.status(201).json({
      verify: terkirim ? 'email' : 'admin',
      email: user.email,
      message: terkirim
        ? `Akun dibuat. Kami mengirim link verifikasi ke ${user.email} -- buka email itu dan klik link-nya (berlaku 24 jam) untuk mengaktifkan akun.`
        : 'Akun dibuat, tetapi email verifikasi belum dapat dikirim. Hubungi admin Biro Umum untuk memverifikasi akun Anda.',
    });
  } catch (err) {
    // Dua pendaftaran bersamaan dengan email sama (mis. klik Daftar dua kali) -> ditahan UNIQUE.
    if (err.code === 'P2002')
      return res.status(409).json({ message: 'Email sudah terdaftar. Silakan login.' });
    console.error(err);
    res.status(500).json({ message: 'Terjadi kesalahan server saat mendaftar.' });
  }
});

// ---------------------------------------------------------
// POST /api/auth/login
// ---------------------------------------------------------
router.post('/login', loginIpLimiter, loginLimiter, loginAccountLimiter, async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    const { password } = req.body;
    // "Ingat saya": hanya boolean true yang dihitung (string/angka/objek = tidak diingat).
    const remember = req.body.remember === true;
    if (
      typeof email !== 'string' ||
      email.length > 254 ||
      typeof password !== 'string' ||
      password.length > 128
    ) {
      return res.status(400).json({ message: 'Format login tidak valid.' });
    }
    if (!email || !password) {
      return res.status(400).json({ message: 'Email dan kata sandi wajib diisi.' });
    }
    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({ message: 'Format email tidak valid.' });
    }

    const user = await prisma.user.findFirst({ where: emailWhere(email) });

    const match = await passwordHasher.compare(
      password,
      user?.password_hash || DUMMY_PASSWORD_HASH,
    );
    if (!user || !user.password_hash || !match) {
      return res.status(401).json({ message: 'Email atau kata sandi salah.' });
    }

    // Status ban baru diberitahukan SETELAH kata sandi terbukti benar, supaya
    // orang lain tidak bisa mengecek akun siapa yang di-ban cukup dengan emailnya.
    if (!user.is_active) {
      return res.status(403).json({ code: ACCOUNT_BANNED, message: ACCOUNT_BANNED_MESSAGE });
    }
    // Sama seperti ban: baru diberitahukan setelah kata sandi benar.
    if (!user.email_verified_at) {
      return res.status(403).json({
        code: EMAIL_UNVERIFIED,
        message: `Email ${user.email} belum diverifikasi. Buka link verifikasi yang kami kirim ke email itu, atau kirim ulang link-nya.`,
      });
    }

    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { last_login_at: new Date() },
    });
    const token = signToken(updated, { remember });
    res.json({ token, user: sanitizeUser(updated), remember });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Terjadi kesalahan server saat login.' });
  }
});

// ---------------------------------------------------------
// POST /api/auth/verify-email  { token, password } -- dari link di email verifikasi.
// Kata sandi saat daftar WAJIB dicocokkan: akun tertunda bisa didaftarkan ulang (lihat /register), jadi tanpa
// cek ini orang lain bisa mendaftarkan ulang email korban dengan sandinya sendiri, lalu korban yang mengklik
// link terbaru justru mengaktifkan akun dengan sandi orang lain itu.
// ---------------------------------------------------------
const PASSWORD_MISMATCH = 'PASSWORD_MISMATCH';
router.post('/verify-email', verifyEmailLimiter, async (req, res) => {
  try {
    const { token, password } = req.body;
    if (typeof token !== 'string' || token.length < 32 || token.length > 256) {
      return res.status(400).json({ message: 'Link verifikasi tidak valid.' });
    }
    if (typeof password !== 'string' || !password || password.length > 128) {
      return res
        .status(400)
        .json({ message: 'Masukkan kata sandi yang Anda buat saat mendaftar.' });
    }
    const user = await prisma.user.findFirst({
      where: { verify_token: hashResetToken(token), verify_token_expires: { gt: new Date() } },
      select: { id: true, email: true, nama_lengkap: true, role: true, password_hash: true },
    });
    if (!user) {
      return res.status(400).json({
        message:
          'Link verifikasi tidak valid atau sudah kedaluwarsa. Login untuk mengirim ulang link-nya.',
      });
    }
    if (!user.password_hash || !(await passwordHasher.compare(password, user.password_hash))) {
      return res.status(400).json({
        code: PASSWORD_MISMATCH,
        message:
          'Kata sandi tidak cocok dengan pendaftaran terakhir untuk email ini. Kalau Anda yakin sandinya benar, berarti ' +
          'email Anda didaftarkan ulang orang lain: daftar ulang dengan kata sandi Anda sendiri, lalu buka link verifikasi terbaru di email.',
      });
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { email_verified_at: new Date(), verify_token: null, verify_token_expires: null },
    });
    await catat(req, {
      modul: 'akun',
      aksi: 'verifikasi-email',
      ref: { id: user.id, kode: user.email, label: user.nama_lengkap },
      aktor: aktorAkun(user),
      keterangan: 'Email diverifikasi lewat link di email.',
    });
    res.json({ message: 'Email berhasil diverifikasi. Silakan login.', email: user.email });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Terjadi kesalahan server saat verifikasi email.' });
  }
});

// ---------------------------------------------------------
// POST /api/auth/resend-verification  { email }
// Respons sengaja sama untuk email terdaftar maupun tidak (tidak membocorkan akun mana yang ada);
// email dikirim di latar belakang supaya lama respons juga tidak membocorkannya.
// ---------------------------------------------------------
router.post('/resend-verification', registerLimiter, resendVerifyLimiter, async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    if (typeof email !== 'string' || email.length > 254 || !EMAIL_RE.test(email)) {
      return res.status(400).json({ message: 'Format email tidak valid.' });
    }
    const user = await prisma.user.findFirst({
      where: emailWhere(email),
      select: {
        id: true,
        email: true,
        nama_lengkap: true,
        is_active: true,
        email_verified_at: true,
      },
    });
    res.json({
      message:
        'Kalau email itu terdaftar dan belum diverifikasi, link verifikasi baru sudah dikirim. Periksa juga folder Spam.',
    });
    if (user && user.is_active && !user.email_verified_at)
      kirimLinkVerifikasi(user).catch(() => {});
  } catch (err) {
    console.error(err);
    res
      .status(500)
      .json({ message: 'Terjadi kesalahan server saat mengirim ulang link verifikasi.' });
  }
});

// ---------------------------------------------------------
// POST /api/auth/forgot-password
// Link reset TIDAK PERNAH dikembalikan di response -- kalau dikembalikan,
// siapa pun bisa mengambil alih akun orang lain cukup dengan mengetik emailnya.
// - SMTP terkonfigurasi (lihat src/mailer.js): link langsung dikirim ke email
//   pemilik akun.
// - SMTP belum diisi / pengiriman gagal: permintaan dicatat (reset_requested_at)
//   jadi notifikasi di menu Akun & Akses, lalu admin mengirim link manual
//   (POST /api/users/:id/reset-link).
// Respons sengaja sama untuk email terdaftar maupun tidak, dan email dikirim
// di latar belakang supaya lama respons juga tidak membocorkan hal itu.
// ---------------------------------------------------------
router.post('/forgot-password', forgotPasswordLimiter, async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    if (
      typeof email !== 'string' ||
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      return res.status(400).json({ message: 'Format email tidak valid.' });
    }

    const user = await prisma.user.findFirst({
      where: { ...emailWhere(email), is_active: true },
      select: { id: true, email: true, nama_lengkap: true },
    });

    if (!isMailConfigured()) {
      if (user)
        await prisma.user.update({
          where: { id: user.id },
          data: { reset_requested_at: new Date() },
        });
      return res.json({
        message:
          'Permintaan reset kata sandi diterima. Silakan hubungi Admin Biro Umum untuk mendapatkan link reset kata sandi akun Anda (link berlaku 1 jam).',
      });
    }

    res.json({
      message:
        'Jika email tersebut terdaftar, link reset kata sandi sudah dikirim ke email itu (berlaku 1 jam). Cek juga folder Spam. Kalau tidak menerima email dalam beberapa menit, hubungi Admin Biro Umum.',
    });

    if (user) {
      const { rawToken, hash, expires } = createResetToken();
      prisma.user
        .update({
          where: { id: user.id },
          data: { reset_token: hash, reset_token_expires: expires },
        })
        .then(() =>
          sendResetPasswordEmail({
            to: user.email,
            nama: user.nama_lengkap,
            resetUrl: `${process.env.FRONTEND_URL}/reset-password#token=${rawToken}`,
          }),
        )
        .catch(async (err) => {
          // Email gagal terkirim -> jangan sampai pengguna terlantar: masuk ke notifikasi admin.
          logger.error('Kirim email reset password gagal', { error: err, user_id: user.id });
          await prisma.user
            .update({ where: { id: user.id }, data: { reset_requested_at: new Date() } })
            .catch(() => {});
        });
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Terjadi kesalahan server saat membuat link reset.' });
  }
});

// ---------------------------------------------------------
// POST /api/auth/reset-password
// ---------------------------------------------------------
router.post('/reset-password', resetPasswordLimiter, async (req, res) => {
  try {
    const { token, password } = req.body;
    if (typeof token !== 'string' || token.length < 32 || token.length > 256) {
      return res.status(400).json({ message: 'Token reset tidak valid.' });
    }
    // Aturan kata sandi sama dengan saat daftar akun (diawali huruf besar, ada angka, 7-128 karakter).
    const pwIssue = passwordIssue(password);
    if (pwIssue) return res.status(400).json({ message: pwIssue });

    const user = await prisma.user.findFirst({
      where: { reset_token: hashResetToken(token), reset_token_expires: { gt: new Date() } },
    });
    if (!user) {
      return res.status(400).json({
        message: 'Token reset tidak valid atau sudah kedaluwarsa. Silakan minta link reset baru.',
      });
    }

    const password_hash = await passwordHasher.hash(password, 12);
    // Atomik: token hanya terpakai sekali walau dua request reset datang bersamaan (hash ~300 ms di
    // atas memberi jeda) -- update hanya berhasil bila token yang sama masih tersimpan & belum kedaluwarsa.
    const { count } = await prisma.user.updateMany({
      where: {
        id: user.id,
        reset_token: user.reset_token,
        reset_token_expires: { gt: new Date() },
      },
      // token_version naik -> semua sesi lama (mis. milik orang yang mencuri sandi) langsung diputus.
      data: {
        password_hash,
        reset_token: null,
        reset_token_expires: null,
        reset_requested_at: null,
        token_version: { increment: 1 },
      },
    });
    if (count !== 1) {
      return res.status(400).json({
        message: 'Token reset tidak valid atau sudah kedaluwarsa. Silakan minta link reset baru.',
      });
    }

    res.json({ message: 'Kata sandi berhasil diubah. Silakan login dengan kata sandi baru.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Terjadi kesalahan server saat mereset kata sandi.' });
  }
});

// ---------------------------------------------------------
// POST /api/auth/logout -> cabut token yang sedang dipakai.
// token_version naik, jadi token ini (dan sesi akun yang sama di perangkat lain)
// tidak bisa dipakai lagi walaupun masa berlaku 8 jamnya belum habis.
// ---------------------------------------------------------
router.post('/logout', requireAuth, async (req, res) => {
  try {
    await prisma.user.update({
      where: { id: req.user.id },
      data: { token_version: { increment: 1 } },
    });
    forgetUser(req.user.id); // logout tidak di-broadcast (lihat index.js) -> token lama langsung ditolak
    res.json({ message: 'Berhasil logout.' });
  } catch (err) {
    logger.error('POST logout gagal', { error: err, user_id: req.user.id });
    res.status(500).json({ message: 'Gagal logout di server.' });
  }
});

// ---------------------------------------------------------
// GET /api/auth/me  -> data user yang sedang login (dari token)
// ---------------------------------------------------------
router.get('/me', requireAuth, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: Number(req.user.id) },
      select: {
        id: true,
        nama_lengkap: true,
        email: true,
        no_hp: true,
        unit_kerja: true,
        role: true,
        ruang_satker: true,
        sso_provider: true,
        created_at: true,
      },
    });
    if (!user) {
      return res.status(404).json({ message: 'User tidak ditemukan.' });
    }
    res.json({ user });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Terjadi kesalahan server.' });
  }
});

// ---------------------------------------------------------
// GET /api/auth/me/ringkasan -> isi halaman Profil, hanya data akun sendiri:
//   jumlah      : permintaan Pemeliharaan & Pengadaan yang diajukan (+ yang sudah selesai), pengajuan booking
//                 ruang rapat (satu booking_group = satu pengajuan, termasuk yang dibatalkan)
//   aktivitas   : [{ tanggal: 'YYYY-MM-DD', n }] jumlah aksi akun ini per hari (riwayat_aktivitas),
//                 HARI_AKTIVITAS hari terakhir menurut zona waktu kantor, hari tanpa aksi tidak dikirim
//   booking     : maks. 3 booking ruang rapat mendatang (belum dibatalkan) milik akun ini
// ---------------------------------------------------------
const HARI_AKTIVITAS = 91; // 13 minggu = heatmap "3 bulan terakhir"
router.get('/me/ringkasan', requireAuth, async (req, res) => {
  try {
    const id = Number(req.user.id);
    const hariIni = nowLocal().date;
    const sejak = new Date(Date.now() - (HARI_AKTIVITAS + 1) * 86400000);
    const [pmTotal, pmSelesai, pgTotal, pgSelesai, bookingRows, riwayat, mendatang] =
      await Promise.all([
        prisma.pemeliharaan.count({ where: { created_by: id } }),
        prisma.pemeliharaan.count({ where: { created_by: id, status: 'selesai' } }),
        prisma.pengadaan.count({ where: { created_by: id } }),
        prisma.pengadaan.count({ where: { created_by: id, status: 'selesai' } }),
        prisma.ruangRapat.findMany({
          where: { created_by: id },
          select: { id: true, booking_group: true },
          take: 20000,
        }),
        prisma.riwayatAktivitas.findMany({
          where: { aktor_tipe: 'pegawai', aktor_id: id, waktu: { gte: sejak } },
          select: { waktu: true },
          take: 20000,
        }),
        prisma.ruangRapat.findMany({
          where: {
            created_by: id,
            cancelled_at: null,
            end_date: { gte: new Date(`${hariIni}T00:00:00Z`) },
          },
          select: {
            id: true,
            agenda: true,
            room: true,
            booking_date: true,
            end_date: true,
            start_time: true,
            end_time: true,
            status_approval: true,
          },
          orderBy: [{ booking_date: 'asc' }, { start_time: 'asc' }],
          take: 3,
        }),
      ]);
    const perHari = new Map();
    for (const r of riwayat) {
      const t = nowLocal(r.waktu).date;
      perHari.set(t, (perHari.get(t) || 0) + 1);
    }
    const tgl = (d) => d.toISOString().slice(0, 10);
    const jam = (d) => d.toISOString().slice(11, 16);
    res.json({
      hari_ini: hariIni,
      jumlah: {
        pemeliharaan: pmTotal,
        pemeliharaan_selesai: pmSelesai,
        pengadaan: pgTotal,
        pengadaan_selesai: pgSelesai,
        booking: new Set(bookingRows.map((r) => r.booking_group || `id:${r.id}`)).size,
      },
      aktivitas: [...perHari].map(([tanggal, n]) => ({ tanggal, n })),
      booking: mendatang.map((b) => ({
        id: b.id,
        agenda: b.agenda,
        room: b.room,
        date: tgl(b.booking_date),
        end_date: tgl(b.end_date),
        start: jam(b.start_time),
        end: jam(b.end_time),
        approval: b.status_approval,
      })),
    });
  } catch (err) {
    logger.error('GET /auth/me/ringkasan gagal', { error: err });
    res.status(500).json({ message: 'Gagal memuat ringkasan profil.' });
  }
});

// ---------------------------------------------------------
// PUT /api/auth/me  -> ubah nama lengkap & nomor HP akun sendiri (dari halaman Profil).
// Email, role, dan unit kerja sengaja tidak bisa diubah di sini.
// ---------------------------------------------------------
router.put('/me', requireAuth, async (req, res) => {
  try {
    const { nama_lengkap: rawNama, no_hp: rawHp } = req.body || {};
    const nama_lengkap = typeof rawNama === 'string' ? rawNama.trim() : rawNama;
    const no_hp = typeof rawHp === 'string' ? rawHp.replace(/[\s-]/g, '') : rawHp;

    if (!isSafeText(nama_lengkap, 150) || nama_lengkap.length < 3 || !NAME_RE.test(nama_lengkap)) {
      return res.status(400).json({
        message:
          'Nama lengkap minimal 3 karakter dan hanya boleh berisi huruf, spasi, titik, koma, apostrof, dan tanda hubung.',
      });
    }
    if (typeof no_hp !== 'string' || !HP_RE.test(no_hp)) {
      return res
        .status(400)
        .json({ message: 'Nomor HP tidak valid (contoh: 081234567890 atau +6281234567890).' });
    }

    const user = await prisma.user.update({
      where: { id: Number(req.user.id) },
      data: { nama_lengkap, no_hp },
      select: {
        id: true,
        nama_lengkap: true,
        email: true,
        no_hp: true,
        unit_kerja: true,
        role: true,
        ruang_satker: true,
        sso_provider: true,
        created_at: true,
      },
    });
    logger.info('Profil akun diubah', { user_id: user.id });
    res.json({ message: 'Profil berhasil disimpan.', user });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ message: 'User tidak ditemukan.' });
    logger.error('PUT /auth/me gagal', { error: err });
    res.status(500).json({ message: 'Gagal menyimpan profil.' });
  }
});

module.exports = router;
