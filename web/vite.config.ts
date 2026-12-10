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

/**
 * Every import of the stock tooltip, the stock sidebar's included, gets
 * components/lazy-tooltip.tsx instead, which loads the stock tooltip once the page has painted:
 * Radix's tooltip and its positioning stay out of the first load. Only lazy-tooltip.tsx itself
 * reaches the stock file.
 */
function lazyTooltip(): Plugin {
  const stock = resolve(here, 'src/components/ui/tooltip.tsx');
  const late = resolve(here, 'src/components/lazy-tooltip.tsx');
  return {
    name: 'vitrine:lazy-tooltip',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || importer === late || !/(^|\/)tooltip(\.tsx)?$/.test(source)) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (resolved?.id !== stock) return null;
      return this.resolve(late, importer, { skipSelf: true });
    },
  };
}

/**
 * xterm's two renderers are patched (patches/, patchedDependencies in package.json): a dim cell's
 * minimum contrast is checked on the colour as drawn, after dimming. A build whose xterm lacks
 * the patch (it did not apply, or xterm changed under it) stops here instead of shipping dim
 * text nobody can read.
 */
function xtermPatched(): Plugin {
  const MARK = 'vitrine:dim-contrast';
  const files = [/@xterm\/xterm\/lib\/xterm\.mjs$/, /@xterm\/addon-webgl\/lib\/addon-webgl\.mjs$/];
  const seen = new Set<RegExp>();
  return {
    name: 'vitrine:xterm-patched',
    apply: 'build',
    transform(code, id) {
      const file = files.find((f) => f.test(id));
      if (!file) return null;
      if (!code.includes(MARK)) {
        this.error(`${id} lacks the dim-contrast patch (patches/): run bun install in web/`);
      }
      seen.add(file);
      return null;
    },
    buildEnd(error) {
      if (error) return;
      const missing = files.filter((f) => !seen.has(f));
      if (missing.length > 0) this.error(`the patched xterm files were not built: ${missing.join(', ')}`);
    },
  };
}

export default defineConfig({
  plugins: [
    xtermPatched(),
    lazySidebarSheet(),
    lazyTooltip(),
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
          // Everything the entry imports statically goes into one chunk: the first load stays two
          // files whatever later pages share with it, and gzips as one.
          groups: [{ name: 'first-load', tags: ['$initial'] }],
        },
      },
    },
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    reportCompressedSize: true,
  },
});
