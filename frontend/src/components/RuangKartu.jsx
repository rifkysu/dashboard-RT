import React, { useMemo, useState } from 'react';
import useRuangInfo, { useDaftarRuang } from '../hooks/useRuangInfo';
import { RuangFotoButton, periodeMaintenance } from './RuangFoto';
import { judulRuang } from '../utils/ruang';
import { temaRuang } from '../utils/temaRuang';

// Tampilan ruang rapat berbentuk kartu bergambar untuk form & detail booking:
// - RuangPilihKartu: daftar ruangan (foto, lokasi, kapasitas, fasilitas, status) untuk dipilih.
// - RuangTerpilih: kartu ruangan yang sedang dipilih di form booking (+ tombol ganti ruangan).
// - RuangBanner: foto besar ruangan di atas detail booking.
// Data dari useRuangInfo (menu "Foto & Fasilitas Ruang"); aturan bentrok/maintenance tetap dicek backend.

// Status ruangan: tutup = maintenance tanpa periode (tidak bisa dibooking sama sekali);
// periode = maintenance pada tanggal tertentu saja (tanggal lain masih bisa).
export function statusRuang(d) {
  if (!d?.maintenance) return { tutup: false, periode: '' };
  const periode = periodeMaintenance(d);
  return { tutup: !periode, periode };
}

// Foto sampul; tanpa foto -> latar warna tema ruangan + ikon.
function Sampul({ room, info, className = '', iconClass = 'text-[40px]' }) {
  const sampul = info?.[room]?.foto?.[0];
  if (sampul)
    return (
      <img
        src={sampul.src}
        alt={`Foto ${judulRuang(room)}`}
        loading="lazy"
        className={`object-cover bg-slate-200 ${className}`}
      />
    );
  return (
    <div
      style={temaRuang(room, info).style}
      className={`bg-latar flex items-center justify-center ${className}`}
      aria-hidden="true"
    >
      <span className={`material-symbols-outlined text-aksen opacity-70 ${iconClass}`}>
        meeting_room
      </span>
    </div>
  );
}

function StatusBadge({ d, className = '' }) {
  const { tutup, periode } = statusRuang(d);
  if (tutup)
    return (
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-400 text-amber-950 ${className}`}
      >
        <span className="material-symbols-outlined text-[13px]">construction</span>Maintenance
      </span>
    );
  if (periode)
    return (
      <span
        title={`Tidak bisa dibooking ${periodeMaintenance(d, true)}`}
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 ring-1 ring-amber-300 ${className}`}
      >
        <span className="material-symbols-outlined text-[13px]">construction</span>
        Maintenance {periode}
      </span>
    );
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500 text-white ${className}`}
    >
      <span className="w-1.5 h-1.5 rounded-full bg-white" />
      Tersedia
    </span>
  );
}

function Meta({ d, className = '' }) {
  if (!d?.lokasi && !d?.kapasitas) return null;
  return (
    <div className={`flex flex-wrap gap-x-3 gap-y-0.5 ${className}`}>
      {d.lokasi && (
        <span className="inline-flex items-center gap-1">
          <span className="material-symbols-outlined text-[15px]">location_on</span>
          {d.lokasi}
        </span>
      )}
      {d.kapasitas && (
        <span className="inline-flex items-center gap-1">
          <span className="material-symbols-outlined text-[15px]">chair</span>
          {d.kapasitas} kursi
        </span>
      )}
    </div>
  );
}

function Fasilitas({ list = [], max = 4, className = '' }) {
  if (!list.length) return null;
  return (
    <ul className={`flex flex-wrap gap-1 ${className}`}>
      {list.slice(0, max).map((f) => (
        <li
          key={f.label}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-100 text-[11px] font-semibold text-slate-600"
        >
          <span className="material-symbols-outlined text-[13px] text-kuningan">{f.icon}</span>
          {f.label}
        </li>
      ))}
      {list.length > max && (
        <li className="px-1.5 py-0.5 text-[11px] font-semibold text-slate-500">
          +{list.length - max}
        </li>
      )}
    </ul>
  );
}

// Tombol kecil "n foto" di pojok foto -> popup slideshow foto & fasilitas.
function TombolFoto({ room, jumlah, className = '' }) {
  if (!jumlah) return null;
  return (
    <RuangFotoButton
      room={room}
      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-black/55 text-white text-[11px] font-semibold backdrop-blur hover:bg-black/70 ${className}`}
    >
      <span className="material-symbols-outlined text-[14px]">photo_library</span>
      {jumlah} foto
    </RuangFotoButton>
  );
}

