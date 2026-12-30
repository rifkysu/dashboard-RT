import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import './session-transition.css';

// Transisi layar penuh saat login ('in') & logout ('out'). Dipasang SEKALI di App.jsx, di luar <Routes>,
// supaya tetap tampil selama halaman berganti di belakangnya:
//   1. warna dinas menyebar dari tombol yang diklik sampai menutupi layar,
//   2. setelah tertutup, onCover() dipanggil (di situlah login/logout + pindah halaman dilakukan),
//   3. layar mengecil ke logo di tengah dan memperlihatkan halaman tujuan.
const COVER_MS = 650; // lama warna menutupi layar (samakan dengan .st-root di CSS)
const EXIT_MS = 650; // lama layar membuka kembali (samakan dengan .st-leaving di CSS)

const TEKS = {
  in: {
    total: 3000,
    badge: 'check',
    langkah: ['Memverifikasi akun', 'Menyiapkan dashboard', 'Semua siap'],
  },
  out: {
    total: 2700,
    badge: 'lock',
    langkah: ['Mengamankan data', 'Mengakhiri sesi', 'Sesi Anda sudah berakhir'],
  },
};

const salam = () => {
  const jam = new Date().getHours();
  if (jam >= 4 && jam < 11) return 'Selamat pagi';
  if (jam >= 11 && jam < 15) return 'Selamat siang';
  if (jam >= 15 && jam < 18) return 'Selamat sore';
  return 'Selamat malam';
};

let mulai = null;

// job = { type: 'in' | 'out', name, origin: elemen yang diklik, onCover }
export function playSessionTransition({ origin, ...job }) {
  if (!mulai) {
    job.onCover(); // host belum terpasang: aksi tetap jalan tanpa animasi
    return;
  }
  const r = origin?.getBoundingClientRect?.();
  mulai({
    ...job,
    x: r ? r.left + r.width / 2 : window.innerWidth / 2,
    y: r ? r.top + r.height / 2 : window.innerHeight / 2,
  });
}

function Overlay({ job, onEnd }) {
  const { type, name, x, y, onCover } = job;
  const teks = TEKS[type];
  const [langkah, setLangkah] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [judul] = useState(() => (type === 'in' ? salam() : 'Sampai jumpa'));

  useEffect(() => {
    // Selama transisi, halaman di belakang tidak bisa diklik / diketik (mis. menekan Enter dua kali).
    const root = document.getElementById('root');
    document.activeElement?.blur?.();
    if (root) root.inert = true;
    const tahan = teks.total - COVER_MS - EXIT_MS;
    const timers = [
      setTimeout(onCover, COVER_MS),
      setTimeout(() => setLangkah(1), COVER_MS + tahan * 0.35),
      setTimeout(() => setLangkah(2), COVER_MS + tahan * 0.75),
      setTimeout(() => {
        setLeaving(true);
        if (root) root.inert = false;
      }, teks.total - EXIT_MS),
      setTimeout(onEnd, teks.total),
    ];
    return () => {
      timers.forEach(clearTimeout);
      if (root) root.inert = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return createPortal(
    <div
      className={`st-root st-${type} ${leaving ? 'st-leaving' : ''}`}
      style={{
        '--st-x': `${x}px`,
        '--st-y': `${y}px`,
        '--st-isi': `${teks.total - EXIT_MS - 300}ms`,
      }}
      role="status"
      aria-live="polite"
    >
      <div className="st-kawung bg-kawung-gelap" aria-hidden="true" />
      <div className="st-cahaya st-cahaya-emas" aria-hidden="true" />
      <div className="st-cahaya st-cahaya-biru" aria-hidden="true" />
      <div className="st-butiran" aria-hidden="true">
        {Array.from({ length: 18 }, (_, i) => (
          <span
            key={i}
            style={{
              left: `${(i * 53 + 7) % 100}%`,
              width: 3 + (i % 3) * 2,
              height: 3 + (i % 3) * 2,
              animationDelay: `${(i % 7) * -0.9}s`,
              animationDuration: `${5 + (i % 5)}s`,
            }}
          />
        ))}
      </div>

      <div className="st-isi">
        <div className="st-emblem">
          <span className="st-gelombang" />
          <span className="st-gelombang st-gelombang-2" />
          <span className="st-komet" />
          <svg className="st-cincin" viewBox="0 0 160 160" aria-hidden="true">
            <defs>
              <linearGradient id="st-emas" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#f6e2b6" />
                <stop offset="55%" stopColor="#e0b768" />
                <stop offset="100%" stopColor="#b8893b" />
              </linearGradient>
            </defs>
            <circle className="st-cincin-dasar" cx="80" cy="80" r="70" />
            <circle className="st-cincin-isi" cx="80" cy="80" r="70" pathLength="100" />
          </svg>
          <div className="st-logo">
            <img src="/logo-kemnaker.png" alt="" />
          </div>
          {langkah === 2 && (
            <span className="st-badge">
              <span className="material-symbols-outlined">{teks.badge}</span>
            </span>
          )}
        </div>

        <p className="st-instansi">Biro Umum dan Rumah Tangga</p>
        <h2 className="st-judul">{judul}</h2>
        {name && <p className="st-nama">{name}</p>}
        <p key={langkah} className="st-langkah">
          {teks.langkah[langkah]}
        </p>
      </div>
    </div>,
    document.body,
  );
}

export default function SessionTransitionHost() {
  const [job, setJob] = useState(null);
  useEffect(() => {
    // Satu transisi dalam satu waktu: klik kedua diabaikan.
    mulai = (next) => setJob((current) => current || next);
    return () => {
      mulai = null;
    };
  }, []);
  return job ? <Overlay job={job} onEnd={() => setJob(null)} /> : null;
}
