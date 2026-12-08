import React, { createContext, useContext, useEffect, useState } from 'react';
import api from '../api';
import { subscribeLive } from '../live';
import visibleInterval from '../utils/visibleInterval';
import useLive from '../hooks/useLive';

const AuthContext = createContext(null);

// Role dengan hak penuh setara admin (sama dengan ADMIN_ROLES di backend/src/middleware/auth.js):
// menu Akun & Akses, Settings (mode maintenance), dan tetap bisa masuk menu yang sedang maintenance.
export const ADMIN_ROLES = ['admin', 'kabag'];
export const isAdminRole = (role) => ADMIN_ROLES.includes(role);

// Role "Pengelola Ruang Rapat" (sama dengan RUANG_ROLE di backend): setelah login hanya melihat menu
// Jadwal Ruang Rapat dan Foto & Fasilitas Ruang, dan boleh menambah/mengubah ruangan & fotonya.
export const RUANG_ROLE = 'ruang_rapat';
export const isRuangRole = (role) => role === RUANG_ROLE;
// Halaman awal setelah login: role ruang rapat langsung ke jadwal (tidak punya akses Dashboard).
export const homePath = (role) => (isRuangRole(role) ? '/ruang-rapat' : '/dashboard');
export const ROLE_LABEL = {
  karyawan: 'Karyawan',
  kabag: 'Kepala Bagian',
  pic: 'PIC',
  admin: 'Admin',
  ruang_rapat: 'Pengelola Ruang Rapat',
};
// Label role lengkap untuk satu akun: Pengelola Ruang Rapat selalu per biro (users.ruang_satker).
export const labelRole = (u) =>
  isRuangRole(u?.role) && u?.ruang_satker
    ? `Pengelola Ruang – ${u.ruang_satker}`
    : ROLE_LABEL[u?.role] || u?.role || '-';
