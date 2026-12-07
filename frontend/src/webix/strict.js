// Harus dievaluasi SEBELUM modul 'webix' (lihat ./index.js). Tanpa ini Webix memakai `new Function`
// saat dimuat (format tanggal i18n), yang diblokir CSP produksi (script-src 'self', tanpa 'unsafe-eval',
// lihat docs/deploy/security-headers.conf) -> Webix gagal total di server, padahal lancar di `npm run dev`.
window.webix_strict = true;
