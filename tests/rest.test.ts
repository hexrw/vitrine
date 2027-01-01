// How a command waits (src/core/rest.ts): without a timer of Bun's, which a wake from hibernation
// can stretch by hours, in the loops that do nothing but wait. `vitrine session wait` stands for
// them on a clock of the test's own, and no other loop of a command goes back to such a timer.
import { afterAll, afterEach, describe, expect, setSystemTime, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitFor } from '../src/cli/session.ts';
import { open } from '../src/core/db.ts';
import { createHosted, updateHosted } from '../src/core/hosted.ts';
import { rest } from '../src/core/rest.ts';
import { commandDeps } from '../src/core/slot.ts';

const HOUR = 3_600_000;
const dir = mkdtempSync(join(tmpdir(), 'vitrine-rest-'));
const kept = {
  VITRINE_HOME: process.env.VITRINE_HOME,
  CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR,
};
process.env.VITRINE_HOME = join(dir, 'data');
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude');
const db = open();

const { setTimeout: timer } = globalThis;
const sleep = Bun.sleep;
/** From here on a timer of Bun's is a fault of the test. */
function noTimers(): void {
  const fail = () => {
    throw new Error('a timer');
  };
  globalThis.setTimeout = fail as unknown as typeof setTimeout;
  Bun.sleep = fail;
}

afterEach(() => {
  globalThis.setTimeout = timer;
  Bun.sleep = sleep;
  setSystemTime();
});

afterAll(() => {
  db.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
  for (const [name, value] of Object.entries(kept)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

test('a rest uses no timer of Bun’s, and the event loop has its turns', async () => {
  let turns = 0;
  const count = () => {
    turns++;
    if (turns < 100) setImmediate(count);
  };
  setImmediate(count);
  const began = performance.now();
  noTimers();
  await rest(300);
  expect(performance.now() - began).toBeGreaterThanOrEqual(295);
  expect(turns).toBeGreaterThan(0);
});

describe('vitrine session wait', () => {
  /** Waits for `idle` on a clock that `step` moves at each slice of a rest; how many there were. */
  async function wait(timeout: number, step: (slice: number, id: string) => number) {
    const { id } = createHosted(db, { cwd: '/w/shop', state: 'running', origin: 'new' });
    let at = Date.parse('2026-03-02T10:00:00Z');
    let slices = 0;
    setSystemTime(at);
    const pause = spyOn(Bun, 'sleepSync').mockImplementation(() => {
      at += step(++slices, id);
      setSystemTime(at);
    });
    noTimers();
    try {
      return { got: await waitFor(db, id, new Set(['idle']), timeout, false), slices };
    } finally {
      pause.mockRestore();
    }
  }

  test('looks again after each rest, and sees the session end', async () => {
    const { got, slices } = await wait(HOUR, (slice, id) => {
      if (slice === 9) updateHosted(db, id, { state: 'exited' });
      return 250;
    });
    expect(got).toBe('exited');
    expect(slices).toBeLessThanOrEqual(10);
  });

  test('gives up by the wall clock: a computer that slept past the deadline is at its end', async () => {
    const { got, slices } = await wait(HOUR, (slice) => (slice === 3 ? 8 * HOUR : 250));
    expect(got).toBe('timeout');
    expect(slices).toBeLessThanOrEqual(4);
  });
});

test('a command that stops what ran on the heavy slot waits for its end the same way', async () => {
  expect(commandDeps().sleep).toBe(rest);
  for (const file of ['slot.ts', 'slot-hook.ts']) {
    const text = await Bun.file(join(import.meta.dir, '../src/cli', file)).text();
    expect(text).not.toContain('new Slot()');
  }
});

test('no loop of a command waits on a timer of Bun’s', async () => {
  const root = join(import.meta.dir, '..', 'src');
  const found: string[] = [];
  for (const folder of ['cli', 'hooks']) {
    for (const file of new Bun.Glob('**/*.ts').scanSync(join(root, folder))) {
      const text = await Bun.file(join(root, folder, file)).text();
      for (const [line] of text.matchAll(/^.*\bBun\.sleep\(.*$/gm)) {
        found.push(`${folder}/${file}: ${line.trim()}`);
      }
    }
  }
  // Each a single pause between two steps, not a loop.
  expect(found).toEqual([
    'cli/compact.ts: await Bun.sleep(settleMs());',
    'cli/compact.ts: await Bun.sleep(settleMs());',
  ]);
});
