// Satu-satunya pintu masuk Webix di aplikasi: selalu import dari sini, JANGAN langsung dari 'webix'.
// Urutan import penting: ./strict.js menyalakan mode CSP-aman sebelum Webix dievaluasi.
import './strict';
import * as webix from 'webix';

// Library tambahan Webix (SheetJS untuk export Excel) disimpan sendiri di frontend/public/webix/extras/,
// bukan dari cdn.webix.com: CSP produksi hanya mengizinkan script dari domain sendiri, dan server
// tidak perlu akses internet.
webix.env.cdn = `${(import.meta.env.BASE_URL || '/').replace(/\/$/, '')}/webix`;

export default webix;
