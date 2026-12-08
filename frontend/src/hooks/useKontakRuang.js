import { useEffect, useState } from 'react';
import api from '../api';
import { subscribeLive } from '../live';

// Kontak PIC tiap ruangan { "SETJEN II": { pic_nama, pic_hp }, ... } dari GET /ruang-info/kontak (khusus akun
// login; sengaja tidak ikut GET /ruang-info yang publik). Diisi Admin/Kabag & Pengelola Ruang Rapat di menu
// Foto & Fasilitas Ruang. Satu data bersama untuk seluruh tab, ikut diperbarui live (topik "ruang-info").
let shared = null; // null = belum dimuat
const listeners = new Set();
let inflight = null;
let unsubscribeLive = null;

function reload() {
  if (!localStorage.getItem('token')) return Promise.resolve();
  if (!inflight)
    inflight = api
      .get('/ruang-info/kontak')
      .then((r) => {
        shared = r.data.data || {};
        listeners.forEach((fn) => fn(shared));
      })
      .catch(() => {
        if (!shared) {
          shared = {};
          listeners.forEach((fn) => fn(shared));
        }
      })
      .finally(() => {
        inflight = null;
      });
  return inflight;
}

export default function useKontakRuang() {
  const [kontak, setKontak] = useState(shared);
  useEffect(() => {
    listeners.add(setKontak);
    if (listeners.size === 1) {
      reload();
      unsubscribeLive = subscribeLive((topic) => {
        if (topic === 'ruang-info' || topic === '*') reload();
      });
    } else setKontak(shared);
    return () => {
      listeners.delete(setKontak);
      if (!listeners.size && unsubscribeLive) {
        unsubscribeLive();
        unsubscribeLive = null;
      }
    };
  }, []);
  return { kontak: kontak || {}, loaded: kontak !== null, reload };
}

// 08xx / +628xx -> 628xx untuk link wa.me.
export function nomorWa(hp) {
  const d = String(hp || '').replace(/\D/g, '');
  if (!d) return '';
  return d.startsWith('0') ? `62${d.slice(1)}` : d;
}
