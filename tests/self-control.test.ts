// A session ends itself (src/core/self-control.ts, src/server/self-control.ts): the verdict on each
// look, what stands in an archive's way, and the scheduler's look at it against a fake session
// daemon: nothing while the turn runs, then the sleep or the archive, once; dropped when a prompt
// came first, when something was left open since, when the setting went off; the owner's Cancel; and
// one Inbox notification for an archive, none for a sleep. For both kinds of session.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { createRequest, updateRequest } from '../src/core/compact-store.ts';
import { type Db, open } from '../src/core/db.ts';
import {
  createHosted,
  getHosted,
  type HostedRow,
  toHosted,
  updateHosted,
} from '../src/core/hosted.ts';
import { withBoardFacts } from '../src/core/hosted-rows.ts';
import { archive, markSlept } from '../src/core/lifecycle.ts';
import { createRecord } from '../src/core/records.ts';
import { createWake, getSchedule } from '../src/core/schedule-store.ts';
import { hostedSessions, notifications } from '../src/core/schema.ts';
import {
  archiveBlocks,
  askSelf,
  dropsSelf,
  openSelf,
  openSelfOf,
  type SelfFacts,
  selfLeftOpen,
  selfVerdict,
  withSelfReasons,
} from '../src/core/self-control.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { SelfControl } from '../src/server/self-control.ts';
import { selfControlRoutes } from '../src/server/self-control-routes.ts';
import type { HostedSession, SessionStatus } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-self-control-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
delete process.env.VITRINE_SESSIONS_SOCKET;
const db: Db = open();
const T0 = new Date(2026, 2, 2, 9, 10).getTime();
const LATER = T0 + 60_000;

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const status = new Map<string, SessionStatus>();
const drafts = new Map<string, string>();
const reads: string[] = [];
const ended: string[] = [];
let failing = false;

const view = (r: HostedRow): HostedSession => ({
  ...toHosted(r),
  status: r.state === 'running' ? (status.get(r.id) ?? 'idle') : null,
});
const stop = (id: string) => {
  if (failing) throw new Error('the daemon refused');
  db.sqlite.query("UPDATE hosted_sessions SET state = 'exited' WHERE id = ?").run(id);
};
const self = new SelfControl({
  db,
  notify: () => {},
  daemon: {
    list: async () => db.select().from(hostedSessions).all().map(view),
    read: async (id) => {
      reads.push(id);
      return { draft: drafts.get(id) ?? '' };
    },
  },
  live: () => new Map(),
  sleep: async (id) => {
    stop(id);
    markSlept(db, id, 'asked');
    ended.push(`sleep ${id}`);
  },
  archive: async (id) => {
    if (failing) throw new Error('the daemon refused');
    archive(db, [id], 'self');
    stop(id);
    markSlept(db, id, 'archived');
    ended.push(`archive ${id}`);
  },
});

let n = 0;
function hosted(backing: 'terminal' | 'chat' = 'terminal') {
  n++;
  const sid = `self-${n}`;
  ensureSession(db, sid, { cwd: '/Users/me/Work/shop' });
  const row = createHosted(db, {
    cwd: '/Users/me/Work/shop',
    title: `Shop ${n}`,
    state: 'running',
    origin: 'new',
    claudeSessionId: sid,
  });
  if (backing === 'chat') updateHosted(db, row.id, { backing });
  return { id: row.id, sid };
}
const ask = (
  s: { id: string; sid: string },
  action: 'sleep' | 'archive',
  over: { why?: string; anyway?: boolean } = {},
) =>
  askSelf(
    db,
    { action, hostedId: s.id, sessionId: s.sid, why: over.why ?? null, anyway: over.anyway },
    T0,
  );
const notices = () => db.select().from(notifications).all();

beforeEach(() => {
  db.sqlite.exec('DELETE FROM schedules; DELETE FROM notifications; DELETE FROM hosted_sessions');
  status.clear();
  drafts.clear();
  reads.length = 0;
  ended.length = 0;
  failing = false;
  setSettings(db, { sessionSelfControl: true });
});

