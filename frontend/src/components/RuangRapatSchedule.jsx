import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import useMonthSchedule, { monthKey } from '../hooks/useMonthSchedule';
import { RuangThumb } from './RuangFoto';
import RoomDateGrid, { MonthFilter, monthLabel } from './RoomDateGrid';
import BagianTabs, { useBagian } from './BagianTabs';
import { useDaftarRuang } from '../hooks/useRuangInfo';
import { judulRuang } from '../utils/ruang';

const STATUS = {
  belum: 'bg-red-50 border-red-300 text-red-900',
  ditinjau: 'bg-blue-50 border-blue-300 text-blue-900',
  diterima: 'bg-green-50 border-green-300 text-green-900',
};
// Kiosk: kartu booking diberi garis kiri tebal sewarna status supaya menonjol di latar bermotif.
const STATUS_KIOSK = {
  belum: 'border-l-red-500',
  ditinjau: 'border-l-blue-500',
  diterima: 'border-l-green-500',
};
const LEGENDA = [
  { label: 'Belum ada surat', dot: 'bg-red-500' },
  { label: 'Surat ditinjau', dot: 'bg-blue-500' },
  { label: 'Surat diterima', dot: 'bg-green-500' },
];
// Booking multi-hari: tampil di setiap hari dari `date` s/d `end_date`.
const endOf = (x) => x.end_date || x.date;
const dayCount = (a, b) =>
  Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000) + 1;

// Jadwal ruang rapat read-only (data publik, tanpa login). Dipakai bersama
// oleh halaman kiosk /jadwal-rapat dan landing page di /.
// Ruangan dikelompokkan per bagian (satuan kerja, ?bagian=...). Pilihan ruangan disimpan di URL
// (?ruang=SERBAGUNA), jadi layar kiosk di depan satu ruangan bisa langsung dibuka dengan link itu.
// Filter hanya di tampilan: data & realtime tetap sama.
// autoRotate (kiosk): pilihan ruangan berputar sendiri di dalam bagian terpilih (Semua -> tiap ruangan -> Semua ...) tiap
// 30 detik dan tabel digulir ke hari ini, jadi layar tidak perlu disentuh. Dibuka dengan ?ruang=...
// = layar untuk satu ruangan -> putar otomatis mati (bisa dinyalakan dengan tombolnya).
const AUTO_MS = 30000; // kiosk: ganti ruangan tiap 30 detik
const JEDA_MS = 30000; // disentuh/digulir -> putar otomatis berhenti 30 detik lalu lanjut sendiri

