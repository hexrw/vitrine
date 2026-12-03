import { resolve } from 'node:path';
import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const here = import.meta.dirname;

/**
 * The stock sidebar imports the sheet (and with it the dialog code) for the
 * phone layout. That one import gets components/lazy-sheet.tsx instead, which
 * loads the stock sheet once a phone needs it: the first load stays lighter on
 * every screen. The registry files themselves stay as shadcn writes them.
 */
function lazySidebarSheet(): Plugin {
  const sheet = /(^|\/)components\/ui\/sheet(\.tsx)?$/;
  return {
    name: 'vitrine:lazy-sidebar-sheet',
    enforce: 'pre',
    async resolveId(source, importer) {
      if (!importer?.endsWith('/components/ui/sidebar.tsx') || !sheet.test(source)) return null;
      return this.resolve(resolve(here, 'src/components/lazy-sheet.tsx'), importer, {
        skipSelf: true,
      });
    },
  };
}

export default defineConfig({
  plugins: [
    lazySidebarSheet(),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
  ],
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
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            // Dialogs, sheets, menus and popovers trap focus; the first paint has none of them, so
            // their focus code gets a chunk of its own instead of riding along with the tooltip's.
            {
              name: 'focus-scope',
              test: /[\\/]node_modules[\\/]@radix-ui[\\/]react-focus-(scope|guards)[\\/]/,
            },
          ],
        },
      },
    },
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    reportCompressedSize: true,
  },
});
