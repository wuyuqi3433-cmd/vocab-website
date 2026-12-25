import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  publicDir: false,
  build: {
    outDir: '../dist',
    emptyOutDir: true,
  },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:3000',
      '/fonts': 'http://127.0.0.1:3000',
      '/icon-64.png': 'http://127.0.0.1:3000',
      '/icon-192.png': 'http://127.0.0.1:3000',
      '/apple-touch-icon.png': 'http://127.0.0.1:3000',
      '/favicon.svg': 'http://127.0.0.1:3000',
      '/favicon.ico': 'http://127.0.0.1:3000',
      '/favicon-32x32.png': 'http://127.0.0.1:3000',
    },
  },
});
