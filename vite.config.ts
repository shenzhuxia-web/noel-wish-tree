import { defineConfig } from 'vite';

// `base: './'` keeps the production build portable: it works at a domain root,
// in a sub-folder (GitHub Pages) or when opened from any static host / CDN.
export default defineConfig({
  base: './',
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
  },
});
