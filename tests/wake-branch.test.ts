// A wake-up that continues in a branch (`vitrine wake --as branch`) on the scheduler's clock: the
// Agent SDK's own forkSession on a made-up transcript in a temporary folder, the copy started through
// the fake daemon (nothing runs claude), the clock moved, never waited for. The copy is made when the
// wake-up is due, the session that asked is never typed into, a copy that fails leaves no link and is
// told in the Inbox, and every cap counts it as the original's.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import {
  createHosted,
  getHosted,
  HostedError,
  type HostedRow,
  updateHosted,
} from '../src/core/hosted.ts';
import { encodeCwd } from '../src/core/indexer.ts';
import { MINUTE, newWakeRefusal, type WakePayload, wakeLimits } from '../src/core/schedule.ts';
import {
  chainFor,
  createWake,
  getSchedule,
  openRuns,
  openWakes,
  type RunRow,
  type ScheduleRow,
  setSince,
} from '../src/core/schedule-store.ts';
import { branchesOf, parentOf, threadFacts } from '../src/core/session-links.ts';
import { getSettings, resetSettings, setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { copiedSpendUsd } from '../src/core/usage-tail.ts';
import { SDK_FEATURE } from '../src/daemon/protocol.ts';
import { branchSession, TRANSCRIPT_GONE } from '../src/server/branch.ts';
import { daemonCalls, Scheduler } from '../src/server/scheduler.ts';
import { SDK_OFF } from '../src/shared/start-options.ts';
import { SdkDaemonFake } from './sdk-daemon-fake.ts';
import { jsonl } from './transcript-lines.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-wake-branch-')));
const before = { home: process.env.VITRINE_HOME, claude: process.env.CLAUDE_CONFIG_DIR };
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const shop = join(root, 'shop');
const transcripts = join(root, 'claude', 'projects', encodeCwd(shop));
for (const folder of [shop, transcripts]) mkdirSync(folder, { recursive: true });
writeFileSync(
  join(root, 'claude', '.claude.json'),
  JSON.stringify({ projects: { [shop]: { hasTrustDialogAccepted: true } } }),
);
const db = open();
const daemon = new SdkDaemonFake(join(root, 'fake.sock'));
const STATE = join(root, 'scheduler.json');
const T0 = new Date(2026, 11, 16, 12, 2).getTime();
const HOUR = 60 * MINUTE;

