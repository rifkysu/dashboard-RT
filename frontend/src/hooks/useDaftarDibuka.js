import { useEffect, useState } from 'react';
import api from '../api';
import { subscribeLive } from '../live';

// Apakah Daftar Akun sedang dibuka? Admin/Kabag bisa menyembunyikannya di Settings (baris maintenance
// 'daftar-tutup', is_active = ditutup). null = masih memuat -> tautan Daftar belum ditampilkan supaya tidak
// sempat muncul lalu hilang. Gagal memuat -> dianggap dibuka (server tetap menolak bila ditutup).
export default function useDaftarDibuka() {
  const [dibuka, setDibuka] = useState(null);
  useEffect(() => {
    let alive = true;
    const refresh = () =>
      api
        .get('/maintenance/public-status/daftar-tutup')
        .then((res) => alive && setDibuka(!res.data?.data?.is_active))
        .catch(() => alive && setDibuka(true));
    refresh();
    const off = subscribeLive((topic) => {
      if (topic === 'maintenance' || topic === '*') refresh();
    });
    return () => {
      alive = false;
      off();
    };
  }, []);
  return dibuka;
}
