import React, { useCallback, useEffect, useRef, useState } from 'react';
import api from '../api';
import guestApi, { getGuestToken, setGuestToken, googleLoginUrl } from '../guestApi';
import { useFeedback } from './Feedback';
import useRuangRapatLive from '../hooks/useRuangRapatLive';
import { iso } from '../hooks/useMonthSchedule';
import { requireFields, HP_RE, normalizePhone } from '../utils/validation';
import { detectFileMime, readFileAsDataUrl } from '../utils/fileSignature';
import { judulRuang } from '../utils/ruang';
import { useDaftarRuang } from '../hooks/useRuangInfo';
import { RuangOptions } from './BagianTabs';
import { RuangPilihanInfo, periodeMaintenance } from './RuangFoto';
import MultiDatePicker from './MultiDatePicker';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import DateInput from './ui/date-input';

// Booking ruang rapat dari halaman kiosk /jadwal-rapat untuk TAMU (tanpa akun pegawai) lewat login Google.
// Aturan yang sama dicek ulang di backend (backend/src/routes/guest.js).
const MAX_FILE = 8 * 1024 * 1024;
const ALLOWED = ['application/pdf', 'image/jpeg', 'image/png'];
// Dua cara memilih tanggal (tamu WAJIB memakai salah satu, dateMode kosong = belum memilih):
//  - 'range': rentang berturut-turut (tanggal mulai s/d sampai), maks. MAX_SPAN_DAYS hari (per minggu).
//  - 'pick' : tanggal bebas di kalender (boleh loncat-loncat, mis. Senin & Kamis saja) -> ruangan tidak
//             terkunci di hari yang tidak dipakai, maks. MAX_DATES tanggal.
// Batas sama dengan backend (MAX_SPAN_DAYS, MAX_DATES, MAX_AHEAD_DAYS di routes/guest.js).
const MAX_SPAN_DAYS = 7;
const MAX_DATES = 7;
const MAX_AHEAD_DAYS = 90;
// Event window: tombol "+ Booking" di kalender kiosk -> form booking tamu (detail: { room, date }).
export const KIOSK_BOOKING_EVENT = 'kiosk-booking';
const emptyForm = {
  title: '',
  nomor_surat: '',
  pic: '',
  pic_phone: '',
  room: '',
  dateMode: '',
  date: '',
  end_date: '',
  dates: [],
  start: '',
  end: '',
  surat_name: '',
  surat_file_data: '',
};
const REQUIRED_KEYS = [
  'title',
  'nomor_surat',
  'pic',
  'pic_phone',
  'room',
  'start',
  'end',
  'surat_name',
  'surat_file_data',
];

// Isi form dari booking milik tamu (tombol Edit di "Booking Anda"). Satu rentang -> mode rentang;
// beberapa rentang (tanggal loncat-loncat) -> mode pilih tanggal. File surat dikosongkan: tamu wajib memilih file surat lagi saat edit.
function formDariBooking(b) {
  const segs = (b.segments || []).filter((s) => !s.cancelled);
  const daftar = segs.flatMap((s) => listDates(s.from, s.to));
  return {
    ...emptyForm,
    title: b.title || '',
    nomor_surat: b.nomor_surat || '',
    pic: b.pic || '',
    pic_phone: b.pic_phone || '',
    room: b.room || '',
    start: b.start || '',
    end: b.end || '',
    surat_name: '',
    ...(segs.length === 1
      ? { dateMode: 'range', date: segs[0].from, end_date: segs[0].to }
      : { dateMode: 'pick', dates: daftar }),
  };
}

const LOGIN_ERRORS = {
  not_configured: 'Login Google belum dikonfigurasi di server. Hubungi admin Biro Umum.',
  cancelled: 'Login Google dibatalkan.',
  invalid_state: 'Sesi login Google kedaluwarsa. Silakan coba login lagi.',
  google_failed: 'Login Google gagal. Silakan coba lagi.',
  email_unverified: 'Email akun Google Anda belum terverifikasi.',
  blocked: 'Akun Google ini diblokir admin Biro Umum dan tidak bisa mengajukan booking.',
  busy: 'Server sedang sibuk. Coba login lagi sebentar lagi.',
};

const fmtTanggal = (v) =>
  new Date(`${v}T00:00:00`).toLocaleDateString('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
const nowHm = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const addDays = (s, n) => {
  const d = new Date(`${s}T00:00:00`);
  d.setDate(d.getDate() + n);
  return iso(d);
};
const dayDiff = (a, b) =>
  Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);
const listDates = (from, to) => {
  const out = [];
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
};
// Tanggal yang benar-benar akan dibooking, dari mode mana pun (dipakai cek ketersediaan & validasi).
// Mode rentang yang belum valid (sampai < mulai / lebih dari 7 hari) -> kosong, pesan salahnya muncul di validasi.
function tanggalTerpilih(form) {
  if (form.dateMode === 'pick') return form.dates;
  if (form.dateMode === 'range' && form.date) {
    const to = form.end_date || form.date;
    if (to < form.date || dayDiff(form.date, to) + 1 > MAX_SPAN_DAYS) return [];
    return listDates(form.date, to);
  }
  return [];
}
// Booking (dari jadwal publik) yang rentangnya mengenai salah satu tanggal pilihan.
const kenaTanggal = (x, dates) => dates.some((d) => x.date <= d && (x.end_date || x.date) >= d);
// Daftar tanggal satu pengajuan tamu: segmen berurutan digabung "a s/d b", segmen dipisah koma.
const fmtSegmen = (s) =>
  s.from === s.to ? fmtTanggal(s.from) : `${fmtTanggal(s.from)} s/d ${fmtTanggal(s.to)}`;
const tanggalBooking = (b) => {
  const segs = b.segments?.length
    ? b.cancelled
      ? b.segments
      : b.segments.filter((s) => !s.cancelled)
    : [{ from: b.date, to: b.end_date || b.date }];
  return segs.map(fmtSegmen).join(', ');
};

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#FFC107"
        d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"
      />
      <path
        fill="#FF3D00"
        d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"
      />
    </svg>
  );
}

