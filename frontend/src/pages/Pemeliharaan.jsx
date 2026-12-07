import React, { useEffect, useRef, useState } from 'react';
import { exportExcel, tanggalExcel, angkaExcel } from '../utils/exportExcel';
import api from '../api';
import { useAuth } from '../context/AuthContext';
import DocumentViewer from '../components/DocumentViewer';
import BrandMark from '../components/BrandMark';
import PaymentMethodDetail from '../components/PaymentMethodDetail';
import SlideTransition from '../components/SlideTransition';
import { verifyFileIsGenuine, readFileAsDataUrl } from '../utils/fileSignature';
import { useFeedback } from '../components/Feedback';
import { requireFields, positiveAmount, validatePayment } from '../utils/validation';
import useLive from '../hooks/useLive';
import MenuStats from '../components/MenuStats';
import useIncrementalRows from '../hooks/useIncrementalRows';
import DateInput from '../components/ui/date-input';

// Batas per berkas: sama dengan label "Maks. 8MB" dan masih di bawah batas backend.
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const FILE_TOO_LARGE = {
  title: 'File terlalu besar',
  message: 'Ukuran berkas maksimal 8MB.',
  tone: 'warning',
};
// Batas jumlah berkas dokumentasi Tahap 3 (sama dengan backend).
const MAX_DOC_FILES = 20;

const FILE_SIGNATURE_REJECT_MESSAGE =
  'File yang diupload tidak terdeteksi sebagai dokumen/gambar asli (kemungkinan file diubah namanya atau berupa script). Harap upload dokumen PDF/JPG/PNG/WEBP/DOC/XLS asli.';

const statusPill = {
  pending: 'bg-red-50 text-red-700 border border-red-200',
  on_progress: 'bg-amber-50 text-amber-700 border border-amber-200',
  selesai: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
};
const statusLabel = { pending: 'Pending', on_progress: 'On Progress', selesai: 'Selesai' };

const emptyForm = {
  judul: '',
  lokasi: '',
  titik_lokasi: '',
  kategori: 'sarana',
  tanggal: '',
  jenis_pekerjaan: '',
  urgensi: 'sedang',
  deskripsi: '',
  request_document_name: '',
  request_document_file_data: null,
};

const stages = [
  {
    no: 1,
    field: 'tahap1_status',
    icon: 'calculate',
    title: 'Analisa & HPS',
    short: 'Analisa Harga & HPS',
    desc: 'Rincian kebutuhan, estimasi HPS, dan dokumen analisa harga.',
  },
  {
    no: 2,
    field: 'tahap2_status',
    icon: 'payments',
    title: 'Invoice & Pembayaran',
    short: 'Invoice & Pembayaran',
    desc: 'Metode pembayaran, data vendor, invoice, dan nominal tagihan.',
  },
  {
    no: 3,
    field: 'tahap3_status',
    icon: 'photo_camera',
    title: 'Dokumentasi Finalisasi',
    short: 'BAST & Dokumentasi',
    desc: 'Bukti pekerjaan, berkas dokumentasi, dan catatan BAST.',
  },
];

const FILE_FIELDS = [
  'request_document_file_data',
  'stage1_boq_file_data',
  'stage1_document_file_data',
  'stage2_invoice_document_file_data',
  'stage3_documentation_files',
];

// Tanggal hari ini menurut jam lokal (WIB). toISOString() memakai UTC sehingga
// sebelum jam 07.00 WIB tanggalnya mundur sehari.
function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Tampilkan tanggal YYYY-MM-DD (dari DB) sebagai DD-MM-YYYY di tabel.
function fmtTanggal(v) {
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '-';
}

const inputClass =
  'w-full h-11 px-3 rounded-lg border border-slate-300 bg-slate-50/70 text-sm text-slate-800 outline-none focus:bg-white focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10';
const labelClass = 'block text-sm font-semibold text-slate-800 mb-2';

function paymentLabel(row) {
  if (!row.stage2_payment_method) return '-';
  const parts = [row.stage2_payment_method];
  if (row.stage2_payment_number) parts.push(row.stage2_payment_number);
  if (row.stage2_budget_source) parts.push(row.stage2_budget_source);
  return parts.join(' ');
}

// Kolom wajib (bertanda *) per tahap -- dicek saat "Lanjut ke Tahap" / "Selesaikan",
// tidak saat "Simpan Draf" supaya draf setengah jadi tetap bisa disimpan.
function validateStage(no, d) {
  if (no === 1) return positiveAmount('Nilai HPS', d.stage1_hps);
  if (no === 2)
    return [
      ...validatePayment(d),
      ...requireFields([
        ['Nama perusahaan', d.stage2_vendor],
        ['Nomor faktur / kuitansi', d.stage2_invoice_number],
        ['Tanggal faktur', d.stage2_invoice_date],
      ]),
    ];
  let files = [];
  try {
    files = JSON.parse(d.stage3_documentation_files || '[]');
  } catch {
    files = [];
  }
  return files.length
    ? []
    : ['Foto bukti pekerjaan / hasil fisik wajib diunggah (minimal 1 berkas).'];
}

function money(value) {
  if (value === null || value === undefined || value === '') return '';
  return new Intl.NumberFormat('id-ID').format(Number(value));
}

