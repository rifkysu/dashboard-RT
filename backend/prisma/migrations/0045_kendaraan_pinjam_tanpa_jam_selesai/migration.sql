-- Form peminjaman kendaraan hanya berisi jam pinjam; jam selesai diambil dari pukul dikembalikan
-- (form pengembalian, kolom jam_kembali). Kolom jam_selesai & CHECK-nya tidak dipakai lagi.
ALTER TABLE "kendaraan_pinjam" DROP CONSTRAINT IF EXISTS "kendaraan_pinjam_jam_check";
ALTER TABLE "kendaraan_pinjam" DROP COLUMN IF EXISTS "jam_selesai";
