// No synchronous child process in Vitrine or its tests. On Bun 1.3 a synchronous spawn can lose
// the child's exit (oven-sh/bun#34069) and then blocks the whole process for good, where no
// timeout can fire: a frozen server, daemon or test run. Commands run through runCommand
// (src/core/run.ts) in the product, and child (tests/run-cli.ts) in the tests.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..');

// The calls that block: Bun's own and node:child_process's (spelt in pieces, so this file has none).
const BLOCKING = new RegExp(
  `\\b(${['spawn', 'exec', 'execFile'].map((n) => `${n}Sync`).join('|')})\\b`,
);

/**
 * Files under src/ that may still block, each with why it is safe. None today; one added here must
 * say why a hang cannot freeze the server, the session daemon or a hook.
 */
const ALLOWED_IN_SRC: Record<string, string> = {};

/** Playwright runs these in Node, where the Bun bug does not apply. */
const RUN_BY_NODE = /^tests\/e2e\/[^/]+\.e2e\.ts$/;

const code = (path: string) =>
  new Bun.Transpiler({ loader: path.endsWith('.tsx') ? 'tsx' : 'ts' }).transformSync(
    readFileSync(join(ROOT, path), 'utf8'),
  );

function blocking(pattern: string, skip: (path: string) => boolean): string[] {
  const found: string[] = [];
  for (const path of new Bun.Glob(pattern).scanSync({ cwd: ROOT })) {
    if (skip(path)) continue;
    const match = BLOCKING.exec(code(path));
    if (match) found.push(`${path}: ${match[1]}`);
  }
  return found.sort();
}

describe('no blocking child process', () => {
  test('in src/, outside the allowlist', () => {
    expect(blocking('src/**/*.{ts,tsx}', (path) => path in ALLOWED_IN_SRC)).toEqual([]);
  });

  test('in tests/', () => {
    expect(blocking('tests/**/*.ts', (path) => RUN_BY_NODE.test(path))).toEqual([]);
  });

  test('the check sees one', () => {
    expect(BLOCKING.test(['Bun.spawn', 'Sync(["true"])'].join(''))).toBe(true);
    expect(BLOCKING.test("import { exec } from 'node:child_process'")).toBe(false);
  });
});
