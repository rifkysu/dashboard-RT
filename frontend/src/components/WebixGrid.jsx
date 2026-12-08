import React, { useEffect, useRef } from 'react';
import webix from '../webix';
import 'webix/webix.css';
import '../webix-theme.css';

// Pembungkus Webix DataTable untuk React.
//
// Prinsip: Webix HANYA lapisan tampilan. Data tetap di state React halaman (mis. `data` di
// Akun.jsx) sehingga alur live update (useLive -> load(true) -> setData) tidak berubah sama sekali.
// Setiap `rows` baru disinkronkan ke Webix per baris (tambah / ubah / hapus hanya yang berbeda),
// bukan clearAll + parse ulang, supaya posisi scroll, urutan sortir, filter kolom, dan dropdown
// yang sedang dibuka tidak ter-reset oleh refetch otomatis.

export const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// columns: [{ id, header, width, minWidth, fillspace, sort, filter, html: (row, ctx) => string }]
//   - `html` mengembalikan HTML sel; SEMUA teks dari data wajib di-esc().
//   - elemen yang bisa diklik: <button data-act="nama-aksi">; dropdown: <select data-act="nama-aksi">.
// onAction(act, row, value) dipanggil saat tombol diklik / select berubah.
// ctx + ctxKey: konteks tambahan untuk template (mis. user, busyId). Saat ctxKey berubah, sel digambar ulang.
// css: class tambahan untuk grid (mis. 'bu-grid-rapi' = gaya tabel bersih tanpa garis vertikal, lihat webix-theme.css).
// headerRowHeight: tinggi baris header (opsional). height boleh berubah (mis. menyesuaikan jumlah baris).
export default function WebixGrid({
  rows,
  columns,
  onAction,
  ctx,
  ctxKey = '',
  loading = false,
  emptyText = 'Belum ada data.',
  height = 640,
  rowHeight = 64,
  css = '',
  headerRowHeight,
}) {
  const boxRef = useRef(null);
  const gridRef = useRef(null);
  const sigRef = useRef(new Map()); // id -> JSON baris terakhir yang digambar
  const ctxRef = useRef(ctx);
  const actionRef = useRef(onAction);
  ctxRef.current = ctx;
  actionRef.current = onAction;

  // Buat grid sekali; hancurkan saat halaman ditinggalkan.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;

    const grid = webix.ui({
      container: box,
      view: 'datatable',
      css: `webix_data_border webix_header_border bu-grid ${css}`.trim(),
      height,
      rowHeight,
      ...(headerRowHeight ? { headerRowHeight } : {}),
      select: false,
      scrollX: true,
      resizeColumn: true,
      columns: columns.map((c) => ({
        id: c.id,
        header: c.filter
          ? [{ text: c.header }, { content: c.filter === 'select' ? 'selectFilter' : 'textFilter' }]
          : c.header,
        width: c.width,
        minWidth: c.minWidth || 90,
        fillspace: c.fillspace,
        sort: c.sort,
        template: (row) => c.html(row, ctxRef.current),
      })),
      data: [],
    });
    gridRef.current = grid;

    // Klik tombol di dalam sel.
    const onClick = (e) => {
      const el = e.target.closest && e.target.closest('button[data-act]');
      if (!el || !box.contains(el) || el.disabled) return;
      const pos = grid.locate(e);
      const row = pos && grid.getItem(pos.row);
      if (row) actionRef.current?.(el.getAttribute('data-act'), row);
    };
    // Perubahan dropdown di dalam sel.
    const onChange = (e) => {
      const el = e.target;
      if (!el || !el.matches || !el.matches('select[data-act]')) return;
      const pos = grid.locate(e);
      const row = pos && grid.getItem(pos.row);
      if (row) actionRef.current?.(el.getAttribute('data-act'), row, el.value);
      // Dropdown dulu kembali ke nilai di data; berubah hanya kalau data benar-benar berubah
      // (aksi dikonfirmasi & berhasil -> state React diperbarui -> baris disinkronkan).
      setTimeout(() => gridRef.current && gridRef.current.refresh(), 0);
    };
    box.addEventListener('click', onClick);
    box.addEventListener('change', onChange);

    // Ikuti perubahan ukuran wadah (sidebar dibuka/ditutup, rotasi layar).
    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => grid.adjust());
      ro.observe(box);
    }

    return () => {
      box.removeEventListener('click', onClick);
      box.removeEventListener('change', onChange);
      if (ro) ro.disconnect();
      grid.destructor();
      gridRef.current = null;
      sigRef.current = new Map();
    };
    // Kolom & tinggi sengaja hanya dibaca saat dibuat; data/konteks masuk lewat efek di bawah.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Sinkron data React -> Webix, per baris.
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const sigs = sigRef.current;
    const nextIds = new Set();

    rows.forEach((r, i) => {
      nextIds.add(r.id);
      const sig = JSON.stringify(r);
      if (!grid.exists(r.id)) {
        grid.add({ ...r }, i); // salinan: Webix menambah field internal ($...) ke objeknya
        sigs.set(r.id, sig);
      } else if (sigs.get(r.id) !== sig) {
        grid.updateItem(r.id, { ...r });
        sigs.set(r.id, sig);
      }
    });
    [...sigs.keys()].forEach((id) => {
      if (!nextIds.has(id)) {
        grid.remove(id);
        sigs.delete(id);
      }
    });
  }, [rows]);

  // Tinggi berubah (mis. tabel menyesuaikan jumlah baris) -> ubah ukuran tanpa membuat ulang grid.
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid || grid.config.height === height) return;
    grid.define('height', height);
    grid.resize();
  }, [height]);

  // Konteks berubah (mis. baris sedang diproses) -> gambar ulang sel tanpa menyentuh data.
  useEffect(() => {
    if (gridRef.current) gridRef.current.refresh();
  }, [ctxKey]);

  const showMessage = loading ? 'Memuat data...' : rows.length === 0 ? emptyText : '';

  return (
    <div className="relative">
      <div ref={boxRef} style={{ height }} />
      {showMessage && (
        <div className="absolute inset-x-0 top-24 text-center text-sm text-slate-400 pointer-events-none">
          {showMessage}
        </div>
      )}
    </div>
  );
}
