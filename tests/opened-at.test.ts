// When the owner last had a session open (openedAt in src/core/read-marks.ts), and a routine's old
// runs left alone by it: a page that shows a session through the Agent SDK attaches to nothing, so
// the daemon writes no opening for one. Starts nothing.
import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-opened-at-'));
const before = { home: process.env.VITRINE_HOME, claude: process.env.CLAUDE_CONFIG_DIR };
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

import { open } from '../src/core/db.ts';
import { createHosted, getHosted, type HostedRow, toHosted } from '../src/core/hosted.ts';
import { keepReadMarks, openedAt } from '../src/core/read-marks.ts';
import { addRoutineRun, createRoutine } from '../src/core/routines.ts';
import { tidyRuns } from '../src/server/routine-tidy.ts';
import type { HostedBacking } from '../src/shared/types.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.now();
const db = open(join(HOME, 'test.db'));

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
  const put = (key: string, was: string | undefined) => {
    if (was === undefined) delete process.env[key];
    else process.env[key] = was;
  };
  put('VITRINE_HOME', before.home);
  put('CLAUDE_CONFIG_DIR', before.claude);
});

const session = (backing: HostedBacking, claudeSessionId: string | null = null): HostedRow =>
  createHosted(db, {
    cwd: HOME,
    title: 'Shop',
    state: 'running',
    origin: 'new',
    backing,
    claudeSessionId,
  });
const looks = (id: string, at: number) =>
  keepReadMarks(db, { now: NOW, sessions: { [id]: at } }, NOW);

test('through the Agent SDK it is the mark a page leaves; in a terminal the daemon’s own word', () => {
  const [sdk, terminal] = [session('chat'), session('terminal')];
  expect([openedAt(db, sdk), openedAt(db, terminal)]).toEqual([0, 0]);
  looks(sdk.id, NOW - MINUTE);
  looks(terminal.id, NOW - MINUTE);
  expect(openedAt(db, sdk)).toBe(NOW - MINUTE);
  expect(openedAt(db, terminal)).toBe(0);
  expect(openedAt(db, { ...terminal, lastAttachedAt: NOW - HOUR })).toBe(NOW - HOUR);
});

test('an old run’s session without a terminal stays while it was read within the hour', async () => {
  const routine = createRoutine(db, {
    name: 'Nightly check',
    action: 'start',
    prompt: 'Check the shop',
    cwd: HOME,
    when: { kind: 'demand' },
    keepRuns: 1,
    createdBy: 'owner',
    createdVia: 'page',
  });
  const ran = (n: number): HostedRow => {
    const row = session('chat', `run-${n}`);
    addRoutineRun(db, {
      routineId: routine.id,
      trigger: 'now',
      dueAt: NOW - (5 - n) * HOUR,
      startedAt: NOW - (5 - n) * HOUR,
      endedAt: NOW - (5 - n) * HOUR + MINUTE,
      outcome: 'done',
      hostedId: row.id,
      sessionId: `run-${n}`,
    });
    return row;
  };
  const [read, unread, newest] = [ran(1), ran(2), ran(3)];
  looks(read.id, NOW - 5 * MINUTE);
  const stopped: string[] = [];
  const all = [read, unread, newest].map((r) => ({ ...toHosted(r), status: 'idle' as const }));
  const daemon = {
    read: async () => ({ draft: '' }),
    stop: async (id: string) => stopped.push(id),
  };
  await tidyRuns({ db, daemon, byId: new Map(all.map((s) => [s.id, s])), now: NOW }, routine);
  expect(stopped).toEqual([unread.id]);
  expect([read, unread, newest].map((r) => getHosted(db, r.id)?.archivedAt === null)).toEqual([
    true,
    false,
    true,
  ]);
});