export default function Pemeliharaan() {
  const { user, canEditRow, refreshAuth } = useAuth();
  const { confirm, alert, toast } = useFeedback();
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState('');
  // Error saat memuat daftar ditampilkan di tabel (bukan di form Tambah), supaya tabel kosong
  // karena gagal muat tidak terlihat seperti "belum ada data".
  const [loadError, setLoadError] = useState('');
  const [selectedRow, setSelectedRow] = useState(null);
  const [selectedStage, setSelectedStage] = useState(null);
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(false);
  const [viewer, setViewer] = useState({ open: false, name: '', data: '' });
  const [exportDateRange, setExportDateRange] = useState({ mulai: '', sampai: '' });
  const [filters, setFilters] = useState({
    kategori: '',
    lokasi: '',
    titik_lokasi: '',
    status: '',
    id: '',
    nama: '',
    pic: '',
    tanggal_input: '',
    tanggal_selesai: '',
    vendor: '',
    transaksi: '',
    invoice_amount: '',
  });

  // silent = muat ulang dari sinyal live: tabel tidak berkedip "memuat", dan kalau gagal
  // data lama tetap tampil tanpa pesan error.
  function load(silent = false) {
    if (silent !== true) setLoading(true);
    api
      .get('/pemeliharaan')
      .then((res) => {
        setData(res.data.data || []);
        setLoadError('');
      })
      .catch((err) => {
        console.error('[LOAD PEMELIHARAAN]', err);
        if (silent !== true)
          setLoadError(err.response?.data?.message || 'Gagal memuat data pemeliharaan.');
      })
      .finally(() => {
        if (silent !== true) setLoading(false);
      });
  }
  useEffect(() => {
    load();
  }, []);
  // Realtime: perubahan dari pengguna lain langsung muncul tanpa refresh.
  useLive('pemeliharaan', () => load(true));

  // Daftar tidak membawa isi dokumen, jadi ambil detail lengkap dulu sebelum modal tahapan dibuka.
  async function openStageWithDetail(row, stage) {
    try {
      const res = await api.get(`/pemeliharaan/${row.id}`);
      openStage(res.data.data, stage);
    } catch (err) {
      alert({
        title: 'Gagal memuat detail',
        message: err.response?.data?.message || 'Gagal memuat detail permintaan.',
        tone: 'error',
      });
    }
  }

  function openStage(row, stage) {
    setSelectedRow(row);
    setSelectedStage(stage);
    setDraft(draftFrom(row));
  }
  function draftFrom(row) {
    return {
      ...row,
      stage1_hps: row.stage1_hps ?? '',
      metode_pengadaan: row.metode_pengadaan || '',
      stage2_invoice_amount: row.stage2_invoice_amount ?? '',
      stage2_payment_method: row.stage2_payment_method || 'GUP',
      stage3_documentation_names: row.stage3_documentation_names || '',
      stage3_documentation_files: row.stage3_documentation_files || '[]',
    };
  }
  function closeStage() {
    if (!saving) {
      setSelectedRow(null);
      setSelectedStage(null);
      setDraft({});
    }
  }

  async function saveStage(nextStageNo = null, finish = false) {
    if (!selectedRow || !selectedStage || !canEditRow(selectedRow) || saving) return;
    if (nextStageNo || finish) {
      const errors = validateStage(selectedStage.no, draft);
      if (errors.length) {
        await alert({
          title: `Tahap ${selectedStage.no} belum lengkap`,
          intro: 'Lengkapi data berikut sebelum melanjutkan:',
          message: errors,
          tone: 'warning',
        });
        return;
      }
    }
    if (
      finish &&
      !(await confirm({
        title: 'Selesaikan pemeliharaan?',
        message: `Permintaan "${selectedRow.judul}" akan ditandai Selesai dengan tanggal selesai hari ini.`,
        confirmText: 'Ya, Selesaikan',
        tone: 'success',
        icon: 'task_alt',
      }))
    )
      return;
    setSaving(true);
    try {
      const payload = {};
      const fields = [
        'judul',
        'lokasi',
        'titik_lokasi',
        'kategori',
        'deskripsi',
        'tanggal',
        'status',
        'jenis_pekerjaan',
        'urgensi',
        'metode_pengadaan',
        'tahap1_status',
        'tahap2_status',
        'tahap3_status',
        'stage1_boq',
        'stage1_boq_file_data',
        'stage1_hps',
        'stage1_document_name',
        'stage1_document_file_data',
        'stage2_payment_method',
        'stage2_payment_number',
        'stage2_ls_date',
        'stage2_budget_source',
        'stage2_vendor',
        'stage2_invoice_number',
        'stage2_invoice_date',
        'stage2_invoice_amount',
        'stage2_invoice_document_name',
        'stage2_invoice_document_file_data',
        'stage3_documentation_names',
        'stage3_documentation_files',
        'stage3_bast_notes',
        'catatan',
      ];
      fields.forEach((field) => {
        if (draft[field] === undefined) return;
        // Berkas yang tidak diganti jangan dikirim ulang -- kalau dikirim, backend
        // menyimpan salinan file baru ke disk di setiap "Simpan Draf"/"Lanjut".
        if (FILE_FIELDS.includes(field) && draft[field] === selectedRow[field]) return;
        // 'GUP' hanya pilihan awal di form Tahap 2 -- jangan ikut tersimpan saat menyimpan tahap lain,
        // kalau tidak kolom Transaksi langsung tampil "GUP" padahal Tahap 2 belum diisi.
        if (
          field === 'stage2_payment_method' &&
          selectedStage.no !== 2 &&
          !selectedRow.stage2_payment_method
        )
          return;
        payload[field] = draft[field] === '' ? null : draft[field];
      });
      // Tombol "Lanjut ke Tahap berikutnya" berarti tahap aktif sudah selesai.
      // Simpan status tahap aktif sebagai `selesai` terlebih dahulu agar tombol
      // tahap berikutnya langsung muncul di tabel.
      if (finish) {
        payload.tahap3_status = 'selesai';
        payload.status = 'selesai';
        // Jangan ambil tanggal_selesai dari draft lama. Finish Tahap 3 selalu meminta DB mengisinya.
        payload.tanggal_selesai = localToday();
      } else if (nextStageNo) {
        payload[selectedStage.field] = 'selesai';
        // Data yang sudah Selesai jangan diturunkan lagi jadi On Progress (tanggal selesainya ikut terhapus).
        if (selectedRow.status !== 'selesai') payload.status = 'on_progress';
      } else if (
        payload[selectedStage.field] &&
        payload[selectedStage.field] !== 'pending' &&
        selectedRow.status === 'pending'
      ) {
        payload.status = 'on_progress';
      }
      const res = await api.put(`/pemeliharaan/${selectedRow.id}`, payload);
      const updated = res.data.data;
      setData((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      if (nextStageNo) {
        const next = stages.find((s) => s.no === nextStageNo);
        openStage(updated, next);
        toast(`Tahap ${selectedStage.no} selesai. Lanjut ke Tahap ${nextStageNo}.`);
      } else if (finish) {
        setSelectedRow(null);
        setSelectedStage(null);
        setDraft({});
        toast(`Pemeliharaan "${updated.judul}" selesai.`);
      } else {
        setSelectedRow(updated);
        setDraft(draftFrom(updated));
        toast('Draf berhasil disimpan.');
      }
    } catch (err) {
      alert({
        title: 'Gagal menyimpan',
        message: err.response?.data?.message || 'Gagal menyimpan data tahap.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleAdd(e) {
    e.preventDefault();
    setError('');
    if (saving) return;
    const errors = requireFields([
      ['Judul masalah', form.judul],
      ['Lokasi', form.lokasi],
      ['Tanggal input', form.tanggal],
    ]);
    if (errors.length) {
      await alert({
        title: 'Data belum lengkap',
        intro: 'Lengkapi data berikut:',
        message: errors,
        tone: 'warning',
      });
      return;
    }
    setSaving(true);
    try {
      const res = await api.post('/pemeliharaan', {
        judul: form.judul,
        lokasi: form.lokasi,
        titik_lokasi: form.titik_lokasi,
        kategori: form.kategori,
        tanggal: form.tanggal,
        deskripsi: form.deskripsi,
        jenis_pekerjaan: form.jenis_pekerjaan,
        urgensi: form.urgensi,
        request_document_name: form.request_document_name || null,
        request_document_file_data: form.request_document_file_data || null,
      });
      // Kalau backend mempromosikan role karyawan -> PIC, sinkronkan token & user di sesi ini.
      if (res.data.token) refreshAuth(res.data.token, res.data.user);
      setShowAddForm(false);
      setForm(emptyForm);
      load();
      toast(
        res.data.token
          ? 'Permintaan berhasil ditambahkan. Role Anda kini PIC untuk permintaan ini.'
          : 'Permintaan berhasil ditambahkan.',
      );
    } catch (err) {
      alert({
        title: 'Gagal menambahkan',
        message: err.response?.data?.message || 'Gagal menambahkan permintaan.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(row) {
    if (
      !(await confirm({
        title: 'Hapus permintaan?',
        message: `Permintaan "${row.judul}" (#${row.kode}) akan dihapus permanen. Tindakan ini tidak dapat dibatalkan.`,
        confirmText: 'Ya, Hapus',
        tone: 'danger',
      }))
    )
      return;
    try {
      await api.delete(`/pemeliharaan/${row.id}`);
      setData((current) => current.filter((item) => item.id !== row.id));
      toast('Permintaan berhasil dihapus.');
    } catch (err) {
      alert({
        title: 'Gagal menghapus',
        message: err.response?.data?.message || 'Gagal menghapus data.',
        tone: 'error',
      });
    }
  }

  const visibleData = data.filter((row) => {
    const value = (v) =>
      String(v || '')
        .trim()
        .toLowerCase();
    const categoryMatch = !filters.kategori || value(row.kategori) === value(filters.kategori);
    const locationMatch = !filters.lokasi || value(row.lokasi) === value(filters.lokasi);
    const pointMatch =
      !filters.titik_lokasi || value(row.titik_lokasi).includes(value(filters.titik_lokasi));
    const statusMatch = !filters.status || row.status === filters.status;
    const idMatch = !filters.id || value(row.kode).includes(value(filters.id));
    const nameMatch = !filters.nama || value(row.judul).includes(value(filters.nama));
    const picMatch = !filters.pic || value(row.pic).includes(value(filters.pic));
    const tanggalInputMatch =
      !filters.tanggal_input || String(row.tanggal || '').slice(0, 10) === filters.tanggal_input;
    const tanggalSelesaiMatch =
      !filters.tanggal_selesai ||
      String(row.tanggal_selesai || '').slice(0, 10) === filters.tanggal_selesai;
    const vendorMatch = !filters.vendor || value(row.stage2_vendor).includes(value(filters.vendor));
    const transaksiMatch =
      !filters.transaksi || value(paymentLabel(row)).includes(value(filters.transaksi));
    const invoiceAmountMatch =
      !filters.invoice_amount ||
      value(row.stage2_invoice_amount).includes(value(filters.invoice_amount));
    return (
      categoryMatch &&
      locationMatch &&
      pointMatch &&
      statusMatch &&
      idMatch &&
      nameMatch &&
      picMatch &&
      tanggalInputMatch &&
      tanggalSelesaiMatch &&
      vendorMatch &&
      transaksiMatch &&
      invoiceAmountMatch
    );
  });
  // Render bertahap: tabel tetap ringan walau datanya ribuan (lihat hooks/useIncrementalRows).
  const { shown: shownData, moreRow } = useIncrementalRows(visibleData);

  async function exportExcelData() {
    const exportData = visibleData.filter((row) => {
      const tanggal = String(row.tanggal || '').slice(0, 10);
      const mulaiMatch = !exportDateRange.mulai || tanggal >= exportDateRange.mulai;
      const sampaiMatch = !exportDateRange.sampai || tanggal <= exportDateRange.sampai;
      return mulaiMatch && sampaiMatch;
    });
    if (
      exportDateRange.mulai &&
      exportDateRange.sampai &&
      exportDateRange.sampai < exportDateRange.mulai
    )
      return alert({
        title: 'Rentang tanggal salah',
        message: 'Tanggal sampai harus sama atau setelah tanggal mulai.',
        tone: 'warning',
      });
    if (!exportData.length)
      return alert({
        title: 'Tidak ada data',
        message: 'Tidak ada data yang sesuai dengan filter dan rentang tanggal untuk diekspor.',
        tone: 'info',
      });
    try {
      await exportExcel({
        filename: `pemeliharaan_filtered_${localToday()}`,
        sheet: 'Pemeliharaan',
        rows: exportData,
        columns: [
          { header: 'ID Request', width: 130, value: (row) => row.kode },
          { header: 'Nama Pekerjaan', width: 260, value: (row) => row.judul },
          { header: 'Lokasi', width: 160, value: (row) => row.lokasi },
          { header: 'Titik Lokasi', width: 160, value: (row) => row.titik_lokasi || '-' },
          { header: 'Kategori', width: 130, value: (row) => row.kategori },
          { header: 'PIC RT', width: 150, value: (row) => row.pic || '-' },
          { header: 'Nama Perusahaan', width: 180, value: (row) => row.stage2_vendor || '-' },
          { header: 'Transaksi', width: 180, value: (row) => paymentLabel(row) },
          {
            header: 'Nilai Invoice',
            width: 140,
            type: 'number',
            format: '"Rp "#,##0',
            value: (row) => angkaExcel(row.stage2_invoice_amount),
          },
          { header: 'Tanggal Input', width: 110, type: 'date', value: (row) => tanggalExcel(row.tanggal) },
          { header: 'Status', width: 120, value: (row) => statusLabel[row.status] || row.status },
          {
            header: 'Tanggal Selesai',
            width: 110,
            type: 'date',
            value: (row) => (row.status === 'selesai' ? tanggalExcel(row.tanggal_selesai) : null),
          },
        ],
      });
    } catch {
      return alert({
        title: 'Gagal export',
        message: 'File Excel gagal dibuat. Coba lagi beberapa saat.',
        tone: 'error',
      });
    }
    toast(`${exportData.length} data berhasil diexport ke Excel.`);
  }

  const roleLabel =
    user?.role === 'admin'
      ? 'Admin'
      : user?.role === 'kabag'
        ? 'Kabag'
        : user?.role === 'pic'
          ? 'PIC'
          : 'Karyawan';

  return (
    <div className="menu-page menu-pemeliharaan menu-tabel relative">
      <div className="menu-hero mb-6">
        <div>
          <span className="menu-kicker">Biro Umum / Pemeliharaan</span>
          <h1 className="text-2xl font-bold">Pemeliharaan</h1>
          <p className="text-sm mt-1">Kelola dan pantau status perbaikan fasilitas kantor.</p>
        </div>
        <button
          onClick={() => {
            setError('');
            setShowAddForm(true);
          }}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-900 text-white text-sm font-semibold rounded-xl hover:bg-slate-800"
        >
          <span className="material-symbols-outlined text-[18px]">add</span>Tambah Permintaan
        </button>
      </div>

      <MenuStats
        items={(() => {
          const n = (k) =>
            loading && !data.length ? null : data.filter((r) => r.status === k).length;
          const pick = (k) => () => setFilters((f) => ({ ...f, status: f.status === k ? '' : k }));
          return [
            {
              key: 'all',
              icon: 'inventory_2',
              label: 'Total Permintaan',
              value: loading && !data.length ? null : data.length,
              hint: filters.status ? 'Klik untuk tampilkan semua' : 'Semua status',
              tone: 'dinas',
              onClick: () => setFilters((f) => ({ ...f, status: '' })),
            },
            {
              key: 'pending',
              icon: 'pending_actions',
              label: 'Pending',
              value: n('pending'),
              hint: 'Menunggu diproses',
              tone: 'red',
              active: filters.status === 'pending',
              onClick: pick('pending'),
            },
            {
              key: 'on_progress',
              icon: 'autorenew',
              label: 'On Progress',
              value: n('on_progress'),
              hint: 'Sedang berjalan',
              tone: 'amber',
              active: filters.status === 'on_progress',
              onClick: pick('on_progress'),
            },
            {
              key: 'selesai',
              icon: 'task_alt',
              label: 'Selesai',
              value: n('selesai'),
              hint: 'Sudah tuntas',
              tone: 'emerald',
              active: filters.status === 'selesai',
              onClick: pick('selesai'),
            },
          ];
        })()}
      />

      <div className="menu-toolbar flex flex-col sm:flex-row sm:items-end justify-end gap-3 mb-4">
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">
            Tanggal mulai export
          </label>
          <DateInput
            aria-label="Tanggal mulai export"
            value={exportDateRange.mulai}
            onChange={(e) => setExportDateRange((r) => ({ ...r, mulai: e.target.value }))}
            className="h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-700"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">
            Tanggal sampai export
          </label>
          <DateInput
            aria-label="Tanggal sampai export"
            value={exportDateRange.sampai}
            onChange={(e) => setExportDateRange((r) => ({ ...r, sampai: e.target.value }))}
            className="h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-700"
          />
        </div>
        <button
          onClick={exportExcelData}
          className="h-11 px-4 rounded-lg bg-emerald-700 text-white font-semibold hover:bg-emerald-800"
        >
          <span className="material-symbols-outlined text-[18px] align-middle mr-1">download</span>
          Export Excel ({visibleData.length})
        </button>
      </div>

      <div className="bg-white/90 backdrop-blur rounded-2xl border border-white/80 overflow-hidden shadow-lg shadow-slate-200/40">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b-2 border-slate-200 sticky top-0 z-10">
              <tr className="divide-x divide-slate-200">
                {[
                  'ID Request',
                  'Nama Pekerjaan',
                  'Lokasi',
                  'Titik Lokasi',
                  'Kategori',
                  'PIC RT',
                  'Nama Perusahaan',
                  'Transaksi',
                  'Nilai Invoice',
                  'Tanggal Input',
                  'Status',
                  'Tanggal Selesai',
                  'Aksi (Tahapan Alur)',
                  'Hapus',
                ].map((h) => (
                  <th
                    key={h}
                    className="py-3 px-5 text-left text-xs font-semibold text-slate-500 uppercase whitespace-nowrap"
                  >
                    {h}
                  </th>
                ))}
              </tr>
              <tr className="bg-white border-b-2 border-slate-200 divide-x divide-slate-200">
                <th className="p-2">
                  <input
                    placeholder="Filter ID"
                    value={filters.id}
                    onChange={(e) => setFilters((f) => ({ ...f, id: e.target.value }))}
                    className="w-full h-8 px-2 text-xs border rounded"
                  />
                </th>
                <th className="p-2">
                  <input
                    placeholder="Filter nama"
                    value={filters.nama}
                    onChange={(e) => setFilters((f) => ({ ...f, nama: e.target.value }))}
                    className="w-full h-8 px-2 text-xs border rounded"
                  />
                </th>
                <th className="p-2">
                  <select
                    aria-label="Filter lokasi"
                    value={filters.lokasi}
                    onChange={(e) => setFilters((f) => ({ ...f, lokasi: e.target.value }))}
                    className="w-full h-8 text-xs border rounded"
                  >
                    <option value="">Semua Lokasi</option>
                    <option>Graha Kemnaker</option>
                    <option>Gatsu 51</option>
                    <option>Wisma Ciloto</option>
                    <option>Rumah Dinas</option>
                    <option>RC Walang</option>
                    <option>RC Kranji</option>
                  </select>
                </th>
                <th className="p-2">
                  <input
                    type="text"
                    placeholder="Filter titik lokasi"
                    value={filters.titik_lokasi}
                    onChange={(e) => setFilters((f) => ({ ...f, titik_lokasi: e.target.value }))}
                    className="w-full h-8 px-2 text-xs border rounded"
                  />
                </th>
                <th className="p-2">
                  <select
                    aria-label="Filter kategori"
                    value={filters.kategori}
                    onChange={(e) => setFilters((f) => ({ ...f, kategori: e.target.value }))}
                    className="w-full h-8 text-xs border rounded"
                  >
                    <option value="">Semua</option>
                    <option value="sarana">Sarana</option>
                    <option value="prasarana">Prasarana</option>
                  </select>
                </th>
                <th className="p-2">
                  <input
                    type="text"
                    placeholder="Filter PIC RT"
                    value={filters.pic}
                    onChange={(e) => setFilters((f) => ({ ...f, pic: e.target.value }))}
                    className="w-full h-8 px-2 text-xs border rounded"
                  />
                </th>
                <th className="p-2">
                  <input
                    type="text"
                    placeholder="Filter Nama Perusahaan"
                    value={filters.vendor}
                    onChange={(e) => setFilters((f) => ({ ...f, vendor: e.target.value }))}
                    className="w-full h-8 px-2 text-xs border rounded"
                  />
                </th>
                <th className="p-2">
                  <input
                    type="text"
                    placeholder="Filter Transaksi"
                    value={filters.transaksi}
                    onChange={(e) => setFilters((f) => ({ ...f, transaksi: e.target.value }))}
                    className="w-full h-8 px-2 text-xs border rounded"
                  />
                </th>
                <th className="p-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="Filter Nilai Invoice"
                    value={filters.invoice_amount}
                    onChange={(e) => setFilters((f) => ({ ...f, invoice_amount: e.target.value }))}
                    className="w-full h-8 px-2 text-xs border rounded"
                  />
                </th>
                <th className="p-2">
                  <DateInput
                    title="Filter tanggal input"
                    aria-label="Filter tanggal input"
                    value={filters.tanggal_input}
                    onChange={(e) => setFilters((f) => ({ ...f, tanggal_input: e.target.value }))}
                    className="w-full h-8 px-2 text-xs border rounded"
                  />
                </th>
                <th className="p-2">
                  <select
                    aria-label="Filter status"
                    value={filters.status}
                    onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
                    className="w-full h-8 text-xs border rounded"
                  >
                    <option value="">Semua</option>
                    <option value="pending">Pending</option>
                    <option value="on_progress">On Progress</option>
                    <option value="selesai">Selesai</option>
                  </select>
                </th>
                <th className="p-2">
                  <DateInput
                    title="Filter tanggal selesai"
                    aria-label="Filter tanggal selesai"
                    value={filters.tanggal_selesai}
                    onChange={(e) => setFilters((f) => ({ ...f, tanggal_selesai: e.target.value }))}
                    className="w-full h-8 px-2 text-xs border rounded"
                  />
                </th>
                <th></th>
                <th></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && (
                <tr>
                  <td colSpan={14} className="py-8 text-center text-slate-400">
                    Memuat data...
                  </td>
                </tr>
              )}
              {!loading && loadError && (
                <tr>
                  <td colSpan={14} className="py-8 text-center text-red-600">
                    {loadError}{' '}
                    <button
                      type="button"
                      onClick={load}
                      className="ml-2 px-3 py-1 rounded-lg border border-red-200 bg-red-50 text-xs font-semibold hover:bg-red-100"
                    >
                      Coba lagi
                    </button>
                  </td>
                </tr>
              )}
              {!loading && !loadError && visibleData.length === 0 && (
                <tr>
                  <td colSpan={14} className="py-8 text-center text-slate-400">
                    Belum ada data.
                  </td>
                </tr>
              )}
              {shownData.map((row) => (
                <tr key={row.id} className="divide-x divide-slate-100 hover:bg-slate-50/50">
                  <td className="py-3 px-5 font-semibold text-slate-800 whitespace-nowrap">
                    #{row.kode}
                  </td>
                  <td className="py-3 px-5 max-w-[220px] truncate font-semibold text-slate-800">
                    {row.judul}
                  </td>
                  <td className="py-3 px-5 text-slate-500">{row.lokasi}</td>
                  <td className="py-3 px-5 text-slate-500">{row.titik_lokasi || '-'}</td>
                  <td className="py-3 px-5">
                    <span className="inline-flex px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-xs font-semibold capitalize">
                      {row.kategori}
                    </span>
                  </td>
                  <td className="py-3 px-5 text-slate-700 font-medium">{row.pic || '-'}</td>
                  <td className="py-3 px-5 text-slate-700 font-medium">
                    {row.stage2_vendor || '-'}
                  </td>
                  <td className="py-3 px-5">
                    <span className="inline-flex px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 border border-slate-300 text-xs font-semibold whitespace-nowrap">
                      {paymentLabel(row)}
                    </span>
                  </td>
                  <td className="py-3 px-5 text-slate-700 font-medium whitespace-nowrap">
                    {row.stage2_invoice_amount !== null &&
                    row.stage2_invoice_amount !== undefined &&
                    row.stage2_invoice_amount !== ''
                      ? `Rp ${money(row.stage2_invoice_amount)}`
                      : '-'}
                  </td>
                  <td className="py-3 px-5 text-slate-500 whitespace-nowrap">
                    {fmtTanggal(row.tanggal)}
                  </td>
                  <td className="py-3 px-5">
                    <span
                      className={`inline-flex px-2.5 py-1 rounded-full text-xs font-semibold ${statusPill[row.status]}`}
                    >
                      {statusLabel[row.status]}
                    </span>
                  </td>
                  <td className="py-3 px-5 text-slate-500 whitespace-nowrap">
                    {row.status === 'selesai' ? fmtTanggal(row.tanggal_selesai) : '-'}
                  </td>
                  <td className="py-3 px-5">
                    <div className="flex items-center justify-center gap-2">
                      {stages.map((stage) => {
                        const value = row[stage.field];
                        const done = value === 'selesai';
                        const active = value === 'on_progress';

                        // Karyawan selalu dapat melihat Tahap 1, 2, dan 3.
                        // Kabag/PIC mengikuti alur berurutan: Tahap 2 baru muncul
                        // setelah Tahap 1 selesai, dan Tahap 3 setelah Tahap 2 selesai.
                        const rowEditable = canEditRow(row);
                        const previousStageDone =
                          stage.no === 1 || row[stages[stage.no - 2].field] === 'selesai';
                        const visibleForRole = !rowEditable || previousStageDone;
                        if (!visibleForRole) return null;

                        return (
                          <button
                            key={stage.field}
                            type="button"
                            onClick={() => openStageWithDetail(row, stage)}
                            title={`${stage.title} — ${rowEditable ? 'lihat/edit' : 'lihat'}`}
                            className={`w-9 h-9 rounded-lg border flex items-center justify-center shadow-sm transition ${done ? 'bg-slate-900 text-white border-slate-900' : active ? 'bg-blue-100 text-blue-700 border-blue-200' : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'}`}
                          >
                            <span className="material-symbols-outlined text-[18px]">
                              {stage.icon}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </td>
                  <td className="py-3 px-5">
                    {canEditRow(row) ? (
                      <button
                        type="button"
                        onClick={() => handleDelete(row)}
                        title="Hapus permintaan (hanya pembuat yang bisa menghapus)"
                        className="w-9 h-9 rounded-lg border border-red-200 bg-red-50 text-red-600 flex items-center justify-center shadow-sm hover:bg-red-100 transition"
                      >
                        <span className="material-symbols-outlined text-[18px]">delete</span>
                      </button>
                    ) : (
                      <span
                        className="w-9 h-9 rounded-lg border border-slate-100 bg-slate-50 text-slate-300 flex items-center justify-center"
                        title="Hanya pembuat permintaan yang bisa menghapus"
                      >
                        <span className="material-symbols-outlined text-[18px]">lock</span>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {moreRow(14)}
            </tbody>
          </table>
        </div>
      </div>
      <div className="flex justify-center py-4">
        <button
          onClick={() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' })}
          className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-semibold text-slate-600"
        >
          Scroll ke bawah ↓
        </button>
      </div>

      {selectedRow && selectedStage && (
        <StageModal
          row={selectedRow}
          stage={selectedStage}
          draft={draft}
          setDraft={setDraft}
          canEdit={canEditRow(selectedRow)}
          roleLabel={roleLabel}
          saving={saving}
          onClose={closeStage}
          onSave={saveStage}
          onBack={() =>
            selectedStage.no > 1 && openStage(selectedRow, stages[selectedStage.no - 2])
          }
          onJump={(s) => openStage(selectedRow, s)}
          onNext={() => saveStage(selectedStage.no + 1)}
          onFinish={() => saveStage(null, true)}
          onView={(name, data) => setViewer({ open: true, name, data })}
        />
      )}

      <DocumentViewer
        open={viewer.open}
        name={viewer.name}
        data={viewer.data}
        onClose={() => setViewer({ open: false, name: '', data: '' })}
      />
      {showAddForm && (
        <AddModal
          form={form}
          setForm={setForm}
          error={error}
          saving={saving}
          onClose={() => {
            setShowAddForm(false);
            setForm(emptyForm);
          }}
          onSubmit={handleAdd}
        />
      )}
    </div>
  );
}

function StageModal({
  row,
  stage,
  draft,
  setDraft,
  canEdit,
  roleLabel,
  saving,
  onClose,
  onSave,
  onBack,
  onNext,
  onFinish,
  onView,
  onJump,
}) {
  const update = (field, value) => setDraft((d) => ({ ...d, [field]: value }));
  const readOnly = !canEdit;
  const stageStatus = draft[stage.field] || 'pending';
  const fileName =
    stage.no === 1
      ? draft.stage1_document_name
      : stage.no === 2
        ? draft.stage2_invoice_document_name
        : draft.stage3_documentation_names;

  // Pindah tahap -> gulir modal ke atas (tombol "Lanjut" ada di bawah form), halus seiring animasi geser.
  const scrollRef = useRef(null);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [stage.no]);
  return (
    <div
      ref={scrollRef}
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm overflow-y-auto p-4 md:p-8"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="min-h-full flex items-start justify-center">
        <div className="w-full max-w-6xl bg-[#f7f9fb] rounded-xl shadow-2xl overflow-hidden">
          <div className="bg-white border-b border-slate-200 px-5 md:px-8 py-5 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <BrandMark size="xs" />
              <div>
                <div className="font-semibold text-slate-900">Biro Umum</div>
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Rumah Tangga
                </div>
              </div>
            </div>
            <button
              onClick={onClose}
              className="w-10 h-10 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100"
            >
              <span className="material-symbols-outlined">close</span>
            </button>
          </div>

          <main className="p-5 md:p-8">
            <div className="flex flex-col gap-2 mb-6">
              <button
                onClick={onClose}
                className="inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 text-sm w-fit"
              >
                <span className="material-symbols-outlined text-[18px]">arrow_back</span>Kembali ke
                Daftar Pemeliharaan <span className="text-slate-300">/</span>
                <span className="font-semibold text-slate-900">Tahap {stage.no}</span>
              </button>
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                <div>
                  <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-slate-900">
                    Pemeliharaan - Tahap {stage.no}: {stage.title}
                  </h1>
                  <p className="text-sm text-slate-500 mt-1">
                    Langkah {stage.no} dari 3: {stage.desc}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-slate-600 bg-slate-100 px-3 py-1.5 rounded-full w-fit shrink-0">
                  <span className="material-symbols-outlined text-[18px]">info</span>
                  <span className="text-[11px] uppercase tracking-wider font-semibold">
                    ID Request: {row.kode}
                  </span>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-xl p-4 md:p-6 shadow-sm mb-8">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {stages.map((s) => {
                  const active = s.no === stage.no;
                  const done = (draft[s.field] || 'pending') === 'selesai';
                  const locked =
                    s.no > 1 && (draft[stages[s.no - 2].field] || 'pending') !== 'selesai';
                  return (
                    <button
                      type="button"
                      key={s.no}
                      disabled={locked && canEdit}
                      onClick={() => {
                        if (locked || s.no === stage.no) return;
                        if (!canEdit || s.no < stage.no) onJump(s);
                        else onNext();
                      }}
                      className={`relative flex items-center gap-4 p-3 rounded-lg text-left ${locked ? 'opacity-50 cursor-not-allowed' : active ? 'bg-slate-100' : 'hover:bg-slate-50'}`}
                    >
                      <div
                        className={`w-12 h-12 rounded-lg flex items-center justify-center shrink-0 shadow-sm ${active ? 'bg-slate-200 text-slate-900' : done ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-500'}`}
                      >
                        <span className="material-symbols-outlined text-[24px]">{s.icon}</span>
                      </div>
                      <div className="flex flex-col min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] uppercase tracking-widest text-slate-500 font-bold">
                            Langkah 0{s.no}
                          </span>
                          {active && (
                            <span className="px-2 py-0.5 rounded-full bg-slate-900 text-white text-[11px] font-bold">
                              AKTIF
                            </span>
                          )}
                        </div>
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {s.short}
                        </span>
                        <span className="text-xs text-slate-500">
                          {locked
                            ? 'Menunggu tahap sebelumnya'
                            : statusLabel[draft[s.field] || 'pending']}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="bg-slate-100 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 mb-8">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-slate-700">
                <span>
                  <b>Permintaan:</b> {row.judul}
                </span>
                <span className="hidden sm:inline text-slate-300">•</span>
                <span>
                  <b>Lokasi:</b> {row.lokasi}
                </span>
                <span className="hidden sm:inline text-slate-300">•</span>
                <span>
                  <b>Status:</b> {statusLabel[row.status]}
                </span>
              </div>
              <span
                className={`px-2.5 py-1 rounded-full text-xs font-semibold ${statusPill[stageStatus]}`}
              >
                {statusLabel[stageStatus]}
              </span>
            </div>

            <SlideTransition index={stage.no}>
              {stage.no === 1 && (
                <StageOne
                  draft={draft}
                  update={update}
                  readOnly={readOnly}
                  fileName={fileName}
                  onView={onView}
                />
              )}
              {stage.no === 2 && (
                <StageTwo
                  draft={draft}
                  update={update}
                  readOnly={readOnly}
                  fileName={fileName}
                  onView={onView}
                />
              )}
              {stage.no === 3 && (
                <StageThree
                  draft={draft}
                  update={update}
                  readOnly={readOnly}
                  fileName={fileName}
                  onView={onView}
                />
              )}
            </SlideTransition>

            {!canEdit && (
              <div className="mt-6 bg-slate-100 border border-slate-200 rounded-xl p-4 text-sm text-slate-600">
                <b>Mode lihat saja.</b> Anda dapat melihat seluruh data Tahap {stage.no}, tetapi
                tidak dapat mengubah atau menyimpan perubahan. Pengeditan hanya untuk Kabag, Admin,
                dan PIC yang menambahkan permintaan ini.
              </div>
            )}

            <div className="mt-8 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-slate-200 pt-5">
              <div>
                {stage.no > 1 && (
                  <button
                    disabled={saving}
                    onClick={onBack}
                    className="px-4 py-2.5 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[17px] align-middle mr-1">
                      arrow_back
                    </span>
                    Kembali ke Tahap {stage.no - 1}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  disabled={saving}
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-lg text-sm font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Batal
                </button>
                {canEdit && (
                  <>
                    <button
                      disabled={saving}
                      onClick={() => onSave()}
                      className="px-4 py-2.5 rounded-lg bg-slate-100 text-slate-900 text-sm font-semibold hover:bg-slate-200"
                    >
                      {saving ? 'Menyimpan...' : 'Simpan Draf'}
                    </button>
                    {stage.no < 3 ? (
                      <button
                        disabled={saving}
                        onClick={onNext}
                        className="px-5 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
                      >
                        Lanjut ke Tahap {stage.no + 1}
                        <span className="material-symbols-outlined text-[17px] align-middle ml-1">
                          arrow_forward
                        </span>
                      </button>
                    ) : (
                      <button
                        disabled={saving}
                        onClick={onFinish}
                        className="px-5 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
                      >
                        <span className="material-symbols-outlined text-[17px] align-middle mr-1">
                          check
                        </span>
                        Selesaikan Pemeliharaan
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}

function StageOne({ draft, update, readOnly, fileName, onView }) {
  const { alert } = useFeedback();
  const pick = async (fieldName, fieldData, file) => {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      alert(FILE_TOO_LARGE);
      return;
    }
    if (!(await verifyFileIsGenuine(file))) {
      alert({ title: 'File ditolak', message: FILE_SIGNATURE_REJECT_MESSAGE, tone: 'error' });
      return;
    }
    const data = await readFileAsDataUrl(file);
    update(fieldName, file.name);
    update(fieldData, data);
  };
  return (
    <section className="bg-white/90 backdrop-blur rounded-2xl shadow-lg shadow-slate-200/40 p-6 md:p-8 border border-white/80">
      <h2 className="text-xl font-semibold text-slate-900 mb-6">
        Data Analisa Harga Perkiraan Sendiri (HPS)
      </h2>
      <div className="space-y-7">
        {draft.request_document_name && (
          <div>
            <label className={labelClass}>Dokumen Permintaan Awal</label>
            <div className="flex items-center gap-4 p-4 rounded-xl border border-slate-200 bg-slate-50">
              <span className="w-11 h-11 rounded-lg bg-white flex items-center justify-center shadow-sm">
                <span className="material-symbols-outlined text-slate-600">description</span>
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-slate-800 truncate">
                  {draft.request_document_name}
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Dilampirkan saat permintaan pertama kali dibuat
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  onView(draft.request_document_name, draft.request_document_file_data)
                }
                className="px-3 py-2 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                👁 Lihat
              </button>
            </div>
          </div>
        )}
        <div>
          <label className={labelClass}>Metode Pengadaan</label>
          <select
            disabled={readOnly}
            value={draft.metode_pengadaan || ''}
            onChange={(e) => update('metode_pengadaan', e.target.value)}
            className={inputClass}
          >
            <option value="">Pilih Metode Pengadaan</option>
            <option>Lelang</option>
            <option>E-Purchasing</option>
            <option>Pengadaan Langsung (PL)</option>
          </select>
        </div>
        <FileUpload
          label="Rincian Kebutuhan"
          hint="PDF, Word, Excel · Maks. 8MB"
          name={draft.stage1_boq}
          data={draft.stage1_boq_file_data}
          accept=".pdf,.doc,.docx,.xls,.xlsx"
          readOnly={readOnly}
          onPick={(f) => pick('stage1_boq', 'stage1_boq_file_data', f)}
          onView={onView}
        />
        <div>
          <label className={labelClass}>
            Input Nilai HPS (Harga Perkiraan Sendiri) <span className="text-red-600">*</span>
          </label>
          <div className="flex">
            <span className="inline-flex items-center px-3 rounded-l-lg border border-r-0 border-slate-300 bg-slate-100 text-sm font-semibold text-slate-600">
              Rp
            </span>
            <input
              disabled={readOnly}
              type="number"
              min="0"
              value={draft.stage1_hps ?? ''}
              onChange={(e) => update('stage1_hps', e.target.value)}
              className="w-full h-11 px-3 rounded-r-lg border border-slate-300 bg-slate-50/70 text-sm outline-none focus:bg-white focus:border-slate-900 disabled:opacity-70"
            />
          </div>
          {draft.stage1_hps && (
            <p className="text-xs text-slate-500 mt-1">Rp {money(draft.stage1_hps)}</p>
          )}
        </div>
        <FileUpload
          label="Upload Dokumen HPS / Analisa Harga Pasar"
          hint="PDF, Word, Excel · Maks. 8MB"
          name={draft.stage1_document_name}
          data={draft.stage1_document_file_data}
          accept=".pdf,.xlsx,.xls,.doc,.docx"
          readOnly={readOnly}
          onPick={(f) => pick('stage1_document_name', 'stage1_document_file_data', f)}
          onView={onView}
        />
        <div className="bg-slate-100 rounded-xl p-5">
          <h3 className="font-semibold text-slate-900 mb-2">Informasi Penting</h3>
          <p className="text-sm text-slate-600 leading-6">
            Nilai HPS dan rincian kebutuhan disimpan pada database pemeliharaan. Tahap berikutnya
            dapat dilanjutkan setelah data Tahap 1 disimpan.
          </p>
        </div>
      </div>
    </section>
  );
}

function FileUpload({
  label,
  hint = 'PDF, JPG, PNG · Maks. 8MB',
  name,
  data,
  accept,
  readOnly,
  onPick,
  onView,
}) {
  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-2">
        <label className={labelClass}>{label}</label>
        <span className="text-xs text-slate-500">{hint}</span>
      </div>
      <label
        className={`relative flex items-center gap-4 p-5 rounded-xl border border-dashed border-slate-300 bg-slate-50 ${readOnly ? 'opacity-70' : 'cursor-pointer hover:bg-slate-100'}`}
      >
        <span className="w-12 h-12 rounded-lg bg-white flex items-center justify-center shadow-sm">
          <span className="material-symbols-outlined text-[24px] text-slate-600">upload_file</span>
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-slate-800 truncate">
            {name || `Pilih ${label.toLowerCase()}`}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {readOnly ? 'Mode lihat saja' : 'Klik untuk memilih berkas'}
          </div>
        </div>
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
        {!readOnly && (
          <input
            type="file"
            className="absolute inset-0 opacity-0 cursor-pointer"
            accept={accept}
            onChange={(e) => {
              onPick(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        )}
      </label>
    </div>
  );
}

function StageTwo({ draft, update, readOnly, fileName, onView }) {
  const { alert } = useFeedback();
  const methods = [
    [
      'GUP',
      'payments',
      'Ganti Uang Persediaan',
      'Untuk pengadaan operasional rutin menggunakan uang persediaan yang ada di bendahara.',
    ],
    [
      'TUP',
      'price_change',
      'Tambahan Uang Persediaan',
      'Kebutuhan mendesak melebihi pagu UP reguler.',
    ],
    [
      'LS',
      'account_balance',
      'Pembayaran Langsung',
      'Pembayaran langsung melalui KPPN / rekening kas umum ke penyedia.',
    ],
  ];
  return (
    <section className="bg-white/90 backdrop-blur rounded-2xl shadow-lg shadow-slate-200/40 p-6 md:p-8 border border-white/80">
      <h2 className="text-xl font-semibold text-slate-900 mb-6">Invoice & Pembayaran</h2>
      <div className="space-y-7">
        <div>
          <label className={labelClass}>
            1. METODE PEMBAYARAN <span className="text-red-600">*</span>
          </label>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {methods.map(([v, icon, title, desc]) => (
              <label
                key={v}
                className={`flex gap-3 p-4 rounded-xl border cursor-pointer ${draft.stage2_payment_method === v ? 'border-slate-900 bg-slate-50' : 'border-slate-200 bg-white'} ${readOnly ? 'cursor-default opacity-75' : ''}`}
              >
                <input
                  disabled={readOnly}
                  type="radio"
                  name="payment"
                  checked={draft.stage2_payment_method === v}
                  onChange={() => {
                    update('stage2_payment_method', v);
                    update('stage2_payment_number', null);
                    update('stage2_ls_date', null);
                  }}
                  className="mt-1"
                />
                <span className="material-symbols-outlined text-slate-700">{icon}</span>
                <span>
                  <b className="block text-sm text-slate-800">
                    {v} — {title}
                  </b>
                  <span className="text-xs text-slate-500 leading-5">{desc}</span>
                </span>
              </label>
            ))}
          </div>
          {draft.stage2_payment_method && (
            <div className="mt-4 p-4 rounded-xl bg-slate-50 border border-slate-200 max-w-xl">
              <PaymentMethodDetail
                method={draft.stage2_payment_method}
                numberValue={draft.stage2_payment_number}
                dateValue={draft.stage2_ls_date}
                budgetSource={draft.stage2_budget_source}
                onNumberChange={(v) => update('stage2_payment_number', v)}
                onDateChange={(v) => update('stage2_ls_date', v)}
                onBudgetSourceChange={(v) => update('stage2_budget_source', v)}
                readOnly={readOnly}
                inputClass={inputClass}
                labelClass="block text-xs font-semibold text-slate-600 mb-1.5"
              />
            </div>
          )}
        </div>
        <div>
          <label className={labelClass}>2. INFORMASI PEMBAYARAN</label>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                Nama Perusahaan *
              </label>
              <input
                disabled={readOnly}
                maxLength={150}
                value={draft.stage2_vendor || ''}
                onChange={(e) => update('stage2_vendor', e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                Nomor Faktur / Kuitansi *
              </label>
              <input
                disabled={readOnly}
                maxLength={100}
                value={draft.stage2_invoice_number || ''}
                onChange={(e) => update('stage2_invoice_number', e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                Tanggal Faktur *
              </label>
              <DateInput
                disabled={readOnly}
                value={draft.stage2_invoice_date || ''}
                onChange={(e) => update('stage2_invoice_date', e.target.value)}
                className={inputClass}
              />
            </div>
          </div>
        </div>
        <div>
          <label className={labelClass}>3. NOMINAL TAGIHAN INVOICE</label>
          <div className="flex">
            <span className="inline-flex items-center px-3 rounded-l-lg border border-r-0 border-slate-300 bg-slate-100 text-sm font-semibold text-slate-600">
              Rp
            </span>
            <input
              disabled={readOnly}
              type="number"
              min="0"
              value={draft.stage2_invoice_amount ?? ''}
              onChange={(e) => update('stage2_invoice_amount', e.target.value)}
              className="w-full h-11 px-3 rounded-r-lg border border-slate-300 bg-slate-50/70 text-sm outline-none focus:bg-white focus:border-slate-900 disabled:opacity-70"
            />
          </div>
          {draft.stage2_invoice_amount && (
            <p className="text-xs text-slate-500 mt-1">Rp {money(draft.stage2_invoice_amount)}</p>
          )}
        </div>
        <FileUpload
          label="4. Upload Dokumen Invoice / Kuitansi Sah"
          name={draft.stage2_invoice_document_name}
          data={draft.stage2_invoice_document_file_data}
          accept=".pdf,image/jpeg,image/png"
          readOnly={readOnly}
          onPick={async (f) => {
            if (!f) return;
            if (f.size > MAX_FILE_BYTES) {
              alert(FILE_TOO_LARGE);
              return;
            }
            if (!(await verifyFileIsGenuine(f))) {
              alert({
                title: 'File ditolak',
                message: FILE_SIGNATURE_REJECT_MESSAGE,
                tone: 'error',
              });
              return;
            }
            const data = await readFileAsDataUrl(f);
            update('stage2_invoice_document_name', f.name);
            update('stage2_invoice_document_file_data', data);
          }}
          onView={onView}
        />
      </div>
    </section>
  );
}

function StageThree({ draft, update, readOnly, onView }) {
  const { alert } = useFeedback();
  let files = [];
  try {
    files = JSON.parse(draft.stage3_documentation_files || '[]');
  } catch {
    files = [];
  }
  const pick = async (e) => {
    const selected = Array.from(e.target.files || []);
    // Kosongkan input supaya file yang sama bisa dipilih ulang (mis. setelah ditolak).
    e.target.value = '';
    if (!selected.length) return;
    const tooLarge = selected.filter((file) => file.size > MAX_FILE_BYTES);
    if (tooLarge.length) {
      alert({
        ...FILE_TOO_LARGE,
        intro: 'Berkas berikut melebihi 8MB:',
        message: tooLarge.map((f) => f.name),
      });
      return;
    }
    const checked = await Promise.all(
      selected.map(async (file) => ({ file, genuine: await verifyFileIsGenuine(file) })),
    );
    const rejected = checked.filter((c) => !c.genuine).map((c) => c.file.name);
    const accepted = checked.filter((c) => c.genuine).map((c) => c.file);
    if (rejected.length)
      alert({
        title: 'Sebagian file ditolak',
        intro: 'File berikut bukan dokumen/gambar asli:',
        message: rejected,
        tone: 'error',
      });
    if (!accepted.length) return;
    // Berkas baru DITAMBAHKAN ke daftar yang sudah ada (bukan menggantikannya).
    const room = MAX_DOC_FILES - files.length;
    if (room <= 0) {
      alert({
        title: 'Berkas sudah maksimal',
        message: `Maksimal ${MAX_DOC_FILES} berkas dokumentasi.`,
        tone: 'warning',
      });
      return;
    }
    if (accepted.length > room)
      alert({
        title: 'Sebagian berkas tidak ditambahkan',
        message: `Maksimal ${MAX_DOC_FILES} berkas dokumentasi; hanya ${room} berkas pertama yang ditambahkan.`,
        tone: 'warning',
      });
    const items = await Promise.all(
      accepted
        .slice(0, room)
        .map(async (file) => ({ name: file.name, data: await readFileAsDataUrl(file) })),
    );
    setFiles([...files, ...items]);
  };
  const setFiles = (list) => {
    update('stage3_documentation_files', JSON.stringify(list));
    update('stage3_documentation_names', list.map((x) => x.name).join(', '));
  };
  return (
    <section className="bg-white/90 backdrop-blur rounded-2xl shadow-lg shadow-slate-200/40 p-6 md:p-8 border border-white/80">
      <div className="space-y-7">
        <div>
          <div className="flex items-center justify-between gap-3 mb-2">
            <label className={labelClass}>
              Unggah Foto Bukti Pekerjaan / Hasil Fisik <span className="text-red-600">*</span>
            </label>
            <span className="text-xs text-slate-500">JPG, PNG, PDF (Maks. 8MB/file)</span>
          </div>
          <label
            className={`relative flex flex-col items-center justify-center text-center gap-3 rounded-xl p-10 bg-slate-50 border border-dashed border-slate-300 ${readOnly ? 'opacity-70' : 'cursor-pointer hover:bg-slate-100'}`}
          >
            <span className="w-16 h-16 rounded-full bg-white shadow-sm flex items-center justify-center">
              <span className="material-symbols-outlined text-[32px] text-slate-600">
                add_a_photo
              </span>
            </span>
            <span className="text-base font-semibold text-slate-800">
              Unggah foto dokumentasi atau PDF
            </span>
            <span className="text-sm text-slate-500 max-w-xl">
              Pilih satu atau beberapa bukti pekerjaan. PDF dapat langsung dipreview.
            </span>
            <span className="px-4 py-2 rounded-lg bg-slate-200 text-sm font-semibold text-slate-800">
              Pilih Berkas dari Komputer
            </span>
            {!readOnly && (
              <input
                type="file"
                multiple
                className="absolute inset-0 opacity-0"
                accept="image/jpeg,image/png,application/pdf"
                onChange={pick}
              />
            )}
          </label>
        </div>
        <div>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-lg font-semibold text-slate-900">Daftar Berkas Terlampir</h3>
            <span className="text-xs bg-slate-100 px-2.5 py-1 rounded-full text-slate-700 font-medium">
              {files.length} Berkas
            </span>
          </div>
          {files.length ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {files.map((file, i) => (
                <div
                  key={`${file.name}-${i}`}
                  className="bg-slate-50 rounded-xl p-4 flex items-center gap-3"
                >
                  <div className="w-11 h-11 rounded-lg bg-white flex items-center justify-center">
                    <span className="material-symbols-outlined text-slate-600">description</span>
                  </div>
                  <span className="text-sm font-semibold text-slate-800 truncate flex-1">
                    {file.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => onView(file.name, file.data)}
                    className="px-3 py-2 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700"
                  >
                    👁 Lihat
                  </button>
                  {!readOnly && (
                    <button
                      type="button"
                      title="Hapus berkas"
                      onClick={() => setFiles(files.filter((_, j) => j !== i))}
                      className="w-8 h-8 rounded-lg border border-red-200 bg-red-50 text-red-600 flex items-center justify-center hover:bg-red-100"
                    >
                      <span className="material-symbols-outlined text-[16px]">delete</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
              Belum ada berkas yang dipilih.
            </div>
          )}
        </div>
        <div>
          <label className={labelClass}>
            Catatan Penyelesaian / Berita Acara (BAST){' '}
            <span className="text-slate-400 font-normal">(Opsional)</span>
          </label>
          <textarea
            disabled={readOnly}
            value={draft.stage3_bast_notes || ''}
            onChange={(e) => update('stage3_bast_notes', e.target.value)}
            rows={5}
            placeholder="Tuliskan catatan hasil pekerjaan, tanggal penyelesaian, atau informasi BAST..."
            className="w-full px-3 py-3 rounded-lg border border-slate-300 bg-slate-50/70 text-sm outline-none focus:bg-white focus:border-slate-900 disabled:opacity-70"
          />
        </div>
      </div>
    </section>
  );
}

function AddModal({ form, setForm, error, saving, onClose, onSubmit }) {
  const { alert } = useFeedback();
  return (
    <div
      className="fixed inset-0 z-50 flex overflow-y-auto overscroll-contain p-4 bg-slate-900/50 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="m-auto w-full max-w-2xl bg-white rounded-xl shadow-2xl">
        <form noValidate onSubmit={onSubmit}>
          <div className="px-6 pt-6 pb-4 border-b border-slate-100 flex items-start justify-between">
            <div>
              <h2 className="text-xl font-bold text-slate-900">Tambah Permintaan Pemeliharaan</h2>
              <p className="text-sm text-slate-500 mt-1">
                Isi formulir untuk melaporkan kerusakan atau kebutuhan perbaikan fasilitas.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-lg text-slate-500 hover:bg-slate-100"
            >
              <span className="material-symbols-outlined">close</span>
            </button>
          </div>
          <div className="px-6 py-5 space-y-4">
            {error && (
              <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {error}
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">Kategori</label>
              <div className="flex gap-6">
                {[
                  ['sarana', 'Sarana'],
                  ['prasarana', 'Prasarana'],
                ].map(([v, l]) => (
                  <label key={v} className="flex items-center gap-2 text-sm text-slate-600">
                    <input
                      type="radio"
                      name="kategori"
                      checked={form.kategori === v}
                      onChange={() => setForm({ ...form, kategori: v })}
                    />
                    {l}
                  </label>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Judul Masalah *
              </label>
              <input
                required
                maxLength={255}
                value={form.judul}
                onChange={(e) => setForm({ ...form, judul: e.target.value })}
                className={inputClass}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Jenis Pekerjaan
                </label>
                <select
                  value={form.jenis_pekerjaan}
                  onChange={(e) => setForm({ ...form, jenis_pekerjaan: e.target.value })}
                  className={inputClass}
                >
                  <option value="">Pilih Jenis Pekerjaan</option>
                  <option value="perbaikan">Perbaikan</option>
                  <option value="perawatan">Perawatan</option>
                  <option value="penggantian">Penggantian</option>
                  <option value="instalasi">Instalasi</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Lokasi *
                </label>
                <select
                  required
                  value={form.lokasi}
                  onChange={(e) => setForm({ ...form, lokasi: e.target.value })}
                  className={inputClass}
                >
                  <option value="">Pilih Lokasi</option>
                  <option value="Graha Kemnaker">Graha Kemnaker</option>
                  <option value="Gatsu 51">Gatsu 51</option>
                  <option value="Wisma Ciloto">Wisma Ciloto</option>
                  <option value="Rumah Dinas">Rumah Dinas</option>
                  <option value="RC Walang">RC Walang</option>
                  <option value="RC Kranji">RC Kranji</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Titik Lokasi
              </label>
              <input
                maxLength={255}
                value={form.titik_lokasi}
                onChange={(e) => setForm({ ...form, titik_lokasi: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Tanggal Input *
              </label>
              <DateInput
                required
                value={form.tanggal}
                onChange={(e) => setForm({ ...form, tanggal: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                Tingkat Urgensi
              </label>
              <div className="flex flex-wrap gap-5">
                {[
                  ['rendah', 'Rendah'],
                  ['sedang', 'Sedang'],
                  ['tinggi', 'Tinggi'],
                ].map(([v, l]) => (
                  <label key={v} className="flex items-center gap-2 text-sm text-slate-600">
                    <input
                      type="radio"
                      name="urgensi"
                      checked={form.urgensi === v}
                      onChange={() => setForm({ ...form, urgensi: v })}
                    />
                    {l}
                  </label>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Deskripsi Detail
              </label>
              <textarea
                maxLength={500}
                value={form.deskripsi}
                onChange={(e) => setForm({ ...form, deskripsi: e.target.value })}
                rows={4}
                className="w-full px-3 py-3 rounded-lg border border-slate-300 bg-slate-50/70 text-sm outline-none focus:bg-white focus:border-slate-900"
              />
              <div className="text-right text-[11px] text-slate-500 mt-1">
                {form.deskripsi.length}/500 karakter
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between gap-3 mb-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Upload Dokumen Pendukung
                </label>
                <span className="text-[11px] text-slate-500">PDF, JPG, PNG, WebP · Maks. 8MB</span>
              </div>
              <label className="relative flex items-center gap-3 p-4 rounded-lg border border-dashed border-slate-300 bg-slate-50 cursor-pointer hover:bg-slate-100">
                <span className="w-10 h-10 rounded-lg bg-white flex items-center justify-center shadow-sm">
                  <span className="material-symbols-outlined text-slate-600">upload_file</span>
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-slate-800 truncate">
                    {form.request_document_name || 'Pilih dokumen pendukung'}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    Lampiran permintaan awal (opsional)
                  </div>
                </div>
                <span className="px-3 py-2 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700">
                  Pilih Berkas
                </span>
                <input
                  type="file"
                  className="absolute inset-0 opacity-0 cursor-pointer"
                  accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (!f) return;
                    if (f.size > MAX_FILE_BYTES) {
                      alert(FILE_TOO_LARGE);
                      return;
                    }
                    if (!(await verifyFileIsGenuine(f))) {
                      alert({
                        title: 'File ditolak',
                        message: FILE_SIGNATURE_REJECT_MESSAGE,
                        tone: 'error',
                      });
                      return;
                    }
                    const data = await readFileAsDataUrl(f);
                    setForm((cur) => ({
                      ...cur,
                      request_document_name: f.name,
                      request_document_file_data: data,
                    }));
                  }}
                />
              </label>
            </div>
          </div>
          <div className="px-6 py-4 border-t border-slate-200 flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 text-sm font-semibold text-slate-700"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 bg-slate-900 text-white text-sm font-semibold rounded-lg disabled:opacity-60"
            >
              {saving ? 'Menyimpan...' : 'Simpan Permintaan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