afterAll(() => {
  daemon.stop();
  for (const [key, value] of [
    ['VITRINE_HOME', before.home],
    ['CLAUDE_CONFIG_DIR', before.claude],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

let made = 0;
const uuid = (kind: string) => `${kind}-7777-4000-8000-${String(++made).padStart(12, '0')}`;
const fileOf = (sessionId: string) => join(transcripts, `${sessionId}.jsonl`);
const written = () => readdirSync(transcripts).length;

/** A conversation's lines, each naming the one before it. */
function talk(sessionId: string) {
  const all: ({ uuid: string } & Record<string, unknown>)[] = [];
  const add = (type: string, message: Record<string, unknown>) => {
    all.push({
      parentUuid: all.at(-1)?.uuid ?? null,
      isSidechain: false,
      type,
      uuid: uuid('cccccccc'),
      timestamp: new Date(T0 - HOUR + all.length * MINUTE).toISOString(),
      cwd: shop,
      sessionId,
      version: '2.1.330',
      gitBranch: 'main',
      message,
    });
  };
  const reply = (stop: string, block: Record<string, unknown>) =>
    add('assistant', {
      model: 'claude-opus-5-5',
      id: `m${all.length}`,
      type: 'message',
      role: 'assistant',
      content: [block],
      stop_reason: stop,
      usage: { input_tokens: 4000, output_tokens: 1000 },
    });
  return {
    all,
    asks: (text: string) => add('user', { role: 'user', content: text }),
    says: (text: string) => reply('end_turn', { type: 'text', text }),
    calls: () =>
      reply('tool_use', {
        type: 'tool_use',
        id: 'toolu_1',
        name: 'Bash',
        input: { command: 'ls' },
      }),
    save: () => writeFileSync(fileOf(sessionId), jsonl(all)),
  };
}

const clock = { now: T0 };
let spend = new Map<string, number>();
let live = new Map<string, unknown>();
const scheduler = () =>
  new Scheduler({
    db,
    notify: () => {},
    daemon: daemonCalls(daemon.socket),
    now: () => clock.now,
    spend: (sid) => spend.get(sid) ?? 0,
    live: () => live as never,
    stateFile: STATE,
    settleMs: 1,
    branch: (asked) =>
      branchSession({ db, socket: daemon.socket, own: [SDK_FEATURE, 'start-options'] }, asked),
  });

async function tick(s: Scheduler) {
  const report = await s.tick();
  await s.settle();
  return report;
}

function wake(row: HostedRow, at: number, chain = 1, over: Partial<WakePayload> = {}): ScheduleRow {
  return createWake(
    db,
    {
      id: `w-${(++made).toString(16).padStart(8, '0')}`,
      action: 'wake',
      hostedId: row.id,
      sessionId: row.claudeSessionId ?? '',
      at,
      note: 'Check the deploy',
      chain,
      payload: { as: 'branch', by: 'session', sleeps: false, model: 'claude-opus-5-5', ...over },
    },
    T0,
  );
}

const runs = () => db.sqlite.query('SELECT outcome, why, chain FROM schedule_runs').all();
const inbox = (kind: string) =>
  db.sqlite.query('SELECT key, title, body FROM notifications WHERE kind = ?').all(kind) as {
    key: string;
    title: string;
    body: string;
  }[];
const heldNotice = (w: ScheduleRow) =>
  inbox('wake-held').find((notice) => notice.key === `wake-held:${w.id}`);
/** The run of a wake-up whose branch was made, and the branch's record. */
function branchRun(w: ScheduleRow): { run: RunRow; branch: HostedRow } {
  const run = openRuns(db).find((r) => r.scheduleId === w.id);
  const branch = run?.hostedId ? getHosted(db, run.hostedId) : null;
  if (!run || !branch) throw new Error('no branch was woken');
  return { run, branch };
}
const opened = (row: HostedRow, at: number) => updateHosted(db, row.id, { lastAttachedAt: at });

let sid = '';
let parent: HostedRow;
let said: ReturnType<typeof talk>;

beforeEach(() => {
  db.sqlite.exec(
    'DELETE FROM schedule_runs; DELETE FROM schedules; DELETE FROM clock_gaps; DELETE FROM hosted_sessions; DELETE FROM notifications; DELETE FROM session_links',
  );
  resetSettings(db, null);
  rmSync(STATE, { force: true });
  for (const file of readdirSync(transcripts)) rmSync(join(transcripts, file));
  clock.now = T0;
  spend = new Map();
  live = new Map();
  daemon.sessions.clear();
  daemon.asked.length = 0;
  daemon.creates = (params) =>
    createHosted(db, {
      cwd: params.cwd,
      title: params.title ?? null,
      claudeSessionId: params.resume ?? null,
      backing: params.backing ?? 'terminal',
      state: 'running',
      origin: 'resume',
    });
  sid = uuid('aaaaaaaa');
  ensureSession(db, sid, { cwd: shop });
  parent = createHosted(db, {
    cwd: shop,
    title: 'Cart prices',
    claudeSessionId: sid,
    state: 'sleeping',
    origin: 'new',
  });
  daemon.add(parent);
  said = talk(sid);
  said.asks('Make the cart round prices');
  said.says('Rounded.');
  said.save();
});

describe('a due wake-up in a branch', () => {
  test('is copied when it is due, not when it is asked for; the branch gets the note, the session nothing', async () => {
    const w = wake(parent, T0 + HOUR);
    const s = scheduler();
    await tick(s);
    expect(written()).toBe(1);
    // What the session said after it asked is in the copy.
    said.asks('And the total');
    said.says('The total too.');
    said.save();
    const original = readFileSync(fileOf(sid), 'utf8');
    clock.now = T0 + HOUR - MINUTE;
    // The first tick after the pause waits.
    await tick(s);
    expect(written()).toBe(1);
    clock.now = T0 + HOUR;
    expect((await tick(s)).fired).toEqual([w.id]);

    const { run, branch } = branchRun(w);
    const params = daemon.calls('create')[0]?.params;
    const copy = String(params?.resume);
    expect(copy).not.toBe(sid);
    expect(params).toMatchObject({ cwd: shop, title: 'Cart prices (branch)' });
    expect(String(params?.prompt)).toBe(
      `[Vitrine wake-up ${w.id} · asked by the session this one was branched from at 12:02 · due 13:02] Check the deploy`,
    );
    expect(readFileSync(fileOf(copy), 'utf8')).toContain('The total too.');
    expect(run).toMatchObject({ outcome: 'branch', sessionId: copy, chain: 1, limitedAt: null });
    expect(branch.claudeSessionId).toBe(copy);
    expect(getSchedule(db, w.id)?.state).toBe('done');

    // The session that asked: not typed into, not woken, not stopped, not a byte changed.
    for (const method of ['prompt', 'wake', 'stop', 'send']) {
      expect(daemon.calls(method)).toEqual([]);
    }
    expect(readFileSync(fileOf(sid), 'utf8')).toBe(original);

    expect(parentOf(db, copy)).toMatchObject({
      parentId: sid,
      kind: 'wake',
      learned: 'vitrine',
      madeBy: 'wake',
      madeByRef: w.id,
    });
    expect(threadFacts(db, copy).branchOf).toEqual({ id: sid, title: 'Cart prices', by: 'wake' });
    expect(threadFacts(db, sid).branches).toEqual([
      { id: copy, title: 'Cart prices (branch)', by: 'wake' },
    ]);
  });

  test('waits for no turn: the copy ends at the last finished reply, in the original’s kind', async () => {
    setSettings(db, { sdkSessions: true });
    said.asks('Now the taxes');
    said.calls();
    said.save();
    const row = updateHosted(db, parent.id, { backing: 'chat', state: 'running' }) ?? parent;
    daemon.add(row, { turn: true });
    wake(row, T0 + 1000);
    clock.now = T0 + 15_000;
    await tick(scheduler());
    const params = daemon.calls('create')[0]?.params;
    expect(params).toMatchObject({ backing: 'chat', model: 'model-one' });
    const copied = readFileSync(fileOf(String(params?.resume)), 'utf8');
    expect(copied).toContain('Rounded.');
    expect(copied).not.toContain('Now the taxes');
    expect(daemon.calls('prompt')).toEqual([]);
  });

  test('a session open in another terminal is no reason to hold it', async () => {
    live.set(sid, {
      sessionId: sid,
      pid: 999,
      name: null,
      cwd: shop,
      status: 'idle',
      waitingFor: null,
      startedAt: T0,
      updatedAt: T0,
      statusAt: T0,
    });
    const w = wake(parent, T0 + 1000);
    clock.now = T0 + 15_000;
    expect((await tick(scheduler())).fired).toEqual([w.id]);
    expect(daemon.calls('create')).toHaveLength(1);
  });

  test('a copy that fails leaves no link and is told in the Inbox; Wake now makes it later', async () => {
    const s = scheduler();
    const held = async (why: string) => {
      const w = wake(parent, clock.now + 1000);
      clock.now += 15_000;
      await tick(s);
      expect(getSchedule(db, w.id)).toMatchObject({ state: 'held', why: 'failed' });
      const told = heldNotice(w);
      expect(told?.title).toBe('Wake-up held: Cart prices');
      expect(told?.body).toContain('The branch it asked to be woken in could not be made.');
      expect(told?.body).toContain(why);
      expect(told?.body).toContain('Its note: Check the deploy');
      expect(branchesOf(db, sid)).toEqual([]);
      expect(openRuns(db)).toEqual([]);
      return w;
    };

    // Its transcript was deleted.
    rmSync(fileOf(sid));
    const gone = await held(TRANSCRIPT_GONE);
    expect(written()).toBe(0);
    said.save();

    // Its kind may not start now: refused before anything is copied.
    updateHosted(db, parent.id, { backing: 'chat' });
    setSettings(db, { sdkSessions: false });
    await held(SDK_OFF);
    expect(written()).toBe(1);
    updateHosted(db, parent.id, { backing: 'terminal' });

    // The copy was made and the daemon would not start it: how to start it is said.
    const creates = daemon.creates;
    daemon.creates = () => {
      throw new HostedError('too many sessions', 409);
    };
    const unstarted = await held('too many sessions');
    expect(heldNotice(unstarted)?.body).toContain(`vitrine session new ${shop} --resume `);
    daemon.creates = creates;

    const done = await s.wakeNow(gone.id);
    expect(done).toMatchObject({ session: { title: 'Cart prices (branch)' } });
    expect(getSchedule(db, gone.id)?.state).toBe('done');
    expect(branchesOf(db, sid)).toMatchObject([{ kind: 'wake', madeByRef: gone.id }]);
  });

  test('past the cache’s life the session that asked sleeps, as one that put itself to sleep', async () => {
    setSettings(db, { sdkSessions: true });
    const row = updateHosted(db, parent.id, { backing: 'chat', state: 'running' }) ?? parent;
    daemon.add(row);
    wake(row, T0 + 3 * HOUR, 1, { sleeps: true });
    // The real daemon's stop writes this; the fake one writes no record.
    updateHosted(db, row.id, { state: 'sleeping' });
    clock.now = T0 + 15_000;
    expect((await tick(scheduler())).slept).toEqual([row.id]);
    expect(daemon.calls('stop')).toHaveLength(1);
    expect(getHosted(db, row.id)?.sleptWhy).toBe('asked');
  });
});

describe('the caps across a branch', () => {
  test('it is a wake-up of the session that asked: pending, a day’s, and in a row; the branch carries the chain on', async () => {
    const day = { hostedId: parent.id, sessionId: sid };
    const first = wake(parent, T0 + 1000, 3);
    expect(openWakes(db, [parent.id])).toHaveLength(1);
    expect(setSince(db, T0, day)).toEqual({ mine: 1, all: 1, shared: false });
    clock.now = T0 + 15_000;
    const s = scheduler();
    await tick(s);
    const { branch } = branchRun(first);
    expect(openWakes(db, [parent.id])).toEqual([]);
    expect(setSince(db, T0, day)).toEqual({ mine: 1, all: 1, shared: true });

    // Both go on from the third in a row: the branch's own next one, and the original's.
    expect(chainFor(db, branch.id)).toBe(4);
    expect(chainFor(db, parent.id)).toBe(4);

    // The branch's next wake-up in a branch of its own: the fifth would follow.
    const next = wake(branch, clock.now + 1000, chainFor(db, branch.id));
    clock.now += 15_000;
    await tick(s);
    const second = branchRun(next).branch;
    expect(second.id).not.toBe(branch.id);
    expect(second.title).toBe('Cart prices (branch 2)');
    expect(chainFor(db, second.id)).toBe(5);
    expect(chainFor(db, branch.id)).toBe(5);

    // The owner's word starts over the chain of the session it was said to, and no other's.
    opened(second, clock.now + 1000);
    clock.now += 15_000;
    await tick(s);
    expect(chainFor(db, second.id)).toBe(1);
    expect(chainFor(db, branch.id)).toBe(5);
    expect(chainFor(db, parent.id)).toBe(4);
    opened(parent, clock.now);
    expect(chainFor(db, parent.id)).toBe(1);
    expect(chainFor(db, branch.id)).toBe(5);
  });

  test('a chain of branches has one session’s day: its wake-ups and its spend, from any of them', async () => {
    const s = scheduler();
    const due = async (w: ScheduleRow) => {
      clock.now += 15_000;
      await tick(s);
      return branchRun(w);
    };
    const one = await due(wake(parent, clock.now + 1000));
    const two = await due(wake(one.branch, clock.now + 1000, 2));
    // Another session's wake-up, and a branch the owner made, are no part of it.
    const other = createHosted(db, { cwd: shop, title: 'Other', state: 'sleeping', origin: 'new' });
    wake(other, clock.now + HOUR);
    const { session } = await branchSession(
      { db, socket: daemon.socket, own: [SDK_FEATURE, 'start-options'] },
      { ref: two.branch.id },
    );
    expect(session.id).not.toBe(two.branch.id);

    const today = (row: { id: string }) => setSince(db, T0, { hostedId: row.id, sessionId: '' });
    const joined = { mine: 2, all: 3, shared: true };
    expect(today(parent)).toEqual(joined);
    expect(today(one.branch)).toEqual(joined);
    expect(today(two.branch)).toEqual(joined);
    expect(today(other)).toEqual({ mine: 1, all: 3, shared: false });
    expect(today(session)).toEqual({ mine: 0, all: 3, shared: false });

    // The last branch meets the limit the first session's wake-ups filled.
    setSettings(db, { wakePerSessionDay: 2 });
    const { mine, all, shared } = today(two.branch);
    const asked = { now: clock.now, at: clock.now + HOUR, pending: 0, chain: 3 };
    expect(
      newWakeRefusal(
        { ...asked, sessionToday: mine, allToday: all, shared },
        wakeLimits(getSettings(db)),
      ),
    ).toEqual({
      setting: 'wakePerSessionDay',
      why: 'this session and those joined to it by a wake-up in a branch set 2 wake-ups today, the most a session may',
    });

    // The day's spend is one sum over every run: past it, no branch is woken either.
    setSettings(db, { scheduledSpendDayUsd: 5 });
    for (const { run } of [one, two]) {
      spend.set(String(run.sessionId), (run.spendBase ?? 0) + 3);
    }
    expect(s.scheduledSpentToday()).toBeCloseTo(6);
    const next = wake(two.branch, clock.now + 1000, 3);
    clock.now += 15_000;
    await tick(s);
    expect(getSchedule(db, next.id)).toMatchObject({ state: 'held', why: 'day-spend' });
  });

  test('the session’s own run stays open: its chain does not start over because a branch was woken', async () => {
    wake(parent, T0 + 1000, 2, { as: 'same' });
    clock.now = T0 + 15_000;
    const s = scheduler();
    await tick(s);
    expect(chainFor(db, parent.id)).toBe(3);
    wake(parent, clock.now + 1000, 3);
    clock.now += 15_000;
    await tick(s);
    expect(openRuns(db)).toHaveLength(2);
    expect(runs()).toEqual([
      { outcome: 'fired', why: null, chain: 2 },
      { outcome: 'branch', why: null, chain: 3 },
    ]);
    expect(chainFor(db, parent.id)).toBe(4);
  });

  test('its spend counts from the branch’s first own reply, not the ones it copied', async () => {
    const w = wake(parent, T0 + 1000);
    clock.now = T0 + 15_000;
    const s = scheduler();
    await tick(s);
    const { run, branch } = branchRun(w);
    const copy = String(run.sessionId);
    const copied = copiedSpendUsd(fileOf(copy));
    expect(copied).toBeGreaterThan(0);
    expect(run.spendBase).toBe(copied);
    // A reply of the branch's own is no copied one.
    const lines = readFileSync(fileOf(copy), 'utf8');
    const own = JSON.stringify({ ...said.all[1], uuid: uuid('cccccccc'), sessionId: copy });
    writeFileSync(fileOf(copy), `${lines}${own}\n`);
    expect(copiedSpendUsd(fileOf(copy))).toBe(copied);

    // Its history holds the copied replies once it is read: nothing spent yet.
    spend.set(copy, copied);
    clock.now += 15_000;
    await tick(s);
    expect(inbox('wake-limit')).toEqual([]);
    expect(s.scheduledSpentToday()).toBe(0);
    spend.set(copy, copied + 6);
    clock.now += 15_000;
    await tick(s);
    expect(inbox('wake-limit').map((n) => n.title)).toEqual([
      `Wake-up limit reached: ${branch.title}`,
    ]);
    expect(s.scheduledSpentToday()).toBeCloseTo(6);
  });
});
