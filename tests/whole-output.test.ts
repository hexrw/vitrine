// What a command prints into a pipe arrives whole, however slowly it is read (src/cli/output.ts).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import * as store from '../src/core/store.ts';
import { CHILD_DEADLINE_MS, forRuns, makeCli } from './run-cli.ts';

setDefaultTimeout(CHILD_DEADLINE_MS + 5000);

const SID = '5a1f0c3e-0000-4000-8000-00000000c0de';
const vitrine = makeCli('vitrine-whole-output-', SID);
const PIPE = 65_536;
const ITEMS = 1500;
const title = (n: number) => `Item ${n} ${'of a long page '.repeat(10)}`.trim();

// The built binary imports `process` before the command runs, as the packages in it do; from source
// they are loaded only when they are needed.
const AS_BUILT = join(vitrine.home, 'as-built.ts');

/** The command, its standard output through `reader`; its exit code is the last line of `err`. */
const through = (reader: string, args: string[], deadlineMs?: number) =>
  vitrine.run(args, {
    shell: `{ "$0" "$@"; echo "exit $?" >&2; } | { ${reader}; }`,
    env: { BUN_OPTIONS: `--preload=${AS_BUILT}` },
    deadlineMs,
  });

beforeAll(async () => {
  writeFileSync(AS_BUILT, "import { cwd } from 'node:process';\nvoid cwd;\n");
  process.env.VITRINE_HOME = vitrine.home;
  const db = open();
  store.ensureSession(db, SID);
  for (let n = 1; n <= ITEMS; n++) {
    await store.addItem(db, SID, { kind: 'note', title: title(n), body: 'x' });
  }
  db.sqlite.close();
});

afterAll(() => rmSync(vitrine.home, { recursive: true, force: true }));

describe('what a command prints into a pipe', () => {
  test('arrives whole when the reader starts late', async () => {
    const straight = await vitrine.run(['settings', '--json']);
    const late = await through('sleep 0.3; cat', ['settings', '--json']);
    expect(late.err).toBe('exit 0\n');
    expect(late.out.length).toBeGreaterThan(PIPE);
    expect(late.out).toBe(straight.out);
    expect(JSON.parse(late.out).settings.length).toBeGreaterThan(50);
  });

  test('line by line, in order, for a list several pipes long', async () => {
    const { out, err } = await through('sleep 0.3; cat', ['ls']);
    expect(err).toBe('exit 0\n');
    expect(out.length).toBeGreaterThan(3 * PIPE);
    expect(out.match(/Item \d+ /g)).toEqual(
      Array.from({ length: ITEMS }, (_, i) => `Item ${i + 1} `),
    );
    expect(out).toContain('\nview: ');
  });

  test('a reader that leaves after the first line ends the command, with no error', async () => {
    // The start of a command on a busy machine, and 2 s to end in.
    const { out, err } = await through('head -1', ['ls'], forRuns(1) + 2000);
    expect(out.trim().split('\n')).toHaveLength(1);
    expect(err).toBe('exit 0\n');
  });
});
