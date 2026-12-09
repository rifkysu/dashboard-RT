import React, { useEffect, useMemo, useRef, useState } from 'react';
import api from '../api';
import { useAuth } from '../context/AuthContext';
import { useFeedback } from '../components/Feedback';
import { requireFields, HP_RE, normalizePhone } from '../utils/validation';
import { holidayLabel } from '../utils/holidays';
import useMonthSchedule, { monthDays } from '../hooks/useMonthSchedule';
import RoomDateGrid, { MonthFilter, monthLabel } from '../components/RoomDateGrid';
import MultiDatePicker from '../components/MultiDatePicker';
import MenuStats from '../components/MenuStats';
import { RuangFotoButton, RuangPilihanInfo } from '../components/RuangFoto';
import { RuangPilihKartu, RuangTerpilih, RuangBanner } from '../components/RuangKartu';
import BagianTabs, { useBagian, RuangOptions } from '../components/BagianTabs';
import useRuangInfo, { useDaftarRuang } from '../hooks/useRuangInfo';
import { Link } from 'react-router-dom';
import KontakPicRuang from '../components/KontakPicRuang';
import { exportExcel, tanggalExcel } from '../utils/exportExcel';
import DateInput from '../components/ui/date-input';
import { WARNA_APPROVAL, warnaApproval } from '../utils/ruang';

const dayNames = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
// dateMode 'range' = Tanggal Mulai s/d Sampai Tanggal; 'pick' = pilih beberapa tanggal bebas (loncat-loncat) di kalender.
// jamPerTanggal (khusus mode 'pick'): jam boleh beda tiap tanggal -> jam = { 'YYYY-MM-DD': { start, end } }.
// Ruangan diisi saat form dibuka (daftar ruangan dari server, per bagian).
const emptyForm = {
  title: '',
  nomor_surat: '',
  room: '',
  pic: '',
  pic_phone: '',
  date: '',
  end_date: '',
  start: '',
  end: '',
  status: 'belum',
  dateMode: 'range',
  dates: [],
  jamPerTanggal: false,
  jam: {},
  surat_name: '',
  surat_file_data: '',
};
const MAX_PICKED = 60;
// Booking multi-hari berlaku tiap hari dari `date` s/d `end_date` pada jam yang sama (sama dengan batas di backend).
const MAX_DAYS = 90;

function localDateISO(d = new Date()) {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}
function formatDateLabel(dateString) {
  if (!dateString) return 'Pilih hari';
  const d = new Date(`${dateString}T00:00:00`);
  return `${dayNames[(d.getDay() + 6) % 7]}, ${d.getDate()} ${d.toLocaleString('id-ID', { month: 'short' })}`;
}
function dayCount(from, to) {
  return Math.round((new Date(`${to}T00:00:00`) - new Date(`${from}T00:00:00`)) / 86400000) + 1;
}
function endOf(b) {
  return b.end_date || b.date;
}
function dateRangeLabel(b) {
  const end = endOf(b);
  return end === b.date
    ? formatDateLabel(b.date)
    : `${formatDateLabel(b.date)} – ${formatDateLabel(end)} (${dayCount(b.date, end)} hari)`;
}
// Kalau tanggal mulai digeser melewati tanggal selesai, tanggal selesai ikut disamakan.
// Semua tanggal dari `from` s/d `to` (dipakai saat pindah dari mode rentang ke mode pilih tanggal).
function listDates(from, to) {
  const out = [];
  for (
    let d = new Date(`${from}T00:00:00`);
    localDateISO(d) <= to && out.length < MAX_PICKED;
    d.setDate(d.getDate() + 1)
  )
    out.push(localDateISO(d));
  return out;
}
// Jam satu tanggal di mode jam per tanggal; belum diatur -> jam umum (start/end form).
function jamTanggal(f, d) {
  return f.jam?.[d] || { start: f.start, end: f.end };
}
const pakaiJamPerTanggal = (f) => f.dateMode === 'pick' && f.jamPerTanggal;
function withStartDate(f, date) {
  return { ...f, date, end_date: f.end_date && date && f.end_date < date ? date : f.end_date };
}
// Validasi data booking sebelum dikirim -> daftar pesan untuk popup.
// oldPhone: No. HP PIC tersimpan saat edit. Booking lama banyak berisi '-' -> tidak dipaksa diganti selama tidak diubah.
// picOpsional: Admin/Kabag boleh booking tanpa PIC. Nota dinas tidak lagi wajib (diganti approval per booking).
function validateBooking(f, oldPhone, { picOpsional = false, oldPic } = {}) {
  const perTgl = pakaiJamPerTanggal(f);
  const errors = requireFields([
    ['Topik / agenda', f.title],
    ['Ruangan', f.room],
    ...(picOpsional
      ? []
      : [
          ['Nama PIC', f.pic],
          ['No. HP PIC', f.pic_phone],
        ]),
    ['Tanggal', f.dateMode === 'pick' ? (f.dates.length ? 'ok' : '') : f.date],
    ...(perTgl
      ? []
      : [
          ['Jam mulai', f.start],
          ['Jam selesai', f.end],
        ]),
  ]);
  if (perTgl)
    for (const d of f.dates) {
      const j = jamTanggal(f, d);
      if (!j.start || !j.end) errors.push(`Jam mulai & selesai ${formatDateLabel(d)} wajib diisi.`);
      else if (j.end <= j.start)
        errors.push(`Jam selesai ${formatDateLabel(d)} harus lebih besar dari jam mulai.`);
    }
  // Nama PIC wajib harus berisi huruf (bukan cuma "-"); nilai lama yang tidak diubah tetap diterima.
  if (!picOpsional && f.pic?.trim() && f.pic !== oldPic && !/\p{L}/u.test(f.pic))
    errors.push('Nama PIC harus berisi nama yang valid.');
  if (f.pic_phone && f.pic_phone !== oldPhone && !HP_RE.test(normalizePhone(f.pic_phone)))
    errors.push('No. HP PIC tidak valid (contoh: 081234567890 atau +6281234567890).');
  if (!perTgl && f.start && f.end && f.end <= f.start)
    errors.push('Jam selesai harus lebih besar dari jam mulai.');
  if (f.date && f.end_date && f.end_date < f.date)
    errors.push('Sampai tanggal tidak boleh sebelum tanggal mulai.');
  else if (f.date && f.end_date && dayCount(f.date, f.end_date) > MAX_DAYS)
    errors.push(`Booking maksimal ${MAX_DAYS} hari.`);
  if ((f.nomor_surat || '').length > 100) errors.push('Nomor surat maksimal 100 karakter.');
  return errors;
}
const cutiBersamaLabel = holidayLabel;

