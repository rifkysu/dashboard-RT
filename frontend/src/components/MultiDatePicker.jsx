import React, { useState } from 'react';
import { Calendar } from './ui/calendar';
import { holidayLabel } from '../utils/holidays';
import { fromISO, toISO, todayISO } from '../utils/dateIso';

const MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];
const DAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
const shortLabel = (s) => {
  const d = new Date(`${s}T00:00:00`);
  return `${DAYS[(d.getDay() + 6) % 7]}, ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)} ${d.getFullYear()}`;
};

// Kalender pilih banyak tanggal (boleh loncat-loncat): klik tanggal untuk memilih / membatalkan pilihan.
// Tampilan memakai Calendar shadcn (mode="multiple"); antarmuka komponen TIDAK berubah.
// value = array 'YYYY-MM-DD' terurut. Tanggal yang berurutan nanti digabung backend jadi satu booking multi-hari.
// minDate/maxDate (opsional, 'YYYY-MM-DD'): tanggal di luar batas tampil redup & tidak bisa dipilih (dipakai form tamu kiosk).
export default function MultiDatePicker({ value, onChange, max = 60, minDate, maxDate }) {
  const [month, setMonth] = useState(() => fromISO(value[0] || todayISO()));
  const selectedSet = new Set(value);

  const disabled = [
    minDate && { before: fromISO(minDate) },
    maxDate && { after: fromISO(maxDate) },
  ].filter(Boolean);

  function handleSelect(dates) {
    const next = (dates || []).map(toISO).sort();
    // Batas jumlah tanggal: menambah di atas `max` ditolak, membatalkan pilihan selalu boleh.
    if (next.length > value.length && value.length >= max) return;
    onChange(next);
  }

  // Hari libur pada bulan yang sedang tampil (tooltip per hari tidak tersedia di Calendar).
  const libur = [];
  const jumlahHari = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  for (let d = 1; d <= jumlahHari; d += 1) {
    const label = holidayLabel(toISO(new Date(month.getFullYear(), month.getMonth(), d)));
    if (label) libur.push(`${d} ${MONTHS[month.getMonth()].slice(0, 3)} – ${label}`);
  }

  return (
    <div className="rounded-xl border border-slate-300 bg-white p-3">
      <Calendar
        mode="multiple"
        month={month}
        onMonthChange={setMonth}
        selected={value.map(fromISO)}
        onSelect={handleSelect}
        disabled={disabled}
        modifiers={{
          merah: (d) =>
            (d.getDay() === 0 || d.getDay() === 6 || !!holidayLabel(toISO(d))) &&
            !selectedSet.has(toISO(d)),
        }}
        modifiersClassNames={{ merah: 'text-red-600' }}
      />
      {libur.length > 0 && (
        <p className="mt-2 text-[11px] font-semibold text-red-600">Libur: {libur.join(' · ')}</p>
      )}
      <div className="mt-3 pt-3 border-t border-slate-200">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-slate-700">
            {value.length
              ? `${value.length} tanggal dipilih`
              : 'Klik tanggal di kalender (boleh loncat-loncat)'}
          </span>
          {value.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="font-semibold text-red-600 hover:underline"
            >
              Hapus semua
            </button>
          )}
        </div>
        {value.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-2 max-h-28 overflow-y-auto">
            {value.map((d) => (
              <span
                key={d}
                className={`inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-full border text-[11px] font-semibold ${holidayLabel(d) ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-slate-50 border-slate-200 text-slate-700'}`}
                title={holidayLabel(d) || undefined}
              >
                {shortLabel(d)}
                <button
                  type="button"
                  onClick={() => onChange(value.filter((x) => x !== d))}
                  aria-label={`Hapus ${shortLabel(d)}`}
                  className="w-4 h-4 rounded-full hover:bg-black/10 leading-none"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        {value.length >= max && (
          <p className="text-[11px] text-amber-700 font-semibold mt-2">
            Maksimal {max} tanggal per pengajuan.
          </p>
        )}
      </div>
    </div>
  );
}
