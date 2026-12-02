// Konversi tanggal 'YYYY-MM-DD' <-> Date LOKAL (bukan UTC), supaya tanggal tidak bergeser sehari.
const pad = (n) => String(n).padStart(2, '0');

export const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function fromISO(s) {
  if (!s || !/^\d{4}-\d{2}-\d{2}/.test(s)) return undefined;
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

export const todayISO = () => toISO(new Date());

// 'YYYY-MM-DD' -> 'dd/mm/yyyy' (tampilan di kotak tanggal)
export const tampilTanggal = (s) => {
  const p = String(s).slice(0, 10).split('-');
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : '';
};
