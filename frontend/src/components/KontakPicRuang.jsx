import React from 'react';
import useKontakRuang, { nomorWa } from '../hooks/useKontakRuang';

// Kontak PIC ruangan (nama & No. HP + tombol WhatsApp / telepon) supaya pemesan mudah menghubungi pengelola
// ruangan. Tidak tampil apa-apa bila ruangan belum punya kontak. compact = satu baris kecil.
export default function KontakPicRuang({ room, className = '', compact = false }) {
  const { kontak } = useKontakRuang();
  const k = room ? kontak[room] : null;
  if (!k || (!k.pic_nama && !k.pic_hp)) return null;
  const wa = nomorWa(k.pic_hp);
  const tombol = 'inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border';
  return (
    <div
      className={`flex flex-wrap items-center gap-x-2 gap-y-1 ${compact ? 'text-[11px]' : 'rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs'} text-sky-900 ${className}`}
    >
      <span className="material-symbols-outlined text-[16px] text-sky-700">support_agent</span>
      <span>
        PIC ruangan{room && !compact ? ` ${room}` : ''}:{' '}
        <b>{k.pic_nama || '-'}</b>
        {k.pic_hp && <span className="font-mono"> · {k.pic_hp}</span>}
      </span>
      {wa && (
        <a
          href={`https://wa.me/${wa}`}
          target="_blank"
          rel="noreferrer"
          className={`${tombol} border-emerald-300 bg-white text-emerald-700 hover:bg-emerald-50`}
        >
          <span className="material-symbols-outlined text-[14px]">chat</span>WhatsApp
        </a>
      )}
      {k.pic_hp && (
        <a
          href={`tel:${k.pic_hp}`}
          className={`${tombol} border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}
        >
          <span className="material-symbols-outlined text-[14px]">call</span>Telepon
        </a>
      )}
    </div>
  );
}