describe('the verdict', () => {
  const facts = (over: Partial<SelfFacts> = {}): SelfFacts => ({
    action: 'archive',
    askedAt: T0,
    running: true,
    archived: false,
    status: 'idle',
    statusAt: T0 + 5000,
    promptedAt: T0 - 60_000,
    inputAt: null,
    compacting: false,
    draft: '',
    ...over,
  });

  test('the turn that asked runs, or waits on the owner: waits; ended and settled: now', () => {
    expect(selfVerdict(facts({ status: 'busy', statusAt: T0 - 5000 }), LATER)).toBe('wait');
    expect(selfVerdict(facts({ status: 'waiting' }), LATER)).toBe('wait');
    expect(selfVerdict(facts({ status: null }), LATER)).toBe('wait');
    expect(selfVerdict(facts(), T0 + 6000)).toBe('wait');
    expect(selfVerdict(facts(), LATER)).toBe('now');
    expect(selfVerdict(facts({ statusAt: null }), T0 + 1000)).toBe('wait');
  });

  test('a prompt since it asked: dropped, through the daemon or typed in the terminal', () => {
    expect(selfVerdict(facts({ promptedAt: T0 + 1 }), LATER)).toBe('drop');
    const typed = { status: 'busy', statusAt: T0 + 9000, inputAt: T0 + 8000 } as const;
    expect(selfVerdict(facts(typed), LATER)).toBe('drop');
    // A mouse wheel over the terminal goes in as input too: no new turn, so not a prompt.
    expect(selfVerdict(facts({ inputAt: T0 + 8000 }), LATER)).toBe('now');
  });

  test('a compaction goes first; unsent text is waited for, and read last', () => {
    expect(selfVerdict(facts({ compacting: true }), LATER)).toBe('wait');
    expect(selfVerdict(facts({ draft: undefined }), LATER)).toBe('read');
    expect(selfVerdict(facts({ draft: 'and also' }), LATER)).toBe('wait');
    expect(selfVerdict(facts({ draft: null }), LATER)).toBe('now');
  });

  test('ended meanwhile: a sleep has nothing left to do, an archive still archives', () => {
    expect(selfVerdict(facts({ action: 'sleep', running: false }), LATER)).toBe('done');
    expect(selfVerdict(facts({ running: false }), LATER)).toBe('now');
    expect(selfVerdict(facts({ archived: true }), LATER)).toBe('done');
  });

  test('an hour after the turn ended it is too late, whatever held it up; a turn may run longer', () => {
    const next = T0 + 9 * 3_600_000;
    expect(selfVerdict(facts(), next)).toBe('late');
    expect(selfVerdict(facts({ action: 'sleep' }), next)).toBe('late');
    expect(selfVerdict(facts({ draft: 'and also' }), next)).toBe('late');
    expect(selfVerdict(facts({ compacting: true }), next)).toBe('late');
    expect(selfVerdict(facts({ running: false }), next)).toBe('late');
    expect(selfVerdict(facts({ status: 'busy', statusAt: T0 - 5000 }), next)).toBe('wait');
    expect(selfVerdict(facts({ statusAt: next - 60_000 }), next)).toBe('now');
  });

  test('which prompts drop it', () => {
    expect(dropsSelf('wait')).toBe(true);
    expect(dropsSelf('/review 412')).toBe(true);
    expect(dropsSelf('<button> has no label, fix it first')).toBe(true);
    expect(dropsSelf('/compact the coupon form')).toBe(false);
    expect(dropsSelf('<task-notification>done</task-notification>')).toBe(false);
    expect(dropsSelf('  ')).toBe(false);
  });
});

describe('what stands in an archive’s way', () => {
  test('nothing; questions unless --anyway; wake-ups and a compaction whatever it says', () => {
    const s = hosted();
    expect(archiveBlocks(selfLeftOpen(db, s.sid, s.id), false)).toEqual([]);
    createRecord(db, s.sid, { kind: 'question', text: 'Keep the old endpoint?' }, 'agent');
    createRecord(db, s.sid, { kind: 'action', text: 'Post the comment' }, 'agent');
    const left = selfLeftOpen(db, s.sid, s.id);
    expect(left).toMatchObject({ actions: 1, wakeUps: 0, compaction: false });
    const [question, ...none] = archiveBlocks(left, false);
    expect(none).toEqual([]);
    expect(question).toContain('Keep the old endpoint?');
    expect(question).toContain('vitrine mark q1 dropped');
    expect(question).toContain('--anyway');
    expect(archiveBlocks(left, true)).toEqual([]);
    const more = archiveBlocks({ ...left, wakeUps: 2, compaction: true }, true);
    expect(more[0]).toContain('vitrine wake --cancel all');
    expect(more[1]).toContain('vitrine compact --cancel');
  });
});

