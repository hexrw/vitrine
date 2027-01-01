// What the first load may not hold (docs/web.md, "Lazy chunks and the first-load budget"). The build
// puts every module the entry reaches by plain imports into the first load, and each goes into it
// whole: one word taken from a page's glossary brings all of that page's words. The words, rules and
// calls that the shell shares with the pages are in small files of their own, which the larger ones
// export too, and this test names the import that goes to the larger one instead.
import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const SRC = resolve(import.meta.dir, '..');
const SHARED = resolve(SRC, '../../src/shared');

/** What comes with the pages, and where the shell finds what it needs of it. */
const LATER: Readonly<Record<string, string>> = {
  'api/hosted.ts': 'api/hosted-api.ts',
  'api/page-queries.ts': 'api/queries.ts',
  'lib/board.ts': 'lib/board-shell.ts',
  'lib/days.ts': 'lib/iso-day.ts',
  'lib/format.ts': 'lib/time-prefs.ts',
  'lib/modes.ts': 'lib/modes-shell.ts',
  'lib/remote.ts': 'lib/first-screen.ts',
  'lib/usage.ts': 'lib/route-search.ts',
};

/** The glossaries the shell reads its words in; every other one comes with its page. */
const WORDS = ['lib/glossary-mode.ts', 'lib/glossary-shell.ts'];

const scanner = new Bun.Transpiler({ loader: 'tsx' });

/** The file an import names; null for a package or a stylesheet. */
function fileOf(specifier: string, from: string): string | null {
  const path = specifier.startsWith('@shared/')
    ? join(SHARED, specifier.slice('@shared/'.length))
    : specifier.startsWith('@/')
      ? join(SRC, specifier.slice(2))
      : specifier.startsWith('.')
        ? resolve(dirname(from), specifier)
        : null;
  if (path === null) return null;
  return (
    [path, `${path}.ts`, `${path}.tsx`].find((p) => /\.tsx?$/.test(p) && existsSync(p)) ?? null
  );
}

/** Every file the entry reaches by plain imports, with the way there from `main.tsx`. */
function firstLoad(): Map<string, string> {
  const entry = join(SRC, 'main.tsx');
  const ways = new Map([[entry, 'main.tsx']]);
  for (const [file, way] of ways) {
    for (const { kind, path } of scanner.scanImports(readFileSync(file, 'utf8'))) {
      const next = kind === 'import-statement' ? fileOf(path, file) : null;
      if (next && !ways.has(next)) ways.set(next, `${way} > ${relative(SRC, next)}`);
    }
  }
  return new Map([...ways].map(([file, way]) => [relative(SRC, file), way]));
}

const ways = firstLoad();

test('the walk sees the shell', () => {
  expect(ways.size).toBeGreaterThan(80);
  for (const file of ['router.tsx', 'components/app-sidebar.tsx', ...WORDS])
    expect(ways.has(file)).toBe(true);
});

test('the shell takes what it shares with the pages from the small files', () => {
  const found = Object.entries(LATER).flatMap(([file, instead]) => {
    expect(existsSync(join(SRC, file))).toBe(true);
    const way = ways.get(file);
    return way ? [`${way} (take it from ${instead})`] : [];
  });
  expect(found).toEqual([]);
});

test('the shell says words of its own glossaries only', () => {
  const found = [...ways].filter(
    ([file]) => file.startsWith('lib/glossary') && !WORDS.includes(file),
  );
  expect(found.map(([, way]) => way)).toEqual([]);
});