// Biro Umum tidak punya Pengelola Ruang Rapat: ruangannya dikelola Admin.
export const isBiroUmum = (satker) => (satker || '').trim().toLowerCase() === 'biro umum';

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    // Data localStorage yang rusak jangan sampai membuat seluruh app blank.
    try {
      const raw = localStorage.getItem('user');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(true);
  const [maintenance, setMaintenance] = useState({});
  // Jumlah akun yang minta reset kata sandi (khusus admin & kabag) -> badge menu Akun & Akses.
  const [resetRequestCount, setResetRequestCount] = useState(0);
  // Badge menu Approval Booking = booking yang menunggu keputusan akun ini (Admin/Kabag & Pengelola Ruang
  // Rapat) + keputusan atas booking akun ini sendiri yang belum dibaca (umpan balik, semua akun).
  const [approvalCount, setApprovalCount] = useState(0);
  const [loggedOut, setLoggedOut] = useState(false);

  function refreshResetRequests() {
    const current = (() => {
      try {
        return JSON.parse(localStorage.getItem('user') || 'null');
      } catch {
        return null;
      }
    })();
    if (!localStorage.getItem('token') || !isAdminRole(current?.role)) {
      setResetRequestCount(0);
      return;
    }
    api
      .get('/users/reset-requests/count')
      .then((res) => setResetRequestCount(res.data.count || 0))
      .catch(() => {});
  }

  function refreshApprovalCount() {
    let current = null;
    try {
      current = JSON.parse(localStorage.getItem('user') || 'null');
    } catch {}
    if (!localStorage.getItem('token') || !current) {
      setApprovalCount(0);
      return;
    }
    api
      .get('/approval-booking/jumlah')
      .then((res) => setApprovalCount((res.data.data?.menunggu || 0) + (res.data.data?.baru || 0)))
      .catch(() => {});
  }

  function refreshMaintenance() {
    if (!localStorage.getItem('token')) return;
    api
      .get('/maintenance')
      .then((res) => {
        const map = {};
        (res.data.data || []).forEach((row) => {
          map[row.menu_key] = row;
        });
        setMaintenance(map);
      })
      .catch(() => {});
  }

  // Refetch role/data user terkini dari server. Dipanggil saat mount dan
  // berkala, supaya perubahan role lewat pgAdmin4 (mis. dijadikan admin)
  // langsung kebaca di UI tanpa perlu logout/login ulang.
  function refreshUser({ onError } = {}) {
    if (!localStorage.getItem('token')) return Promise.resolve();
    return api
      .get('/auth/me')
      .then((res) => {
        setUser(res.data.user);
        localStorage.setItem('user', JSON.stringify(res.data.user));
      })
      .catch((err) => {
        if (onError) onError(err);
      });
  }

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) {
      setLoading(false);
      return;
    }
    refreshUser({
      onError: (err) => {
        // Logout hanya kalau token memang ditolak server (401). Backend sedang restart / koneksi
        // putus sebentar jangan sampai membuat user ter-logout -- data user lama tetap dipakai.
        if (err?.response?.status !== 401) return;
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        setUser(null);
      },
    }).finally(() => setLoading(false));
    refreshMaintenance();
  }, []);

  // Sinkron berkala selama ada user login -- termasuk yang baru login tanpa
  // reload halaman (sebelumnya timer hanya dibuat kalau token sudah ada saat app dibuka).
  useEffect(() => {
    if (!user?.id) return undefined;
    return visibleInterval(() => {
      refreshUser();
      refreshMaintenance();
      refreshResetRequests();
      refreshApprovalCount();
    }, 30000);
  }, [user?.id]);

  useEffect(() => {
    refreshResetRequests();
    refreshApprovalCount();
  }, [user?.id, user?.role, user?.ruang_satker]);
  // Booking baru / diputus di tab lain -> badge langsung ikut.
  useLive('approval-booking', () => refreshApprovalCount());

  // Live-reload lewat koneksi live bersama (src/live.js):
  // - "maintenance": admin toggle maintenance -> menu langsung ke-blokir/ke-buka untuk semua user.
  // - "users": role/status akun berubah atau ada permintaan reset -> data user & badge Akun diperbarui
  //   tanpa nunggu polling 30 detik (polling tetap ada untuk perubahan langsung lewat pgAdmin).
  useEffect(() => {
    if (!user?.id) return undefined;
    let timer = null;
    const unsubscribe = subscribeLive((topic) => {
      if (topic === 'maintenance' || topic === '*') refreshMaintenance();
      if (topic === 'users' || topic === '*') {
        clearTimeout(timer);
        timer = setTimeout(() => {
          refreshUser();
          refreshResetRequests();
        }, 400);
      }
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [user?.id]);

  function login(token, userData) {
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(userData));
    setUser(userData);
    setLoggedOut(false);
    refreshMaintenance();
  }

  // Logout yang disengaja (tombol Logout) -> halaman ber-login mengarahkan ke landing page,
  // bukan ke /login. Ditandai lewat state supaya tidak bergantung pada urutan navigate():
  // React Router 7 memproses perpindahan halaman di startTransition, jadi user=null bisa
  // tergambar lebih dulu daripada pindah ke '/'.
  function logout() {
    // Cabut token di server juga (token_version naik), supaya token yang sempat tersalin
    // tidak bisa dipakai lagi. Header diisi manual karena token langsung dihapus di bawah.
    const token = localStorage.getItem('token');
    if (token)
      api
        .post('/auth/logout', null, { headers: { Authorization: `Bearer ${token}` } })
        .catch(() => {});
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    setLoggedOut(true);
    setUser(null);
    setMaintenance({});
    setResetRequestCount(0);
  }

  // Dipanggil setelah backend mempromosikan karyawan -> PIC (mis. saat menambah
  // permintaan pemeliharaan/pengadaan baru). Menyimpan token & role terbaru
  // tanpa perlu logout/login ulang.
  function refreshAuth(token, userData) {
    if (token) localStorage.setItem('token', token);
    if (userData) {
      localStorage.setItem('user', JSON.stringify(userData));
      setUser(userData);
    }
  }

  // Role yang boleh mengedit modul Pemeliharaan & Pengadaan.
  // karyawan sengaja TIDAK termasuk -> tombol edit disembunyikan / dinonaktifkan.
  const canEdit = user && ['kabag', 'pic', 'admin'].includes(user.role);

  // Izin edit per-baris data: kabag & admin boleh mengedit semua data,
  // sedangkan PIC (termasuk karyawan yang otomatis dipromosikan jadi PIC
  // setelah menambahkan permintaan) hanya boleh mengedit data yang dia
  // tambahkan sendiri (created_by === user.id).
  function canEditRow(row) {
    if (!user) return false;
    if (user.role === 'kabag' || user.role === 'admin') return true;
    if (user.role === 'pic') return !!row && Number(row.created_by) === Number(user.id);
    return false;
  }

  // Menu sedang maintenance & user bukan admin/kabag -> akses diblokir di frontend
  // (backend juga menolak request-nya sebagai lapisan kedua).
  function isMenuDown(menuKey) {
    if (isAdminRole(user?.role)) return false;
    return !!maintenance[menuKey]?.is_active;
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        isAdmin: isAdminRole(user?.role),
        isRuang: isRuangRole(user?.role),
        // Boleh kelola ruangan, foto & fasilitas (menu Foto & Fasilitas Ruang).
        canKelolaRuang: isAdminRole(user?.role) || isRuangRole(user?.role),
        loggedOut,
        loading,
        login,
        logout,
        refreshAuth,
        refreshUser,
        canEdit,
        canEditRow,
        maintenance,
        refreshMaintenance,
        isMenuDown,
        resetRequestCount,
        refreshResetRequests,
        approvalCount,
        refreshApprovalCount,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
