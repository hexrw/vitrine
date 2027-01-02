import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { type ModuleGraph, PIECES, pieceFinder, REST, SHAREABLE } from './bundle/pieces.ts';
import { COMPUTER_WORD_FILES, computerWord, sayComputerInSource } from '../src/shared/computer-word.ts';

const here = import.meta.dirname;

/**
 * The commit the build is made from, read from the checkout's `.git` (a worktree's too); null
 * outside a checkout. Read from files: a build runs no git.
 */
function gitCommit(root: string): string | null {
  try {
    let dir = join(root, '.git');
    if (statSync(dir).isFile()) {
      dir = resolve(root, readFileSync(dir, 'utf8').replace(/^gitdir:\s*/, '').trim());
    }
    const head = readFileSync(join(dir, 'HEAD'), 'utf8').trim();
    if (!head.startsWith('ref: ')) return head.slice(0, 7);
    const ref = head.slice('ref: '.length);
    const common = existsSync(join(dir, 'commondir'))
      ? resolve(dir, readFileSync(join(dir, 'commondir'), 'utf8').trim())
      : dir;
    for (const base of [dir, common]) {
      if (existsSync(join(base, ref))) return readFileSync(join(base, ref), 'utf8').trim().slice(0, 7);
    }
    const packed = readFileSync(join(common, 'packed-refs'), 'utf8').split('\n');
    return packed.find((line) => line.endsWith(` ${ref}`))?.slice(0, 7) ?? null;
  } catch {
    return null;
  }
}

/** What build the page is, for an error's details: the version `vitrine --version` names, the commit. */
const BUILD = {
  version: (JSON.parse(readFileSync(resolve(here, '../package.json'), 'utf8')) as { version: string })
    .version,
  commit: gitCommit(resolve(here, '..')),
};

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

/**
 * A build for a computer that is no Mac says "computer" where the files of COMPUTER_WORD_FILES say
 * "Mac" (docs/web.md, "The word for this computer"). Left out of a Mac's build, which stays as it is.
 */
function computerWords(): Plugin {
  return {
    name: 'vitrine:computer-words',
    enforce: 'pre',
    transform(code, id) {
      const file = id.replace(/\?.*$/, '');
      if (!COMPUTER_WORD_FILES.some((words) => words.test(file))) return null;
      const said = sayComputerInSource(code);
      return said === code ? null : { code: said, map: null };
    },
  };
}

const pieceOf = pieceFinder(resolve(here, 'src'));

export default defineConfig({
  define: { __VITRINE_BUILD__: JSON.stringify(BUILD) },
  plugins: [
    xtermPatched(),
    lazySidebarSheet(),
    lazyTooltip(),
    ...(computerWord(process.env, process.platform) === 'computer' ? [computerWords()] : []),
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
  // The code worker (components/code-colours.worker.ts) loads each grammar as a chunk of its own,
  // which an ES module worker can and a classic one cannot.
  worker: { format: 'es' },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          // Everything the entry imports statically goes into one chunk: the first load stays two
          // files whatever later pages share with it, and gzips as one. What several later pages
          // share goes into a few files by the pages that need it (bundle/pieces.ts): an icon, a
          // part of a dialog or a page's words would each be a request of its own, most of them
          // under 1 kB, and in one file every page would fetch what any page needs. The priorities
          // keep the order: a group also takes what its modules import, unless one before it did.
          groups: [
            { name: 'first-load', tags: ['$initial'], priority: PIECES.length + 1 },
            ...PIECES.map((piece, i) => ({
              name: (id: string, graph: ModuleGraph) =>
                pieceOf(id, graph) === piece.name ? piece.name : null,
              debugName: piece.name,
              // Never the bundler's own helpers, whose names begin with a null character.
              test: /^[^\0]/,
              minShareCount: 2,
              priority: PIECES.length - i,
            })),
            // The rest is later pages' own. What two of them share stays a file of those two.
            { name: REST, test: SHAREABLE, minShareCount: 3, priority: 0 },
          ],
        },
      },
    },
    outDir: 'dist',
    // Which file holds which page, for bundle/page-weight.ts: dist/.vite/manifest.json.
    manifest: true,
    emptyOutDir: true,
    sourcemap: false,
    reportCompressedSize: true,
  },
});
