-- 1) Kontak PIC per ruangan (nama & No. HP) supaya pemesan mudah menghubungi pengelola ruangan.
--    Diisi Admin/Kabag atau Pengelola Ruang Rapat biro pemilik ruangan di menu Foto & Fasilitas Ruang.
--    Hanya dibagikan ke akun login (GET /ruang-info/kontak), tidak lewat GET /ruang-info yang publik.
ALTER TABLE "ruang_profil" ADD COLUMN IF NOT EXISTS "pic_nama" VARCHAR(150);
ALTER TABLE "ruang_profil" ADD COLUMN IF NOT EXISTS "pic_hp" VARCHAR(30);
-- 2) Umpan balik keputusan akses: dilihat_at NULL = keputusan (setuju/tolak/cabut) belum dibaca pemohon
--    -> badge di menu Akses Ruang Rapat. Diisi saat pemohon membuka halaman Akses Ruang Rapat.
ALTER TABLE "ruang_akses" ADD COLUMN IF NOT EXISTS "dilihat_at" TIMESTAMP(3);
