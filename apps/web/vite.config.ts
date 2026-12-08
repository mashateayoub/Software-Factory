import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

const api = process.env.FACTORY_API_URL ?? 'http://127.0.0.1:3100';
// Same-origin in production (the API serves /ui); in development Vite proxies API paths.
const apiPaths = [
  '/health',
  '/projects',
  '/tasks',
  '/executions',
  '/approvals',
  '/providers',
  '/pull-requests',
  '/audit',
  '/events',
];

export default defineConfig({
  base: '/ui/',
  root: import.meta.dirname,
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      output: {
        // Libraries in one file of their own: they change less often than the app, so browsers keep
        // them cached. One chunk, not several: splitting React from the libraries that import it
        // can create a circular chunk import that breaks start-up.
        manualChunks: (id) => (id.includes('node_modules') ? 'vendor' : undefined),
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: Object.fromEntries(apiPaths.map((p) => [p, { target: api, changeOrigin: false }])),
  },
});