export default function RuangRapatSchedule({ autoRotate = false, onAddBooking }) {
  const s = useMonthSchedule('/ruang-rapat/public-schedule');
  const { rooms: semua, grup } = useDaftarRuang();
  const [bagian, setBagian, roomsBagian] = useBagian(grup);
  // "Semua bagian" juga menampilkan ruangan lama yang sudah dihapus dari daftar tapi masih ada bookingnya.
  const rooms = useMemo(
    () =>
      bagian
        ? roomsBagian
        : [
            ...semua,
            ...[
              ...new Set(s.items.map((x) => x.room).filter((r) => r && !semua.includes(r))),
            ].sort(),
          ],
    [s.items, bagian, roomsBagian, semua],
  );
  const [params, setParams] = useSearchParams();
  const urlRoom = rooms.includes(params.get('ruang')) ? params.get('ruang') : '';
  // Putaran otomatis memakai state lokal (bukan URL), supaya reload kiosk tidak "terkunci" di satu ruangan.
  const [autoRoom, setAutoRoom] = useState(null);
  const picked =
    autoRotate && autoRoom !== null && (autoRoom === '' || rooms.includes(autoRoom))
      ? autoRoom
      : urlRoom;
  const [auto, setAuto] = useState(() => autoRotate && !params.get('ruang'));
  const [jedaSampai, setJedaSampai] = useState(0);
  const [sisaJeda, setSisaJeda] = useState(0);
  const [putaran, setPutaran] = useState(0);
  const jeda = () => {
    if (auto) setJedaSampai(Date.now() + JEDA_MS);
  };

  function pickRoom(room) {
    setAutoRoom(room);
    jeda();
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (room) next.set('ruang', room);
        else next.delete('ruang');
        return next;
      },
      { replace: true, preventScrollReset: true },
    );
  }
  const selectRef = useRef(s.selectMonth);
  selectRef.current = s.selectMonth;
  const monthsRef = useRef(s.months);
  monthsRef.current = s.months;
  useEffect(() => {
    if (!auto) return undefined;
    const sisa = jedaSampai - Date.now();
    if (sisa > 0) {
      const t = setTimeout(() => setJedaSampai(0), sisa);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => {
      const urutan = ['', ...rooms];
      setAutoRoom(urutan[(urutan.indexOf(picked) + 1) % urutan.length]);
      // Kiosk selalu kembali ke bulan berjalan supaya baris "hari ini" bisa digulir.
      if (monthsRef.current[0] !== monthKey()) selectRef.current(monthKey());
      setPutaran((n) => n + 1);
    }, AUTO_MS);
    return () => clearTimeout(t);
  }, [auto, picked, jedaSampai, rooms.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps -- isi daftar ruangan, bukan identitas array (data live tidak me-reset timer)

  useEffect(() => {
    if (!jedaSampai) {
      setSisaJeda(0);
      return undefined;
    }
    const tick = () => setSisaJeda(Math.max(0, Math.ceil((jedaSampai - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [jedaSampai]);
  const dijeda = auto && sisaJeda > 0;

  const last = s.months[s.months.length - 1];

  return (
    <div
      className="bg-white rounded-xl border border-slate-200 overflow-hidden text-slate-800 shadow-sm"
      onPointerDown={jeda}
      onWheel={jeda}
    >
      <div className="px-4 md:px-5 py-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display font-extrabold text-base text-slate-900 leading-tight">
            {monthLabel(s.months[0])}
            {last !== s.months[0] && ` – ${monthLabel(last)}`}
          </h3>
          <div className="text-xs text-slate-500 mt-1 truncate">
            Jadwal Ruang Rapat{bagian && ` · ${bagian}`}
            {picked && ` · ${judulRuang(picked)}`} &middot; diperbarui otomatis
          </div>
        </div>
        <MonthFilter compact months={s.months} onSelect={s.selectMonth} />
      </div>
      <div className="px-4 md:px-5 py-3 border-b border-slate-200 bg-slate-50/70 space-y-2.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="shrink-0 text-[11px] font-bold uppercase tracking-wider text-slate-500 w-16">
            Bagian
          </span>
          <BagianTabs
            grup={grup}
            value={bagian}
            onChange={(b) => {
              setBagian(b);
              setAutoRoom('');
              jeda();
            }}
            className="flex-1"
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="shrink-0 text-[11px] font-bold uppercase tracking-wider text-slate-500 w-16">
            Ruangan
          </span>
          <div
            className="flex gap-1.5 overflow-x-auto pb-1 sm:pb-0 -mx-1 px-1 min-w-0 flex-1"
            role="group"
            aria-label="Pilih ruangan"
          >
            {['', ...rooms].map((room) => (
              <button
                key={room || 'semua'}
                type="button"
                onClick={() => pickRoom(room)}
                aria-pressed={picked === room}
                className={`shrink-0 inline-flex items-center gap-1.5 ${room ? 'pl-1 pr-3 py-1' : 'px-3 py-[0.4375rem]'} rounded-full text-xs font-semibold border transition ${picked === room ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
              >
                {room && (
                  <RuangThumb
                    room={room}
                    className="w-6 h-6 rounded-full"
                    iconClass="text-[13px]"
                  />
                )}
                {room ? judulRuang(room) : bagian ? `Semua ruangan ${bagian}` : 'Semua Ruangan'}
              </button>
            ))}
          </div>
          {autoRotate && (
            <button
              type="button"
              onClick={() => {
                setAuto((a) => !a);
                setJedaSampai(0);
              }}
              aria-pressed={auto}
              title={auto ? 'Matikan putar otomatis' : 'Nyalakan putar otomatis'}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition ${auto ? 'bg-sky-50 text-[#1e3a5f] border-sky-200 hover:bg-sky-100' : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'}`}
            >
              <span className="material-symbols-outlined text-[16px]">
                {!auto ? 'play_circle' : dijeda ? 'pause_circle' : 'autoplay'}
              </span>
              <span aria-live="polite">
                {!auto
                  ? 'Putar otomatis: mati'
                  : dijeda
                    ? `Dijeda · lanjut ${sisaJeda} dtk`
                    : 'Ganti ruangan otomatis · 30 dtk'}
              </span>
            </button>
          )}
        </div>
      </div>
      <div className="px-4 md:px-5 py-2 border-b border-slate-200 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-semibold text-slate-600">
        <span className="text-slate-400 uppercase tracking-wider font-bold">Status surat</span>
        {LEGENDA.map((k) => (
          <span key={k.label} className="inline-flex items-center gap-1.5">
            <span className={`w-2.5 h-2.5 rounded-full ${k.dot}`}></span>
            {k.label}
          </span>
        ))}
      </div>
      {autoRotate && (
        <div className="h-1 bg-slate-100" aria-hidden="true">
          {auto && !dijeda && (
            <div
              key={`${picked}-${putaran}-${jedaSampai}`}
              className="layar-progress h-full bg-[#1e3a5f]"
              style={{ animationDuration: `${AUTO_MS}ms` }}
            ></div>
          )}
        </div>
      )}
      {s.error && (
        <div className="m-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
          {s.error}
        </div>
      )}
      <RoomDateGrid
        scrollToTodayKey={autoRotate ? `${picked}|${putaran}` : undefined}
        months={s.months}
        rooms={picked ? [picked] : rooms}
        items={picked ? s.items.filter((x) => x.room === picked) : s.items}
        loading={s.loading}
        loadingMore={s.loadingMore}
        hasMore={s.hasMore}
        onLoadMore={s.loadMore}
        kiosk={autoRotate}
        onAddBooking={onAddBooking}
        renderItem={(x, date) => (
          <div
            key={x.id}
            className={`rounded-lg border border-l-4 px-2.5 py-2 select-none shadow-[0_1px_2px_rgba(15,23,42,.06)] ${STATUS_KIOSK[x.status] || STATUS_KIOSK.belum} ${STATUS[x.status] || STATUS.belum}`}
          >
            <div className="text-[11px] font-bold font-mono tabular-nums opacity-80">
              {x.start} – {x.end}
              {endOf(x) !== x.date && (
                <span className="font-sans font-semibold opacity-75">
                  {' '}
                  · Hari {dayCount(x.date, date)}/{dayCount(x.date, endOf(x))}
                </span>
              )}
            </div>
            {x.approval === 'menunggu' && (
              <div className="mt-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full border border-amber-300 bg-amber-50 text-amber-800 text-[10px] font-bold">
                <span className="material-symbols-outlined text-[12px]">hourglass_top</span>
                Menunggu approval
              </div>
            )}
            <div className="font-bold text-[13px] mt-1 leading-snug line-clamp-3">{x.title}</div>
            {x.pic && (
              <div className="mt-1 flex items-center gap-1 text-[11px] font-medium opacity-80 min-w-0">
                <span className="material-symbols-outlined text-[14px] shrink-0">person</span>
                <span className="truncate">{x.pic}</span>
              </div>
            )}
          </div>
        )}
      />
    </div>
  );
}
