// Clean-up after a test (after-test.ts), and that a spec's `finally` never asks the server for
// anything: past the time limit that request fails at once and its error hides the step that hung.
// Reads the specs, runs none.
import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { undoneAfterEachTest } from './after-test.ts';

/** The helper with the end of a test in hand. */
function spec() {
  let end = async () => {};
  const afterTest = undoneAfterEachTest({
    afterEach: (run) => {
      end = run;
    },
  });
  return { afterTest, end: () => end() };
}

test('after a test what it made goes, the last first, and once', async () => {
  const { afterTest, end } = spec();
  const gone: string[] = [];
  afterTest(() => gone.push('folder'));
  afterTest(async () => gone.push('session'));
  expect(gone).toEqual([]);
  await end();
  expect(gone).toEqual(['session', 'folder']);
  await end();
  expect(gone).toHaveLength(2);
});

test('one that fails is told, after the others were done', async () => {
  const { afterTest, end } = spec();
  const gone: string[] = [];
  afterTest(() => gone.push('folder'));
  afterTest(() => Promise.reject(new Error('the server is away')));
  await expect(end()).rejects.toThrow('the server is away');
  expect(gone).toEqual(['folder']);
});

test('done within the test it is not done again, unless it failed there', async () => {
  const { afterTest, end } = spec();
  let removed = 0;
  let asked = 0;
  const cleanUp = afterTest(() => removed++);
  const first = afterTest(() => {
    if (asked++ === 0) throw new Error('not yet');
  });
  await cleanUp();
  await expect(first()).rejects.toThrow('not yet');
  await end();
  expect([removed, asked]).toEqual([1, 2]);
});

/** A request, or a helper of the specs that makes one. */
const ASKS = /\brequest\.\w+\(|\bfetch\(|\bask\(|\.(?:remove|cleanup|end)\(\)|\bremove\(/;
/** What `end()` stands for when it is no session's: the process a spec started (hosted.ts). */
const PROCESS = /\bother\.end\(\)/g;

test('no spec makes a request in a finally', () => {
  const found: string[] = [];
  for (const name of readdirSync(import.meta.dir).filter((n) => n.endsWith('.e2e.ts'))) {
    const text = readFileSync(join(import.meta.dir, name), 'utf8');
    // Formatted by Biome: the block ends at the first line with the brace's own indent.
    for (const block of text.matchAll(/^( *)\} finally \{\n([\s\S]*?)^\1\}$/gm)) {
      if (!ASKS.test((block[2] ?? '').replace(PROCESS, ''))) continue;
      found.push(`${name}:${text.slice(0, block.index).split('\n').length}`);
    }
  }
  expect(found, 'afterTest in after-test.ts is the place for it').toEqual([]);
});
