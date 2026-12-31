// What a session at rest says on its row (src/core/hosted-rows.ts): the first sentence of its last
// message, and that it may have stopped before the end, only where nothing else explains the rest.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { recordFresh } from '../src/core/fresh.ts';
import { createHosted, toHosted } from '../src/core/hosted.ts';
import { withBoardFacts } from '../src/core/hosted-rows.ts';
import * as t from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import type { HostedSession } from '../src/shared/types.ts';

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-resting-rows-')));
process.env.VITRINE_HOME = join(ROOT, 'data');
process.env.CLAUDE_CONFIG_DIR = join(ROOT, 'claude');
const WORK = join(ROOT, 'work');

let db: Db;
let n = 0;

beforeAll(() => {
  db = open();
  mkdirSync(WORK, { recursive: true });
});
beforeEach(() => {
  setSettings(db, { sessionLastWords: true, sessionStoppedEarly: true });
});
afterAll(() => {
  db.sqlite.close();
  rmSync(ROOT, { recursive: true, force: true });
});

const IDLE = { state: 'running', status: 'idle' } as const;
const PROMISE = "Found it: rounded twice.\n\nI'll now fix it.";

/** A session whose transcript is a prompt, `before`, and a last message `ago` ms old. */
function row(
  text: string,
  over: Partial<HostedSession> = {},
  { ago = 60_000, before = [] as object[] } = {},
): HostedSession | undefined {
  const id = `claude-${n++}`;
  const path = join(WORK, `${id}.jsonl`);
  const at = new Date(Date.now() - ago).toISOString();
  const lines = [
    {
      type: 'user',
      timestamp: at,
      promptSource: 'typed',
      message: { role: 'user', content: 'Go' },
    },
    ...before.map((line) => ({ timestamp: at, ...line })),
    {
      type: 'assistant',
      timestamp: at,
      message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text }] },
    },
  ];
  writeFileSync(path, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
  db.insert(t.transcripts).values({ path, sessionId: id }).run();
  const made = createHosted(db, {
    cwd: WORK,
    claudeSessionId: id,
    state: 'sleeping',
    origin: 'new',
    title: null,
  });
  return withBoardFacts(db, [{ ...toHosted(made), ...over }], Date.now(), () => new Map())[0];
}

describe('what a resting session said last', () => {
  test('is on its record while it is idle or asleep, not while it works or is archived', () => {
    const said = 'The total is rounded once. 14 tests pass.';
    expect(row(said, IDLE)?.lastWords).toBe('The total is rounded once.');
    expect(row(said)?.lastWords).toBe('The total is rounded once.');
    expect(row(said, { state: 'running', status: 'busy' })?.lastWords).toBeNull();
    expect(row(said, { archivedAt: Date.now() })?.lastWords).toBeNull();
  });

  test('is not read out with the setting off', () => {
    setSettings(db, { sessionLastWords: false });
    expect(row('All done.', IDLE)?.lastWords).toBeNull();
    // The other setting stands on its own.
    expect(row(PROMISE, IDLE)?.stoppedEarly).not.toBeNull();
  });
});

describe('stopped before the end', () => {
  test('is said of a rest after a mere promise, for a day', () => {
    expect(row(PROMISE, IDLE)?.stoppedEarly?.at).toBeGreaterThan(0);
    expect(row(PROMISE)?.stoppedEarly).not.toBeNull();
    expect(row('It is fixed.', IDLE)?.stoppedEarly).toBeNull();
    expect(row(PROMISE, IDLE, { ago: 25 * 3_600_000 })?.stoppedEarly).toBeNull();
  });

  test('is not said where something else explains the rest', () => {
    for (const over of [
      { state: 'running', status: 'busy' },
      { state: 'running', status: 'waiting' },
      { state: 'exited', exitReason: 'crashed' },
      { archivedAt: Date.now() },
      { cutBusy: true },
    ] satisfies Partial<HostedSession>[]) {
      expect([over, row(PROMISE, over)?.stoppedEarly]).toEqual([over, null]);
    }
  });

  test('is not said once its work went on in a session started fresh from its handoff', () => {
    const fresh = createHosted(db, { cwd: WORK, state: 'running', origin: 'new', title: 'Fresh' });
    // The session the next row is of.
    const from = { sessionId: `claude-${n}`, hostedId: null, title: 'Cart' };
    recordFresh(db, fresh.id, from, 'You start fresh');
    const before = row(PROMISE, IDLE);
    expect(before?.continuedIn).toMatchObject({ hostedId: fresh.id, title: 'Fresh' });
    expect(before?.stoppedEarly).toBeNull();
    expect(before?.lastWords).toBe('Found it: rounded twice.');
  });

  test('is not said while what an earlier turn left in the background still runs', () => {
    const says = (content: object) => ({
      type: 'assistant',
      message: { id: 'm0', role: 'assistant', content: [content] },
    });
    const user = (content: unknown, more: object = {}) => ({
      type: 'user',
      message: { role: 'user', content },
      ...more,
    });
    const earlier = (background: boolean) => [
      says({
        type: 'tool_use',
        id: 'c1',
        name: 'Bash',
        input: { command: 'bun run build', ...(background ? { run_in_background: true } : {}) },
      }),
      user(
        [{ tool_use_id: 'c1', type: 'tool_result', content: 'started' }],
        background ? { toolUseResult: { backgroundTaskId: 'b1' } } : {},
      ),
      says({ type: 'text', text: 'Started.' }),
      user('And now?', { promptSource: 'typed' }),
    ];
    expect(row(PROMISE, IDLE, { before: earlier(true) })?.stoppedEarly).toBeNull();
    expect(row(PROMISE, IDLE, { before: earlier(false) })?.stoppedEarly).not.toBeNull();
    // Asleep, nothing of it runs any more.
    expect(row(PROMISE, {}, { before: earlier(true) })?.stoppedEarly).not.toBeNull();
  });

  test('is not said with the setting off', () => {
    setSettings(db, { sessionStoppedEarly: false });
    expect(row(PROMISE, IDLE)?.stoppedEarly).toBeNull();
    expect(row(PROMISE, IDLE)?.lastWords).toBe('Found it: rounded twice.');
  });
});
