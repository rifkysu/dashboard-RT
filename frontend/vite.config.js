import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Alias "@" -> src (dipakai komponen shadcn/ui: import ... from '@/components/ui/avatar').
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5173,
  },
  build: {
    rolldownOptions: {
      output: {
        // Library (React, router, axios) dipisah dari kode aplikasi: jarang berubah, jadi tetap
        // tersimpan di cache browser walau aplikasi di-update -> unduhan setelah deploy lebih kecil.
        codeSplitting: {
          groups: [
            {
              name: 'vendor',
              test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler|axios)[\\/]/,
            },
          ],
        },
      },
    },
  },
});
