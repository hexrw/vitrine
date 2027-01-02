// What the first load may not hold (docs/web.md, "Lazy chunks and the first-load budget"). The build
// puts every module the entry reaches by plain imports into the first load, and each goes into it
// whole: one word taken from a page's glossary brings all of that page's words. The words, rules and
// calls that the shell shares with the pages are in small files of their own, which the larger ones
// export too, and this test names the import that goes to the larger one instead.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { filesOf, type Manifest, PAGES, weigh, weightLine } from '../../bundle/page-weight.ts';
import {
  AFTER_PAINT,
  COLUMN,
  type ModuleGraph,
  PIECES,
  type Piece,
  pieceFinder,
} from '../../bundle/pieces.ts';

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

/** The way in TypeScript to write a generic arrow function is no JSX: a scanner for each. */
const scanners = {
  ts: new Bun.Transpiler({ loader: 'ts' }),
  tsx: new Bun.Transpiler({ loader: 'tsx' }),
};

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

/** Every file and package `from` reaches by plain imports, with the way there. */
function reach(from: string): Map<string, string> {
  const ways = new Map([[join(SRC, from), from]]);
  const packages = new Map<string, string>();
  for (const [file, way] of ways) {
    const scanner = file.endsWith('x') ? scanners.tsx : scanners.ts;
    for (const { kind, path } of scanner.scanImports(readFileSync(file, 'utf8'))) {
      if (kind !== 'import-statement') continue;
      const next = fileOf(path, file);
      if (!next) packages.set(path, packages.get(path) ?? `${way} > ${path}`);
      else if (!ways.has(next)) ways.set(next, `${way} > ${relative(SRC, next)}`);
    }
  }
  return new Map([
    ...[...ways].map(([file, way]) => [relative(SRC, file), way] as const),
    ...packages,
  ]);
}

const ways = reach('main.tsx');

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

/** What comes only when a page shows it, and through what. */
const WHEN_SHOWN: Readonly<Record<string, string>> = {
  '@xterm/xterm': 'features/terminal/late-terminal.tsx',
  'features/terminal/new-session-dialog.tsx': 'features/terminal/late-new-session.tsx',
  'react-markdown': 'features/chat/held-request.tsx, or loadMarkdown',
  'features/chat/request-card.tsx': 'features/chat/held-request.tsx',
  '../../src/shared/settings-registry.ts': 'a small file, as src/shared/auto-accept-words.ts',
  '@git-diff-view/react': 'loadDiffViewer',
  recharts: 'loadSpendChart',
  mermaid: 'features/session/exhibits/mermaid.ts',
};

test('the most used pages fetch what is heavy only when they show it', () => {
  const pages = [
    COLUMN,
    'routes/terminals-route.tsx',
    'features/terminal/home-pane.tsx',
    'routes/todo-route.tsx',
    'routes/session-route.tsx',
  ];
  const found = pages.flatMap((page) => {
    const reached = reach(page);
    return Object.entries(WHEN_SHOWN).flatMap(([heavy, instead]) => {
      const way = reached.get(heavy);
      return way ? [`${way} (take it through ${instead})`] : [];
    });
  });
  expect(found).toEqual([]);
  // The names are right: what the dialog and the terminal's own file bring is found there.
  expect(reach('features/terminal/terminal-view.tsx').has('@xterm/xterm')).toBe(true);
  expect(reach('features/chat/request-card.tsx').has('react-markdown')).toBe(true);
  const dialog = reach('features/terminal/new-session-dialog.tsx');
  expect(dialog.has('../../src/shared/settings-registry.ts')).toBe(true);
});

