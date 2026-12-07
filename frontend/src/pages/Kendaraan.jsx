import React, { useEffect, useMemo, useRef, useState } from 'react';
import api from '../api';
import { useAuth } from '../context/AuthContext';
import { useFeedback } from '../components/Feedback';
import { requireFields, validateVehicleDates } from '../utils/validation';
import DocumentViewer from '../components/DocumentViewer';
import { verifyFileIsGenuine } from '../utils/fileSignature';
import { compressImage } from '../utils/imageCompress';
import SlideTransition from '../components/SlideTransition';
import useLive from '../hooks/useLive';
import MenuStats from '../components/MenuStats';
import DateInput from '../components/ui/date-input';
import PinjamKendaraan from '../components/PinjamKendaraan';

const JENIS_OPTIONS = ['Roda 2', 'Roda 4', 'Roda 6'];
const NAMA_BARANG_OPTIONS = [
  'Sedan',
  'Jeep',
  'Station Wagon',
  'Micro Bus',
  'Mini Bus',
  'Pick Up',
  'Mobil Ambulance',
  'Kendaraan Bermotor Khusus Lainnya',
  'Sepeda Motor',
];
const STATUS_OPTIONS = ['Tersedia', 'Digunakan', 'Servis'];
const pill = {
  Tersedia: 'bg-blue-100 text-slate-700',
  Digunakan: 'bg-slate-200 text-slate-700',
  Servis: 'bg-red-100 text-red-700',
};
const MAX_PHOTOS = 6;
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_DOCUMENT_BYTES = 12 * 1024 * 1024;
const emptyForm = {
  nama_barang: '',
  merk: '',
  tipe: '',
  no_bpkb: '',
  plate: '',
  plat_khusus: '',
  jenis: 'Roda 4',
  sub: '',
  status: 'Tersedia',
  tanggal_perolehan: '',
  masa_berlaku_stnk: '',
  waktu_pajak: '',
  photos: [],
  bpkb_document_name: '',
  bpkb_document_file_data: '',
  stnk_document_name: '',
  stnk_document_file_data: '',
};

// Baca file PDF jadi data URL, sekalian cek magic number-nya beneran PDF asli
// (bukan script/file lain yang cuma diganti nama/ekstensi).
async function readPdf(file) {
  // Sebagian browser di Windows tidak memberi MIME type untuk PDF (file.type kosong),
  // jadi terima juga file berekstensi .pdf -- isi aslinya tetap dicek lewat magic number.
  const looksPdf = file.type === 'application/pdf' || (!file.type && /\.pdf$/i.test(file.name));
  if (!looksPdf) throw new Error('Dokumen harus berformat PDF.');
  if (file.size > MAX_DOCUMENT_BYTES) throw new Error('Ukuran dokumen maksimal 12MB.');
  if (!(await verifyFileIsGenuine(file)))
    throw new Error('File yang diupload tidak terdeteksi sebagai PDF asli.');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(
        String(reader.result).replace(/^data:[^;,]*;base64,/, 'data:application/pdf;base64,'),
      );
    reader.onerror = () => reject(new Error('Gagal membaca file.'));
    reader.readAsDataURL(file);
  });
}

// Batas ukuran JSON di backend 25MB (lihat backend/src/index.js). Cek total
// dokumen + foto sebelum dikirim supaya pengguna dapat pesan yang jelas.
const MAX_PAYLOAD_CHARS = 24 * 1024 * 1024;
const payloadSize = (form) =>
  ['bpkb', 'stnk'].reduce((sum, f) => sum + (form[`${f}_document_file_data`] || '').length, 0) +
  form.photos.reduce((sum, p) => sum + (p.data || '').length, 0);
const fmtDate = (v) =>
  v
    ? new Date(`${v}T00:00:00`).toLocaleDateString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
    : '-';
// Tanggal hari ini versi lokal (bukan UTC) untuk batas maksimal input tanggal service.
const fmtDateTime = (v) =>
  v
    ? new Date(v).toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '-';
