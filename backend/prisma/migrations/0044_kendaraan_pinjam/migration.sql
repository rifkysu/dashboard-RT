-- Peminjaman kendaraan dinas (formulir "format pinjam mobil"): siapa meminjam kendaraan apa, untuk keperluan
-- apa, tanggal & jam pemakaian, serta bagian pengembalian (kondisi, dikembalikan, diterima) yang boleh diisi belakangan.
CREATE TABLE IF NOT EXISTS "kendaraan_pinjam" (
    "id" SERIAL NOT NULL,
    "kendaraan_id" INTEGER NOT NULL,
    "keperluan" VARCHAR(500) NOT NULL,
    "tanggal_pakai" DATE NOT NULL,
    "jam_mulai" TIME(0) NOT NULL,
    "jam_selesai" TIME(0) NOT NULL,
    "nama_peminjam" VARCHAR(150) NOT NULL,
    "nama_pemakai" VARCHAR(150),
    "kondisi" VARCHAR(255),
    "tanggal_kembali" DATE,
    "jam_kembali" TIME(0),
    "tanggal_terima" DATE,
    "jam_terima" TIME(0),
    "created_by" INTEGER,
    "updated_by" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "kendaraan_pinjam_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "kendaraan_pinjam_jam_check" CHECK ("jam_selesai" > "jam_mulai")
);

CREATE INDEX IF NOT EXISTS "kendaraan_pinjam_kendaraan_id_tanggal_pakai_idx" ON "kendaraan_pinjam"("kendaraan_id", "tanggal_pakai");

ALTER TABLE "kendaraan_pinjam" ADD CONSTRAINT "kendaraan_pinjam_kendaraan_id_fkey" FOREIGN KEY ("kendaraan_id") REFERENCES "kendaraan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "kendaraan_pinjam" ADD CONSTRAINT "kendaraan_pinjam_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "kendaraan_pinjam" ADD CONSTRAINT "kendaraan_pinjam_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
