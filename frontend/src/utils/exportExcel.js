// Export Excel (.xlsx asli) untuk semua halaman, lewat webix.toExcel.
//
// - Webix baru diunduh saat tombol export diklik (dynamic import), jadi halaman tetap ringan.
// - Webix dimuat lewat src/webix (mode CSP-aman + library SheetJS dari frontend/public/webix/extras/,
//   bukan cdn.webix.com yang diblokir CSP produksi).
// - Kolom default bertipe teks: nomor HP/kode berawalan 0 tidak berubah jadi angka, dan teks berawalan
//   "=" tetap teks (sel string di .xlsx tidak pernah dijalankan sebagai rumus; rumus Webix hanya aktif
//   dengan opsi `math`, yang tidak dipakai di sini).
//
// columns: [{ header, width (px), value: (row) => nilai, type: 'string' | 'number' | 'date', format }]
//   - type 'number': value angka (atau null = sel kosong); format contoh '"Rp "#,##0'.
//   - type 'date'  : value Date (atau null); format default 'dd/mm/yyyy'.

// 'YYYY-MM-DD...' -> Date tengah malam waktu lokal (bukan UTC, supaya tanggal tidak bergeser), atau null.
export function tanggalExcel(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

// 'YYYY-MM-DDTHH:mm:ss' (jam dinding, mis. WIB dari server) -> Date lokal dengan jam yang sama, atau null.
// Pakai type 'date' + format 'dd/mm/yyyy hh:mm:ss'.
export function waktuExcel(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})/.exec(String(v || ''));
  return m ? new Date(m[1], m[2] - 1, m[3], m[4], m[5], m[6]) : null;
}

// Angka untuk kolom 'number'; kosong/tidak valid -> null (sel dibiarkan kosong).
export function angkaExcel(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function exportExcel({ filename, sheet = 'Data', columns, rows }) {
  const { default: webix } = await import('../webix');

  const data = rows.map((row, i) => {
    const item = { id: i + 1 };
    columns.forEach((c, j) => {
      const v = c.value(row);
      if (c.type === 'number' || c.type === 'date') item[`c${j}`] = v ?? null;
      else item[`c${j}`] = v === null || v === undefined ? '' : String(v);
    });
    return item;
  });

  const koleksi = new webix.DataCollection({ data });
  try {
    await webix.toExcel(koleksi, {
      filename,
      name: sheet,
      stubCells: true, // sel kosong ditulis tanpa <v> (bukan <v></v> di kolom angka/tanggal yang ditolak Excel)
      columns: columns.map((c, j) => ({
        id: `c${j}`,
        header: c.header,
        width: c.width || 150,
        exportType: c.type || 'string',
        exportFormat: c.format || (c.type === 'date' ? 'dd/mm/yyyy' : ''),
      })),
    });
  } finally {
    koleksi.destructor();
  }
}