function Field({ label, children, hint }) {
  return (
    <label className="block">
      <span className="block text-xs font-semibold text-slate-700 mb-1.5">
        {label} <span className="text-red-600">*</span>
      </span>
      {children}
      {hint && <span className="block text-[11px] text-slate-500 mt-1">{hint}</span>}
    </label>
  );
}
const inputCls =
  'w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-800 outline-none focus:border-dinas focus:ring-2 focus:ring-dinas/15';

// Captcha 6 angka dari server, berlaku 5 menit (hitung mundur ditampilkan).
function Captcha({ captcha, loading, onReload, value, onChange }) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!captcha) {
      setLeft(0);
      return undefined;
    }
    const tick = () =>
      setLeft(Math.max(0, Math.round((new Date(captcha.expires_at) - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [captcha]);
  const expired = !!captcha && left <= 0;
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-700">
          Captcha <span className="text-red-600">*</span>
        </span>
        {captcha && (
          <span
            className={`text-[11px] font-semibold tabular-nums ${expired ? 'text-red-600' : left < 60 ? 'text-amber-600' : 'text-slate-500'}`}
          >
            {expired
              ? 'Kedaluwarsa'
              : `Berlaku ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}
          </span>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <div
          className={`relative w-[220px] h-[70px] rounded-lg overflow-hidden border border-slate-200 bg-slate-100 ${expired ? 'opacity-40' : ''}`}
        >
          {captcha && (
            <img
              src={captcha.image}
              alt="Kode captcha 6 angka"
              width="220"
              height="70"
              className="block select-none"
              draggable="false"
            />
          )}
          {loading && (
            <span className="absolute inset-0 flex items-center justify-center text-xs text-slate-500">
              Memuat…
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onReload}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-dinas hover:bg-slate-50 disabled:opacity-60"
        >
          <span
            className={`material-symbols-outlined text-[16px] ${loading ? 'animate-spin' : ''}`}
          >
            refresh
          </span>
          Ganti captcha
        </button>
      </div>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
        disabled={expired || !captcha}
        autoComplete="off"
        spellCheck="false"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={6}
        placeholder="Ketik 6 angka di gambar"
        className={`${inputCls} mt-3 font-mono tracking-[0.3em] disabled:bg-slate-100`}
        aria-label="Jawaban captcha"
      />
      {expired && (
        <p className="text-[11px] text-red-600 mt-1.5">
          Captcha berlaku 5 menit. Klik "Ganti captcha" untuk memuat yang baru.
        </p>
      )}
    </div>
  );
}

// Cek ketersediaan langsung di form: jadwal publik ruangan terpilih pada tanggal-tanggal terpilih.
// Satu request untuk rentang tanggal pertama s/d terakhir (maks. 90 hari), lalu disaring ke booking
// yang mengenai salah satu tanggal pilihan. Bentrok ditampilkan sebelum kirim & tombol Kirim dikunci.
// Ikut sinyal live, jadi booking orang lain yang baru masuk langsung terlihat. Backend tetap memeriksa
// ulang di dalam transaksi (sumber kebenaran).
// `kecualiIds` = baris booking yang sedang diedit: tidak dianggap bentrok dengan dirinya sendiri.
function useKetersediaan(room, dates, kecualiIds = []) {
  const [state, setState] = useState({ items: null, gagal: false, memuat: false });
  const reqRef = useRef(0);
  const key = dates.join(',');
  const kecuali = kecualiIds.join(',');
  const load = useCallback(() => {
    const id = ++reqRef.current;
    const list = key ? key.split(',') : [];
    if (!room || !list.length) {
      setState({ items: null, gagal: false, memuat: false });
      return;
    }
    setState((s) => ({ ...s, memuat: true }));
    api
      .get('/ruang-rapat/public-schedule', { params: { from: list[0], to: list[list.length - 1] } })
      .then((r) => {
        if (id !== reqRef.current) return;
        const sendiri = new Set(kecuali ? kecuali.split(',').map(Number) : []);
        const items = (r.data.data || [])
          .filter(
            (x) => x.room === room && !x.cancelled && !sendiri.has(x.id) && kenaTanggal(x, list),
          )
          .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
        setState({ items, gagal: false, memuat: false });
      })
      .catch(() => {
        if (id === reqRef.current) setState({ items: null, gagal: true, memuat: false });
      });
  }, [room, key, kecuali]);
  useEffect(() => {
    load();
  }, [load]);
  useRuangRapatLive(load);
  return { ...state, reload: load };
}

// Sama dengan conflictWhere di backend: tanggal beririsan DAN jam beririsan (jam sama di setiap tanggal).
// Yang mengunci slot hanya booking yang sudah disetujui; pengajuan lain yang masih menunggu approval boleh
// bertumpuk (antreDengan) dan otomatis ditolak bila salah satu pengajuan di slot itu disetujui.
const irisan = (items, form, dates) =>
  items && form.start && form.end && form.start < form.end
    ? items.filter((x) => kenaTanggal(x, dates) && x.start < form.end && x.end > form.start)
    : [];
const bentrokDengan = (items, form, dates) =>
  irisan(items, form, dates).filter((x) => x.approval !== 'menunggu');
const antreDengan = (items, form, dates) =>
  irisan(items, form, dates).filter((x) => x.approval === 'menunggu');
const rentangTgl = (x) =>
  (x.end_date || x.date) !== x.date
    ? `${fmtTanggal(x.date)} s/d ${fmtTanggal(x.end_date)}`
    : fmtTanggal(x.date);

function PanelKetersediaan({ form, dates, cek, bentrok }) {
  if (!form.room || !dates.length) {
    return (
      <p className="md:col-span-2 -mt-1 text-[11px] text-slate-500 inline-flex items-center gap-1.5">
        <span className="material-symbols-outlined text-[16px]">info</span>Pilih ruangan & tanggal
        untuk melihat jam yang sudah terisi.
      </p>
    );
  }
  if (cek.gagal) {
    return (
      <div className="md:col-span-2 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
        <span className="material-symbols-outlined text-[18px]">cloud_off</span>
        <span>
          Ketersediaan ruangan belum dapat diperiksa (koneksi bermasalah). Booking tetap dicek ulang
          oleh server saat dikirim.{' '}
          <button type="button" onClick={cek.reload} className="font-semibold underline">
            Coba lagi
          </button>
        </span>
      </div>
    );
  }
  if (!cek.items)
    return (
      <p className="md:col-span-2 -mt-1 text-[11px] text-slate-500">
        Memeriksa ketersediaan ruangan…
      </p>
    );
  const ids = new Set(bentrok.map((x) => x.id));
  const antre = antreDengan(cek.items, form, dates);
  const idsAntre = new Set(antre.map((x) => x.id));
  const jamLengkap = form.start && form.end && form.start < form.end;
  return (
    <div className="md:col-span-2 space-y-2.5" aria-live="polite">
      {bentrok.length > 0 ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3"
        >
          <span className="material-symbols-outlined text-red-600">event_busy</span>
          <div className="min-w-0 text-sm text-red-800">
            <div className="font-bold">Jam yang dipilih bentrok dengan booking lain</div>
            <div className="text-xs mt-0.5">
              {judulRuang(form.room)} sudah terpakai pada waktu tersebut. Pilih jam lain, tanggal
              lain, atau ruangan lain.
            </div>
          </div>
        </div>
      ) : (
        jamLengkap && (
          <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            <span className="material-symbols-outlined text-emerald-600">event_available</span>
            <span>
              <b>Ruangan tersedia</b> pada jam {form.start}–{form.end}
              {cek.memuat ? ' · memperbarui…' : ''}
            </span>
          </div>
        )
      )}
      {bentrok.length === 0 && antre.length > 0 && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span className="material-symbols-outlined text-amber-600">hourglass_top</span>
          <span>
            <b>Ada {antre.length} pengajuan lain yang menunggu approval</b> di jam ini. Anda tetap bisa
            mengajukan; bila salah satu pengajuan disetujui, pengajuan lain di jam yang sama otomatis
            ditolak karena jadwal bentrok.
          </span>
        </div>
      )}
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div className="text-xs font-semibold text-slate-700">
          Jam terisi di {judulRuang(form.room)} ·{' '}
          {dates.length === 1
            ? fmtTanggal(dates[0])
            : form.dateMode === 'range'
              ? `${fmtTanggal(dates[0])} s/d ${fmtTanggal(dates[dates.length - 1])}`
              : `${dates.length} tanggal dipilih`}
        </div>
        {cek.items.length ? (
          <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
            {cek.items.map((x) => (
              <li
                key={x.id}
                className={`flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${ids.has(x.id) ? 'border-red-300 bg-red-50 text-red-800' : idsAntre.has(x.id) ? 'border-amber-300 border-dashed bg-amber-50 text-amber-900' : x.approval === 'menunggu' ? 'border-dashed border-slate-300 bg-slate-50 text-slate-700' : 'border-slate-200 bg-slate-50 text-slate-700'}`}
              >
                <span className="font-mono font-bold tabular-nums shrink-0">
                  {x.start}–{x.end}
                </span>
                <span className="min-w-0">
                  <span className="block font-semibold truncate">{x.title}</span>
                  {x.approval === 'menunggu' && (
                    <span className="block text-[10.5px] font-semibold text-amber-700">
                      Menunggu approval
                    </span>
                  )}
                  {(dates.length > 1 || (x.end_date || x.date) !== x.date) && (
                    <span className="block text-[11px] opacity-75">{rentangTgl(x)}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="mt-1 text-xs text-emerald-700">
            Belum ada booking pada {dates.length > 1 ? 'tanggal-tanggal' : 'tanggal'} ini — semua
            jam tersedia.
          </div>
        )}
      </div>
    </div>
  );
}

// `editing` = booking milik tamu yang sedang diedit (null = pengajuan baru). Server tetap memeriksa
// bahwa booking itu milik tamu yang login (guest_id), jadi tamu lain tidak bisa mengeditnya.
function BookingForm({ guest, editing, preset, onClose, onBooked, onSessionEnd }) {
  const { grup } = useDaftarRuang();
  const { alert } = useFeedback();
  const [form, setForm] = useState(() =>
    editing
      ? formDariBooking(editing)
      : {
          ...emptyForm,
          pic: guest.nama || '',
          // Dari tombol "+ Booking" di kalender kiosk: ruangan & tanggal sel yang diklik sudah terisi.
          ...(preset
            ? { room: preset.room, dateMode: 'range', date: preset.date, end_date: preset.date }
            : {}),
        },
  );
  const [captcha, setCaptcha] = useState(null);
  const [captchaLoading, setCaptchaLoading] = useState(false);
  const [answer, setAnswer] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const today = iso();
  const maxDate = addDays(today, MAX_AHEAD_DAYS);
  const tanggal = tanggalTerpilih(form);
  const cek = useKetersediaan(form.room, tanggal, editing?.row_ids || []);
  const bentrok = bentrokDengan(cek.items, form, tanggal);

  const loadCaptcha = useCallback(async () => {
    setCaptchaLoading(true);
    setAnswer('');
    try {
      const r = await guestApi.get('/guest/captcha');
      setCaptcha(r.data);
    } catch (e) {
      if (e.response?.status === 401 || e.response?.status === 403) {
        onSessionEnd(e.response?.data?.message);
        return;
      }
      setCaptcha(null);
      alert({
        title: 'Gagal memuat captcha',
        message: e.response?.data?.message || 'Periksa koneksi lalu coba lagi.',
        tone: 'error',
      });
    } finally {
      setCaptchaLoading(false);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    loadCaptcha();
  }, [loadCaptcha]);
  useEffect(() => {
    // Esc menutup form, kecuali sedang ada popup peringatan terbuka (Esc itu untuk menutup popupnya).
    const onKey = (e) => {
      if (e.key === 'Escape' && !saving && !document.querySelector('[role="alertdialog"]'))
        onClose();
    };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [saving, onClose]);

  async function pickFile(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > MAX_FILE) {
      alert({
        title: 'File terlalu besar',
        message: 'Ukuran surat maksimal 8 MB.',
        tone: 'warning',
      });
      return;
    }
    const mime = await detectFileMime(f);
    if (!mime || !ALLOWED.includes(mime)) {
      alert({
        title: 'File ditolak',
        message: 'Surat harus file PDF, JPG, atau PNG asli.',
        tone: 'warning',
      });
      return;
    }
    const data = await readFileAsDataUrl(f);
    setForm((x) => ({ ...x, surat_name: f.name, surat_file_data: data }));
  }

  // Render ulang tepat saat captcha kedaluwarsa, supaya tombol Kirim langsung nonaktif.
  const [, setExpiredTick] = useState(0);
  useEffect(() => {
    if (!captcha) return undefined;
    const t = setTimeout(
      () => setExpiredTick((n) => n + 1),
      Math.max(0, new Date(captcha.expires_at) - Date.now()) + 50,
    );
    return () => clearTimeout(t);
  }, [captcha]);
  const isCaptchaExpired = () => !captcha || new Date(captcha.expires_at) <= new Date();
  const captchaExpired = isCaptchaExpired();
  // Tombol Kirim baru aktif kalau SEMUA kolom (termasuk surat & captcha) sudah diisi.
  // Tanggal wajib diisi lewat SALAH SATU mode (rentang atau pilih beberapa tanggal).
  // Saat edit, surat juga WAJIB diunggah ulang (surat lama tidak dipakai lagi).
  const wajib = REQUIRED_KEYS;
  const complete =
    wajib.every((k) => String(form[k] || '').trim()) && tanggal.length > 0 && answer.length === 6;

  function validate() {
    const errors = requireFields([
      ['Topik / agenda', form.title],
      ['Nomor surat', form.nomor_surat],
      ['Nama PIC', form.pic],
      ['No. HP PIC', form.pic_phone],
      ['Ruangan', form.room],
      ['Jam mulai', form.start],
      ['Jam selesai', form.end],
      ['File surat permohonan', form.surat_file_data],
    ]);
    if (!/^\d{6}$/.test(answer)) errors.push('Captcha wajib diisi (6 angka).');
    if (form.pic_phone && !HP_RE.test(normalizePhone(form.pic_phone)))
      errors.push('No. HP PIC tidak valid (contoh: 081234567890 atau +6281234567890).');
    if (!form.dateMode)
      errors.push('Tanggal wajib diisi: pilih "Rentang tanggal" atau "Pilih beberapa tanggal".');
    else if (form.dateMode === 'pick' && !form.dates.length)
      errors.push('Pilih minimal 1 tanggal di kalender.');
    else if (form.dateMode === 'range') {
      if (!form.date) errors.push('Tanggal mulai wajib diisi.');
      else if (form.end_date && form.end_date < form.date)
        errors.push('Sampai tanggal tidak boleh sebelum tanggal mulai.');
      else if (form.end_date && dayDiff(form.date, form.end_date) + 1 > MAX_SPAN_DAYS)
        errors.push(
          `Rentang tanggal maksimal ${MAX_SPAN_DAYS} hari berturut-turut. Untuk hari yang tidak berurutan pakai "Pilih beberapa tanggal".`,
        );
    }
    if (tanggal.some((d) => d < today)) errors.push('Tanggal tidak boleh sebelum hari ini.');
    if (tanggal.some((d) => d > maxDate))
      errors.push(`Booking paling jauh ${MAX_AHEAD_DAYS} hari ke depan.`);
    if (form.dateMode === 'pick' && form.dates.length > MAX_DATES)
      errors.push(`Maksimal ${MAX_DATES} tanggal per pengajuan.`);
    if (form.start && form.end && form.start >= form.end)
      errors.push('Jam selesai harus lebih besar dari jam mulai.');
    if (tanggal.includes(today) && form.start && form.start < nowHm())
      errors.push('Jam mulai hari ini sudah lewat.');
    if (isCaptchaExpired()) errors.push('Captcha sudah kedaluwarsa. Klik "Ganti captcha".');
    if (bentrok.length)
      errors.push(
        `Jam yang dipilih bentrok dengan booking lain di ${judulRuang(form.room)}: ${bentrok.map((x) => `"${x.title}" ${x.start}–${x.end}`).join(', ')}.`,
      );
    return errors;
  }

  async function submit(e) {
    e.preventDefault();
    if (saving) return;
    const errors = validate();
    if (errors.length) {
      await alert({
        title: 'Form belum lengkap',
        intro: 'Periksa data berikut:',
        message: errors,
        tone: 'warning',
      });
      return;
    }
    setSaving(true);
    try {
      // Mode rentang -> date & end_date; mode pilih -> dates (backend membedakan dari ada/tidaknya `dates`).
      const { dateMode, date, end_date, dates, surat_name, surat_file_data, ...rest } = form;
      const tanggalPayload =
        dateMode === 'pick' ? { dates: [...dates].sort() } : { date, end_date: end_date || date };
      const payload = {
        ...rest,
        ...tanggalPayload,
        surat_name,
        surat_file_data,
        pic_phone: normalizePhone(form.pic_phone),
        captcha: answer,
      };
      const r = editing
        ? await guestApi.put(`/guest/bookings/${editing.id}`, payload)
        : await guestApi.post('/guest/bookings', payload);
      onBooked(r.data);
    } catch (err) {
      const status = err.response?.status;
      if (status === 401 || status === 403) {
        onSessionEnd(err.response?.data?.message);
        return;
      }
      await alert({
        title:
          err.response?.data?.code === 'CAPTCHA'
            ? 'Captcha salah'
            : err.response?.data?.code === 'BENTROK'
              ? 'Jadwal bentrok'
              : status === 409
                ? editing
                  ? 'Booking tidak bisa diedit'
                  : 'Booking tidak bisa dikirim'
                : status === 429
                  ? 'Tunggu sebentar'
                  : editing
                    ? 'Gagal menyimpan perubahan'
                    : 'Gagal mengirim booking',
        message:
          err.response?.data?.message || 'Gagal mengirim booking. Periksa koneksi lalu coba lagi.',
        tone:
          status === 409 || status === 429 || err.response?.data?.code === 'CAPTCHA'
            ? 'warning'
            : 'error',
      });
      // Captcha selalu hangus setelah dicek server -> muat yang baru.
      loadCaptcha();
      // Bentrok dari server (mis. keduluan orang lain) -> segarkan daftar jam terisi supaya terlihat di form.
      if (err.response?.data?.code === 'BENTROK') cek.reload();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex overflow-y-auto overscroll-contain p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="guest-booking-title"
    >
      {/* Klik di luar form sengaja tidak menutup form, supaya isian & file surat tidak hilang tak sengaja. */}
      <div className="m-auto w-full max-w-3xl bg-[#efe6d3] rounded-2xl shadow-2xl overflow-hidden">
        <div className="bg-white border-b px-5 sm:px-6 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 shrink-0 rounded-xl bg-dinas text-white flex items-center justify-center">
              <span className="material-symbols-outlined">event_available</span>
            </span>
            <div className="min-w-0">
              <div id="guest-booking-title" className="font-display font-bold text-dinas-ink">
                {editing ? 'Edit Booking Ruang Rapat' : 'Form Booking Ruang Rapat'}
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                {editing ? 'Booking milik' : 'Diajukan sebagai'} {guest.nama} · {guest.email}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Tutup"
            className="w-9 h-9 shrink-0 rounded-lg hover:bg-slate-100 text-slate-500"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>
        <form noValidate onSubmit={submit} className="p-5 sm:p-6 space-y-5">
          {editing ? (
            <p className="text-xs text-slate-600">
              Ubah kolom yang perlu, lalu isi captcha dan klik <b>Simpan Perubahan</b>. Perubahan
              berlaku untuk seluruh pengajuan
              {editing.tanggal_count > 1 ? ` (${editing.tanggal_count} tanggal)` : ''} dan dicek
              bentrok lagi.
            </p>
          ) : (
            <p className="text-xs text-slate-600">
              Semua kolom bertanda <span className="text-red-600 font-bold">*</span> wajib diisi.
              Tombol <b>Kirim Booking</b> aktif setelah semua kolom dan captcha terisi.
            </p>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Topik / Agenda">
              <input
                value={form.title}
                onChange={set('title')}
                maxLength={255}
                className={inputCls}
                placeholder="Contoh: Rapat Koordinasi"
              />
            </Field>
            <Field label="Nomor Surat">
              <input
                value={form.nomor_surat}
                onChange={set('nomor_surat')}
                maxLength={100}
                className={inputCls}
                placeholder="Contoh: B-123/BU/IX/2026"
              />
            </Field>
            <Field label="Nama PIC">
              <input
                value={form.pic}
                onChange={set('pic')}
                maxLength={150}
                className={inputCls}
                placeholder="Nama penanggung jawab"
              />
            </Field>
            <Field label="No. HP PIC">
              <input
                value={form.pic_phone}
                onChange={(e) =>
                  setForm((f) => ({ ...f, pic_phone: e.target.value.replace(/[^0-9+ -]/g, '') }))
                }
                maxLength={30}
                inputMode="tel"
                className={inputCls}
                placeholder="Contoh: 081234567890"
              />
            </Field>
            <Field label="Ruangan">
              <select value={form.room} onChange={set('room')} className={inputCls}>
                <option value="">Pilih ruangan…</option>
                <RuangOptions grup={grup} value={form.room} />
              </select>
            </Field>
            <RuangPilihanInfo room={form.room} />
            <div className="md:col-span-2">
              <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                Tanggal <span className="text-red-600">*</span>{' '}
                <span className="font-normal text-slate-500">— pilih salah satu cara</span>
              </span>
              <div
                className="grid grid-cols-1 sm:grid-cols-2 gap-2"
                role="radiogroup"
                aria-label="Cara memilih tanggal"
              >
                {[
                  {
                    mode: 'range',
                    icon: 'date_range',
                    judul: 'Rentang tanggal',
                    ket: `Hari berturut-turut, maks. ${MAX_SPAN_DAYS} hari (1 minggu)`,
                  },
                  {
                    mode: 'pick',
                    icon: 'calendar_month',
                    judul: 'Pilih beberapa tanggal',
                    ket: `Boleh loncat-loncat, maks. ${MAX_DATES} tanggal`,
                  },
                ].map((o) => {
                  const on = form.dateMode === o.mode;
                  // Ganti mode: tanggal yang sudah dipilih dibawa ke mode baru sejauh muat.
                  const pilih = () =>
                    setForm((f) => {
                      if (f.dateMode === o.mode) return f;
                      const sekarang = tanggalTerpilih(f);
                      return o.mode === 'pick'
                        ? { ...f, dateMode: 'pick', dates: sekarang.slice(0, MAX_DATES) }
                        : {
                            ...f,
                            dateMode: 'range',
                            date: sekarang[0] || '',
                            end_date: sekarang[0] || '',
                          };
                    });
                  return (
                    <button
                      key={o.mode}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={pilih}
                      className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition ${on ? 'border-dinas bg-dinas text-white shadow-sm' : 'border-slate-300 bg-white text-slate-700 hover:border-dinas'}`}
                    >
                      <span
                        className={`material-symbols-outlined text-[22px] ${on ? 'text-white' : 'text-dinas'}`}
                      >
                        {o.icon}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-bold">{o.judul}</span>
                        <span
                          className={`block text-[11px] ${on ? 'text-white/80' : 'text-slate-500'}`}
                        >
                          {o.ket}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {form.dateMode === 'range' && (
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Field label="Tanggal Mulai" hint={form.date ? fmtTanggal(form.date) : null}>
                    <DateInput
                      value={form.date}
                      min={today}
                      max={maxDate}
                      onChange={(e) => {
                        const v = e.target.value;
                        setForm((f) => ({
                          ...f,
                          date: v,
                          end_date:
                            !f.end_date ||
                            f.end_date < v ||
                            dayDiff(v, f.end_date) + 1 > MAX_SPAN_DAYS
                              ? v
                              : f.end_date,
                        }));
                      }}
                      className={inputCls}
                    />
                  </Field>
                  <Field
                    label="Sampai Tanggal"
                    hint={
                      tanggal.length > 1
                        ? `${tanggal.length} hari · jam yang sama setiap hari (maks. ${MAX_SPAN_DAYS} hari)`
                        : `Isi sama dengan tanggal mulai untuk booking 1 hari (maks. ${MAX_SPAN_DAYS} hari)`
                    }
                  >
                    <DateInput
                      value={form.end_date}
                      min={form.date || today}
                      max={
                        form.date
                          ? [addDays(form.date, MAX_SPAN_DAYS - 1), maxDate].sort()[0]
                          : maxDate
                      }
                      onChange={set('end_date')}
                      className={inputCls}
                    />
                  </Field>
                </div>
              )}
              {form.dateMode === 'pick' && (
                <div className="mt-3">
                  <MultiDatePicker
                    value={form.dates}
                    onChange={(dates) => setForm((f) => ({ ...f, dates }))}
                    max={MAX_DATES}
                    minDate={today}
                    maxDate={maxDate}
                  />
                  <span className="block text-[11px] text-slate-500 mt-1">
                    Klik tanggal yang dibutuhkan saja (mis. Senin & Kamis). Paling jauh{' '}
                    {MAX_AHEAD_DAYS} hari ke depan. Jam yang sama berlaku untuk semua tanggal.
                  </span>
                </div>
              )}
              {!form.dateMode && (
                <span className="block text-[11px] text-slate-500 mt-1.5">
                  Pilih <b>Rentang tanggal</b> untuk hari berturut-turut, atau{' '}
                  <b>Pilih beberapa tanggal</b> bila harinya tidak berurutan.
                </span>
              )}
            </div>
            <Field label="Jam Mulai">
              <input
                type="time"
                value={form.start}
                onChange={set('start')}
                aria-invalid={bentrok.length > 0}
                className={`${inputCls} ${bentrok.length ? '!border-red-400 bg-red-50/50' : ''}`}
              />
            </Field>
            <Field label="Jam Selesai">
              <input
                type="time"
                value={form.end}
                onChange={set('end')}
                aria-invalid={bentrok.length > 0}
                className={`${inputCls} ${bentrok.length ? '!border-red-400 bg-red-50/50' : ''}`}
              />
            </Field>
            <PanelKetersediaan form={form} dates={tanggal} cek={cek} bentrok={bentrok} />
            <div className="md:col-span-2">
              <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                Surat Permohonan <span className="text-red-600">*</span>
                {editing && (
                  <span className="font-normal text-slate-500">
                    {' '}
                    — wajib unggah ulang saat edit
                    {editing.surat_name ? ` (sebelumnya: ${editing.surat_name})` : ''}
                  </span>
                )}
              </span>
              <label className="relative flex items-center gap-4 p-4 rounded-xl border border-dashed border-slate-300 bg-white cursor-pointer hover:border-dinas">
                <span
                  className={`w-11 h-11 shrink-0 rounded-xl flex items-center justify-center ${form.surat_file_data ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}
                >
                  <span className="material-symbols-outlined">
                    {form.surat_file_data ? 'task' : 'upload_file'}
                  </span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-slate-800 truncate">
                    {form.surat_name || 'Pilih file surat permohonan'}
                  </span>
                  <span className="block text-xs text-slate-500 mt-0.5">
                    PDF, JPG, atau PNG · maks. 8 MB
                  </span>
                </span>
                <input
                  type="file"
                  className="absolute inset-0 opacity-0 cursor-pointer"
                  accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
                  onChange={pickFile}
                  aria-label="File surat permohonan"
                />
              </label>
            </div>
          </div>
          <Captcha
            captcha={captcha}
            loading={captchaLoading}
            onReload={loadCaptcha}
            value={answer}
            onChange={setAnswer}
          />
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 border-t pt-4">
            {bentrok.length > 0 ? (
              <span className="sm:mr-auto text-[11px] font-semibold text-red-600">
                Jadwal bentrok — ganti jam, tanggal, atau ruangan dulu.
              </span>
            ) : (
              !complete && (
                <span className="sm:mr-auto text-[11px] text-slate-500">
                  Lengkapi semua kolom & captcha untuk mengaktifkan tombol kirim.
                </span>
              )
            )}
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2.5 rounded-lg border bg-white text-sm font-semibold text-slate-700"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={!complete || saving || captchaExpired || bentrok.length > 0}
              className="px-5 py-2.5 rounded-lg bg-dinas text-white text-sm font-semibold hover:bg-dinas-dark disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving
                ? editing
                  ? 'Menyimpan…'
                  : 'Mengirim…'
                : editing
                  ? 'Simpan Perubahan'
                  : 'Kirim Booking'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// Popup batalkan booking milik tamu sendiri; alasan opsional (maks. 500 karakter).
// Booking lebih dari 1 tanggal: tamu mencentang tanggal yang mau dibatalkan, tanggal lain tetap aktif.
function CancelDialog({ booking, onClose, onDone, onSessionEnd }) {
  const { alert } = useFeedback();
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const today = iso();
  const pilihan = (booking.segments || [])
    .filter((s) => !s.cancelled)
    .flatMap((s) => listDates(s.from, s.to))
    .filter((d) => d >= today);
  const banyak = pilihan.length > 1;
  const [dipilih, setDipilih] = useState([]);
  const semua = banyak && dipilih.length === pilihan.length;
  const toggle = (d) =>
    setDipilih((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d].sort()));
  async function submit() {
    if (saving || (banyak && !dipilih.length)) return;
    setSaving(true);
    try {
      const r = await guestApi.post(`/guest/bookings/${booking.id}/cancel`, {
        reason: reason.trim() || null,
        ...(banyak ? { dates: dipilih } : {}),
      });
      onDone(r.data.message);
    } catch (e) {
      const status = e.response?.status;
      if (status === 401 || status === 403) {
        onSessionEnd(e.response?.data?.message);
        return;
      }
      alert({
        title: 'Gagal membatalkan',
        message: e.response?.data?.message || 'Gagal membatalkan booking.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  }
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex overflow-y-auto p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="guest-cancel-title"
    >
      <div className="m-auto w-full max-w-md bg-white rounded-2xl shadow-2xl p-6">
        <div className="flex items-start gap-3">
          <span className="w-11 h-11 shrink-0 rounded-xl bg-red-100 text-red-600 flex items-center justify-center">
            <span className="material-symbols-outlined">event_busy</span>
          </span>
          <div className="min-w-0">
            <div id="guest-cancel-title" className="font-display font-bold text-dinas-ink">
              {banyak ? 'Batalkan tanggal booking' : 'Batalkan booking?'}
            </div>
            <div className="text-sm text-slate-600 mt-1">
              <b>{booking.title}</b>
              <br />
              {judulRuang(booking.room)} · {tanggalBooking(booking)} · {booking.start}–{booking.end}
            </div>
          </div>
        </div>
        {banyak && (
          <fieldset className="mt-4">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <legend className="text-xs font-semibold text-slate-700">
                Pilih tanggal yang dibatalkan <span className="text-red-600">*</span>
              </legend>
              <button
                type="button"
                onClick={() => setDipilih(semua ? [] : pilihan)}
                className="text-[11px] font-semibold text-dinas hover:underline"
              >
                {semua ? 'Kosongkan' : 'Pilih semua'}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-56 overflow-y-auto">
              {pilihan.map((d) => {
                const on = dipilih.includes(d);
                return (
                  <label
                    key={d}
                    className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-sm cursor-pointer ${on ? 'border-red-300 bg-red-50 text-red-800' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => toggle(d)}
                      className="accent-red-600"
                    />
                    {fmtTanggal(d)}
                  </label>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-500 mt-1.5">
              {dipilih.length
                ? semua
                  ? 'Semua tanggal dipilih: seluruh booking dibatalkan.'
                  : `${dipilih.length} tanggal dibatalkan, ${pilihan.length - dipilih.length} tanggal lain tetap aktif.`
                : 'Tanggal yang tidak dicentang tetap aktif.'}
            </p>
          </fieldset>
        )}
        <label className="block mt-4">
          <span className="block text-xs font-semibold text-slate-700 mb-1.5">
            Alasan pembatalan (opsional)
          </span>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value.slice(0, 500))}
            rows={3}
            className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm outline-none focus:border-dinas"
            placeholder="Contoh: rapat diundur"
          />
        </label>
        <p className="text-[11px] text-slate-500 mt-1">
          Ruangan di tanggal yang dibatalkan langsung tersedia lagi untuk orang lain. Pembatalan
          tidak bisa diurungkan.
        </p>
        <div className="flex justify-end gap-2 mt-5">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2.5 rounded-lg border bg-white text-sm font-semibold text-slate-700"
          >
            Tidak
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={saving || (banyak && !dipilih.length)}
            className="px-5 py-2.5 rounded-lg bg-red-600 text-white text-sm font-semibold hover:bg-red-700 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {saving
              ? 'Membatalkan…'
              : banyak && !semua
                ? dipilih.length
                  ? `Batalkan ${dipilih.length} tanggal`
                  : 'Batalkan tanggal'
                : 'Ya, batalkan'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function GuestBooking() {
  const { alert, toast } = useFeedback();
  const [guest, setGuest] = useState(null);
  const [checking, setChecking] = useState(() => !!getGuestToken());
  const [showForm, setShowForm] = useState(false);
  const [mine, setMine] = useState([]);
  const [cancelling, setCancelling] = useState(null);
  const [editing, setEditing] = useState(null);
  const [preset, setPreset] = useState(null);
  const panelRef = useRef(null);

  const loadMine = useCallback(() => {
    if (!getGuestToken()) return;
    guestApi
      .get('/guest/bookings')
      .then((r) => setMine(r.data.data || []))
      .catch(() => {});
  }, []);

  const endSession = useCallback(
    (message) => {
      setGuestToken(null);
      setGuest(null);
      setMine([]);
      setShowForm(false);
      setEditing(null);
      if (message) alert({ title: 'Sesi berakhir', message, tone: 'warning' });
    },
    [alert],
  );

  useEffect(() => {
    // Kembali dari login Google: token/error dikirim lewat fragment URL (#guest_token=... / #guest_error=...).
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const token = hash.get('guest_token');
    const error = hash.get('guest_error');
    if (token || error) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
      if (token) setGuestToken(token);
      if (error)
        alert({
          title: 'Login Google',
          message: LOGIN_ERRORS[error] || 'Login Google gagal.',
          tone: error === 'cancelled' ? 'info' : 'error',
        });
      setTimeout(
        () => panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
        300,
      );
    }
    if (!getGuestToken()) {
      setChecking(false);
      return;
    }
    setChecking(true);
    guestApi
      .get('/guest/me')
      .then((r) => {
        setGuest(r.data.guest);
        if (token) toast(`Masuk sebagai ${r.data.guest.nama}.`);
        loadMine();
      })
      .catch((e) => {
        if (e.response?.status === 401 || e.response?.status === 403)
          endSession(token ? e.response?.data?.message : null);
      })
      .finally(() => setChecking(false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useRuangRapatLive(loadMine);

  // Tombol "+ Booking" di kalender kiosk (lihat RuangRapatSchedule onAddBooking) mengirim event ini.
  const guestRef = useRef(null);
  guestRef.current = guest;
  const { rooms: ruangAda, info: ruangInfo } = useDaftarRuang();
  const ruangRef = useRef({});
  ruangRef.current = { ruangAda, ruangInfo, formBuka: showForm || !!editing };
  useEffect(() => {
    const onAdd = (e) => {
      const { room, date } = e.detail || {};
      // Form sudah terbuka: abaikan, supaya isian tamu tidak ter-reset.
      if (ruangRef.current.formBuka) return;
      if (!room || !/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return;
      if (!guestRef.current) {
        toast('Login dengan Google dulu untuk mengisi form booking.');
        panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      const hariIni = iso();
      if (date < hariIni || date > addDays(hariIni, MAX_AHEAD_DAYS)) {
        toast(
          date < hariIni
            ? 'Tanggal yang sudah lewat tidak bisa dibooking.'
            : `Booking maksimal ${MAX_AHEAD_DAYS} hari ke depan.`,
        );
        return;
      }
      if (!ruangRef.current.ruangAda.includes(room)) {
        toast('Ruangan ini tidak tersedia untuk dibooking.');
        return;
      }
      const d = ruangRef.current.ruangInfo?.[room];
      if (d?.maintenance && !periodeMaintenance(d)) {
        toast(`${judulRuang(room)} sedang maintenance dan tidak bisa dibooking.`);
        return;
      }
      setEditing(null);
      setPreset({ room, date });
      setShowForm(true);
    };
    window.addEventListener(KIOSK_BOOKING_EVENT, onAdd);
    return () => window.removeEventListener(KIOSK_BOOKING_EVENT, onAdd);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function logout() {
    try {
      await guestApi.post('/guest/logout');
    } catch {}
    endSession();
    toast('Anda sudah keluar dari akun Google.');
  }

  function booked(res) {
    setShowForm(false);
    setEditing(null);
    setPreset(null);
    toast(res.message || 'Booking berhasil dikirim.');
    loadMine();
  }

  const expires = guest?.session_expires_at
    ? new Date(guest.session_expires_at).toLocaleString('id-ID', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  return (
    <div
      id="booking-tamu"
      ref={panelRef}
      className="scroll-mt-24 relative overflow-hidden rounded-2xl border border-slate-200 bg-gradient-to-br from-[#e9d8b5] via-[#f7efdf] to-[#f7efdf] p-5 md:p-6 shadow-[0_16px_40px_-28px_rgba(14,30,51,.5)]"
    >
      <div className="flex flex-col lg:flex-row lg:items-center gap-5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 font-display font-bold text-dinas-ink">
            <span className="material-symbols-outlined text-[22px] text-kuningan">
              event_available
            </span>
            Booking ruang rapat dengan akun Google
          </div>
          <p className="text-sm text-slate-600 mt-1 leading-relaxed">
            Belum punya akun pegawai? Login dengan Google, lalu isi form booking lengkap dengan
            surat permohonan. Sesi login berlaku 7 hari.
          </p>
          {guest && (
            <div className="mt-3 flex items-center gap-3">
              <Avatar className="h-9 w-9 border border-slate-200">
                {guest.foto && <AvatarImage src={guest.foto} alt="" referrerPolicy="no-referrer" />}
                <AvatarFallback className="bg-dinas text-white font-bold">
                  {(guest.nama || '?')[0].toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-dinas-ink truncate">{guest.nama}</div>
                <div className="text-[11px] text-slate-500 truncate">
                  {guest.email}
                  {expires ? ` · sesi berlaku s/d ${expires}` : ''}
                </div>
              </div>
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          {checking ? (
            <span className="text-sm text-slate-500">Memeriksa sesi…</span>
          ) : guest ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setPreset(null);
                  setShowForm(true);
                }}
                className="btn-shine inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-dinas text-white text-sm font-bold transition hover:bg-dinas-dark"
              >
                <span className="material-symbols-outlined text-[18px]">edit_calendar</span>Isi form
                booking
              </button>
              <button
                type="button"
                onClick={logout}
                className="px-4 py-3 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Keluar
              </button>
            </>
          ) : (
            <a
              href={googleLoginUrl}
              className="inline-flex items-center gap-2.5 px-5 py-3 rounded-xl bg-white border border-slate-300 text-sm font-bold text-slate-800 shadow-sm transition hover:border-dinas hover:shadow-[0_0_0_4px_rgba(30,58,95,.08)]"
            >
              <GoogleIcon />
              Login dengan Google untuk booking
            </a>
          )}
        </div>
      </div>
      {guest && mine.length > 0 && (
        <div className="mt-5 border-t border-slate-200 pt-4">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Booking Anda
          </div>
          <ul className="mt-2 grid gap-2 sm:grid-cols-2">
            {mine.map((b) => (
              <li
                key={b.id}
                className={`rounded-xl border px-3 py-2.5 text-sm ${b.cancelled ? 'border-red-200 bg-red-50/60' : 'border-slate-200 bg-white'}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold text-dinas-ink truncate">{b.title}</span>
                  {b.cancelled ? (
                    <span className="shrink-0 text-[11px] font-bold px-1.5 py-0.5 rounded bg-red-100 text-red-700">
                      {b.cancelled_by_self
                        ? 'Dibatalkan oleh Anda'
                        : b.approval === 'ditolak'
                          ? 'Ditolak'
                          : 'Dibatalkan Biro Umum'}
                    </span>
                  ) : (
                    <span className="shrink-0 flex items-center gap-1.5">
                      {b.editable && (
                        <button
                          type="button"
                          onClick={() => setEditing(b)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-md border border-slate-300 text-dinas hover:bg-slate-50"
                        >
                          <span className="material-symbols-outlined text-[14px]">edit</span>
                          Edit
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setCancelling(b)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-md border border-red-200 text-red-700 hover:bg-red-50"
                      >
                        <span className="material-symbols-outlined text-[14px]">event_busy</span>
                        Batalkan
                      </button>
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {judulRuang(b.room)} · {b.start}–{b.end}
                  {b.tanggal_count > 1 ? ` · ${b.tanggal_count} tanggal` : ''}
                </div>
                <div className="text-xs text-slate-600 mt-0.5">{tanggalBooking(b)}</div>
                {!b.cancelled && (
                  <div
                    className={`mt-1 inline-flex items-center gap-1 text-[11px] font-semibold px-1.5 py-0.5 rounded border ${b.approval === 'menunggu' ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}
                  >
                    <span className="material-symbols-outlined text-[13px]">
                      {b.approval === 'menunggu' ? 'hourglass_top' : 'verified'}
                    </span>
                    {b.approval === 'menunggu' ? 'Menunggu persetujuan pengelola ruangan' : 'Disetujui'}
                  </div>
                )}
                {b.cancelled && b.cancel_reason && (
                  <div className="text-[11px] text-red-700 mt-0.5">Alasan: {b.cancel_reason}</div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {cancelling && (
        <CancelDialog
          booking={cancelling}
          onClose={() => setCancelling(null)}
          onSessionEnd={(m) => {
            setCancelling(null);
            endSession(m);
          }}
          onDone={(m) => {
            setCancelling(null);
            toast(m);
            loadMine();
          }}
        />
      )}
      {(showForm || editing) && guest && (
        <BookingForm
          key={
            editing ? `edit-${editing.id}` : `baru-${preset ? `${preset.room}-${preset.date}` : ''}`
          }
          guest={guest}
          editing={editing}
          preset={preset}
          onClose={() => {
            setShowForm(false);
            setEditing(null);
            setPreset(null);
          }}
          onBooked={booked}
          onSessionEnd={endSession}
        />
      )}
    </div>
  );
}