// "baru saja", "5 menit lalu", "2 jam lalu", ... -- dihitung ulang tiap 30 detik di modal Detail.
function relativeTime(v, now) {
  const sec = Math.max(0, Math.round((now - new Date(v).getTime()) / 1000));
  if (sec < 60) return 'baru saja';
  if (sec < 3600) return `${Math.floor(sec / 60)} menit lalu`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} jam lalu`;
  return `${Math.floor(sec / 86400)} hari lalu`;
}
const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export default function Kendaraan() {
  const { isAdmin, user } = useAuth();
  const { alert, toast } = useFeedback();
  // Tambah/ubah/hapus/service hanya Admin/Kabag; karyawan & PIC hanya bisa melihat data dan detail.
  const canAdd = isAdmin;
  const canManage = isAdmin;
  const [tab, setTab] = useState('Roda 4');
  const [show, setShow] = useState(false);
  const [detail, setDetail] = useState(null);
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState(emptyForm);
  const [search, setSearch] = useState('');
  const [filterMerek, setFilterMerek] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterTahun, setFilterTahun] = useState('');
  const [openFilter, setOpenFilter] = useState(null);
  const [viewer, setViewer] = useState({ open: false, name: '', data: '' });
  const [saving, setSaving] = useState(false);
  const [busyDoc, setBusyDoc] = useState(null);
  const [openingId, setOpeningId] = useState(null);
  // Modal Peminjaman: { id, kembalikanId? } -- semua pegawai boleh meminjam; kembalikanId = langsung
  // buka form pengembalian (tombol Kembalikan di tabel, hanya pembuat peminjaman / Admin/Kabag).
  const [pinjam, setPinjam] = useState(null);
  const bolehKembalikan = (p) => Boolean(p) && (isAdmin || p.created_by === user?.id);

  // silent = muat ulang dari sinyal live: tanpa status "memuat" dan tanpa pesan error.
  async function load(silent = false) {
    try {
      if (silent !== true) setLoading(true);
      const r = await api.get('/kendaraan');
      setData(r.data.data || []);
      if (silent !== true) setError('');
    } catch (e) {
      if (silent !== true) setError(e.response?.data?.message || 'Gagal memuat data kendaraan.');
    } finally {
      if (silent !== true) setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, []);
  // Realtime: perubahan dari pengguna lain langsung muncul tanpa refresh -- termasuk modal Detail
  // yang sedang terbuka (data, "Terakhir diedit oleh", dan jamnya ikut diperbarui).
  const detailIdRef = useRef(null);
  detailIdRef.current = detail?.id ?? null;
  async function refreshDetail() {
    const id = detailIdRef.current;
    if (!id) return;
    try {
      const res = await api.get(`/kendaraan/${id}`);
      setDetail((d) => (d && d.id === id ? res.data.data : d));
    } catch (err) {
      if (err.response?.status === 404 && detailIdRef.current === id) {
        setDetail(null);
        toast('Kendaraan ini sudah dihapus oleh pengguna lain.', 'info');
      }
    }
  }
  useLive('kendaraan', () => {
    load(true);
    refreshDetail();
  });

  async function save(e) {
    e.preventDefault();
    if (saving) return;
    setError('');
    const errors = [
      ...requireFields([
        ['Nama barang', form.nama_barang],
        ['Merk', form.merk],
        ['Tipe', form.tipe],
        ['No polisi', form.plate],
        ['Jenis kendaraan', form.jenis],
      ]),
      ...validateVehicleDates(form),
    ];
    if (errors.length) {
      await alert({
        title: 'Data kendaraan belum lengkap',
        intro: 'Lengkapi data berikut:',
        message: errors,
        tone: 'warning',
      });
      return;
    }
    if (payloadSize(form) > MAX_PAYLOAD_CHARS) {
      await alert({
        title: 'Ukuran file terlalu besar',
        message:
          'Total ukuran dokumen & foto terlalu besar untuk sekali simpan. Simpan dulu tanpa sebagian dokumen, lalu upload sisanya dari tombol Detail.',
        tone: 'warning',
      });
      return;
    }
    setSaving(true);
    try {
      await api.post('/kendaraan', form);
      setShow(false);
      setForm(emptyForm);
      // Pindah ke tab jenis kendaraan yang baru ditambahkan supaya langsung terlihat di tabel.
      selectTab(form.jenis);
      await load();
      toast(`Kendaraan ${form.plate.trim()} berhasil ditambahkan.`);
    } catch (e) {
      alert({
        title:
          e.response?.status === 409 ? 'Nomor polisi sudah terdaftar' : 'Gagal menyimpan kendaraan',
        message: e.response?.data?.message || 'Gagal menyimpan kendaraan.',
        tone: e.response?.status === 409 ? 'warning' : 'error',
      });
    } finally {
      setSaving(false);
    }
  }

  async function addPhotos(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const room = MAX_PHOTOS - form.photos.length;
    if (room <= 0) {
      alert({
        title: 'Foto sudah maksimal',
        message: `Maksimal ${MAX_PHOTOS} foto per kendaraan.`,
        tone: 'warning',
      });
      return;
    }
    const toProcess = files.slice(0, room);
    if (files.length > room)
      toast(`Hanya ${room} foto pertama yang ditambahkan (maksimal ${MAX_PHOTOS} foto).`, 'info');
    for (const file of toProcess) {
      const photo = await preparePhoto(file);
      if (photo)
        setForm((f) =>
          f.photos.length >= MAX_PHOTOS ? f : { ...f, photos: [...f.photos, photo] },
        );
    }
  }
  // Validasi + kompres satu foto; dipakai form tambah dan modal Detail. Null kalau ditolak.
  async function preparePhoto(file) {
    if (!ALLOWED_TYPES.includes(file.type)) {
      toast(`"${file.name}" ditolak: foto harus JPG, PNG, atau WebP.`, 'error');
      return null;
    }
    if (!(await verifyFileIsGenuine(file))) {
      toast(`"${file.name}" ditolak: bukan gambar asli.`, 'error');
      return null;
    }
    try {
      return { name: file.name, data: await compressImage(file) };
    } catch {
      toast(`Gagal memproses foto "${file.name}".`, 'error');
      return null;
    }
  }
  function removePhoto(idx) {
    setForm((f) => ({ ...f, photos: f.photos.filter((_, i) => i !== idx) }));
  }

  async function pickFormDocument(field, file) {
    if (!file) return;
    try {
      const dataUrl = await readPdf(file);
      setForm((f) => ({
        ...f,
        [`${field}_document_name`]: file.name,
        [`${field}_document_file_data`]: dataUrl,
      }));
    } catch (err) {
      alert({ title: 'Dokumen ditolak', message: err.message, tone: 'warning' });
    }
  }

  // Update dokumen BPKB/STNK langsung dari modal Detail (tanpa perlu buka form edit penuh).
  async function updateDocument(vehicleId, field, file) {
    if (!file || busyDoc) return;
    setBusyDoc(field);
    try {
      const dataUrl = await readPdf(file);
      const payload = {
        [`${field}_document_name`]: file.name,
        [`${field}_document_file_data`]: dataUrl,
      };
      const res = await api.put(`/kendaraan/${vehicleId}`, payload);
      const updated = res.data.data;
      applyUpdated(vehicleId, updated);
      toast(`Dokumen ${field.toUpperCase()} berhasil disimpan.`);
    } catch (err) {
      alert({
        title: 'Gagal menyimpan dokumen',
        message: err.response?.data?.message || err.message || 'Gagal memperbarui dokumen.',
        tone: 'error',
      });
    } finally {
      setBusyDoc(null);
    }
  }

  // Update sebagian data dari modal Detail: Masa Berlaku STNK & Waktu Pajak
  // (disamakan dengan STNK yang baru diupload) atau status kendaraan (Servis dll).
  // Mengembalikan true kalau tersimpan, supaya modal Detail tahu kapan boleh reset draft-nya.
  async function updateFields(
    vehicleId,
    payload,
    successMessage = 'Data kendaraan berhasil diperbarui.',
  ) {
    try {
      const res = await api.put(`/kendaraan/${vehicleId}`, payload);
      applyUpdated(vehicleId, res.data.data);
      toast(successMessage);
      return true;
    } catch (err) {
      alert({
        title: 'Gagal memperbarui',
        message: err.response?.data?.message || 'Gagal memperbarui data kendaraan.',
        tone: 'error',
      });
      return false;
    }
  }

  // Hasil PUT dari modal Detail. Daftar tidak membawa PDF BPKB/STNK, jadi baris tabel
  // diganti tanpa isi PDF-nya. Modal hanya diperbarui kalau MASIH membuka kendaraan
  // yang sama -- kalau modal sudah ditutup selama upload, jangan dibuka lagi.
  function applyUpdated(vehicleId, updated) {
    const { bpkb_document_file_data, stnk_document_file_data, ...listRow } = updated;
    setData((current) => current.map((x) => (x.id === vehicleId ? listRow : x)));
    setDetail((d) => (d && d.id === vehicleId ? updated : d));
    setError('');
  }

  // Daftar tidak membawa PDF BPKB/STNK, jadi ambil detail lengkap saat modal Detail dibuka.
  // Selama masih memuat, klik Detail lain diabaikan (supaya respons yang datang
  // belakangan tidak menimpa modal kendaraan yang lain).
  async function openDetail(vehicle) {
    if (openingId) return;
    setError('');
    setOpeningId(vehicle.id);
    try {
      const res = await api.get(`/kendaraan/${vehicle.id}`);
      setDetail(res.data.data);
    } catch (err) {
      alert({
        title: 'Gagal memuat detail',
        message: err.response?.data?.message || 'Gagal memuat detail kendaraan.',
        tone: 'error',
      });
    } finally {
      setOpeningId(null);
    }
  }

  // Riwayat service berubah -> perbarui ringkasan (jumlah & service terakhir) di tabel dan modal detail.
  function applyServiceSummary(vehicleId, services) {
    const last = services[0];
    const summary = {
      service_count: services.length,
      last_service: last ? { id: last.id, tanggal_service: last.tanggal_service } : null,
    };
    setData((current) => current.map((x) => (x.id === vehicleId ? { ...x, ...summary } : x)));
    setDetail((d) => (d && d.id === vehicleId ? { ...d, ...summary } : d));
  }

  function selectTab(x) {
    setTab(x);
    setFilterMerek('');
    setFilterStatus('');
    setFilterTahun('');
    setOpenFilter(null);
  }
  function resetFilters() {
    setSearch('');
    setFilterMerek('');
    setFilterStatus('');
    setFilterTahun('');
  }

  const byJenis = useMemo(() => data.filter((x) => x.jenis === tab), [data, tab]);

  const merekOptions = useMemo(() => {
    const counts = {};
    byJenis.forEach((x) => {
      const m = x.merk || 'Lainnya';
      counts[m] = (counts[m] || 0) + 1;
    });
    return Object.entries(counts).sort((a, b) => a[0].localeCompare(b[0]));
  }, [byJenis]);

  const statusCounts = useMemo(() => {
    const counts = {};
    byJenis.forEach((x) => {
      counts[x.status] = (counts[x.status] || 0) + 1;
    });
    return counts;
  }, [byJenis]);

  const tahunOptions = useMemo(() => {
    const counts = {};
    byJenis.forEach((x) => {
      if (x.tanggal_perolehan) {
        const y = x.tanggal_perolehan.slice(0, 4);
        counts[y] = (counts[y] || 0) + 1;
      }
    });
    return Object.entries(counts).sort((a, b) => b[0].localeCompare(a[0]));
  }, [byJenis]);

  const filtered = useMemo(
    () =>
      byJenis.filter((x) => {
        const q = search.trim().toLowerCase();
        const searchMatch =
          !q ||
          [x.nama_barang, x.merk, x.tipe, x.plate, x.plat_khusus, x.no_bpkb].some((v) =>
            String(v || '')
              .toLowerCase()
              .includes(q),
          );
        const merekMatch = !filterMerek || (x.merk || 'Lainnya') === filterMerek;
        const statusMatch = !filterStatus || x.status === filterStatus;
        const tahunMatch = !filterTahun || (x.tanggal_perolehan || '').slice(0, 4) === filterTahun;
        return searchMatch && merekMatch && statusMatch && tahunMatch;
      }),
    [byJenis, search, filterMerek, filterStatus, filterTahun],
  );

  const activeFilterCount = [filterMerek, filterStatus, filterTahun, search].filter(Boolean).length;

  return (
    <div className="menu-page menu-kendaraan menu-tabel relative">
      <div className="menu-hero mb-6">
        <div>
          <span className="menu-kicker">Biro Umum / Kendaraan Dinas</span>
          <h1 className="text-3xl font-bold">Kendaraan Dinas</h1>
          <p className="text-sm mt-1">
            Kelola asset kendaraan, status operasional, dan dokumentasi foto kendaraan.
          </p>
        </div>
        {canAdd && (
          <button
            onClick={() => {
              setError('');
              setForm(emptyForm);
              setShow(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-900 text-white text-sm font-semibold rounded-xl hover:bg-slate-800"
          >
            <span className="material-symbols-outlined text-[18px]">add</span>Tambah Kendaraan
          </button>
        )}
      </div>

      {/* Ringkasan per tab jenis (Roda 2/4/6); klik kartu status = filter cepat. */}
      <MenuStats
        items={[
          {
            key: 'all',
            icon: 'directions_car',
            label: `Total ${tab}`,
            value: loading && !data.length ? null : byJenis.length,
            hint: filterStatus
              ? 'Klik untuk tampilkan semua'
              : `${data.length} kendaraan semua jenis`,
            tone: 'dinas',
            onClick: () => setFilterStatus(''),
          },
          {
            key: 'Tersedia',
            icon: 'check_circle',
            label: 'Tersedia',
            value: loading && !data.length ? null : statusCounts.Tersedia || 0,
            hint: 'Siap dipakai',
            tone: 'emerald',
            active: filterStatus === 'Tersedia',
            onClick: () => setFilterStatus((v) => (v === 'Tersedia' ? '' : 'Tersedia')),
          },
          {
            key: 'Digunakan',
            icon: 'local_shipping',
            label: 'Digunakan',
            value: loading && !data.length ? null : statusCounts.Digunakan || 0,
            hint: 'Sedang dipakai',
            tone: 'amber',
            active: filterStatus === 'Digunakan',
            onClick: () => setFilterStatus((v) => (v === 'Digunakan' ? '' : 'Digunakan')),
          },
          {
            key: 'Servis',
            icon: 'build_circle',
            label: 'Servis',
            value: loading && !data.length ? null : statusCounts.Servis || 0,
            hint: 'Dalam perbaikan',
            tone: 'red',
            active: filterStatus === 'Servis',
            onClick: () => setFilterStatus((v) => (v === 'Servis' ? '' : 'Servis')),
          },
        ]}
      />
      {error && (
        <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* Search bar */}
      <div className="relative mb-3">
        <span className="material-symbols-outlined absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 text-[20px]">
          search
        </span>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari kendaraan menurut merek, tipe, nama barang, atau nomor polisi..."
          className="w-full h-12 pl-11 pr-4 rounded-xl border border-slate-300 bg-white text-sm outline-none focus:border-slate-900 shadow-sm"
        />
      </div>

      {/* Filter pills */}
      {openFilter && <div className="fixed inset-0 z-10" onClick={() => setOpenFilter(null)}></div>}
      <div className="relative z-20 flex flex-wrap items-center gap-2 mb-5">
        <FilterPill
          label="Merek"
          selectedLabel={filterMerek}
          open={openFilter === 'merek'}
          onToggle={() => setOpenFilter((o) => (o === 'merek' ? null : 'merek'))}
        >
          {merekOptions.length ? (
            merekOptions.map(([m, c]) => (
              <FilterOption
                key={m}
                label={m}
                count={c}
                selected={filterMerek === m}
                onClick={() => {
                  setFilterMerek(filterMerek === m ? '' : m);
                  setOpenFilter(null);
                }}
              />
            ))
          ) : (
            <div className="px-3 py-2 text-xs text-slate-400">Belum ada data merek</div>
          )}
        </FilterPill>
        <FilterPill
          label="Status"
          selectedLabel={filterStatus}
          open={openFilter === 'status'}
          onToggle={() => setOpenFilter((o) => (o === 'status' ? null : 'status'))}
        >
          {STATUS_OPTIONS.map((s) => (
            <FilterOption
              key={s}
              label={s}
              count={statusCounts[s] || 0}
              selected={filterStatus === s}
              onClick={() => {
                setFilterStatus(filterStatus === s ? '' : s);
                setOpenFilter(null);
              }}
            />
          ))}
        </FilterPill>
        <FilterPill
          label="Tahun Perolehan"
          selectedLabel={filterTahun}
          open={openFilter === 'tahun'}
          onToggle={() => setOpenFilter((o) => (o === 'tahun' ? null : 'tahun'))}
        >
          {tahunOptions.length ? (
            tahunOptions.map(([y, c]) => (
              <FilterOption
                key={y}
                label={y}
                count={c}
                selected={filterTahun === y}
                onClick={() => {
                  setFilterTahun(filterTahun === y ? '' : y);
                  setOpenFilter(null);
                }}
              />
            ))
          ) : (
            <div className="px-3 py-2 text-xs text-slate-400">Belum ada data tanggal perolehan</div>
          )}
        </FilterPill>
        {activeFilterCount > 0 && (
          <button
            type="button"
            onClick={resetFilters}
            className="text-xs font-semibold text-red-600 hover:underline px-2"
          >
            Reset Filter
          </button>
        )}
      </div>

      <section className="bg-white border border-slate-300 rounded-xl overflow-hidden shadow-sm">
        <div className="p-4 border-b flex justify-between">
          <div className="flex border rounded-lg overflow-hidden">
            {JENIS_OPTIONS.map((x) => (
              <button
                key={x}
                onClick={() => selectTab(x)}
                className={`px-4 py-2 text-xs ${tab === x ? 'bg-slate-900 text-white font-semibold' : ''}`}
              >
                {x}
              </button>
            ))}
          </div>
          <div className="text-xs text-slate-500 self-center">{filtered.length} kendaraan</div>
        </div>
        {/* Ganti tab Roda 2/4/6 -> tabel bergeser sesuai arah tab. */}
        <SlideTransition index={JENIS_OPTIONS.indexOf(tab)}>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b-2 border-slate-200">
                <tr className="divide-x divide-slate-200">
                  {[
                    'Foto',
                    'Nama Barang',
                    'Merk',
                    'Tipe',
                    'No BPKB',
                    'No Polisi / Khusus',
                    'Status',
                    'Service',
                    'Tanggal Perolehan',
                    'Masa Berlaku STNK',
                    'Waktu Pajak',
                    'Aksi',
                  ].map((h) => (
                    <th
                      key={h}
                      className={`px-4 py-3 font-medium uppercase text-slate-600 whitespace-nowrap ${h === 'Aksi' ? 'aksi-sticky text-center' : 'text-left'}`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={12} className="px-4 py-8 text-center text-slate-500">
                      Memuat kendaraan...
                    </td>
                  </tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={12} className="px-4 py-8 text-center text-slate-500">
                      {byJenis.length && activeFilterCount
                        ? 'Tidak ada kendaraan yang cocok dengan pencarian/filter.'
                        : 'Belum ada kendaraan pada kategori ini.'}
                    </td>
                  </tr>
                ) : (
                  filtered.map((x) => (
                    <tr key={x.id} className="divide-x divide-slate-100 hover:bg-slate-50/50">
                      <td className="px-4 py-3">
                        {x.photos?.[0]?.data ? (
                          <img
                            src={x.photos[0].data}
                            alt={x.nama_barang}
                            className="h-14 w-20 rounded-lg object-cover border"
                          />
                        ) : (
                          <div className="h-14 w-20 rounded-lg border bg-slate-100 flex items-center justify-center text-[10.5px] text-slate-400">
                            No Foto
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-4 font-semibold">
                        {x.nama_barang}
                        {x.sub && (
                          <div className="font-normal text-[11px] text-slate-500">{x.sub}</div>
                        )}
                      </td>
                      <td className="px-4">{x.merk}</td>
                      <td className="px-4">{x.tipe}</td>
                      <td className="px-4">{x.no_bpkb || '-'}</td>
                      <td className="px-4 font-semibold">
                        <div>{x.plate}</div>
                        {x.plat_khusus && (
                          <div className="font-normal mt-0.5">
                            {x.plat_khusus}
                            <span className="ml-1.5 inline-flex px-1.5 py-0.5 rounded-full bg-fuchsia-100 text-fuchsia-700 text-[10.5px] font-bold align-middle">
                              KHUSUS
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 whitespace-nowrap">
                        <span
                          className={`px-3 py-1 rounded-full ${pill[x.status] || 'bg-slate-100'}`}
                        >
                          {x.status}
                        </span>
                        {x.pinjam_aktif && (
                          <div
                            className="pinjam-info"
                            title={`Dipinjam ${x.pinjam_aktif.nama_peminjam}, belum dikembalikan`}
                          >
                            <span className="material-symbols-outlined">car_rental</span>
                            <span>
                              Dipinjam · {fmtDate(x.pinjam_aktif.tanggal_pakai)}
                              <br />
                              {x.pinjam_aktif.jam_mulai}–{x.pinjam_aktif.jam_selesai} ·{' '}
                              {x.pinjam_aktif.nama_peminjam}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2 whitespace-nowrap">
                        {x.status === 'Servis' ? (
                          <span className="inline-flex px-2.5 py-1 rounded-full bg-red-100 text-red-700 text-[11px] font-bold">
                            Waktunya Service
                          </span>
                        ) : (
                          <span className="inline-flex px-2.5 py-1 rounded-full bg-slate-100 text-slate-500 text-[11px] font-semibold">
                            Tidak Service
                          </span>
                        )}
                        {x.last_service ? (
                          <div className="mt-1.5 text-[11px] text-slate-600">
                            Terakhir:{' '}
                            <span className="font-semibold">
                              {fmtDate(x.last_service.tanggal_service)}
                            </span>
                            <div className="text-slate-400">
                              {x.service_count}x service tercatat
                            </div>
                          </div>
                        ) : (
                          <div className="mt-1.5 text-[11px] text-slate-400">
                            Belum ada riwayat service
                          </div>
                        )}
                      </td>
                      <td className="px-4 whitespace-nowrap">{fmtDate(x.tanggal_perolehan)}</td>
                      <td className="px-4 whitespace-nowrap">{fmtDate(x.masa_berlaku_stnk)}</td>
                      <td className="px-4 whitespace-nowrap">{fmtDate(x.waktu_pajak)}</td>
                      <td className="aksi-sticky px-3">
                        <div className="aksi-group">
                          <button
                            type="button"
                            onClick={() => openDetail(x)}
                            disabled={openingId !== null}
                            className="aksi-btn aksi-btn--detail"
                          >
                            <span className="material-symbols-outlined">
                              {openingId === x.id ? 'progress_activity' : 'visibility'}
                            </span>
                            {openingId === x.id ? 'Memuat...' : 'Detail'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setPinjam({ id: x.id })}
                            className="aksi-btn aksi-btn--pinjam"
                            title={
                              x.status === 'Servis'
                                ? 'Kendaraan waktunya service; riwayat & PDF peminjaman tetap bisa dibuka'
                                : 'Pinjam kendaraan ini / lihat riwayat peminjaman'
                            }
                          >
                            <span className="material-symbols-outlined">car_rental</span>
                            Pinjam
                          </button>
                          {bolehKembalikan(x.pinjam_aktif) && (
                            <button
                              type="button"
                              onClick={() => setPinjam({ id: x.id, kembalikanId: x.pinjam_aktif.id })}
                              className="aksi-btn aksi-btn--kembali"
                              title={`Catat pengembalian peminjaman ${x.pinjam_aktif.nama_peminjam}`}
                            >
                              <span className="material-symbols-outlined">assignment_return</span>
                              Kembalikan
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </SlideTransition>
      </section>

      {show && (
        <VehicleModal
          form={form}
          setForm={setForm}
          error={error}
          saving={saving}
          onClose={() => setShow(false)}
          onSubmit={save}
          onAddPhotos={addPhotos}
          onRemovePhoto={removePhoto}
          onPickDocument={pickFormDocument}
          onView={(name, data) => setViewer({ open: true, name, data })}
        />
      )}
      {detail && (
        <VehicleDetail
          vehicle={detail}
          error={error}
          canManage={canManage}
          busyDoc={busyDoc}
          onClose={() => {
            setDetail(null);
            setError('');
          }}
          onView={(name, data) => setViewer({ open: true, name, data })}
          onUpdateDocument={(field, file) => updateDocument(detail.id, field, file)}
          onUpdateFields={(payload, msg) => updateFields(detail.id, payload, msg)}
          onPreparePhoto={preparePhoto}
          onServicesChanged={(services) => applyServiceSummary(detail.id, services)}
        />
      )}
      {pinjam && data.some((v) => v.id === pinjam.id) && (
        <PinjamKendaraan
          vehicle={data.find((v) => v.id === pinjam.id)}
          kembalikanId={pinjam.kembalikanId}
          onClose={() => setPinjam(null)}
        />
      )}
      <DocumentViewer
        open={viewer.open}
        name={viewer.name}
        data={viewer.data}
        onClose={() => setViewer({ open: false, name: '', data: '' })}
      />
    </div>
  );
}

function Field({ label, children, required }) {
  return (
    <div>
      <label className="block text-xs font-bold text-slate-700 mb-1.5">
        {label}
        {required && <span className="text-red-600"> *</span>}
      </label>
      {children}
    </div>
  );
}

// Filter pill ala "Merek & Model" Carsome: tombol yang buka panel dropdown
// berisi daftar pilihan lengkap dengan jumlah datanya.
function FilterPill({ label, selectedLabel, open, onToggle, children }) {
  const active = !!selectedLabel;
  return (
    <div className="relative">
      <button
        type="button"
        onClick={onToggle}
        className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border text-xs font-semibold transition whitespace-nowrap ${active ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
      >
        {active ? `${label}: ${selectedLabel}` : label}
        <span className="material-symbols-outlined text-[16px]">
          {open ? 'expand_less' : 'expand_more'}
        </span>
      </button>
      {open && (
        <div className="absolute left-0 top-full mt-2 w-60 max-h-72 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-xl p-2">
          {children}
        </div>
      )}
    </div>
  );
}
function FilterOption({ label, count, selected, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-sm text-left hover:bg-slate-50 ${selected ? 'bg-slate-100 font-semibold text-slate-900' : 'text-slate-700'}`}
    >
      <span>{label}</span>
      {count != null && <span className="text-xs text-slate-400 shrink-0">({count})</span>}
    </button>
  );
}

