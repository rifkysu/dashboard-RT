-- Riwayat approval akses booking ruang rapat per biro: setiap pengajuan, pembatalan, dan keputusan
-- (disetujui / ditolak / dicabut) beserta alasan/keterangan, pelaku, dan waktunya. Dibaca pemohon (riwayat
-- sendiri), Pengelola Ruang Rapat (biro-nya), dan Admin/Kabag (semua) di menu Akses Ruang Rapat.
-- Nama & email pemohon serta nama pelaku disalin saat kejadian supaya riwayat tetap utuh walau akun berubah/dihapus.
CREATE TABLE IF NOT EXISTS "ruang_akses_riwayat" (
    "id" SERIAL NOT NULL,
    "akses_id" INTEGER,
    "user_id" INTEGER,
    "satuan_kerja" VARCHAR(150) NOT NULL,
    "aksi" VARCHAR(20) NOT NULL,
    "catatan" VARCHAR(500),
    "pemohon_nama" VARCHAR(150),
    "pemohon_email" VARCHAR(150),
    "oleh_id" INTEGER,
    "oleh_nama" VARCHAR(150),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ruang_akses_riwayat_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ruang_akses_riwayat_aksi_check" CHECK ("aksi" IN ('ajukan', 'batal', 'disetujui', 'ditolak', 'dicabut'))
);

CREATE INDEX IF NOT EXISTS "ruang_akses_riwayat_satuan_kerja_created_at_idx" ON "ruang_akses_riwayat"("satuan_kerja", "created_at");
CREATE INDEX IF NOT EXISTS "ruang_akses_riwayat_user_id_created_at_idx" ON "ruang_akses_riwayat"("user_id", "created_at");
CREATE INDEX IF NOT EXISTS "ruang_akses_riwayat_akses_id_idx" ON "ruang_akses_riwayat"("akses_id");

ALTER TABLE "ruang_akses_riwayat" ADD CONSTRAINT "ruang_akses_riwayat_akses_id_fkey" FOREIGN KEY ("akses_id") REFERENCES "ruang_akses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ruang_akses_riwayat" ADD CONSTRAINT "ruang_akses_riwayat_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ruang_akses_riwayat" ADD CONSTRAINT "ruang_akses_riwayat_oleh_id_fkey" FOREIGN KEY ("oleh_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Isi awal dari riwayat_aktivitas (aksi akses-* yang sudah tercatat sejak fitur approval dipasang, migration 0046).
INSERT INTO "ruang_akses_riwayat"
  ("akses_id", "user_id", "satuan_kerja", "aksi", "catatan", "pemohon_nama", "pemohon_email", "oleh_id", "oleh_nama", "created_at")
SELECT
  (SELECT a."id" FROM "ruang_akses" a WHERE a."id" = r."ref_id"),
  (SELECT u."id" FROM "users" u WHERE u."id" = NULLIF(substring(r."ref_grup" FROM '^akses:([0-9]+)$'), '')::int),
  split_part(r."ref_label", ' → ', 2),
  replace(r."aksi", 'akses-', ''),
  NULLIF(substring(r."keterangan" FROM '(?:Catatan|Keterangan): (.*)\.$'), ''),
  NULLIF(split_part(r."ref_label", ' → ', 1), ''),
  r."ref_kode",
  (SELECT u."id" FROM "users" u WHERE u."id" = r."aktor_id"),
  r."aktor_nama",
  r."waktu"
FROM "riwayat_aktivitas" r
WHERE r."modul" = 'akun'
  AND r."aksi" IN ('akses-ajukan', 'akses-batal', 'akses-disetujui', 'akses-ditolak', 'akses-dicabut')
  AND split_part(r."ref_label", ' → ', 2) <> ''
  AND NOT EXISTS (SELECT 1 FROM "ruang_akses_riwayat");
