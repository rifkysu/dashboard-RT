import * as React from 'react';
import { DayPicker } from 'react-day-picker';
import { id as idLocale } from 'react-day-picker/locale';
import { cn } from '../../lib/utils';

// Calendar gaya shadcn/ui (react-day-picker v9), versi JavaScript.
// Penyesuaian dari shadcn standar: warna memakai palet Tailwind aplikasi ini (slate / merah / violet),
// bukan variabel CSS shadcn (--primary, --muted, dst.) yang tidak ada di proyek ini; ikon panah
// memakai Material Symbols yang sudah dimuat aplikasi; bahasa Indonesia, minggu mulai Senin.
const HARI = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];

function Chevron({ orientation, className }) {
  const nama =
    orientation === 'left' ? 'chevron_left' : orientation === 'right' ? 'chevron_right' : 'expand_more';
  return (
    <span className={cn('material-symbols-outlined text-[18px] leading-none', className)} aria-hidden="true">
      {nama}
    </span>
  );
}

const navBtn =
  'absolute top-0 inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40';

function Calendar({ className, classNames, showOutsideDays = true, components, ...props }) {
  return (
    <DayPicker
      locale={idLocale}
      weekStartsOn={1}
      showOutsideDays={showOutsideDays}
      className={cn('w-full p-1', className)}
      formatters={{ formatWeekdayName: (d) => HARI[(d.getDay() + 6) % 7] }}
      classNames={{
        root: 'relative',
        months: 'relative flex flex-col gap-4 sm:flex-row',
        month: 'flex w-full flex-col gap-3',
        nav: 'pointer-events-none absolute inset-x-0 top-0 z-10 h-8',
        button_previous: cn(navBtn, 'pointer-events-auto left-0'),
        button_next: cn(navBtn, 'pointer-events-auto right-0'),
        month_caption: 'flex h-8 w-full items-center justify-center px-10',
        caption_label: 'select-none text-sm font-bold text-slate-800 [&>span]:ml-1 flex items-center',
        dropdowns: 'flex h-8 items-center justify-center gap-1.5 text-sm font-semibold',
        dropdown_root:
          'relative rounded-lg border border-slate-200 bg-white has-[:focus]:ring-2 has-[:focus]:ring-slate-400',
        dropdown: 'absolute inset-0 w-full cursor-pointer opacity-0',
        months_dropdown: '',
        years_dropdown: '',
        month_grid: 'w-full border-collapse',
        weekdays: 'flex',
        weekday: 'flex-1 py-1 text-center text-[11px] font-bold text-slate-500',
        week: 'mt-1 flex w-full',
        day: 'group/day relative flex-1 rounded-lg p-0 text-center text-sm',
        day_button:
          'h-9 w-full rounded-lg text-sm font-semibold transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 disabled:cursor-not-allowed',
        selected: 'bg-slate-900 text-white [&>button:hover]:bg-slate-800',
        today: 'ring-1 ring-violet-400',
        outside: 'text-slate-300',
        disabled: 'text-slate-300',
        hidden: 'invisible',
        ...classNames,
      }}
      components={{ Chevron, ...components }}
      {...props}
    />
  );
}
Calendar.displayName = 'Calendar';

export { Calendar };