// Sama seperti upload di menu Pemeliharaan/Pengadaan: file yang sudah dipilih
// bisa langsung dibuka lewat tombol "Lihat" sebelum disimpan.
function DocumentPicker({ label, name, data, onPick, onView }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-2">
        <label className="block text-xs font-bold text-slate-700">{label}</label>
        <span className="text-[11px] text-slate-500">PDF · Maks. 12MB</span>
      </div>
      <label className="relative flex items-center gap-3 p-4 rounded-xl border border-dashed border-slate-300 bg-white cursor-pointer hover:bg-slate-50">
        <span className="w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
          <span className="material-symbols-outlined text-slate-600">picture_as_pdf</span>
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-slate-800 truncate">
            {name || `Pilih dokumen ${label.toLowerCase()}`}
          </div>
          <div className="text-xs text-slate-500 mt-1">Klik untuk memilih berkas PDF</div>
        </div>
        <input
          type="file"
          className="absolute inset-0 opacity-0 cursor-pointer"
          accept="application/pdf,.pdf"
          onChange={(e) => {
            onPick(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        {data && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onView(name, data);
            }}
            className="relative z-10 px-3 py-2 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            👁 Lihat
          </button>
        )}
      </label>
    </div>
  );
}

function VehicleModal({
  form,
  setForm,
  error,
  saving,
  onClose,
  onSubmit,
  onAddPhotos,
  onRemovePhoto,
  onPickDocument,
  onView,
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-sm flex overflow-y-auto overscroll-contain p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="m-auto w-full max-w-3xl bg-[#f7f9fb] rounded-2xl shadow-2xl">
        <div className="bg-white border-b px-6 py-5 flex items-center justify-between sticky top-0 z-10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center">
              <span className="material-symbols-outlined">directions_car</span>
            </div>
            <div>
              <div className="font-bold text-slate-900">Tambah Kendaraan</div>
              <div className="text-[11px] text-slate-500">
                Data asset kendaraan mengikuti format BMN
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-lg hover:bg-slate-100 text-slate-500"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>
        <form noValidate onSubmit={onSubmit} className="p-6 space-y-5">
          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Nama Barang" required>
              <select
                required
                value={form.nama_barang}
                onChange={(e) => setForm({ ...form, nama_barang: e.target.value })}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
              >
                <option value="" disabled>
                  Pilih Kategori
                </option>
                {NAMA_BARANG_OPTIONS.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </Field>
            <Field label="Merk" required>
              <input
                required
                value={form.merk}
                onChange={(e) => setForm({ ...form, merk: e.target.value })}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
                placeholder="Toyota"
              />
            </Field>
            <Field label="Tipe" required>
              <input
                required
                value={form.tipe}
                onChange={(e) => setForm({ ...form, tipe: e.target.value })}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
                placeholder="Innova / Avanza / Pick Up"
              />
            </Field>
            <Field label="No BPKB">
              <input
                value={form.no_bpkb}
                onChange={(e) => setForm({ ...form, no_bpkb: e.target.value })}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
                placeholder="Nomor BPKB (opsional)"
              />
            </Field>
            <Field label="No Polisi" required>
              <input
                required
                value={form.plate}
                onChange={(e) => setForm({ ...form, plate: e.target.value })}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
                placeholder="B 1234 XYZ"
              />
            </Field>
            <Field label="Plat Khusus">
              <input
                value={form.plat_khusus}
                onChange={(e) => setForm({ ...form, plat_khusus: e.target.value })}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
                placeholder="Opsional -- kalau kendaraan juga punya plat khusus"
              />
            </Field>
            <Field label="Jenis Kendaraan" required>
              <select
                value={form.jenis}
                onChange={(e) => setForm({ ...form, jenis: e.target.value })}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
              >
                {JENIS_OPTIONS.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </Field>
            <Field label="Status">
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
              >
                {STATUS_OPTIONS.filter((x) => x !== 'Servis').map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </Field>
            <Field label="Keterangan">
              <input
                value={form.sub}
                onChange={(e) => setForm({ ...form, sub: e.target.value })}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
                placeholder="VIP / Operasional / Lapangan"
              />
            </Field>
            <Field label="Tanggal Perolehan">
              <DateInput
                value={form.tanggal_perolehan}
                onChange={(e) => setForm({ ...form, tanggal_perolehan: e.target.value })}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
              />
            </Field>
            <Field label="Masa Berlaku STNK">
              <DateInput
                value={form.masa_berlaku_stnk}
                onChange={(e) => setForm({ ...form, masa_berlaku_stnk: e.target.value })}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
              />
            </Field>
            <Field label="Waktu Pajak">
              <DateInput
                value={form.waktu_pajak}
                onChange={(e) => setForm({ ...form, waktu_pajak: e.target.value })}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
              />
            </Field>
          </div>

          <div>
            <div className="flex items-center justify-between gap-3 mb-2">
              <label className="block text-xs font-bold text-slate-700">Foto Kendaraan</label>
              <span className="text-[11px] text-slate-500">
                {form.photos.length}/{MAX_PHOTOS} foto · otomatis dikompres
              </span>
            </div>
            {form.photos.length < MAX_PHOTOS && (
              <label className="relative flex items-center gap-4 p-5 rounded-xl border border-dashed border-slate-300 bg-white cursor-pointer hover:bg-slate-50">
                <span className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center">
                  <span className="material-symbols-outlined text-slate-600">add_a_photo</span>
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">
                    Pilih hingga {MAX_PHOTOS - form.photos.length} foto lagi
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    JPG, PNG, WebP · dikompres otomatis sebelum diupload
                  </div>
                </div>
                <input
                  type="file"
                  multiple
                  className="absolute inset-0 opacity-0 cursor-pointer"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => {
                    onAddPhotos(e.target.files);
                    e.target.value = '';
                  }}
                />
              </label>
            )}
            {form.photos.length > 0 && (
              <div className="mt-3 grid grid-cols-3 sm:grid-cols-6 gap-2">
                {form.photos.map((p, i) => (
                  <div key={`${p.name}-${i}`} className="relative group">
                    <img
                      src={p.data}
                      alt={p.name}
                      className="h-20 w-full object-cover rounded-lg border"
                    />
                    <button
                      type="button"
                      onClick={() => onRemovePhoto(i)}
                      className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-red-600 text-white text-xs flex items-center justify-center shadow"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <DocumentPicker
              label="Dokumen BPKB"
              name={form.bpkb_document_name}
              data={form.bpkb_document_file_data}
              onView={onView}
              onPick={(f) => onPickDocument('bpkb', f)}
            />
            <DocumentPicker
              label="Dokumen STNK"
              name={form.stnk_document_name}
              data={form.stnk_document_file_data}
              onView={onView}
              onPick={(f) => onPickDocument('stnk', f)}
            />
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
              className="px-5 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-semibold disabled:opacity-60"
            >
              {saving ? 'Menyimpan...' : 'Simpan Kendaraan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// `locked`: dokumen lain sedang diupload -- tombol dinonaktifkan supaya pilihan file tidak diabaikan diam-diam.
function DocumentCard({ label, name, data, onView, onReplace, canManage, busy, locked }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex items-center gap-3">
        <span className="w-11 h-11 rounded-lg bg-white flex items-center justify-center shadow-sm shrink-0">
          <span className="material-symbols-outlined text-slate-600">picture_as_pdf</span>
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">{label}</div>
          <div className="text-sm font-semibold text-slate-800 truncate mt-0.5">
            {name || 'Belum ada dokumen'}
          </div>
        </div>
      </div>
      <div className="mt-3 flex gap-2">
        {data && (
          <button
            type="button"
            onClick={onView}
            className="flex-1 px-3 py-2 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            👁 Lihat
          </button>
        )}
        {canManage && (
          <label
            className={`flex-1 relative px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold text-center ${busy || locked ? 'opacity-60 cursor-wait' : 'cursor-pointer hover:bg-slate-800'}`}
          >
            {busy ? 'Mengupload...' : name ? 'Ganti Dokumen' : 'Upload Dokumen'}
            {!busy && !locked && (
              <input
                type="file"
                className="absolute inset-0 opacity-0 cursor-pointer"
                accept="application/pdf,.pdf"
                onChange={(e) => {
                  onReplace(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            )}
          </label>
        )}
      </div>
    </div>
  );
}

function VehicleDetail({
  vehicle,
  error,
  canManage,
  busyDoc,
  onClose,
  onView,
  onUpdateDocument,
  onUpdateFields,
  onPreparePhoto,
  onServicesChanged,
}) {
  const { alert, confirm, toast } = useFeedback();
  const rows = [
    ['ID Kendaraan', vehicle.id ? `#${vehicle.id}` : '-'],
    ['Nama Barang', vehicle.nama_barang || '-'],
    ['Merk', vehicle.merk || '-'],
    ['Tipe', vehicle.tipe || '-'],
    ['No BPKB', vehicle.no_bpkb || '-'],
    ['No Polisi', vehicle.plate || '-'],
    ['Plat Khusus', vehicle.plat_khusus || '-'],
    ['Jenis', vehicle.jenis || '-'],
    ['Keterangan', vehicle.sub || '-'],
    ['Status', vehicle.status || '-'],
    ['Tanggal Perolehan', fmtDate(vehicle.tanggal_perolehan)],
    [
      'Dibuat Pada',
      vehicle.created_at
        ? `${fmtDateTime(vehicle.created_at)}${vehicle.created_by_name ? ` oleh ${vehicle.created_by_name}` : ''}`
        : '-',
    ],
    [
      'Diperbarui Pada',
      vehicle.updated_at
        ? `${fmtDateTime(vehicle.updated_at)}${vehicle.updated_by_name ? ` oleh ${vehicle.updated_by_name}` : ''}`
        : '-',
    ],
  ];
  const photos = vehicle.photos || [];
  // Jam sekarang untuk label "x menit lalu"; diperbarui tiap 30 detik selama modal terbuka.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, [vehicle.updated_at]);

  // Foto dikirim ulang sebagai array utuh (backend mengganti seluruh daftar foto).
  const [busyPhoto, setBusyPhoto] = useState(false);
  async function savePhotos(next, msg) {
    if (next.reduce((sum, p) => sum + (p.data || '').length, 0) > MAX_PAYLOAD_CHARS) {
      await alert({
        title: 'Ukuran foto terlalu besar',
        message:
          'Total ukuran foto kendaraan melebihi batas sekali simpan. Hapus atau ganti sebagian foto dengan ukuran lebih kecil.',
        tone: 'warning',
      });
      return;
    }
    setBusyPhoto(true);
    await onUpdateFields({ photos: next }, msg);
    setBusyPhoto(false);
  }
  async function addDetailPhotos(fileList) {
    const files = Array.from(fileList || []);
    const room = MAX_PHOTOS - photos.length;
    if (!files.length || room <= 0 || busyPhoto) return;
    if (files.length > room)
      toast(`Hanya ${room} foto pertama yang ditambahkan (maksimal ${MAX_PHOTOS} foto).`, 'info');
    setBusyPhoto(true);
    const added = [];
    for (const file of files.slice(0, room)) {
      const photo = await onPreparePhoto(file);
      if (photo) added.push(photo);
    }
    setBusyPhoto(false);
    if (added.length)
      await savePhotos([...photos, ...added], `${added.length} foto berhasil ditambahkan.`);
  }
  async function replaceDetailPhoto(idx, file) {
    if (!file || busyPhoto) return;
    setBusyPhoto(true);
    const photo = await onPreparePhoto(file);
    setBusyPhoto(false);
    if (photo)
      await savePhotos(
        photos.map((p, i) => (i === idx ? photo : p)),
        'Foto berhasil diganti.',
      );
  }
  async function deleteDetailPhoto(idx) {
    if (busyPhoto) return;
    const ok = await confirm({
      title: 'Hapus foto?',
      message: `Foto ${idx + 1} (${photos[idx].name}) akan dihapus dari kendaraan ini.`,
      confirmText: 'Ya, Hapus',
      tone: 'danger',
    });
    if (ok)
      await savePhotos(
        photos.filter((_, i) => i !== idx),
        'Foto berhasil dihapus.',
      );
  }

  const [stnkDate, setStnkDate] = useState(vehicle.masa_berlaku_stnk || '');
  const [taxDate, setTaxDate] = useState(vehicle.waktu_pajak || '');
  const [savingDates, setSavingDates] = useState(false);
  useEffect(() => {
    setStnkDate(vehicle.masa_berlaku_stnk || '');
    setTaxDate(vehicle.waktu_pajak || '');
  }, [vehicle.id, vehicle.masa_berlaku_stnk, vehicle.waktu_pajak]);
  const datesChanged =
    stnkDate !== (vehicle.masa_berlaku_stnk || '') || taxDate !== (vehicle.waktu_pajak || '');

  async function saveDates() {
    if (savingDates) return;
    const errors = validateVehicleDates({
      tanggal_perolehan: vehicle.tanggal_perolehan,
      masa_berlaku_stnk: stnkDate,
      waktu_pajak: taxDate,
    });
    if (errors.length) {
      await alert({
        title: 'Tanggal belum valid',
        intro: 'Periksa data berikut:',
        message: errors,
        tone: 'warning',
      });
      return;
    }
    // Mengosongkan tanggal yang sebelumnya terisi -> minta konfirmasi, supaya tidak terhapus tanpa sengaja.
    const cleared = [
      ['Masa berlaku STNK', stnkDate, vehicle.masa_berlaku_stnk],
      ['Waktu pajak', taxDate, vehicle.waktu_pajak],
    ]
      .filter(([, now, before]) => !now && before)
      .map(([label]) => label);
    if (
      cleared.length &&
      !(await confirm({
        title: 'Kosongkan tanggal?',
        message: `${cleared.join(' & ')} akan dikosongkan.`,
        confirmText: 'Ya, Kosongkan',
        tone: 'danger',
      }))
    )
      return;
    setSavingDates(true);
    await onUpdateFields(
      { masa_berlaku_stnk: stnkDate || null, waktu_pajak: taxDate || null },
      'Masa berlaku STNK & waktu pajak berhasil disimpan.',
    );
    setSavingDates(false);
  }

  const [statusDraft, setStatusDraft] = useState(vehicle.status || 'Tersedia');
  const [savingStatus, setSavingStatus] = useState(false);
  useEffect(() => {
    setStatusDraft(vehicle.status || 'Tersedia');
  }, [vehicle.id, vehicle.status]);
  async function saveStatus() {
    if (savingStatus) return;
    if (!STATUS_OPTIONS.includes(statusDraft)) {
      await alert({
        title: 'Status tidak valid',
        message: 'Pilih status kendaraan yang tersedia.',
        tone: 'warning',
      });
      return;
    }
    // Keluar dari "Servis" tanpa satu pun riwayat service -> kemungkinan lupa dicatat.
    if (vehicle.status === 'Servis' && statusDraft !== 'Servis' && !vehicle.service_count) {
      const ok = await confirm({
        title: 'Belum ada riwayat service',
        message: `Kendaraan ini belum punya riwayat service yang tercatat. Tetap ubah status menjadi ${statusDraft}?`,
        confirmText: 'Ya, Ubah Status',
        tone: 'warning',
      });
      if (!ok) return;
    }
    setSavingStatus(true);
    await onUpdateFields(
      { status: statusDraft },
      statusDraft === 'Servis'
        ? 'Kendaraan ditandai waktunya service. Catat service-nya di Riwayat Service.'
        : `Status kendaraan diubah menjadi ${statusDraft}.`,
    );
    setSavingStatus(false);
  }
  // Edit data utama kendaraan (field yang sama dengan form Tambah Kendaraan). Status, tanggal STNK/pajak,
  // foto, dokumen, dan service punya bagian sendiri di atas.
  const EDITABLE = [
    'nama_barang',
    'merk',
    'tipe',
    'no_bpkb',
    'plate',
    'plat_khusus',
    'jenis',
    'sub',
    'tanggal_perolehan',
  ];
  const draftOf = (v) => Object.fromEntries(EDITABLE.map((f) => [f, v[f] || '']));
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => draftOf(vehicle));
  const [savingInfo, setSavingInfo] = useState(false);
  useEffect(() => {
    setEditing(false);
    setDraft(draftOf(vehicle));
  }, [vehicle.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (f) => (e) => setDraft((d) => ({ ...d, [f]: e.target.value }));
  async function saveInfo() {
    if (savingInfo) return;
    const errors = [
      ...requireFields([
        ['Nama barang', draft.nama_barang],
        ['Merk', draft.merk],
        ['Tipe', draft.tipe],
        ['No polisi', draft.plate],
        ['Jenis kendaraan', draft.jenis],
      ]),
      ...validateVehicleDates({
        tanggal_perolehan: draft.tanggal_perolehan,
        masa_berlaku_stnk: vehicle.masa_berlaku_stnk,
        waktu_pajak: vehicle.waktu_pajak,
      }),
    ];
    if (errors.length) {
      await alert({
        title: 'Data kendaraan belum valid',
        intro: 'Periksa data berikut:',
        message: errors,
        tone: 'warning',
      });
      return;
    }
    const changed = Object.fromEntries(
      EDITABLE.filter((f) => draft[f].trim() !== (vehicle[f] || '')).map((f) => [
        f,
        draft[f].trim() || null,
      ]),
    );
    if (!Object.keys(changed).length) {
      setEditing(false);
      return;
    }
    setSavingInfo(true);
    const ok = await onUpdateFields(changed, 'Data kendaraan berhasil diperbarui.');
    setSavingInfo(false);
    if (ok) setEditing(false);
  }
  const inputCls =
    'w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900';
  const inService = vehicle.status === 'Servis';
  return (
    <div
      className="fixed inset-0 z-[70] flex overflow-y-auto overscroll-contain p-4 bg-slate-950/75 backdrop-blur-md"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="vehicle-detail-modal m-auto w-full max-w-3xl rounded-3xl shadow-2xl">
        <div className="vehicle-detail-head">
          <div className="flex items-center gap-4">
            <div className="vehicle-detail-icon">
              <span className="material-symbols-outlined">directions_car</span>
            </div>
            <div>
              <div className="text-xs font-bold uppercase tracking-[.16em] opacity-80">
                Detail Asset Kendaraan
              </div>
              <h2 className="text-2xl font-bold mt-1">{vehicle.nama_barang || 'Kendaraan'}</h2>
              <p className="text-sm opacity-80 mt-1">
                {vehicle.plate || '-'}
                {vehicle.plat_khusus && ` / ${vehicle.plat_khusus}`} · {vehicle.merk} {vehicle.tipe}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="vehicle-close">
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>
        <div className="p-6 space-y-5">
          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
              {error}
            </div>
          )}
          {vehicle.updated_at && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
              <span className="material-symbols-outlined text-[16px] text-slate-500">history</span>
              <span>
                Terakhir diedit oleh{' '}
                <b className="text-slate-800">{vehicle.updated_by_name || '—'}</b>
              </span>
              <span className="text-slate-300">·</span>
              <span>{fmtDateTime(vehicle.updated_at)}</span>
              <span className="text-slate-400">({relativeTime(vehicle.updated_at, now)})</span>
            </div>
          )}
          <div>
            <div className="flex items-center justify-between gap-3 mb-2">
              <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                Foto Kendaraan ({photos.length}/{MAX_PHOTOS})
              </div>
              {busyPhoto && <span className="text-[11px] text-slate-500">Memproses foto...</span>}
            </div>
            {photos.length || canManage ? (
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {photos.map((p, i) => (
                  <div key={`${p.name}-${i}`} className="relative group">
                    <button
                      type="button"
                      onClick={() => onView(p.name, p.data)}
                      title="Lihat foto"
                      className="block w-full"
                    >
                      <img
                        src={p.data}
                        alt={p.name}
                        className="h-24 w-full object-cover rounded-xl border border-slate-200 hover:opacity-90"
                      />
                    </button>
                    {canManage && (
                      <div className="absolute bottom-1 right-1 flex gap-1">
                        <label
                          title="Ganti foto"
                          className={`relative w-7 h-7 rounded-full bg-white/95 border border-slate-200 text-slate-700 flex items-center justify-center shadow ${busyPhoto ? 'opacity-50 pointer-events-none' : 'cursor-pointer hover:bg-slate-100'}`}
                        >
                          <span className="material-symbols-outlined text-[15px]">edit</span>
                          <input
                            type="file"
                            className="hidden"
                            accept="image/jpeg,image/png,image/webp"
                            disabled={busyPhoto}
                            onChange={(e) => {
                              replaceDetailPhoto(i, e.target.files?.[0]);
                              e.target.value = '';
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          title="Hapus foto"
                          disabled={busyPhoto}
                          onClick={() => deleteDetailPhoto(i)}
                          className="w-7 h-7 rounded-full bg-red-600 text-white flex items-center justify-center shadow hover:bg-red-700 disabled:opacity-50"
                        >
                          <span className="material-symbols-outlined text-[15px]">delete</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {canManage && photos.length < MAX_PHOTOS && (
                  <label
                    title="Tambah foto"
                    className={`relative h-24 rounded-xl border border-dashed border-slate-300 bg-white flex flex-col items-center justify-center text-slate-500 ${busyPhoto ? 'opacity-50 pointer-events-none' : 'cursor-pointer hover:bg-slate-50'}`}
                  >
                    <span className="material-symbols-outlined">add_a_photo</span>
                    <span className="text-[11px] mt-1">
                      Tambah ({MAX_PHOTOS - photos.length} lagi)
                    </span>
                    <input
                      type="file"
                      multiple
                      className="hidden"
                      accept="image/jpeg,image/png,image/webp"
                      disabled={busyPhoto}
                      onChange={(e) => {
                        addDetailPhotos(e.target.files);
                        e.target.value = '';
                      }}
                    />
                  </label>
                )}
              </div>
            ) : (
              <div className="w-full h-40 rounded-2xl bg-slate-100 border border-slate-200 flex flex-col items-center justify-center text-slate-400">
                <span className="material-symbols-outlined text-5xl">directions_car</span>
                <span className="text-xs mt-2">Belum ada foto</span>
              </div>
            )}
          </div>

          <div>
            <div className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
              Status &amp; Service
            </div>
            <div
              className={`rounded-xl border p-4 ${inService ? 'border-red-200 bg-red-50/60' : 'border-slate-200 bg-white'}`}
            >
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-[180px] flex-1">
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Status Kendaraan
                  </label>
                  <select
                    disabled={!canManage}
                    value={statusDraft}
                    onChange={(e) => setStatusDraft(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
                  >
                    {STATUS_OPTIONS.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </div>
                {canManage && statusDraft !== (vehicle.status || 'Tersedia') && (
                  <button
                    type="button"
                    onClick={saveStatus}
                    disabled={savingStatus}
                    className="h-10 px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-60"
                  >
                    {savingStatus
                      ? 'Menyimpan...'
                      : statusDraft === 'Servis'
                        ? 'Tandai Waktunya Service'
                        : 'Simpan Status'}
                  </button>
                )}
              </div>
              {inService && (
                <p className="mt-3 text-[11px] text-red-700">
                  Kendaraan waktunya service. Setelah diservis, tambahkan tanggal &amp; invoice
                  PDF-nya di Riwayat Service di bawah.
                </p>
              )}
            </div>
          </div>

          <ServiceHistory
            vehicleId={vehicle.id}
            refreshKey={vehicle.updated_at}
            canManage={canManage}
            onView={onView}
            onChanged={onServicesChanged}
          />

          <div>
            <div className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
              Dokumen Kendaraan
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <DocumentCard
                label="BPKB"
                name={vehicle.bpkb_document_name}
                data={vehicle.bpkb_document_file_data}
                onView={() => onView(vehicle.bpkb_document_name, vehicle.bpkb_document_file_data)}
                canManage={canManage}
                busy={busyDoc === 'bpkb'}
                locked={!!busyDoc}
                onReplace={(file) => onUpdateDocument('bpkb', file)}
              />
              <DocumentCard
                label="STNK"
                name={vehicle.stnk_document_name}
                data={vehicle.stnk_document_file_data}
                onView={() => onView(vehicle.stnk_document_name, vehicle.stnk_document_file_data)}
                canManage={canManage}
                busy={busyDoc === 'stnk'}
                locked={!!busyDoc}
                onReplace={(file) => onUpdateDocument('stnk', file)}
              />
            </div>

            <div className="mt-3 rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-bold text-slate-700 mb-1">
                Masa Berlaku STNK &amp; Waktu Pajak
              </div>
              <p className="text-[11px] text-slate-500 mb-3">
                Habis upload STNK baru? Sesuaikan tanggalnya manual di sini (bacaan otomatis dari
                isi PDF belum bisa diandalkan untuk dokumen hasil scan).
              </p>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Masa Berlaku STNK
                  </label>
                  <DateInput
                    disabled={!canManage}
                    min={vehicle.tanggal_perolehan || '1950-01-01'}
                    max="2100-12-31"
                    value={stnkDate}
                    onChange={(e) => setStnkDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Waktu Pajak
                  </label>
                  <DateInput
                    disabled={!canManage}
                    min={vehicle.tanggal_perolehan || '1950-01-01'}
                    max="2100-12-31"
                    value={taxDate}
                    onChange={(e) => setTaxDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
                  />
                </div>
              </div>
              {canManage && datesChanged && (
                <button
                  type="button"
                  onClick={saveDates}
                  disabled={savingDates}
                  className="mt-3 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-60"
                >
                  {savingDates ? 'Menyimpan...' : 'Simpan Tanggal'}
                </button>
              )}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-3 mb-2">
              <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                Data Kendaraan
              </div>
              {canManage && !editing && (
                <button
                  type="button"
                  onClick={() => {
                    setDraft(draftOf(vehicle));
                    setEditing(true);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <span className="material-symbols-outlined text-[15px]">edit</span>Edit Data
                </button>
              )}
            </div>
            {editing ? (
              <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4">
                <div className="grid sm:grid-cols-2 gap-3">
                  <Field label="Nama Barang" required>
                    <select
                      value={draft.nama_barang}
                      onChange={set('nama_barang')}
                      className={inputCls}
                    >
                      <option value="" disabled>
                        Pilih Kategori
                      </option>
                      {NAMA_BARANG_OPTIONS.map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Merk" required>
                    <input
                      value={draft.merk}
                      onChange={set('merk')}
                      maxLength={100}
                      className={inputCls}
                      placeholder="Toyota"
                    />
                  </Field>
                  <Field label="Tipe" required>
                    <input
                      value={draft.tipe}
                      onChange={set('tipe')}
                      maxLength={100}
                      className={inputCls}
                      placeholder="Innova / Avanza / Pick Up"
                    />
                  </Field>
                  <Field label="No BPKB">
                    <input
                      value={draft.no_bpkb}
                      onChange={set('no_bpkb')}
                      maxLength={50}
                      className={inputCls}
                      placeholder="Nomor BPKB (opsional)"
                    />
                  </Field>
                  <Field label="No Polisi" required>
                    <input
                      value={draft.plate}
                      onChange={set('plate')}
                      maxLength={30}
                      className={inputCls}
                      placeholder="B 1234 XYZ"
                    />
                  </Field>
                  <Field label="Plat Khusus">
                    <input
                      value={draft.plat_khusus}
                      onChange={set('plat_khusus')}
                      maxLength={30}
                      className={inputCls}
                      placeholder="Opsional"
                    />
                  </Field>
                  <Field label="Jenis Kendaraan" required>
                    <select value={draft.jenis} onChange={set('jenis')} className={inputCls}>
                      {JENIS_OPTIONS.map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Keterangan">
                    <input
                      value={draft.sub}
                      onChange={set('sub')}
                      maxLength={150}
                      className={inputCls}
                      placeholder="VIP / Operasional / Lapangan"
                    />
                  </Field>
                  <Field label="Tanggal Perolehan">
                    <DateInput
                      min="1950-01-01"
                      max="2100-12-31"
                      value={draft.tanggal_perolehan}
                      onChange={set('tanggal_perolehan')}
                      className={inputCls}
                    />
                  </Field>
                </div>
                <div className="mt-4 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(false);
                      setDraft(draftOf(vehicle));
                    }}
                    disabled={savingInfo}
                    className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={saveInfo}
                    disabled={savingInfo}
                    className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-60"
                  >
                    {savingInfo ? 'Menyimpan...' : 'Simpan Perubahan'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 gap-3">
                {rows.map(([label, value]) => (
                  <div key={label} className="detail-field">
                    <div className="detail-label">{label}</div>
                    <div className="detail-value">{value}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="px-6 py-4 border-t border-slate-200 flex justify-end">
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

// Riwayat service kendaraan: daftar tanggal kapan kendaraan diservis (terbaru
// di atas) + invoice PDF opsional. PDF hanya diambil lewat API yang butuh login
// dan dibuka lewat DocumentViewer (blob URL -- tidak bisa dibuka di luar tab ini).
// refreshKey (updated_at kendaraan) berubah -> riwayat dimuat ulang, supaya service yang
// ditambah/dihapus pengguna lain ikut muncul selama modal terbuka.
function ServiceHistory({ vehicleId, refreshKey, canManage, onView, onChanged }) {
  const { alert, confirm, toast } = useFeedback();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [tanggal, setTanggal] = useState(todayLocal());
  const [bagian, setBagian] = useState('');
  const [invoice, setInvoice] = useState({ name: '', data: '' });
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);

  async function reload() {
    const res = await api.get(`/kendaraan/${vehicleId}/services`);
    const list = res.data.data || [];
    setItems(list);
    onChanged?.(list);
  }

  const [loadKey, setLoadKey] = useState(0);
  useEffect(() => {
    setTanggal(todayLocal());
    setBagian('');
    setInvoice({ name: '', data: '' });
  }, [vehicleId]);
  const loadedFor = useRef(null);
  useEffect(() => {
    let alive = true;
    // Muat ulang karena refreshKey berubah -> diam-diam (tanpa "Memuat..." yang bikin form berkedip).
    const silent = loadedFor.current === vehicleId;
    loadedFor.current = vehicleId;
    if (!silent) {
      setLoading(true);
      setLoadError('');
    }
    api
      .get(`/kendaraan/${vehicleId}/services`)
      .then((res) => {
        if (alive) setItems(res.data.data || []);
      })
      .catch((err) => {
        if (alive && !silent) {
          loadedFor.current = null;
          setLoadError(err.response?.data?.message || 'Gagal memuat riwayat service.');
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [vehicleId, loadKey, refreshKey]);

  async function pickInvoice(file) {
    if (!file) return;
    try {
      setInvoice({ name: file.name, data: await readPdf(file) });
    } catch (err) {
      alert({ title: 'PDF ditolak', message: err.message, tone: 'warning' });
    }
  }

  async function add(e) {
    e.preventDefault();
    if (saving) return;
    let problem = '';
    if (!tanggal) problem = 'Tanggal service wajib diisi.';
    else if (tanggal > todayLocal()) problem = 'Tanggal service tidak boleh melebihi hari ini.';
    else if (items.some((x) => x.tanggal_service === tanggal))
      problem = `Service tanggal ${fmtDate(tanggal)} sudah tercatat.`;
    else if (!bagian.trim()) problem = 'Bagian yang diservis wajib diisi.';
    else if (bagian.trim().length > 255) problem = 'Bagian yang diservis maksimal 255 karakter.';
    if (problem) {
      await alert({ title: 'Data service belum valid', message: problem, tone: 'warning' });
      return;
    }
    const payload = { tanggal_service: tanggal, bagian_service: bagian.trim() };
    if (invoice.data)
      Object.assign(payload, {
        invoice_document_name: invoice.name,
        invoice_document_file_data: invoice.data,
      });
    setSaving(true);
    try {
      await api.post(`/kendaraan/${vehicleId}/services`, payload);
      await reload();
      setTanggal(todayLocal());
      setBagian('');
      setInvoice({ name: '', data: '' });
      toast(`Service tanggal ${fmtDate(tanggal)} berhasil dicatat.`);
    } catch (err) {
      alert({
        title: 'Gagal menambah service',
        message: err.response?.data?.message || 'Gagal menambahkan riwayat service.',
        tone: err.response?.status === 409 ? 'warning' : 'error',
      });
    } finally {
      setSaving(false);
    }
  }

  // Upload PDF untuk riwayat yang belum punya invoice (atau ganti yang lama).
  async function uploadInvoice(item, file) {
    if (!file || busyId) return;
    setBusyId(item.id);
    try {
      const data = await readPdf(file);
      await api.put(`/kendaraan/${vehicleId}/services/${item.id}/invoice`, {
        invoice_document_name: file.name,
        invoice_document_file_data: data,
      });
      await reload();
      toast(`PDF service tanggal ${fmtDate(item.tanggal_service)} berhasil disimpan.`);
    } catch (err) {
      alert({
        title: 'Gagal menyimpan PDF',
        message: err.response?.data?.message || err.message || 'Gagal menyimpan PDF.',
        tone: 'error',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function viewInvoice(item) {
    if (busyId) return;
    setBusyId(item.id);
    try {
      const res = await api.get(`/kendaraan/${vehicleId}/services/${item.id}/invoice`);
      onView(res.data.data.invoice_document_name, res.data.data.invoice_document_file_data);
    } catch (err) {
      alert({
        title: 'Gagal membuka PDF',
        message: err.response?.data?.message || 'Gagal membuka PDF service.',
        tone: 'error',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function remove(item) {
    if (busyId) return;
    const ok = await confirm({
      title: 'Hapus riwayat service?',
      message: `Service tanggal ${fmtDate(item.tanggal_service)}${item.bagian_service ? ` (${item.bagian_service})` : ''}${item.invoice_document_name ? ' beserta PDF-nya' : ''} akan dihapus dari riwayat.`,
      confirmText: 'Ya, Hapus',
      tone: 'danger',
    });
    if (!ok) return;
    setBusyId(item.id);
    try {
      await api.delete(`/kendaraan/${vehicleId}/services/${item.id}`);
      await reload();
      toast('Riwayat service berhasil dihapus.');
    } catch (err) {
      alert({
        title: 'Gagal menghapus',
        message: err.response?.data?.message || 'Gagal menghapus riwayat service.',
        tone: 'error',
      });
    } finally {
      setBusyId(null);
    }
  }

  const smallBtn = 'px-2.5 py-1 rounded-lg border text-[11px] font-semibold disabled:opacity-60';
  const anyBusy = busyId !== null;
  return (
    <div>
      <div className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
        Riwayat Service ({items.length})
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        {canManage && !loading && !loadError && (
          <form noValidate onSubmit={add} className="mb-3 pb-3 border-b border-slate-100">
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[160px] flex-1 order-1">
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Tanggal Service
                </label>
                <DateInput
                  max={todayLocal()}
                  value={tanggal}
                  onChange={(e) => setTanggal(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
                />
              </div>
              <div className="w-full order-first">
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Bagian yang Diservis <span className="text-red-600">*</span>
                </label>
                <input
                  value={bagian}
                  maxLength={255}
                  onChange={(e) => setBagian(e.target.value)}
                  placeholder="Contoh: Ganti oli mesin, kampas rem depan, filter AC"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
                />
              </div>
              <div className="min-w-[200px] flex-[2] order-2">
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  PDF Service <span className="font-normal">(opsional · maks. 12MB)</span>
                </label>
                <div className="flex items-center gap-2">
                  <label className="relative flex-1 min-w-0 h-10 px-3 rounded-lg border border-dashed border-slate-300 bg-white flex items-center gap-2 cursor-pointer hover:bg-slate-50">
                    <span className="material-symbols-outlined text-[18px] text-slate-500">
                      picture_as_pdf
                    </span>
                    <span
                      className={`text-xs truncate ${invoice.name ? 'font-semibold text-slate-800' : 'text-slate-400'}`}
                    >
                      {invoice.name || 'Pilih file PDF'}
                    </span>
                    <input
                      type="file"
                      accept="application/pdf,.pdf"
                      className="absolute inset-0 opacity-0 cursor-pointer"
                      onChange={(e) => {
                        pickInvoice(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {invoice.data && (
                    <button
                      type="button"
                      onClick={() => onView(invoice.name, invoice.data)}
                      className={`${smallBtn} h-10 border-slate-200 text-slate-700`}
                    >
                      Lihat
                    </button>
                  )}
                  {invoice.data && (
                    <button
                      type="button"
                      onClick={() => setInvoice({ name: '', data: '' })}
                      className={`${smallBtn} h-10 border-red-200 text-red-600`}
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>
              <button
                disabled={saving}
                className="order-3 h-10 px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-60"
              >
                {saving ? 'Menyimpan...' : '＋ Tambah Service'}
              </button>
            </div>
          </form>
        )}
        {loading ? (
          <div className="text-xs text-slate-500">Memuat riwayat service...</div>
        ) : loadError ? (
          <div className="text-xs text-red-700">
            {loadError}{' '}
            <button
              type="button"
              onClick={() => setLoadKey((k) => k + 1)}
              className="ml-1 font-semibold underline"
            >
              Coba lagi
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="text-xs text-slate-500">
            Belum ada riwayat service untuk kendaraan ini.
          </div>
        ) : (
          <ol className="divide-y divide-slate-100">
            {items.map((item, i) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <span className="material-symbols-outlined text-[18px] text-slate-400 mt-0.5">
                    build
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-800">
                      {fmtDate(item.tanggal_service)}
                      {i === 0 && (
                        <span className="ml-2 px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[10.5px] font-bold align-middle">
                          TERAKHIR
                        </span>
                      )}
                    </div>
                    {item.bagian_service && (
                      <div className="text-xs text-slate-700 mt-0.5 break-words">
                        {item.bagian_service}
                      </div>
                    )}
                    <div className="text-[11px] text-slate-400 truncate">
                      {item.invoice_document_name ? item.invoice_document_name : 'Belum ada PDF'}
                      {item.createdBy?.nama_lengkap &&
                        ` · Dicatat oleh ${item.createdBy.nama_lengkap}`}
                    </div>
                  </div>
                </div>
                <div className="flex gap-1.5">
                  {item.invoice_document_name && (
                    <button
                      type="button"
                      disabled={anyBusy}
                      onClick={() => viewInvoice(item)}
                      className={`${smallBtn} border-emerald-200 bg-emerald-50 text-emerald-700`}
                    >
                      Lihat PDF
                    </button>
                  )}
                  {canManage && (
                    <label
                      className={`relative ${smallBtn} border-slate-200 text-slate-700 ${anyBusy ? 'opacity-60 cursor-wait' : 'cursor-pointer hover:bg-slate-50'}`}
                    >
                      {busyId === item.id
                        ? 'Memproses...'
                        : item.invoice_document_name
                          ? 'Ganti PDF'
                          : 'Upload PDF'}
                      {!anyBusy && (
                        <input
                          type="file"
                          accept="application/pdf,.pdf"
                          className="absolute inset-0 opacity-0 cursor-pointer"
                          onChange={(e) => {
                            uploadInvoice(item, e.target.files?.[0]);
                            e.target.value = '';
                          }}
                        />
                      )}
                    </label>
                  )}
                  {canManage && (
                    <button
                      type="button"
                      disabled={anyBusy}
                      onClick={() => remove(item)}
                      className={`${smallBtn} border-red-200 text-red-600`}
                    >
                      Hapus
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
