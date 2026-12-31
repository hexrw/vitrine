// lib/ holds logic without the page: it imports nothing from components/, features/ or routes/, and
// no .tsx. Its tests are typechecked without JSX (web/tsconfig.node.json), so one import of a
// component, a type's included, fails CI with TS6142 in a job far from the line that did it.
import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const LIB = import.meta.dir;
const SRC = resolve(LIB, '..');

/** What a line imports: `from '...'`, `import '...'`, `import('...')`. */
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])([^'"\n]+)\1/g;

/** The lines of `text`, a file of lib/, that import what lib/ may not: `<file>:<line> <import>`. */
function strays(file: string, text: string): string[] {
  const found: string[] = [];
  for (const [i, line] of text.split('\n').entries()) {
    if (/^\s*(?:\/\/|\*|\/\*)/.test(line)) continue;
    for (const [, , specifier = ''] of line.matchAll(SPECIFIER)) {
      const path = specifier.startsWith('@/')
        ? join(SRC, specifier.slice(2))
        : specifier.startsWith('.') && resolve(dirname(file), specifier);
      if (!path) continue;
      const inPage = /^(?:components|features|routes)(?:\/|$)/.test(relative(SRC, path));
      const jsx = path.endsWith('.tsx') || (!existsSync(`${path}.ts`) && existsSync(`${path}.tsx`));
      if (inPage || jsx) found.push(`${relative(SRC, file)}:${i + 1} ${specifier}`);
    }
  }
  return found;
}

test('lib/ imports nothing from components/, features/ or routes/, and no .tsx', () => {
  const files = [...new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: LIB })].sort();
  expect(files.length).toBeGreaterThan(100);
  const found = files.flatMap((name) => {
    const file = join(LIB, name);
    return strays(file, readFileSync(file, 'utf8'));
  });
  expect(found).toEqual([]);
});

test('the check sees each way to import one', () => {
  const file = join(LIB, 'example.ts');
  const from = (specifier: string) => `from '${specifier}';`;
  const lines = [
    `import { a } ${from('@/components/line')}`,
    `import type { B } ${from('../features/todo/todo-page')}`,
    `export { c } ${from('../components/ui/button')}`,
    `} ${from('@/routes/root')}`,
    `const d = import('${'../router'}');`,
    `// import { a } ${from('@/components/line')}`,
    `import { e } ${from('./paging')}`,
    `import { f } ${from('@shared/types')}`,
  ];
  expect(strays(file, lines.join('\n'))).toEqual([
    'lib/example.ts:1 @/components/line',
    'lib/example.ts:2 ../features/todo/todo-page',
    'lib/example.ts:3 ../components/ui/button',
    'lib/example.ts:4 @/routes/root',
    'lib/example.ts:5 ../router',
  ]);
});