// Daftar ruangan berbentuk kartu, bisa difilter per biro & dicari. onPilih(room) dipanggil saat kartu diklik.
export function RuangPilihKartu({ value, onPilih }) {
  const { grup, info, loaded } = useDaftarRuang();
  const [bagian, setBagian] = useState(
    () => grup.find((g) => g.rooms.includes(value))?.bagian || 'semua',
  );
  const [cari, setCari] = useState('');
  const tampil = useMemo(() => {
    const q = cari.trim().toLowerCase();
    return grup
      .filter((g) => bagian === 'semua' || g.bagian === bagian)
      .map((g) => ({
        ...g,
        rooms: g.rooms.filter((r) => {
          if (!q) return true;
          const d = info?.[r];
          return [r, d?.lokasi, d?.satuan_kerja, ...(d?.fasilitas || []).map((f) => f.label)]
            .filter(Boolean)
            .some((s) => s.toLowerCase().includes(q));
        }),
      }))
      .filter((g) => g.rooms.length);
  }, [grup, info, bagian, cari]);

  const chip = (aktif) =>
    `px-3 py-1.5 rounded-full text-xs font-semibold border whitespace-nowrap ${aktif ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
        <div
          className="flex gap-1.5 overflow-x-auto pb-1 -mb-1 flex-1"
          role="group"
          aria-label="Filter biro"
        >
          <button
            type="button"
            onClick={() => setBagian('semua')}
            className={chip(bagian === 'semua')}
          >
            Semua
          </button>
          {grup.map((g) => (
            <button
              key={g.bagian}
              type="button"
              onClick={() => setBagian(g.bagian)}
              className={chip(bagian === g.bagian)}
            >
              {g.bagian}
            </button>
          ))}
        </div>
        <label className="relative sm:w-56">
          <span className="material-symbols-outlined absolute left-2.5 top-1/2 -translate-y-1/2 text-[18px] text-slate-400">
            search
          </span>
          <input
            value={cari}
            onChange={(e) => setCari(e.target.value)}
            placeholder="Cari ruangan / fasilitas"
            aria-label="Cari ruangan"
            className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:border-slate-900"
          />
        </label>
      </div>

      {!loaded && !info ? (
        <div className="py-10 text-center text-sm text-slate-500">Memuat daftar ruangan…</div>
      ) : !tampil.length ? (
        <div className="py-10 text-center text-sm text-slate-500">
          Tidak ada ruangan yang cocok.
        </div>
      ) : (
        tampil.map((g) => (
          <section key={g.bagian}>
            {bagian === 'semua' && (
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                {g.bagian}
              </h3>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {g.rooms.map((r) => {
                const d = info?.[r];
                const { tutup } = statusRuang(d);
                const dipilih = r === value;
                return (
                  <div
                    key={r}
                    role="button"
                    tabIndex={tutup ? -1 : 0}
                    aria-pressed={dipilih}
                    aria-disabled={tutup}
                    onClick={() => !tutup && onPilih(r)}
                    onKeyDown={(e) => {
                      // Hanya saat fokus di kartu itu sendiri: Enter pada tombol "n foto" di dalamnya
                      // harus membuka foto, bukan memilih ruangan.
                      if (e.target !== e.currentTarget) return;
                      if (!tutup && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        onPilih(r);
                      }
                    }}
                    className={`group relative rounded-2xl bg-white border overflow-hidden text-left transition ${
                      tutup
                        ? 'opacity-60 cursor-not-allowed border-slate-200'
                        : dipilih
                          ? 'cursor-pointer border-slate-900 ring-2 ring-slate-900 shadow-md'
                          : 'cursor-pointer border-slate-200 hover:border-slate-400 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900'
                    }`}
                  >
                    <div className="relative">
                      <Sampul room={r} info={info} className="w-full aspect-[16/10]" />
                      <StatusBadge d={d} className="absolute top-2 left-2 shadow" />
                      <TombolFoto
                        room={r}
                        jumlah={d?.foto?.length}
                        className="absolute bottom-2 right-2"
                      />
                      {dipilih && (
                        <span className="absolute top-2 right-2 w-7 h-7 rounded-full bg-slate-900 text-white flex items-center justify-center shadow">
                          <span className="material-symbols-outlined text-[18px]">check</span>
                        </span>
                      )}
                    </div>
                    <div className="p-4">
                      <div className="text-base font-bold text-slate-900 leading-tight">
                        {judulRuang(r)}
                      </div>
                      <Meta d={d} className="mt-1.5 text-xs text-slate-500" />
                      <Fasilitas list={d?.fasilitas} max={3} className="mt-2" />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

// Kartu ruangan terpilih di form booking: foto + rincian + peringatan maintenance + tombol ganti.
export function RuangTerpilih({ room, onGanti }) {
  const { info } = useRuangInfo();
  const d = info?.[room];
  const { periode } = statusRuang(d);
  return (
    <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden flex flex-col sm:flex-row">
      <div className="relative sm:w-56 shrink-0">
        <Sampul room={room} info={info} className="w-full h-40 sm:h-full sm:min-h-[9rem]" />
        <TombolFoto room={room} jumlah={d?.foto?.length} className="absolute bottom-2 right-2" />
      </div>
      <div className="p-4 flex-1 min-w-0">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              {d?.satuan_kerja || 'Ruang rapat'}
            </div>
            <div className="text-lg font-bold text-slate-900 leading-tight">{judulRuang(room)}</div>
          </div>
          {onGanti && (
            <button
              type="button"
              onClick={onGanti}
              className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <span className="material-symbols-outlined text-[16px]">swap_horiz</span>Ganti ruangan
            </button>
          )}
        </div>
        <Meta d={d} className="mt-1.5 text-xs text-slate-600" />
        <Fasilitas list={d?.fasilitas} max={8} className="mt-2.5" />
        {d?.maintenance && (
          <div className="mt-3 flex items-start gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800">
            <span className="material-symbols-outlined text-[15px]">construction</span>
            <span>
              {periode
                ? `Maintenance ${periodeMaintenance(d, true)}${d.maintenance_ket ? ` (${d.maintenance_ket})` : ''}. Tidak bisa dibooking pada tanggal tersebut.`
                : `Ruangan sedang maintenance${d.maintenance_ket ? `: ${d.maintenance_ket}` : ''}. Sementara tidak bisa dibooking — pilih ruangan lain.`}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

// Foto besar ruangan di atas detail booking, dengan nama, biro, lokasi & kapasitas di atas gradasi gelap.
export function RuangBanner({ room, children }) {
  const { info } = useRuangInfo();
  const d = info?.[room];
  return (
    <div className="relative rounded-2xl overflow-hidden">
      <Sampul room={room} info={info} className="w-full h-44 sm:h-56" iconClass="text-[56px]" />
      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent pointer-events-none" />
      <div className="absolute top-3 right-3 flex gap-2">
        {children}
        <TombolFoto room={room} jumlah={d?.foto?.length} />
      </div>
      <div className="absolute bottom-0 inset-x-0 p-4 text-white">
        <div className="text-[11px] font-bold uppercase tracking-wider text-white/75">
          {d?.satuan_kerja || 'Ruang rapat'}
        </div>
        <div className="text-xl font-bold leading-tight">{judulRuang(room)}</div>
        <Meta d={d} className="mt-1 text-xs text-white/85" />
      </div>
    </div>
  );
}
