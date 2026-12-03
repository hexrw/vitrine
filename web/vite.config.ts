import { resolve } from 'node:path';
import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = import.meta.dirname;

export default defineConfig({
  plugins: [react(), babel({ presets: [reactCompilerPreset()] }), tailwindcss()],
  resolve: {
    alias: [
      { find: '@shared', replacement: resolve(here, '../src/shared') },
      { find: '@', replacement: resolve(here, 'src') },
      // The diff viewer's highlighter with the common grammars only (see vendor/lowlight-common.js).
      { find: /^lowlight$/, replacement: resolve(here, 'vendor/lowlight-common.js') },
      {
        find: /^lowlight-core-internal$/,
        replacement: resolve(here, 'node_modules/lowlight/lib/index.js'),
      },
      {
        find: /^lowlight-common-internal$/,
        replacement: resolve(here, 'node_modules/lowlight/lib/common.js'),
      },
    ],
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
