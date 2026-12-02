import { resolve } from 'node:path';
import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = import.meta.dirname;

export default defineConfig({
  plugins: [react(), babel({ presets: [reactCompilerPreset()] }), tailwindcss()],
  resolve: {
    alias: {
      '@shared': resolve(here, '../src/shared'),
      '@': resolve(here, 'src'),
    },
  },
  server: {
    // The API runs separately in development: `VITRINE_PORT=4748 bun src/server/serve.ts`.
    proxy: {
      '/api': 'http://127.0.0.1:4748',
      '/files': 'http://127.0.0.1:4748',
    },
    fs: { allow: [resolve(here, '..')] },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    reportCompressedSize: true,
  },
});
