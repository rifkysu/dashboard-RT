-- Approval per BOOKING (menggantikan approval akses per akun dari migration 0046-0048).
-- Setiap booking baru berstatus 'menunggu' sampai disetujui pengelola ruang rapat biro pemilik ruangan
-- (ruang_profil.satuan_kerja) atau Admin/Kabag. Booking yang dibuat pemberi approval ruangan itu sendiri
-- langsung 'disetujui'. Booking 'ditolak' juga diberi cancelled_at (+ cancel_reason = alasan) sehingga
-- otomatis keluar dari jadwal & cek bentrok. Booking 'menunggu' tetap menahan slot (siapa cepat dia dapat).

-- Booking yang sudah ada dianggap sudah disetujui; default untuk booking baru = 'menunggu'.
ALTER TABLE "ruang_rapat" ADD COLUMN "status_approval" VARCHAR(20) NOT NULL DEFAULT 'disetujui';
ALTER TABLE "ruang_rapat" ALTER COLUMN "status_approval" SET DEFAULT 'menunggu';
ALTER TABLE "ruang_rapat" ADD CONSTRAINT "ruang_rapat_status_approval_check"
  CHECK ("status_approval" IN ('menunggu', 'disetujui', 'ditolak'));
ALTER TABLE "ruang_rapat" ADD COLUMN "approval_catatan" VARCHAR(500);
ALTER TABLE "ruang_rapat" ADD COLUMN "approval_oleh" INTEGER;
ALTER TABLE "ruang_rapat" ADD COLUMN "approval_at" TIMESTAMP(3);
-- Keputusan sudah dibaca pemohon; NULL setelah diputus = umpan balik baru (badge di menu Approval Booking).
ALTER TABLE "ruang_rapat" ADD COLUMN "approval_dilihat_at" TIMESTAMP(3);
ALTER TABLE "ruang_rapat" ADD CONSTRAINT "ruang_rapat_approval_oleh_fkey" FOREIGN KEY ("approval_oleh") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "ruang_rapat_status_approval_room_idx" ON "ruang_rapat"("status_approval", "room");
CREATE INDEX "ruang_rapat_created_by_idx" ON "ruang_rapat"("created_by");

-- Riwayat approval booking: ajukan / otomatis / disetujui / ditolak / ubah (jadwal diubah -> menunggu lagi) / batal.
-- Ruangan, biro, agenda, jadwal, nama pemohon & pelaku disalin saat kejadian supaya riwayat tetap utuh.
CREATE TABLE "ruang_rapat_approval" (
    "id" SERIAL NOT NULL,
    "booking_id" INTEGER,
    "booking_group" VARCHAR(36),
    "room" VARCHAR(150) NOT NULL,
    "satuan_kerja" VARCHAR(150) NOT NULL DEFAULT '',
    "agenda" VARCHAR(255) NOT NULL,
    "jadwal" VARCHAR(500),
    "aksi" VARCHAR(20) NOT NULL,
    "catatan" VARCHAR(500),
    "pemohon_id" INTEGER,
    "pemohon_nama" VARCHAR(150),
    "pemohon_email" VARCHAR(150),
    "oleh_id" INTEGER,
    "oleh_nama" VARCHAR(150),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ruang_rapat_approval_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ruang_rapat_approval_aksi_check" CHECK ("aksi" IN ('ajukan', 'otomatis', 'disetujui', 'ditolak', 'ubah', 'batal'))
);
CREATE INDEX "ruang_rapat_approval_satuan_kerja_created_at_idx" ON "ruang_rapat_approval"("satuan_kerja", "created_at");
CREATE INDEX "ruang_rapat_approval_pemohon_id_created_at_idx" ON "ruang_rapat_approval"("pemohon_id", "created_at");
CREATE INDEX "ruang_rapat_approval_booking_group_idx" ON "ruang_rapat_approval"("booking_group");
CREATE INDEX "ruang_rapat_approval_created_at_idx" ON "ruang_rapat_approval"("created_at");
ALTER TABLE "ruang_rapat_approval" ADD CONSTRAINT "ruang_rapat_approval_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "ruang_rapat"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ruang_rapat_approval" ADD CONSTRAINT "ruang_rapat_approval_pemohon_id_fkey" FOREIGN KEY ("pemohon_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ruang_rapat_approval" ADD CONSTRAINT "ruang_rapat_approval_oleh_id_fkey" FOREIGN KEY ("oleh_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Approval akses per akun (0046-0048) tidak dipakai lagi.
DROP TABLE IF EXISTS "ruang_akses_riwayat";
DROP TABLE IF EXISTS "ruang_akses";
ALTER TABLE "ruang_profil" DROP COLUMN IF EXISTS "wajib_akses";
