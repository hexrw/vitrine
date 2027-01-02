// What a person waits for when a page opens, in gzipped JavaScript: the entry, the page's own files
// with everything they import, and what the shell fetches right after the first paint. The build
// prints it; CI runs it with --check, which fails for a page over its limit. Run it by hand on a
// fresh build: `cd web && ../scripts/pinned-bun bundle/page-weight.ts`.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { AFTER_PAINT, COLUMN } from './pieces.ts';

/** An entry of Vite's manifest: a file of the build, and the entries it imports at once. */
export interface Built {
  file: string;
  isEntry?: boolean;
  imports?: string[];
}
export type Manifest = Record<string, Built>;

export interface Page {
  name: string;
  /** Files of web/src fetched as the page opens, each behind an import() of its own. */
  at: readonly string[];
  /** The most it may weigh, in kB (1000 bytes) of gzipped JavaScript. */
  limit: number;
}

const SHELL = [COLUMN, ...AFTER_PAINT];

/** A limit is what the page weighs and a small margin: lower it when a page gets lighter. */
export const PAGES: readonly Page[] = [
  { name: 'First load', at: [], limit: 200 },
  {
    name: 'Sessions, none open',
    at: ['routes/terminals-route.tsx', 'features/terminal/home-pane.tsx', ...SHELL],
    limit: 580,
  },
  {
    // Its terminal comes under the chat a moment later (features/terminal/late-terminal.tsx).
    name: 'A session open with its chat',
    at: ['routes/terminals-route.tsx', 'features/chat/chat-view.tsx', ...SHELL],
    limit: 715,
  },
  { name: 'A session’s page', at: ['routes/session-route.tsx', ...SHELL], limit: 755 },
  { name: 'To do', at: ['routes/todo-route.tsx', ...SHELL], limit: 580 },
];

/** The JavaScript files `page` fetches at once: its own, the entry, and all that these import. */
export function filesOf(page: Page, manifest: Manifest): string[] {
  const entries = Object.keys(manifest).filter((key) => manifest[key]?.isEntry);
  const keys = new Set([...entries, ...page.at.map((file) => `src/${file}`)]);
  for (const key of keys) {
    const built = manifest[key];
    if (!built) throw new Error(`${page.name}: ${key} is not a file of its own in this build`);
    for (const next of built.imports ?? []) keys.add(next);
  }
  const files = [...keys].flatMap((key) => manifest[key]?.file ?? []);
  return [...new Set(files)].filter((file) => file.endsWith('.js'));
}

export interface Weight {
  page: Page;
  files: number;
  kB: number;
  over: boolean;
}

/** Each page's weight; `size` gives a built file's gzipped bytes. */
export function weigh(
  manifest: Manifest,
  size: (file: string) => number,
  pages: readonly Page[] = PAGES,
): Weight[] {
  return pages.map((page) => {
    const files = filesOf(page, manifest);
    const kB = files.reduce((sum, file) => sum + size(file), 0) / 1000;
    return { page, files: files.length, kB, over: kB > page.limit };
  });
}

export const weightLine = ({ page, files, kB, over }: Weight): string =>
  `${page.name}: ${kB.toFixed(1)} kB in ${files} files (limit ${page.limit} kB)${over ? ', OVER' : ''}`;

if (import.meta.main) {
  const dist = resolve(import.meta.dirname, '../dist');
  const list = join(dist, '.vite/manifest.json');
  const sizes = new Map<string, number>();
  const size = (file: string): number => {
    const known = sizes.get(file) ?? gzipSync(readFileSync(join(dist, file))).length;
    sizes.set(file, known);
    return known;
  };
  let good = true;
  if (existsSync(list)) {
    const manifest = JSON.parse(readFileSync(list, 'utf8')) as Manifest;
    console.log('Gzipped JavaScript fetched as a page opens (web/bundle/page-weight.ts):');
    for (const page of PAGES) {
      try {
        for (const weight of weigh(manifest, size, [page])) {
          console.log(`  ${weightLine(weight)}`);
          if (weight.over) good = false;
        }
      } catch (error) {
        console.log(`  ${error instanceof Error ? error.message : error}`);
        good = false;
      }
    }
  } else {
    console.error(`${list} is not there: build the page first`);
    good = false;
  }
  // Only the check fails for it: a build that is good to install is not stopped by its measure.
  if (!good && process.argv.includes('--check')) process.exitCode = 1;
}