export default function RuangRapat() {
  const { user, isAdmin } = useAuth();
  // Admin/Kabag boleh tanpa PIC; role lain wajib Nama PIC & No. HP PIC. Nota dinas tidak lagi wajib: ruangan
  // setiap booking menunggu approval pengelola biro pemilik ruangan (menu Approval Booking).
  const aturan = { picOpsional: isAdmin };
  const { info: ruangInfo } = useRuangInfo();
  const { confirm, alert, toast } = useFeedback();
  // Semua user login boleh menambah booking. Mengedit, mengelola surat, dan membatalkan hanya untuk booking
  // yang dibuatnya sendiri; Admin/Kabag boleh semua (server juga menolak, lihat cekPemilik di backend).
  const canBook = !!user;
  const milikSaya = (b) => !!b && (isAdmin || Number(b.created_by) === Number(user?.id));
  // Jadwal per bulan + infinite scroll (lihat hooks/useMonthSchedule.js).
  // Toggle "Tampilkan yang dibatalkan": booking berstatus batal ikut tampil (abu-abu, dicoret) + alasan.
  const [showCancelled, setShowCancelled] = useState(false),
    [cancelledView, setCancelledView] = useState(null);
  // Daftar ruangan dari server (dikelola admin), ditampilkan per bagian (satuan kerja).
  const { rooms: ROOMS, grup } = useDaftarRuang();
  const [bagian, setBagian, roomsBagian] = useBagian(grup);
  const sched = useMonthSchedule(
    '/ruang-rapat',
    showCancelled ? { include_cancelled: '1' } : undefined,
  );
  const firstToggle = useRef(true);
  useEffect(() => {
    if (firstToggle.current) {
      firstToggle.current = false;
      return;
    }
    sched.reload();
  }, [showCancelled]); // eslint-disable-line react-hooks/exhaustive-deps
  const { items, setItems, loading, error, setError, months } = sched;
  const loadBookings = sched.reload;
  const [showBook, setShowBook] = useState(false),
    [selected, setSelected] = useState(null),
    [mode, setMode] = useState('detail');
  // Tanggal kartu yang diklik di kalender -> otomatis tercentang saat cancel sebagian booking multi-hari.
  const [clickedDate, setClickedDate] = useState(null),
    [cancelDatesOpen, setCancelDatesOpen] = useState(false);
  const [form, setForm] = useState(emptyForm),
    [saving, setSaving] = useState(false);
  // Daftar tidak membawa isi file surat; ambil detail lengkap saat booking dibuka.
  const openBooking = async (x, date = null) => {
    setError('');
    setClickedDate(date);
    try {
      const r = await api.get(`/ruang-rapat/${x.id}`);
      setSelected(r.data.data);
      setMode('detail');
    } catch (e) {
      alert({
        title: 'Gagal memuat detail',
        message: e.response?.data?.message || 'Gagal memuat detail booking.',
        tone: 'error',
      });
    }
  };
  // Modal detail yang lagi kebuka ikut disegarkan tiap `items` ter-update (SSE/polling),
  // supaya kalau orang lain edit booking yang sama, "Terakhir diedit oleh" & data lain
  // di modal langsung berubah tanpa perlu tutup-buka modal.
  const selectedIdRef = useRef(null);
  selectedIdRef.current = selected?.id ?? null;
  useEffect(() => {
    if (!selected) return;
    const fresh = items.find((x) => x.id === selected.id);
    if (fresh && fresh.updated_at === selected.updated_at) return;
    // Tidak ada di minggu ini (mungkin dipindah ke minggu lain atau dibatalkan orang lain) atau
    // sudah berubah -> ambil ulang. Kalau ternyata sudah dihapus, tutup modal supaya tidak diedit.
    const id = selected.id;
    api
      .get(`/ruang-rapat/${id}`)
      .then((r) => setSelected((cur) => (cur && cur.id === id ? r.data.data : cur)))
      .catch((e) => {
        if (e.response?.status !== 404 || selectedIdRef.current !== id) return;
        setSelected(null);
        setCancelDatesOpen(false);
        toast('Booking ini sudah dibatalkan oleh pengguna lain.', 'info');
      });
  }, [items]);

  const saveBooking = async (e) => {
    e.preventDefault();
    if (saving) return;
    const errors = validateBooking(form, undefined, aturan);
    if (errors.length) {
      await alert({
        title: 'Data booking belum lengkap',
        intro: 'Periksa data berikut:',
        message: errors,
        tone: 'warning',
      });
      return;
    }
    setSaving(true);
    try {
      const { dateMode, dates, jamPerTanggal, jam, ...rest } = form;
      const payload =
        dateMode === 'pick'
          ? {
              ...rest,
              date: undefined,
              end_date: undefined,
              // Jam per tanggal: tiap tanggal dikirim bersama jamnya sendiri.
              dates: jamPerTanggal
                ? dates.map((d) => ({ date: d, ...jamTanggal(form, d) }))
                : dates,
              ...(jamPerTanggal ? { start: undefined, end: undefined } : {}),
            }
          : { ...rest, end_date: form.end_date || form.date };
      const r = await api.post('/ruang-rapat', payload);
      const added = [].concat(r.data.data);
      setItems((p) =>
        [...p, ...added].sort((a, b) =>
          `${a.date} ${a.start}`.localeCompare(`${b.date} ${b.start}`),
        ),
      );
      setShowBook(false);
      setForm({ ...emptyForm, date: '' });
      setError('');
      // Approval per booking: booking akun biasa menunggu persetujuan pengelola biro pemilik ruangan.
      const menunggu = added[0]?.approval === 'menunggu';
      toast(
        menunggu
          ? `Booking ${added[0].room}${dateMode === 'pick' ? ` (${dates.length} tanggal)` : ''} diajukan dan menunggu persetujuan pengelola ruangan. Pantau statusnya di menu Approval Booking.`
          : (dateMode === 'pick'
              ? `Ruangan ${form.room} berhasil dibooking untuk ${dates.length} tanggal.`
              : `Ruangan ${added[0].room} berhasil dibooking.`) +
              (r.data.ditolak_otomatis
                ? ` ${r.data.ditolak_otomatis} pengajuan lain yang menunggu di jam yang sama otomatis ditolak.`
                : ''),
      );
    } catch (e) {
      alert({
        title: e.response?.status === 409 ? 'Jadwal bentrok' : 'Gagal menyimpan booking',
        message: e.response?.data?.message || 'Gagal menyimpan booking.',
        tone: e.response?.status === 409 ? 'warning' : 'error',
      });
    } finally {
      setSaving(false);
    }
  };
  const updateSelected = async (payload, successMessage = 'Booking berhasil diperbarui.') => {
    if (saving) return;
    setSaving(true);
    try {
      const r = await api.put(`/ruang-rapat/${selected.id}`, payload);
      setItems((p) => p.map((x) => (x.id === selected.id ? r.data.data : x)));
      setSelected(r.data.data);
      setMode('detail');
      setError('');
      // Jadwal booking yang sudah disetujui diubah -> server mengembalikannya ke antrean approval.
      toast(
        selected.approval === 'disetujui' && r.data.data.approval === 'menunggu'
          ? 'Booking diperbarui. Karena jadwalnya berubah, booking menunggu persetujuan ulang pengelola ruangan.'
          : successMessage,
      );
    } catch (e) {
      alert({
        title: e.response?.status === 409 ? 'Jadwal bentrok' : 'Gagal memperbarui booking',
        message: e.response?.data?.message || 'Gagal memperbarui booking.',
        tone: e.response?.status === 409 ? 'warning' : 'error',
      });
    } finally {
      setSaving(false);
    }
  };
  // Cancel selalu lewat popup (alasan opsional). Data booking tidak dihapus, hanya berstatus batal.
  const cancelBooking = () => {
    if (!selected || saving) return;
    setCancelDatesOpen(true);
  };
  // Cancel seluruh / sebagian tanggal booking. Semua tanggal dicentang = seluruh booking berstatus batal.
  const cancelDates = async (dates, reason) => {
    if (!selected || saving || !dates.length) return;
    setSaving(true);
    try {
      const r = await api.post(`/ruang-rapat/${selected.id}/cancel-dates`, {
        dates,
        reason: reason.trim() || null,
      });
      const { cancelled, bookings, ids = [selected.id] } = r.data.data;
      setItems((p) =>
        [...p.filter((x) => !ids.includes(x.id)), ...bookings].sort((a, b) =>
          `${a.date} ${a.start}`.localeCompare(`${b.date} ${b.start}`),
        ),
      );
      setCancelDatesOpen(false);
      setSelected(null);
      setError('');
      toast(
        cancelled ? 'Booking berhasil dibatalkan.' : `${dates.length} tanggal berhasil dibatalkan.`,
      );
      loadBookings();
    } catch (e) {
      alert({
        title: 'Gagal membatalkan tanggal',
        message: e.response?.data?.message || 'Gagal membatalkan tanggal booking.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  };
  // Export Excel per hari: Tanggal, Ruang Rapat, Nama Rapat, PIC, Nomor Surat. Data diambil langsung dari
  // server sesuai rentang (bukan cuma bulan yang tampil). Default = bulan yang dipilih di filter.
  const [exportRange, setExportRange] = useState(null);
  const [exporting, setExporting] = useState(false);
  const range = exportRange || {
    mulai: `${months[0]}-01`,
    sampai: monthDays(months[0]).slice(-1)[0],
  };
  const exportExcel = async () => {
    const { mulai, sampai } = range;
    if (!mulai || !sampai) {
      alert({
        title: 'Tanggal belum diisi',
        message: 'Isi tanggal mulai dan sampai untuk export.',
        tone: 'warning',
      });
      return;
    }
    if (sampai < mulai) {
      alert({
        title: 'Rentang tanggal salah',
        message: 'Tanggal sampai harus sama atau setelah tanggal mulai.',
        tone: 'warning',
      });
      return;
    }
    if ((new Date(`${sampai}T00:00:00`) - new Date(`${mulai}T00:00:00`)) / 86400000 > 400) {
      alert({
        title: 'Rentang terlalu panjang',
        message: 'Rentang export maksimal 400 hari.',
        tone: 'warning',
      });
      return;
    }
    setExporting(true);
    try {
      const r = await api.get('/ruang-rapat', { params: { from: mulai, to: sampai } });
      // Booking multi-hari dipecah jadi satu baris per hari, LENGKAP dari tanggal mulai s/d selesai
      // (tidak dipotong rentang export: booking 30 Sep–2 Okt tetap tertulis 3 hari walau export September).
      const rows = [];
      for (const x of r.data.data || []) {
        const d = new Date(`${x.date}T00:00:00`);
        const last = endOf(x);
        for (
          let day = localDateISO(d);
          day <= last;
          d.setDate(d.getDate() + 1), day = localDateISO(d)
        )
          rows.push({ ...x, day });
      }
      rows.sort((a, b) =>
        `${a.day} ${a.start} ${a.room}`.localeCompare(`${b.day} ${b.start} ${b.room}`),
      );
      if (!rows.length) {
        alert({
          title: 'Tidak ada data',
          message: 'Tidak ada booking pada rentang tanggal tersebut.',
          tone: 'info',
        });
        return;
      }
      await exportExcel({
        filename: `jadwal_ruang_rapat_${mulai}_sd_${sampai}`,
        sheet: 'Jadwal Ruang Rapat',
        rows,
        columns: [
          { header: 'Tanggal', width: 110, type: 'date', value: (x) => tanggalExcel(x.day) },
          { header: 'Ruang Rapat', width: 180, value: (x) => x.room },
          { header: 'Nama Rapat', width: 300, value: (x) => x.title },
          { header: 'PIC', width: 160, value: (x) => x.pic },
          { header: 'Nomor Surat', width: 200, value: (x) => x.nomor_surat || '-' },
        ],
      });
      setError('');
      toast(`${rows.length} baris jadwal berhasil diexport ke Excel.`);
    } catch (e) {
      alert({
        title: 'Gagal export',
        message: e.response?.data?.message || 'Gagal export jadwal ruang rapat.',
        tone: 'error',
      });
    } finally {
      setExporting(false);
    }
  };
  // Export file surat booking (ZIP) dengan rentang tanggal yang sama. Nomor surat yang sama cukup 1 file (diatur backend).
  const [exportingSurat, setExportingSurat] = useState(false);
  const exportSurat = async () => {
    const { mulai, sampai } = range;
    if (!mulai || !sampai) {
      alert({
        title: 'Tanggal belum diisi',
        message: 'Isi tanggal mulai dan sampai untuk export.',
        tone: 'warning',
      });
      return;
    }
    if (sampai < mulai) {
      alert({
        title: 'Rentang tanggal salah',
        message: 'Tanggal sampai harus sama atau setelah tanggal mulai.',
        tone: 'warning',
      });
      return;
    }
    if ((new Date(`${sampai}T00:00:00`) - new Date(`${mulai}T00:00:00`)) / 86400000 > 400) {
      alert({
        title: 'Rentang terlalu panjang',
        message: 'Rentang export maksimal 400 hari.',
        tone: 'warning',
      });
      return;
    }
    setExportingSurat(true);
    try {
      const r = await api.get('/ruang-rapat/surat-export', {
        params: { from: mulai, to: sampai },
        responseType: 'blob',
      });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `surat_ruang_rapat_${mulai}_sd_${sampai}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('Surat booking berhasil diexport ke ZIP.');
    } catch (e) {
      // Respons error ikut berbentuk Blob karena responseType 'blob' -> baca pesan JSON-nya.
      let message = 'Gagal export surat booking.';
      try {
        message = JSON.parse(await e.response.data.text()).message || message;
      } catch {}
      alert({
        title: e.response?.status === 404 ? 'Tidak ada surat' : 'Gagal export surat',
        message,
        tone: e.response?.status === 404 ? 'info' : 'error',
      });
    } finally {
      setExportingSurat(false);
    }
  };
  // Ringkasan hari ini dari jadwal yang sudah dimuat; hanya valid kalau bulan ini ikut ditampilkan.
  const todayStats = useMemo(() => {
    const today = localDateISO();
    if (!months.includes(today.slice(0, 7))) return null;
    const d = new Date();
    const now = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    // Statistik hanya menghitung booking yang sudah disetujui (pengajuan menunggu belum memakai ruangan).
    const aktif = items.filter((x) => !x.cancelled && x.approval !== 'menunggu');
    const hariIni = aktif.filter((x) => x.date <= today && endOf(x) >= today);
    const berjalan = hariIni.filter((x) => x.start <= now && x.end > now);
    return {
      hariIni: hariIni.length,
      berjalan: berjalan.length,
      ruangDipakai: new Set(berjalan.map((x) => x.room)).size,
      menunggu: items.filter((x) => !x.cancelled && x.approval === 'menunggu' && endOf(x) >= today)
        .length,
    };
  }, [items, months]);
  // Ruangan lama yang sudah dihapus dari daftar tapi masih ada bookingnya hanya tampil di "Semua bagian".
  const roomRows = useMemo(() => {
    if (bagian) return roomsBagian;
    const extra = [
      ...new Set(items.map((x) => x.room).filter((r) => r && !ROOMS.includes(r))),
    ].sort();
    return [...ROOMS, ...extra];
  }, [items, bagian, roomsBagian, ROOMS]);

  return (
    <div className="menu-page menu-ruang-rapat relative">
      <div className="menu-hero mb-6">
        <div>
          <span className="menu-kicker">Biro Umum / Ruang Rapat</span>
          <h1 className="text-3xl font-bold">Jadwal Ruang Rapat</h1>
          <p className="text-sm mt-1">
            Klik sel kosong di kalender untuk booking ruangan & tanggal tersebut, atau klik booking
            untuk mengubah atau membatalkannya. Jadwal diperbarui otomatis.
          </p>
        </div>
        {canBook && (
          <button
            onClick={() => {
              setError('');
              setForm({ ...emptyForm, room: roomsBagian[0] || ROOMS[0], date: localDateISO() });
              setShowBook('ruang');
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-900 text-white text-sm font-semibold rounded-xl hover:bg-slate-800"
          >
            <span className="material-symbols-outlined text-[18px]">add</span>Booking Ruang Rapat
          </button>
        )}
      </div>
      <MenuStats
        items={[
          {
            key: 'hari',
            icon: 'event',
            label: 'Booking Hari Ini',
            value: loading && !items.length ? null : todayStats?.hariIni,
            hint: todayStats ? 'Semua ruangan' : 'Tampilkan bulan ini untuk melihat',
            tone: 'dinas',
          },
          {
            key: 'jalan',
            icon: 'groups',
            label: 'Sedang Berlangsung',
            value: loading && !items.length ? null : todayStats?.berjalan,
            hint: todayStats ? `${todayStats.ruangDipakai} ruang dipakai` : '—',
            tone: 'amber',
          },
          {
            key: 'kosong',
            icon: 'meeting_room',
            label: 'Ruang Kosong Sekarang',
            value:
              (loading && !items.length) || !todayStats
                ? null
                : Math.max(0, ROOMS.length - todayStats.ruangDipakai),
            hint: `Dari ${ROOMS.length} ruang rapat`,
            tone: 'emerald',
          },
          {
            key: 'menunggu',
            icon: 'hourglass_top',
            label: 'Menunggu Approval',
            value: loading && !items.length ? null : todayStats?.menunggu,
            hint: 'Booking mendatang yang ditampilkan',
            tone: 'red',
          },
        ]}
      />
      <div className="bg-white border border-slate-200 rounded-xl p-4 mb-5 shadow-sm">
        <div className="flex flex-wrap items-center gap-3 text-xs font-medium">
          <span className="font-bold text-slate-700 mr-2">Petunjuk warna:</span>
          {Object.entries(WARNA_APPROVAL).map(([k, m]) => (
            <span
              key={k}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full border ${m.badge}`}
            >
              <span className={`w-2.5 h-2.5 rounded-full ${m.dot}`} />
              {m.label}
            </span>
          ))}
          <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border bg-amber-100 text-amber-800 border-amber-200">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
            Cuti Bersama
          </span>
        </div>
      </div>
      <div className="menu-toolbar flex flex-col sm:flex-row sm:items-end justify-end gap-3 mb-4">
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">
            Tanggal mulai export
          </label>
          <DateInput
            aria-label="Tanggal mulai export"
            value={range.mulai}
            onChange={(e) => setExportRange({ ...range, mulai: e.target.value })}
            className="h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-700"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">
            Tanggal sampai export
          </label>
          <DateInput
            aria-label="Tanggal sampai export"
            value={range.sampai}
            onChange={(e) => setExportRange({ ...range, sampai: e.target.value })}
            className="h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-700"
          />
        </div>
        <button
          type="button"
          onClick={exportExcel}
          disabled={exporting}
          className="h-11 px-4 rounded-lg bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-60"
        >
          <span className="material-symbols-outlined text-[18px] align-middle mr-1">download</span>
          {exporting ? 'Menyiapkan...' : 'Export Excel'}
        </button>
        <button
          type="button"
          onClick={exportSurat}
          disabled={exportingSurat}
          title="Unduh semua file surat booking pada rentang tanggal ini (nomor surat yang sama cukup 1 file)"
          className="h-11 px-4 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-60"
        >
          <span className="material-symbols-outlined text-[18px] align-middle mr-1">
            folder_zip
          </span>
          {exportingSurat ? 'Menyiapkan ZIP...' : 'Export Surat (ZIP)'}
        </button>
      </div>
      {error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
          {error}
        </div>
      )}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
        <div className="p-4 border-b flex flex-col xl:flex-row justify-between gap-3 xl:items-center">
          <div>
            <div className="font-bold text-sm">Kalender Booking Ruang Rapat</div>
            <div className="text-xs text-slate-500 mt-1">
              {monthLabel(months[0])}
              {months.length > 1 && ` – ${monthLabel(months[months.length - 1])}`} · ruangan ke
              samping, tanggal ke bawah · gulir untuk bulan berikutnya.
            </div>
          </div>
          <div className="flex flex-col gap-2 xl:items-end">
            <MonthFilter months={months} onSelect={sched.selectMonth} />
            <label
              className={`self-start xl:self-end inline-flex items-center gap-2 px-3 py-1.5 rounded-full border text-xs font-semibold cursor-pointer select-none ${showCancelled ? 'bg-slate-700 text-white border-slate-700' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
            >
              <input
                type="checkbox"
                checked={showCancelled}
                onChange={(e) => setShowCancelled(e.target.checked)}
                className="w-3.5 h-3.5"
              />
              <span className="material-symbols-outlined text-[16px]">event_busy</span>Tampilkan
              yang dibatalkan{showCancelled && ` (${items.filter((x) => x.cancelled).length})`}
            </label>
          </div>
        </div>
        <div className="px-4 py-3 border-b flex flex-wrap items-center gap-2">
          <span className="shrink-0 text-xs font-semibold text-slate-500">Bagian</span>
          <BagianTabs grup={grup} value={bagian} onChange={setBagian} className="flex-1" />
        </div>
        <RoomDateGrid
          months={months}
          rooms={roomRows}
          items={items}
          loading={loading}
          loadingMore={sched.loadingMore}
          hasMore={sched.hasMore}
          onLoadMore={sched.loadMore}
          onAddBooking={
            canBook
              ? (date, room) => {
                  setError('');
                  setForm({ ...emptyForm, room: ROOMS.includes(room) ? room : ROOMS[0], date });
                  setShowBook('form');
                }
              : undefined
          }
          renderItem={(x, date) => {
            if (x.cancelled)
              return (
                <button
                  key={x.id}
                  type="button"
                  onClick={() => setCancelledView(x)}
                  className="w-full text-left border border-dashed border-slate-300 bg-slate-100 text-slate-500 rounded-lg p-2 transition hover:bg-slate-200/70"
                >
                  <div className="flex items-start justify-between gap-1">
                    <span className="text-[10.5px] font-bold line-through">
                      {x.start}–{x.end}
                    </span>
                    <span
                      className={`text-[10.5px] px-1.5 py-0.5 rounded-full border bg-white font-bold ${x.approval === 'ditolak' ? 'border-red-300 text-red-600' : 'border-slate-300 text-slate-600'}`}
                    >
                      {x.approval === 'ditolak' ? 'DITOLAK' : 'DIBATALKAN'}
                    </span>
                  </div>
                  <div className="font-bold text-[11px] mt-1 leading-snug line-through">
                    {x.title}
                  </div>
                  <div className="text-[10.5px] mt-1 font-semibold">♙ {x.pic}</div>
                  <div className="text-[10.5px] mt-1 italic truncate">
                    {x.cancel_reason ? `Alasan: ${x.cancel_reason}` : 'Tanpa alasan'}
                  </div>
                </button>
              );
            const m = warnaApproval(x);
            return (
              <button
                key={x.id}
                type="button"
                onClick={() => openBooking(x, date)}
                className={`w-full text-left border rounded-lg p-2 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${m.card}`}
                title={
                  x.approval === 'menunggu' ? 'Menunggu persetujuan pengelola ruangan' : undefined
                }
              >
                <div className="flex items-start justify-between gap-1">
                  <span className="text-[10.5px] font-bold">
                    {x.start}–{x.end}
                    {endOf(x) !== x.date && (
                      <span className="block font-semibold opacity-75">
                        Hari {dayCount(x.date, date)}/{dayCount(x.date, endOf(x))}
                      </span>
                    )}
                  </span>
                  <span className={`text-[10.5px] px-1.5 py-0.5 rounded-full border ${m.badge}`}>
                    {m.label}
                  </span>
                </div>
                <div className="font-bold text-[11px] mt-1 leading-snug">{x.title}</div>
                <div className="text-[10.5px] mt-1 font-semibold">♙ {x.pic}</div>
              </button>
            );
          }}
        />
      </div>
      {showBook && (
        <BookModal
          form={form}
          setForm={setForm}
          saving={saving}
          error={error}
          aturan={aturan}
          langkahAwal={showBook}
          onClose={() => setShowBook(false)}
          onSubmit={saveBooking}
        />
      )}
      {selected && (
        <BookingModal
          booking={selected}
          aturan={aturan}
          canEdit={milikSaya(selected)}
          mode={milikSaya(selected) ? mode : 'detail'}
          setMode={(m) => {
            setError('');
            setMode(m);
          }}
          saving={saving}
          error={error}
          onClose={() => setSelected(null)}
          onUpdate={updateSelected}
          onCancel={cancelBooking}
        />
      )}
      {cancelledView && (
        <CancelledModal booking={cancelledView} onClose={() => setCancelledView(null)} />
      )}
      {selected && cancelDatesOpen && (
        <CancelDatesModal
          booking={selected}
          initialDate={clickedDate}
          saving={saving}
          onClose={() => setCancelDatesOpen(false)}
          onSubmit={cancelDates}
        />
      )}
    </div>
  );
}

function ModalShell({ children, onClose, wide = false }) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-sm flex overflow-y-auto overscroll-contain p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`m-auto w-full ${wide === 'xl' ? 'max-w-5xl' : wide ? 'max-w-3xl' : 'max-w-xl'} bg-[#f7f9fb] rounded-2xl shadow-2xl overflow-hidden`}
      >
        {children}
      </div>
    </div>
  );
}
function Header({ title, subtitle, onClose, icon = 'event' }) {
  return (
    <div className="bg-white border-b px-6 py-5 flex items-center justify-between">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center">
          <span className="material-symbols-outlined">{icon}</span>
        </div>
        <div>
          <div className="font-bold text-slate-900">{title}</div>
          <div className="text-[11px] text-slate-500">{subtitle}</div>
        </div>
      </div>
      <button onClick={onClose} className="w-9 h-9 rounded-lg hover:bg-slate-100 text-slate-500">
        <span className="material-symbols-outlined">close</span>
      </button>
    </div>
  );
}
// Booking baru dalam dua langkah (seperti aplikasi booking ruangan pada umumnya):
// 'ruang' = pilih ruangan dari kartu bergambar; 'form' = isi agenda, PIC, tanggal & jam dengan kartu ruangan
// terpilih di atasnya. Dibuka dari sel kalender (ruangan sudah jelas) langsung ke langkah 'form'.
function BookModal({
  form,
  setForm,
  saving,
  onClose,
  onSubmit,
  aturan = {},
  langkahAwal = 'form',
}) {
  const [langkah, setLangkah] = useState(langkahAwal);
  const { picOpsional } = aturan;
  if (langkah === 'ruang')
    return (
      <ModalShell onClose={onClose} wide="xl">
        <Header
          title="Pilih Ruang Rapat"
          subtitle="Langkah 1 dari 2 · Pilih ruangan, lalu isi agenda dan waktu"
          onClose={onClose}
          icon="meeting_room"
        />
        <div className="p-6">
          <RuangPilihKartu
            value={form.room}
            onPilih={(room) => {
              setForm((f) => ({ ...f, room }));
              setLangkah('form');
            }}
          />
        </div>
      </ModalShell>
    );
  const perTgl = pakaiJamPerTanggal(form);
  const setJam = (d, k, v) =>
    setForm((f) => ({ ...f, jam: { ...f.jam, [d]: { ...jamTanggal(f, d), [k]: v } } }));
  const opsional = picOpsional ? (
    <span className="font-normal text-slate-500"> (opsional)</span>
  ) : null;
  return (
    <ModalShell onClose={onClose} wide>
      <Header
        title="Book Ruangan Rapat"
        subtitle={
          langkahAwal === 'ruang'
            ? 'Langkah 2 dari 2 · Isi agenda, PIC, nomor HP PIC, dan waktu'
            : 'Isi agenda, PIC, nomor HP PIC, dan waktu'
        }
        onClose={onClose}
      />
      <form noValidate onSubmit={onSubmit} className="p-6 space-y-5">
        <RuangTerpilih room={form.room} onGanti={() => setLangkah('ruang')} />
        <KontakPicRuang room={form.room} />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Topik / Agenda">
            <input
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
              placeholder="Contoh: Rapat Koordinasi"
            />
          </Field>
          <Field label="Nomor Surat">
            <input
              value={form.nomor_surat}
              onChange={(e) => setForm({ ...form, nomor_surat: e.target.value })}
              maxLength="100"
              className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
              placeholder="Opsional — contoh: B-123/BU/IX/2026"
            />
          </Field>
          <Field label={<>Nama PIC{opsional}</>}>
            <input
              required={!picOpsional}
              value={form.pic}
              onChange={(e) => setForm({ ...form, pic: e.target.value })}
              className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
              placeholder="Nama penanggung jawab"
            />
          </Field>
          <Field label={<>No. HP PIC{opsional}</>}>
            <input
              required={!picOpsional}
              value={form.pic_phone}
              onChange={(e) =>
                setForm({ ...form, pic_phone: e.target.value.replace(/[^0-9+ -]/g, '') })
              }
              maxLength="30"
              className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
              placeholder="Contoh: 081234567890"
            />
          </Field>
          <div className="md:col-span-2">
            <div
              className="flex items-center gap-1.5 mb-2"
              role="group"
              aria-label="Cara memilih tanggal"
            >
              <button
                type="button"
                onClick={() =>
                  setForm((f) =>
                    f.dateMode === 'range'
                      ? f
                      : { ...f, dateMode: 'range', date: f.dates[0] || f.date, end_date: '' },
                  )
                }
                aria-pressed={form.dateMode !== 'pick'}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border ${form.dateMode !== 'pick' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
              >
                Rentang tanggal
              </button>
              <button
                type="button"
                onClick={() =>
                  setForm((f) =>
                    f.dateMode === 'pick'
                      ? f
                      : {
                          ...f,
                          dateMode: 'pick',
                          dates: f.date
                            ? listDates(
                                f.date,
                                f.end_date && f.end_date > f.date ? f.end_date : f.date,
                              )
                            : [],
                        },
                  )
                }
                aria-pressed={form.dateMode === 'pick'}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border ${form.dateMode === 'pick' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
              >
                Pilih beberapa tanggal
              </button>
            </div>
            {form.dateMode === 'pick' ? (
              <>
                <MultiDatePicker
                  value={form.dates}
                  onChange={(dates) => setForm((f) => ({ ...f, dates }))}
                  max={MAX_PICKED}
                />
                <label className="mt-2 inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={form.jamPerTanggal}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        jamPerTanggal: e.target.checked,
                        // Saat diaktifkan, tiap tanggal mulai dari jam umum yang sudah diisi.
                        jam: e.target.checked
                          ? Object.fromEntries(f.dates.map((d) => [d, jamTanggal(f, d)]))
                          : f.jam,
                      }))
                    }
                    className="w-4 h-4 accent-slate-900"
                  />
                  Jam berbeda tiap tanggal
                </label>
                <p className="text-[11px] text-slate-500 mt-1">
                  {form.jamPerTanggal
                    ? 'Atur jam mulai & selesai untuk masing-masing tanggal di bawah.'
                    : 'Jam sama untuk semua tanggal.'}{' '}
                  Tanggal berurutan dengan jam yang sama otomatis digabung jadi satu booking.
                </p>
                {perTgl && (
                  <JamPerTanggal
                    form={form}
                    setJam={setJam}
                    onSamakan={(j) =>
                      setForm((f) => ({
                        ...f,
                        start: j.start,
                        end: j.end,
                        jam: Object.fromEntries(f.dates.map((d) => [d, { ...j }])),
                      }))
                    }
                  />
                )}
              </>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field label="Hari / Tanggal Mulai">
                  <DateInput
                    required
                    value={form.date}
                    onChange={(e) => setForm(withStartDate(form, e.target.value))}
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
                  />
                  {form.date && (
                    <p className="text-[11px] text-slate-500 mt-1">{formatDateLabel(form.date)}</p>
                  )}
                  {form.date && cutiBersamaLabel(form.date) && (
                    <p className="text-[11px] text-amber-700 font-semibold mt-1">
                      ⚠ {cutiBersamaLabel(form.date)} (Cuti Bersama)
                    </p>
                  )}
                </Field>
                <Field label="Sampai Tanggal">
                  <DateInput
                    value={form.end_date}
                    min={form.date || undefined}
                    onChange={(e) => setForm({ ...form, end_date: e.target.value })}
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    {form.date && form.end_date && form.end_date > form.date
                      ? `${dayCount(form.date, form.end_date)} hari · jam yang sama setiap hari`
                      : 'Kosongkan jika hanya 1 hari'}
                  </p>
                </Field>
              </div>
            )}
          </div>
          {!perTgl && (
            <>
              <Field label="Jam Mulai">
                <input
                  required
                  type="time"
                  value={form.start}
                  onChange={(e) => setForm({ ...form, start: e.target.value })}
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
                />
              </Field>
              <Field label="Jam Selesai">
                <input
                  required
                  type="time"
                  value={form.end}
                  onChange={(e) => setForm({ ...form, end: e.target.value })}
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
                />
              </Field>
            </>
          )}
        </div>
        <div className="rounded-xl bg-slate-100 p-4 text-xs text-slate-600">
          <b>Warna di tabel:</b> Merah — menunggu approval pengelola ruangan; Hijau — sudah
          disetujui. Bila ada booking lain di ruangan & jam yang sama, yang disetujui lebih dulu
          mendapat slot dan pengajuan lain otomatis ditolak (hilang dari tabel).
        </div>
        <div className="flex justify-end gap-2 border-t pt-4">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-lg border bg-white text-sm font-semibold"
          >
            Batal
          </button>
          <button
            disabled={saving}
            className="px-5 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-semibold disabled:opacity-50"
          >
            {saving ? 'Menyimpan...' : 'Pesan Ruangan'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
// Daftar tanggal pilihan dengan jam masing-masing (mode "Jam berbeda tiap tanggal").
function JamPerTanggal({ form, setJam, onSamakan }) {
  if (!form.dates.length)
    return <p className="mt-2 text-[11px] text-slate-500">Pilih tanggal dulu di kalender.</p>;
  const pertama = jamTanggal(form, form.dates[0]);
  return (
    <div className="mt-3 rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
      {form.dates.map((d) => {
        const j = jamTanggal(form, d);
        const salah = j.start && j.end && j.end <= j.start;
        return (
          <div key={d} className="flex flex-wrap items-center gap-2 px-3 py-2">
            <div className="w-36 shrink-0 text-xs font-semibold text-slate-800">
              {formatDateLabel(d)}
              {cutiBersamaLabel(d) && (
                <div className="text-[10.5px] font-semibold text-amber-700">
                  ⚠ {cutiBersamaLabel(d)}
                </div>
              )}
            </div>
            <input
              type="time"
              aria-label={`Jam mulai ${formatDateLabel(d)}`}
              value={j.start}
              onChange={(e) => setJam(d, 'start', e.target.value)}
              className="h-9 px-2 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
            />
            <span className="text-xs text-slate-400">s/d</span>
            <input
              type="time"
              aria-label={`Jam selesai ${formatDateLabel(d)}`}
              value={j.end}
              onChange={(e) => setJam(d, 'end', e.target.value)}
              className={`h-9 px-2 rounded-lg border bg-white text-sm outline-none focus:border-slate-900 ${salah ? 'border-red-400' : 'border-slate-300'}`}
            />
            {salah && (
              <span className="text-[11px] text-red-600">Jam selesai harus lebih besar</span>
            )}
          </div>
        );
      })}
      {form.dates.length > 1 && (
        <div className="px-3 py-2 bg-slate-50 rounded-b-xl">
          <button
            type="button"
            disabled={!pertama.start || !pertama.end}
            onClick={() => onSamakan(pertama)}
            className="text-xs font-semibold text-blue-700 hover:underline disabled:opacity-50 disabled:no-underline"
          >
            Samakan semua dengan jam {formatDateLabel(form.dates[0])}
          </button>
        </div>
      )}
    </div>
  );
}
function BookingModal({
  booking,
  aturan = {},
  canEdit,
  mode,
  setMode,
  saving,
  error,
  onClose,
  onUpdate,
  onCancel,
}) {
  const { alert } = useFeedback();
  const { grup } = useDaftarRuang();
  const [form, setForm] = useState({
    title: booking.title || '',
    nomor_surat: booking.nomor_surat || '',
    room: booking.room || '',
    pic: booking.pic || '',
    pic_phone: booking.pic_phone || '',
    date: booking.date || '',
    end_date: endOf(booking) || '',
    start: booking.start || '',
    end: booking.end || '',
  });
  const saveEdit = async () => {
    const errors = validateBooking(form, booking.pic_phone || '', {
      picOpsional: aturan.picOpsional,
      oldPic: booking.pic || '',
    });
    if (errors.length) {
      await alert({
        title: 'Data booking belum lengkap',
        intro: 'Periksa data berikut:',
        message: errors,
        tone: 'warning',
      });
      return;
    }
    onUpdate(
      {
        title: form.title,
        nomor_surat: form.nomor_surat,
        room: form.room,
        pic: form.pic,
        ...(form.pic_phone !== (booking.pic_phone || '')
          ? { pic_phone: normalizePhone(form.pic_phone) }
          : {}),
        date: form.date,
        end_date: form.end_date || form.date,
        start: form.start,
        end: form.end,
      },
      'Perubahan booking berhasil disimpan.',
    );
  };
  const liveMeta = warnaApproval(booking);
  return (
    <ModalShell onClose={onClose} wide>
      <Header
        title="Detail Booking Ruang Rapat"
        subtitle="Edit atau batalkan booking"
        onClose={onClose}
        icon="calendar_month"
      />
      <div className="p-6 space-y-5">
        {!canEdit && !booking.cancelled && (
          <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
            <span className="material-symbols-outlined text-[18px] text-slate-500">lock</span>
            <span>
              Booking ini dibuat oleh pengguna lain. Hanya pembuatnya atau Admin/Kabag yang bisa
              mengubah atau membatalkannya.
            </span>
          </div>
        )}
        {canEdit && (
          <div className="flex gap-2 border-b pb-3">
            <button
              onClick={() => setMode('detail')}
              className={`px-3 py-2 rounded-lg text-xs font-semibold ${mode === 'detail' ? 'bg-slate-900 text-white' : 'bg-white border'}`}
            >
              Detail
            </button>
            <button
              onClick={() => setMode('edit')}
              className={`px-3 py-2 rounded-lg text-xs font-semibold ${mode === 'edit' ? 'bg-blue-600 text-white' : 'bg-white border'}`}
            >
              Edit Booking
            </button>
            <button
              onClick={onCancel}
              disabled={saving}
              className="ml-auto px-3 py-2 rounded-lg text-xs font-semibold bg-red-600 text-white"
            >
              Cancel Booking
            </button>
          </div>
        )}
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
            {error}
          </div>
        )}
        {mode === 'edit' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Topik / Agenda">
              <input
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="w-full h-11 px-3 rounded-lg border bg-white text-sm"
              />
            </Field>
            <Field label="Nomor Surat">
              <input
                value={form.nomor_surat}
                onChange={(e) => setForm({ ...form, nomor_surat: e.target.value })}
                maxLength="100"
                placeholder="Opsional"
                className="w-full h-11 px-3 rounded-lg border bg-white text-sm"
              />
            </Field>
            <Field label="Nama PIC">
              <input
                value={form.pic}
                onChange={(e) => setForm({ ...form, pic: e.target.value })}
                className="w-full h-11 px-3 rounded-lg border bg-white text-sm"
              />
            </Field>
            <Field label="No. HP PIC">
              <input
                value={form.pic_phone}
                onChange={(e) =>
                  setForm({ ...form, pic_phone: e.target.value.replace(/[^0-9+ -]/g, '') })
                }
                maxLength="30"
                className="w-full h-11 px-3 rounded-lg border bg-white text-sm"
              />
            </Field>
            <Field label="Ruangan">
              <select
                value={form.room}
                onChange={(e) => setForm({ ...form, room: e.target.value })}
                className="w-full h-11 px-3 rounded-lg border bg-white text-sm"
              >
                <RuangOptions grup={grup} value={form.room} />
              </select>
            </Field>
            <RuangPilihanInfo room={form.room} />
            <KontakPicRuang room={form.room} />
            <Field label="Tanggal Mulai">
              <DateInput
                value={form.date}
                onChange={(e) => setForm(withStartDate(form, e.target.value))}
                className="w-full h-11 px-3 rounded-lg border bg-white text-sm"
              />
            </Field>
            <Field label="Sampai Tanggal">
              <DateInput
                value={form.end_date}
                min={form.date || undefined}
                onChange={(e) => setForm({ ...form, end_date: e.target.value })}
                className="w-full h-11 px-3 rounded-lg border bg-white text-sm"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                {form.date && form.end_date && form.end_date > form.date
                  ? `${dayCount(form.date, form.end_date)} hari`
                  : 'Kosongkan jika hanya 1 hari'}
              </p>
            </Field>
            <Field label="Jam Mulai">
              <input
                type="time"
                value={form.start}
                onChange={(e) => setForm({ ...form, start: e.target.value })}
                className="w-full h-11 px-3 rounded-lg border bg-white text-sm"
              />
            </Field>
            <Field label="Jam Selesai">
              <input
                type="time"
                value={form.end}
                onChange={(e) => setForm({ ...form, end: e.target.value })}
                className="w-full h-11 px-3 rounded-lg border bg-white text-sm"
              />
            </Field>
            <div className="md:col-span-2 flex justify-end">
              <button
                disabled={saving}
                onClick={saveEdit}
                className="px-5 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-semibold"
              >
                {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <RuangBanner room={booking.room}>
              <span
                className={`px-3 py-1 rounded-full border text-xs font-bold shadow ${liveMeta.badge}`}
              >
                {liveMeta.label}
              </span>
            </RuangBanner>
            <div className={`rounded-xl border p-5 ${liveMeta.card}`}>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="font-bold text-lg">{booking.title}</div>
                  <div className="text-sm mt-1">
                    ✉ No. Surat: <b>{booking.nomor_surat || '-'}</b>
                  </div>
                  <div className="text-sm mt-2">
                    {dateRangeLabel(booking)} · {booking.start}–{booking.end}
                  </div>
                  <div className="text-sm mt-1">▣ {booking.room}</div>
                  <div className="text-sm mt-1 font-semibold">♙ PIC: {booking.pic}</div>
                  <div className="text-sm mt-1 font-semibold">
                    ☎ No. HP PIC: {booking.pic_phone || '-'}
                  </div>
                  <KontakPicRuang room={booking.room} compact className="mt-2" />
                  {booking.guest_name && (
                    <div className="text-xs mt-2 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/70 border border-black/10">
                      <span className="material-symbols-outlined text-[14px]">account_circle</span>
                      Diajukan tamu lewat Google: <b>{booking.guest_name}</b> ·{' '}
                      {booking.guest_email}
                    </div>
                  )}
                  <StatusApproval booking={booking} />
                </div>
              </div>
              <div className="mt-4 pt-4 border-t border-black/10 text-xs opacity-75">
                🕓 Terakhir diedit oleh <b>{booking.updated_by_name || '—'}</b>
                {booking.updated_at && (
                  <>
                    {' '}
                    ·{' '}
                    {new Date(booking.updated_at).toLocaleString('id-ID', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </>
                )}
              </div>
              {canEdit && (
                <div className="mt-5 flex gap-2">
                  <button
                    onClick={() => setMode('edit')}
                    className="px-4 py-2.5 rounded-lg bg-blue-600 text-white text-xs font-semibold"
                  >
                    Edit Booking
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </ModalShell>
  );
}
function CancelDatesModal({ booking, initialDate, saving, onClose, onSubmit }) {
  // Tanggal booking ini dulu; lalu diganti semua tanggal dalam satu pengajuan (tanggal loncat-loncat /
  // pecahan cancel sebelumnya) dari server, supaya semuanya bisa dicentang dari popup yang sama.
  const ownDays = useMemo(() => {
    const out = [];
    const d = new Date(`${booking.date}T00:00:00`);
    const end = endOf(booking);
    while (localDateISO(d) <= end) {
      out.push(localDateISO(d));
      d.setDate(d.getDate() + 1);
    }
    return out;
  }, [booking]);
  const [days, setDays] = useState(ownDays);
  const [groupCount, setGroupCount] = useState(1);
  useEffect(() => {
    let alive = true;
    api
      .get(`/ruang-rapat/${booking.id}/group-dates`)
      .then((r) => {
        if (!alive || !r.data.data.dates.length) return;
        setDays(r.data.data.dates);
        setGroupCount(r.data.data.bookings);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [booking.id]);
  const single = days.length === 1;
  const [picked, setPicked] = useState(
    () =>
      new Set(
        ownDays.length === 1
          ? ownDays
          : initialDate && ownDays.includes(initialDate)
            ? [initialDate]
            : [],
      ),
  );
  const [reason, setReason] = useState('');
  const toggle = (d) =>
    setPicked((p) => {
      const n = new Set(p);
      n.has(d) ? n.delete(d) : n.add(d);
      return n;
    });
  const all = picked.size === days.length;
  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-900/55 backdrop-blur-sm flex overflow-y-auto overscroll-contain p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="m-auto w-full max-w-md bg-[#f7f9fb] rounded-2xl shadow-2xl overflow-hidden">
        <Header
          title={single ? 'Batalkan Booking' : 'Batalkan Tanggal Booking'}
          subtitle={`${booking.title} · ${booking.room} · ${booking.start}–${booking.end}`}
          onClose={onClose}
          icon="event_busy"
        />
        <div className="p-6 space-y-4">
          {single ? (
            <p className="text-sm text-slate-700">
              Booking pada{' '}
              <b>
                {formatDateLabel(days[0])} {new Date(`${days[0]}T00:00:00`).getFullYear()}
              </b>{' '}
              akan dibatalkan. Data booking tetap tersimpan dengan status <b>Dibatalkan</b>.
            </p>
          ) : (
            <>
              <p className="text-xs text-slate-600">
                Centang tanggal yang ingin dibatalkan. Tanggal lain tetap terbooking dengan data &
                surat yang sama.
                {groupCount > 1 && (
                  <>
                    {' '}
                    Daftar ini berisi <b>semua tanggal dalam satu pengajuan</b> ({days.length}{' '}
                    tanggal), termasuk yang tidak berurutan.
                  </>
                )}
              </p>
              <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={all}
                  onChange={() => setPicked(all ? new Set() : new Set(days))}
                  className="w-4 h-4"
                />
                Pilih semua ({days.length} hari)
              </label>
              <div className="max-h-60 overflow-y-auto space-y-2 pr-1">
                {days.map((d) => {
                  const on = picked.has(d);
                  const cuti = cutiBersamaLabel(d);
                  return (
                    <label
                      key={d}
                      className={`flex items-center gap-3 px-3 py-2.5 rounded-lg border cursor-pointer text-sm ${on ? 'bg-red-50 border-red-300 text-red-800' : 'bg-white border-slate-200'}`}
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => toggle(d)}
                        className="w-4 h-4"
                      />
                      <span className="font-semibold">
                        {formatDateLabel(d)} {new Date(`${d}T00:00:00`).getFullYear()}
                      </span>
                      {cuti && (
                        <span className="text-[11px] text-amber-700 font-semibold">{cuti}</span>
                      )}
                      {on && <span className="ml-auto text-[11px] font-bold">DIBATALKAN</span>}
                    </label>
                  );
                })}
              </div>
              {all && (
                <p className="text-xs font-semibold text-red-700">
                  Semua tanggal dipilih — seluruh booking akan berstatus Dibatalkan.
                </p>
              )}
            </>
          )}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Alasan pembatalan <span className="font-normal text-slate-400">(opsional)</span>
            </label>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Contoh: Rapat diundur ke minggu depan"
              className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900 resize-none"
            />
            <div className="text-[11px] text-slate-400 text-right mt-0.5">{reason.length}/500</div>
          </div>
          <div className="flex justify-end gap-2 border-t pt-4">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-lg border bg-white text-sm font-semibold"
            >
              Tidak
            </button>
            <button
              type="button"
              disabled={saving || !picked.size}
              onClick={() =>
                onSubmit(
                  days.filter((d) => picked.has(d)),
                  reason,
                )
              }
              className="px-5 py-2.5 rounded-lg bg-red-600 text-white text-sm font-semibold disabled:opacity-50"
            >
              {saving
                ? 'Memproses...'
                : single
                  ? 'Ya, Batalkan Booking'
                  : all
                    ? 'Batalkan Semua'
                    : `Batalkan ${picked.size} Tanggal`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
// Detail booking berstatus batal (baca saja): siapa & kapan membatalkan, serta alasannya.
function CancelledModal({ booking, onClose }) {
  return (
    <ModalShell onClose={onClose}>
      <Header
        title="Booking Dibatalkan"
        subtitle="Data tetap tersimpan di database dengan status batal"
        onClose={onClose}
        icon="event_busy"
      />
      <div className="p-6 space-y-4">
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-100 p-5 text-slate-700">
          <div className="flex items-start justify-between gap-3">
            <div className="font-bold text-lg line-through">{booking.title}</div>
            <span className="px-3 py-1.5 rounded-full border border-slate-300 bg-white text-xs font-bold text-slate-600 shrink-0">
              DIBATALKAN
            </span>
          </div>
          <div className="text-sm mt-2">
            ✉ No. Surat: <b>{booking.nomor_surat || '-'}</b>
          </div>
          <div className="text-sm mt-1">
            {dateRangeLabel(booking)} · {booking.start}–{booking.end}
          </div>
          <div className="text-sm mt-1 flex flex-wrap items-center gap-x-2">
            ▣ {booking.room}
            <RuangFotoButton
              room={booking.room}
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"
            >
              <span className="material-symbols-outlined text-[15px]">photo_library</span>Lihat foto
              & fasilitas
            </RuangFotoButton>
          </div>
          <div className="text-sm mt-1 font-semibold">
            ♙ PIC: {booking.pic} · ☎ {booking.pic_phone || '-'}
          </div>
        </div>
        <div className="rounded-xl border border-red-200 bg-red-50 p-4">
          <div className="text-xs font-bold text-red-800 uppercase tracking-wide">
            {booking.approval === 'ditolak' ? 'Alasan penolakan' : 'Alasan pembatalan'}
          </div>
          <p
            className={`text-sm mt-1.5 whitespace-pre-wrap break-words ${booking.cancel_reason ? 'text-red-900' : 'text-red-700/70 italic'}`}
          >
            {booking.cancel_reason || 'Tidak ada alasan yang diisi.'}
          </p>
          <div className="text-xs text-red-800/80 mt-3">
            🕓 {booking.approval === 'ditolak' ? 'Ditolak' : 'Dibatalkan'} oleh{' '}
            <b>{booking.cancelled_by_name || '—'}</b>
            {booking.cancelled_at && (
              <>
                {' '}
                ·{' '}
                {new Date(booking.cancelled_at).toLocaleString('id-ID', {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
              </>
            )}
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-lg border bg-white text-sm font-semibold"
          >
            Tutup
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
function Field({ label, children }) {
  return (
    <div>
      <label className="block text-xs font-bold text-slate-700 mb-1.5">{label}</label>
      {children}
    </div>
  );
}

// Status approval booking di detail: menunggu (siapa yang memutus) / disetujui (oleh siapa + catatan).
function StatusApproval({ booking }) {
  if (!booking?.approval || booking.cancelled) return null;
  if (booking.approval === 'menunggu')
    return (
      <div className="text-xs mt-2 flex items-start gap-1.5 px-2.5 py-2 rounded-lg border border-amber-300 bg-amber-50 text-amber-900">
        <span className="material-symbols-outlined text-[16px]">hourglass_top</span>
        <span>
          <b>Menunggu approval</b> pengelola ruang rapat biro pemilik ruangan. Bila ada pengajuan
          lain di jam yang sama, yang disetujui lebih dulu mendapat slot dan yang lain otomatis
          ditolak. Statusnya bisa dipantau di menu{' '}
          <Link to="/approval-booking" className="font-semibold underline">
            Approval Booking
          </Link>
          .
        </span>
      </div>
    );
  return (
    <div className="text-xs mt-2 inline-flex items-start gap-1.5 px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800">
      <span className="material-symbols-outlined text-[16px]">verified</span>
      <span>
        Disetujui{booking.approval_oleh_name ? ` oleh ${booking.approval_oleh_name}` : ''}
        {booking.approval_catatan ? ` — “${booking.approval_catatan}”` : ''}
      </span>
    </div>
  );
}