describe('which file takes what several pages share', () => {
  /** A build in short: each module and what it imports, both as they stand under `/w/`. */
  const graphOf = (imports: Record<string, readonly string[]>): ModuleGraph => {
    const ids = Object.fromEntries(
      Object.entries(imports).map(([id, of]) => [`/w/${id}`, of.map((next) => `/w/${next}`)]),
    );
    return {
      getModuleInfo: (id) => {
        const importedIds = ids[id];
        if (!importedIds) return null;
        return { importedIds, importers: Object.keys(ids).filter((up) => ids[up]?.includes(id)) };
      },
    };
  };
  const pieces: Piece[] = [
    { name: 'shared', of: ['column.tsx'] },
    { name: 'column', of: ['column.tsx'], any: true },
    { name: 'both', of: ['a.tsx', 'b.tsx'], all: true },
    { name: 'of-a', of: ['a.tsx'] },
  ];
  const lib = 'web/src/lib';
  const icons = 'node_modules/lucide-react/dist';
  const graph = graphOf({
    'column.tsx': ['row.tsx', `${lib}/words.ts`, `${icons}/index.js`],
    'row.tsx': [],
    'a.tsx': ['row.tsx', `${lib}/ab.ts`, `${lib}/a.ts`, `${lib}/words.ts`, 'part-of-a.tsx'],
    'b.tsx': [`${lib}/ab.ts`, `${icons}/index.js`],
    'c.tsx': [`${lib}/c.ts`],
    'part-of-a.tsx': [],
    [`${lib}/words.ts`]: [`${lib}/letters.ts`],
    [`${lib}/letters.ts`]: [],
    [`${lib}/ab.ts`]: ['node_modules/small/index.js', `${lib}/words.ts`],
    [`${lib}/a.ts`]: [],
    [`${lib}/c.ts`]: [],
    'node_modules/small/index.js': [],
    [`${icons}/index.js`]: [`${icons}/star.js`, 'node_modules/@radix-ui/react-tabs/index.js'],
    [`${icons}/star.js`]: [],
    'node_modules/@radix-ui/react-tabs/index.js': [],
  });
  const find = pieceFinder('/w', pieces);
  const piece = (id: string) => find(`/w/${id}`, graph);

  test('the first piece that reaches it, its imports with it', () => {
    expect(piece(`${lib}/words.ts`)).toBe('shared');
    expect(piece(`${lib}/letters.ts`)).toBe('shared');
    expect(piece(`${lib}/a.ts`)).toBe('of-a');
    expect(piece(`${lib}/ab.ts`)).toBe('both');
    // A package comes along with the shared file that imports it.
    expect(piece('node_modules/small/index.js')).toBe('both');
  });

  test('a page’s own module only where the piece takes any; what none reaches, nowhere', () => {
    expect(piece('row.tsx')).toBe('column');
    expect(piece('part-of-a.tsx')).toBeNull();
    expect(piece(`${lib}/c.ts`)).toBeNull();
  });

  test('every icon in the first piece; an index of parts does not stand for all of them', () => {
    expect(piece(`${icons}/star.js`)).toBe('shared');
    expect(piece('node_modules/@radix-ui/react-tabs/index.js')).toBeNull();
  });

  test('what the tooltip has in common with Select stays out of Select’s piece', () => {
    expect(piece('node_modules/@radix-ui/react-visually-hidden/index.js')).toBe('shared');
  });

  test('a file a piece names that is not in the build stops it', () => {
    const lost = pieceFinder('/w', [{ name: 'lost', of: ['gone.tsx'] }]);
    expect(() => lost('/w/row.tsx', graph)).toThrow('/w/gone.tsx, which is not in the build');
  });

  test('the files the pieces and the pages name are there', () => {
    const named = [
      ...PIECES.flatMap((p) => p.of),
      ...PAGES.flatMap((p) => p.at),
      ...AFTER_PAINT,
      COLUMN,
    ];
    expect(named.filter((file) => !existsSync(join(SRC, file)))).toEqual([]);
  });
});

describe('what a page weighs as it opens', () => {
  const manifest: Manifest = {
    'index.html': { file: 'assets/index-1.js', isEntry: true, imports: ['_runtime-1.js'] },
    '_runtime-1.js': { file: 'assets/runtime-1.js' },
    '_shared-1.js': { file: 'assets/shared-1.js', imports: ['index.html', '_runtime-1.js'] },
    '_style-1.css': { file: 'assets/style-1.css' },
    'src/routes/todo-route.tsx': {
      file: 'assets/todo-1.js',
      imports: ['index.html', '_shared-1.js', '_style-1.css'],
    },
    'src/routes/usage-route.tsx': { file: 'assets/usage-1.js', imports: ['_shared-1.js'] },
  };
  const page = { name: 'To do', at: ['routes/todo-route.tsx'], limit: 7 };
  const bytes: Record<string, number> = {
    'assets/index-1.js': 3000,
    'assets/runtime-1.js': 500,
    'assets/shared-1.js': 2000,
    'assets/todo-1.js': 1000,
  };

  test('the entry, its own files and all they import, each once; no other page’s', () => {
    expect(filesOf(page, manifest).sort()).toEqual(Object.keys(bytes).sort());
    expect(filesOf({ ...page, at: [] }, manifest)).toEqual([
      'assets/index-1.js',
      'assets/runtime-1.js',
    ]);
  });

  test('over its limit it says so', () => {
    const size = (file: string) => bytes[file] ?? 0;
    const [within] = weigh(manifest, size, [page]);
    const [over] = weigh(manifest, size, [{ ...page, limit: 6 }]);
    if (!within || !over) throw new Error('no weight');
    expect(weightLine(within)).toBe('To do: 6.5 kB in 4 files (limit 7 kB)');
    expect(weightLine(over)).toBe('To do: 6.5 kB in 4 files (limit 6 kB), OVER');
  });

  test('a page whose file is not in the build fails, and is not weighed without it', () => {
    expect(() => filesOf({ ...page, at: ['routes/gone.tsx'] }, manifest)).toThrow(
      'src/routes/gone.tsx',
    );
  });
});
