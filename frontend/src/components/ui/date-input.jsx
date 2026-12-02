import React, { useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { Calendar } from './calendar';
import { cn } from '../../lib/utils';
import { holidayLabel } from '../../utils/holidays';
import { fromISO, toISO, tampilTanggal } from '../../utils/dateIso';

// Pengganti <input type="date"> dengan kalender shadcn (Popover + Calendar).
// Props sama dengan input lama: value 'YYYY-MM-DD', min, max, disabled, required, className, title, aria-label.
// onChange dipanggil dengan { target: { value } } sehingga handler lama (e) => e.target.value tetap jalan.
export default function DateInput({
  value,
  onChange,
  min,
  max,
  disabled,
  required,
  className,
  title,
  'aria-label': ariaLabel,
}) {
  const [open, setOpen] = useState(false);
  const selected = fromISO(value);
  const minD = fromISO(min);
  const maxD = fromISO(max);
  const now = new Date();

  // Rentang dropdown tahun: sesuai min/max, atau +-10 tahun; selalu mencakup nilai yang sedang terpilih.
  let start = minD || new Date(now.getFullYear() - 10, 0, 1);
  let end = maxD || new Date(now.getFullYear() + 10, 11, 31);
  if (selected && selected < start) start = new Date(selected.getFullYear(), 0, 1);
  if (selected && selected > end) end = new Date(selected.getFullYear(), 11, 31);
  const awal = selected || (minD && now < minD ? minD : maxD && now > maxD ? maxD : now);

  const kirim = (v) => onChange && onChange({ target: { value: v } });
  const disabledDays = [minD && { before: minD }, maxD && { after: maxD }].filter(Boolean);
  const lebar = /\bw-full\b/.test(className || '');

  return (
    <div className={cn('relative', lebar ? 'w-full' : 'inline-block')}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            title={title}
            aria-label={ariaLabel}
            className={cn(
              'flex items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-60',
              !lebar && 'min-w-[9.5rem]',
              className,
              !value && 'text-slate-400',
            )}
          >
            <span className="truncate">{value ? tampilTanggal(value) : 'dd/mm/yyyy'}</span>
            <span className="material-symbols-outlined text-[16px] leading-none text-slate-400" aria-hidden="true">
              calendar_month
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-[19rem]">
          <Calendar
            mode="single"
            captionLayout="dropdown"
            startMonth={start}
            endMonth={end}
            defaultMonth={awal}
            selected={selected}
            disabled={disabledDays}
            onSelect={(d) => {
              if (!d && required) return; // kolom wajib: tidak bisa dikosongkan lewat klik ulang
              kirim(d ? toISO(d) : '');
              setOpen(false);
            }}
            modifiers={{
              merah: (d) =>
                (d.getDay() === 0 || d.getDay() === 6 || !!holidayLabel(toISO(d))) &&
                !(selected && toISO(d) === value),
            }}
            modifiersClassNames={{ merah: 'text-red-600' }}
          />
          <div className="mt-2 flex items-center justify-between border-t border-slate-200 pt-2 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                const t = toISO(now);
                if ((min && t < min) || (max && t > max)) return;
                kirim(t);
                setOpen(false);
              }}
              className="text-slate-700 hover:underline"
            >
              Hari ini
            </button>
            {value && !required && (
              <button
                type="button"
                onClick={() => {
                  kirim('');
                  setOpen(false);
                }}
                className="text-red-600 hover:underline"
              >
                Hapus
              </button>
            )}
          </div>
        </PopoverContent>
      </Popover>
      {required && (
        // Pengganti validasi "required" bawaan input tanggal: kotak tersembunyi yang ikut divalidasi form.
        <input
          tabIndex={-1}
          aria-hidden="true"
          required
          value={value || ''}
          onChange={() => {}}
          className="pointer-events-none absolute bottom-0 left-0 h-px w-full opacity-0"
        />
      )}
    </div>
  );
}