describe('on the scheduler’s tick', () => {
  test('the server’s own archive: its record and the board’s row say that it archived itself', async () => {
    const s = hosted();
    ask(s, 'archive', { why: 'Coupon form shipped' });
    // Without the acts above, so with archiveSessions; no daemon answers in this data folder.
    const server = new SelfControl({
      db,
      notify: () => {},
      daemon: {
        list: async () => db.select().from(hostedSessions).all().map(view),
        read: async () => ({ draft: '' }),
      },
      live: () => new Map(),
    });
    expect(await server.tick(LATER)).toBe(true);
    expect(getHosted(db, s.id)?.archivedWhy).toBe('self');
    expect(
      db.sqlite.query('SELECT archived, archived_why FROM sessions WHERE id = ?').get(s.sid),
    ).toEqual({ archived: 1, archived_why: 'self' });
  });

  test('nothing while the turn runs; then the archive, once, with one notification', async () => {
    const s = hosted();
    const entry = ask(s, 'archive', { why: 'Coupon form shipped' });
    status.set(s.id, 'busy');
    expect(await self.tick(LATER)).toBe(false);
    expect(ended).toEqual([]);
    status.set(s.id, 'idle');
    expect(await self.tick(LATER)).toBe(true);
    expect(await self.tick(LATER + 15_000)).toBe(false);
    expect(ended).toEqual([`archive ${s.id}`]);
    expect(getSchedule(db, entry.id)?.state).toBe('done');
    expect(getHosted(db, s.id)).toMatchObject({ state: 'sleeping', archivedWhy: 'self' });
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toMatchObject({ kind: 'archived', sessionId: s.sid });
    expect(notices()[0]?.title).toEndWith('archived itself');
    expect(notices()[0]?.body).toContain('Coupon form shipped');
  });

  test('a sleep: says it was asked for, raises nothing; wake-ups and questions do not stop it', async () => {
    const s = hosted();
    createRecord(db, s.sid, { kind: 'question', text: 'Which copy?' }, 'agent');
    createWake(db, {
      id: 'w-0000aaaa',
      action: 'wake',
      hostedId: s.id,
      sessionId: s.sid,
      at: LATER + 3_600_000,
      note: 'Look again',
      chain: 1,
      payload: null,
    });
    ask(s, 'sleep');
    await self.tick(LATER);
    expect(ended).toEqual([`sleep ${s.id}`]);
    expect(toHosted(getHosted(db, s.id) as HostedRow)).toMatchObject({ sleptWhy: 'asked' });
    expect(getSchedule(db, 'w-0000aaaa')?.state).toBe('active');
    expect(notices()).toEqual([]);
  });

  test('through the Agent SDK: the same, and no box of it is read', async () => {
    const s = hosted('chat');
    ask(s, 'sleep');
    await self.tick(LATER);
    expect(ended).toEqual([`sleep ${s.id}`]);
    expect(reads).toEqual([]);
  });

  test('a prompt first: dropped; the /compact Vitrine typed is no such prompt', async () => {
    const s = hosted();
    const entry = ask(s, 'archive', { why: 'Done' });
    updateHosted(db, s.id, { promptedAt: T0 + 5000 });
    expect(await self.tick(LATER)).toBe(true);
    expect(getSchedule(db, entry.id)).toMatchObject({ state: 'cancelled', why: 'prompted' });
    expect(ended).toEqual([]);

    const c = hosted();
    ask(c, 'sleep');
    const request = createRequest(db, c.sid, {
      focus: 'the form',
      continueAfter: false,
      handoff: null,
      itemId: null,
      host: 'vitrine',
      target: c.id,
      tokens: null,
      cwd: '/Users/me/Work/shop',
    });
    if (!request) throw new Error('no request');
    updateHosted(db, c.id, { promptedAt: T0 + 5000 });
    updateRequest(db, request.id, { state: 'compacting', sentAt: T0 + 4000 });
    await self.tick(LATER);
    expect(ended).toEqual([]);
    updateRequest(db, request.id, { state: 'compacted' });
    await self.tick(LATER);
    expect(ended).toEqual([`sleep ${c.id}`]);
  });

  test('left open since it asked, or the setting off by then: not done', async () => {
    const s = hosted();
    const entry = ask(s, 'archive', { why: 'Done' });
    createRecord(db, s.sid, { kind: 'question', text: 'One more thing?' }, 'agent');
    await self.tick(LATER);
    expect(getSchedule(db, entry.id)).toMatchObject({ state: 'cancelled', why: 'left-open' });
    const again = ask(s, 'archive', { why: 'Done', anyway: true });
    setSettings(db, { sessionSelfControl: false });
    await self.tick(LATER);
    expect(getSchedule(db, again.id)).toMatchObject({ state: 'cancelled', why: 'off' });
    expect(ended).toEqual([]);
    setSettings(db, { sessionSelfControl: true });
    ask(s, 'archive', { why: 'Done', anyway: true });
    await self.tick(LATER);
    expect(ended).toEqual([`archive ${s.id}`]);
  });

  test('unsent text in its box is waited for; a daemon that refuses is asked again', async () => {
    const s = hosted();
    ask(s, 'sleep');
    drafts.set(s.id, 'and also the');
    await self.tick(LATER);
    expect(ended).toEqual([]);
    drafts.clear();
    failing = true;
    await self.tick(LATER);
    expect(openSelf(db, [s.id])).toHaveLength(1);
    failing = false;
    await self.tick(LATER);
    expect(ended).toEqual([`sleep ${s.id}`]);
  });

  test('looked at again hours later (the Mac slept): dropped, the session stays', async () => {
    const s = hosted();
    const entry = ask(s, 'archive', { why: 'Shipped' });
    status.set(s.id, 'idle');
    expect(await self.tick(T0 + 9 * 3_600_000)).toBe(true);
    expect(getSchedule(db, entry.id)).toMatchObject({ state: 'cancelled', why: 'late' });
    expect(getHosted(db, s.id)?.archivedAt).toBeNull();
    expect(ended).toEqual([]);
    expect(notices()).toHaveLength(0);
  });

  test('its terminal runs another session now: never ended for it', async () => {
    const s = hosted();
    const entry = ask(s, 'sleep');
    updateHosted(db, s.id, { claudeSessionId: 'another' });
    await self.tick(LATER);
    expect(getSchedule(db, entry.id)).toMatchObject({ state: 'cancelled', why: 'gone' });
    expect(ended).toEqual([]);
  });
});

