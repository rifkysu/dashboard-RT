import { isAdminRole, isRuangRole } from '../context/AuthContext';

// Approval per booking ruang rapat (sama dengan backend/src/approvalBooking.js):
// setiap booking 'menunggu' sampai disetujui Pengelola Ruang Rapat biro pemilik ruangan atau Admin/Kabag.
// Booking yang dibuat pemberi approval ruangan itu sendiri langsung 'disetujui'. Ditolak = slot dilepas.

export const STATUS_APPROVAL = {
  menunggu: {
    label: 'Menunggu approval',
    pendek: 'Menunggu',
    cls: 'bg-amber-50 text-amber-800 border-amber-200',
    icon: 'hourglass_top',
  },
  disetujui: {
    label: 'Disetujui',
    pendek: 'Disetujui',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    icon: 'verified',
  },
  ditolak: {
    label: 'Ditolak',
    pendek: 'Ditolak',
    cls: 'bg-red-50 text-red-700 border-red-200',
    icon: 'block',
  },
  batal: {
    label: 'Dibatalkan',
    pendek: 'Dibatalkan',
    cls: 'bg-slate-100 text-slate-600 border-slate-300',
    icon: 'event_busy',
  },
};

export const samaBiro = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  !!a.trim() &&
  a.trim().toLowerCase() === b.trim().toLowerCase();

// Akun ini memutus approval (Admin/Kabag = semua ruangan; Pengelola Ruang Rapat = ruangan biro-nya).
export const pemberiApproval = (user) =>
  isAdminRole(user?.role) || (isRuangRole(user?.role) && !!user?.ruang_satker?.trim());

// Boleh memutus booking di ruangan milik biro `satker`? -> booking akun ini di sana langsung disetujui.
export const bolehApprove = (user, satker) =>
  isAdminRole(user?.role) || (isRuangRole(user?.role) && samaBiro(user?.ruang_satker, satker));
