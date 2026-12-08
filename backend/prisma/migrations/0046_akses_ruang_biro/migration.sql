-- Approval akses booking per biro (pengganti nota dinas).
-- 1) ruang_profil.wajib_akses: ruangan ini hanya bisa dibooking akun yang aksesnya sudah disetujui biro pemilik ruangan.
-- 2) ruang_akses: pengajuan akses akun ke satu biro (satuan_kerja ruangan). Diputuskan Pengelola Ruang Rapat biro itu
--    atau Admin/Kabag. status: menunggu | disetujui | ditolak | dicabut. Satu baris per akun per biro (diajukan ulang = baris sama).
ALTER TABLE "ruang_profil" ADD COLUMN IF NOT EXISTS "wajib_akses" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "ruang_akses" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "satuan_kerja" VARCHAR(150) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'menunggu',
    "keterangan" VARCHAR(500),
    "catatan" VARCHAR(500),
    "diputus_oleh" INTEGER,
    "diputus_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ruang_akses_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ruang_akses_status_check" CHECK ("status" IN ('menunggu', 'disetujui', 'ditolak', 'dicabut'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "ruang_akses_user_id_satuan_kerja_key" ON "ruang_akses"("user_id", "satuan_kerja");
CREATE INDEX IF NOT EXISTS "ruang_akses_satuan_kerja_status_idx" ON "ruang_akses"("satuan_kerja", "status");

ALTER TABLE "ruang_akses" ADD CONSTRAINT "ruang_akses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ruang_akses" ADD CONSTRAINT "ruang_akses_diputus_oleh_fkey" FOREIGN KEY ("diputus_oleh") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