describe('what the pages get', () => {
  test('one at a time, on the session’s row; Cancel by its route, once', async () => {
    const s = hosted();
    ask(s, 'sleep');
    const entry = ask(s, 'archive', { why: 'Coupon form shipped' });
    expect(openSelf(db, null)).toHaveLength(1);
    expect(openSelfOf(db, s.sid)?.id).toBe(entry.id);
    const rows = () => withBoardFacts(db, [view(getHosted(db, s.id) as HostedRow)], LATER);
    expect(rows()[0]?.selfControl).toEqual({
      id: entry.id,
      action: 'archive',
      why: 'Coupon form shipped',
      at: T0,
    });
    const app = new Hono();
    selfControlRoutes(app, self);
    const cancel = () =>
      app.request(`/api/hosted-sessions/self-control/${entry.id}/cancel`, { method: 'POST' });
    expect((await cancel()).status).toBe(200);
    expect(rows()[0]?.selfControl).toBeNull();
    expect((await cancel()).status).toBe(404);
    await self.tick(LATER);
    expect(ended).toEqual([]);
  });

  test('Cancel’s route takes back nothing else, a wake-up included', async () => {
    const s = hosted();
    createWake(db, {
      id: 'w-0000bbbb',
      action: 'wake',
      hostedId: s.id,
      sessionId: s.sid,
      at: LATER,
      note: 'Look again',
      chain: 1,
      payload: null,
    });
    expect(self.cancel('w-0000bbbb')).toBeNull();
    expect(getSchedule(db, 'w-0000bbbb')?.state).toBe('active');
  });

  test('a daemon that does not know the reasons: put back from the record', () => {
    const s = hosted();
    stop(s.id);
    markSlept(db, s.id, 'asked');
    const old: HostedSession = { ...view(getHosted(db, s.id) as HostedRow), sleptWhy: null };
    expect(withSelfReasons(db, [old])[0]?.sleptWhy).toBe('asked');
  });
});
