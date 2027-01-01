// What types the messages of teams (docs/teams.md; src/server/team-post.ts): into whom and when, the
// one gate and the caps, waking, what is told, and the money its turns cost against the team's budget
// (src/core/team-money.ts). The daemon and the clock are fakes; what may be written is
// tests/team-messages.test.ts.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { dayOf } from '../src/core/calendar.ts';
import { open } from '../src/core/db.ts';
import {
  createHosted,
  getHosted,
  type HostedRow,
  toHosted,
  updateHosted,
} from '../src/core/hosted.ts';
import { listInbox } from '../src/core/inbox.ts';
import { loadFile, writeLoad } from '../src/core/load-file.ts';
import { makeLong } from '../src/core/long/memory.ts';
import { addRun, chainFor, createTyped, endRuns } from '../src/core/schedule-store.ts';
import { hostedSessions, schedules, teamMembers, usageHistory } from '../src/core/schema.ts';
import { capRefusal, runningNow, sessionCaps, teamCap } from '../src/core/session-cap.ts';
import { recordSend, type Sender } from '../src/core/session-sends.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import {
  matchTeamSend,
  messagesOf,
  ownerTells,
  reportToLead,
  sessionTells,
} from '../src/core/team-messages.ts';
import { startedByTeam, teamCost, teamSpentToday } from '../src/core/team-money.ts';
import {
  createTeam,
  getTeam,
  joinStarter,
  memberNow,
  pauseTeam,
  sessionSays,
  setLimits,
  teamRules,
} from '../src/core/teams.ts';
import { DaemonError, DaemonUnavailable } from '../src/daemon/client.ts';
import type { SchedulerDaemon } from '../src/server/scheduler.ts';
import { TeamPost, TYPED_A_TICK } from '../src/server/team-post.ts';
import type { HostedSession, PlanHeld } from '../src/shared/types.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-team-post-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const db = open();
afterAll(() => {
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

type Status = 'busy' | 'idle' | 'waiting';
const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = new Date(2026, 2, 2, 10, 0).getTime();
const clock = { now: T0 };

class FakeDaemon implements SchedulerDaemon {
  typed: { id: string; text: string }[] = [];
  status = new Map<string, Status>();
  drafts = new Map<string, string>();
  refuses: string | Error | null = null;
  async list(): Promise<HostedSession[]> {
    return db
      .select()
      .from(hostedSessions)
      .all()
      .map((r) => this.view(r));
  }
  view(r: HostedRow): HostedSession {
    const status = r.state === 'running' ? (this.status.get(r.id) ?? 'idle') : null;
    return { ...toHosted(r), status };
  }
  async prompt(id: string, text: string): Promise<HostedSession> {
    if (this.refuses) throw this.refuses instanceof Error ? this.refuses : new Error(this.refuses);
    this.typed.push({ id, text });
    this.status.set(id, 'busy');
    updateHosted(db, id, { state: 'running', promptedAt: clock.now });
    return this.view(getHosted(db, id) as HostedRow);
  }
  async stop(): Promise<unknown> {
    return {};
  }
  async read(id: string) {
    return { draft: this.drafts.get(id) ?? null };
  }
  async send(): Promise<unknown> {
    return {};
  }
  async create(): Promise<HostedSession> {
    throw new Error('starts none');
  }
}

let daemon: FakeDaemon;
let post: TeamPost;
let kept: PlanHeld | null;
let asked: string[];
let spent: Map<string, number>;
let n = 0;
let [lead, tax, docs] = [] as unknown as [HostedRow, HostedRow, HostedRow];
let team = '';

function session(title: string, state: 'running' | 'sleeping' = 'running'): HostedRow {
  n++;
  const claudeSessionId = `c0ffee01-0000-4000-9000-${String(n).padStart(12, '0')}`;
  ensureSession(db, claudeSessionId, { cwd: '/srv/shop' });
  return createHosted(db, { cwd: '/srv/shop', title, claudeSessionId, origin: 'new', state });
}
const as = (row: HostedRow): Sender => ({
  by: 'session',
  sessionId: row.claudeSessionId,
  hostedId: row.id,
  title: row.title,
});
const to = (row: HostedRow) => ({ hostedId: row.id });
const tells = (from: HostedRow, whom: Parameters<typeof sessionTells>[2], text: string) =>
  sessionTells(db, as(from), whom, text, { day: 60 }, clock.now);
const tick = async (ms = 15_000) => {
  clock.now += ms;
  const changed = await post.tick(clock.now, true);
  await post.settle();
  return changed;
};
/** What was typed into it, by its last line. */
const got = (row: HostedRow) => daemon.typed.filter((x) => x.id === row.id).map((x) => x.text);
/** Each message's state and why, the oldest first. */
const states = () =>
  messagesOf(db, team)
    .toReversed()
    .map((m) => [m.state, m.why]);
const notices = () => listInbox(db).notifications.map((x) => x.title);
const cost = (row: HostedRow, usd: number) => spent.set(row.claudeSessionId ?? '', usd);

beforeEach(() => {
  db.sqlite.exec(
    'DELETE FROM teams; DELETE FROM team_members; DELETE FROM team_messages; DELETE FROM notifications; DELETE FROM hosted_sessions; DELETE FROM session_sends; DELETE FROM schedule_runs; DELETE FROM schedules; DELETE FROM settings;',
  );
  rmSync(loadFile(), { force: true });
  clock.now = T0;
  daemon = new FakeDaemon();
  kept = null;
  asked = [];
  spent = new Map();
  post = new TeamPost({
    db,
    daemon,
    notify: () => {},
    now: () => clock.now,
    live: () => new Map() as never,
    plan: (kind) => {
      asked.push(kind);
      return kind === 'team-owner' ? null : kept;
    },
    spend: (sid) => spent.get(sid) ?? 0,
    settleMs: 1,
  });
  [lead, tax, docs] = [session('Cart rewrite'), session('Tax rates'), session('Write the docs')];
  team = createTeam(
    db,
    { name: 'Checkout', lead: lead.id, members: [lead.id, tax.id, docs.id] },
    { by: 'owner', move: true, most: 12 },
    T0 - HOUR,
  );
});

describe('typing a message', () => {
  test('a session’s is typed by Vitrine and says whom it is from and that it is not the owner', async () => {
    tells(tax, 'lead', 'The rates are in place.');
    await tick();
    const [text] = got(lead);
    expect(text).toStartWith(
      '[Vitrine team “Checkout”: from its member “Tax rates”, another Claude session, not the owner]\n',
    );
    expect(text).toEndWith('The rates are in place.');
    expect(states()).toEqual([['typed', null]]);
    // The prompt hook knows it, once.
    expect(matchTeamSend(db, lead.id, text ?? '', clock.now)).toBe('team');
    expect(matchTeamSend(db, lead.id, text ?? '', clock.now)).toBe('claimed');
    await tick();
    expect(daemon.typed).toHaveLength(1);
  });

  test('what sessions wrote to one is one prompt; the owner’s is their own, first and plain', async () => {
    tells(tax, 'lead', 'Rates done.');
    tells(docs, 'lead', 'Docs begun.');
    ownerTells(db, team, 'lead', 'Ship it on Friday.', {}, clock.now);
    await tick();
    expect(got(lead)).toEqual(['Ship it on Friday.']);
    await tick();
    expect(got(lead)).toHaveLength(1);
    daemon.status.set(lead.id, 'idle');
    await tick();
    expect(got(lead)).toHaveLength(2);
    expect(got(lead)[1]).toContain('> Rates done.');
    expect(got(lead)[1]).toContain('> Docs begun.');
  });

  test('a task that waits for the one before holds nothing else back', async () => {
    const give = (text: string, task: boolean) =>
      ownerTells(db, team, { hostedId: tax.id }, text, { task }, clock.now);
    const idle = async () => {
      daemon.status.set(tax.id, 'idle');
      await tick();
    };
    give('Write the rates', true);
    await tick();
    give('Check the rates', true);
    give('July is out.', false);
    tells(lead, { hostedId: tax.id }, 'The page is ready.');
    await idle();
    expect(got(tax).at(-1)).toBe('July is out.');
    await idle();
    expect(got(tax).at(-1)).toContain('The page is ready.');
    await idle();
    expect(got(tax)).toHaveLength(3);
    sessionSays(db, as(tax), 'done', 'Written', clock.now);
    await idle();
    expect(got(tax).at(-1)).toBe('Check the rates');
  });

  test('one that works, waits on the owner, or has words in its box gets it later', async () => {
    tells(tax, 'lead', 'Rates done.');
    daemon.status.set(lead.id, 'busy');
    await tick();
    expect(states()).toEqual([['waits', 'working']]);
    daemon.status.set(lead.id, 'waiting');
    await tick();
    expect(states()).toEqual([['waits', 'waits-on-you']]);
    daemon.status.set(lead.id, 'idle');
    daemon.drafts.set(lead.id, 'half a senten');
    await tick();
    expect(states()).toEqual([['waits', 'draft']]);
    expect(daemon.typed).toEqual([]);
    daemon.drafts.clear();
    await tick();
    expect(got(lead)).toHaveLength(1);
  });

  test('a prompt the daemon refuses is said to be refused, never sent again', async () => {
    tells(tax, 'lead', 'Rates done.');
    daemon.refuses = 'the session is gone';
    await tick();
    expect(states()).toEqual([['refused', 'the session is gone']]);
    daemon.refuses = null;
    await tick();
    expect(daemon.typed).toEqual([]);
  });

  test('to many: at most three sessions a tick', async () => {
    const more = [session('Search index'), session('Mail')];
    team = createTeam(
      db,
      { name: 'All', lead: lead.id, members: [lead.id, tax.id, docs.id, ...more.map((m) => m.id)] },
      { by: 'owner', move: true, most: 12 },
      T0,
    );
    tells(lead, 'all', 'The API changed.');
    await tick();
    expect(daemon.typed).toHaveLength(TYPED_A_TICK);
    await tick();
    expect(daemon.typed).toHaveLength(4);
  });
});

describe('the one gate', () => {
  const plan: PlanHeld = {
    why: 'plan-share',
    about: 'five-hour',
    until: null,
    left: 8,
    ahead: null,
  };

  test('a session’s message waits for the plan’s share; the owner’s own does not', async () => {
    kept = plan;
    tells(tax, 'lead', 'Rates done.');
    ownerTells(db, team, to(docs), 'Start on the guide.', {}, clock.now);
    await tick();
    expect(got(lead)).toEqual([]);
    expect(got(docs)).toEqual(['Start on the guide.']);
    expect(asked.toSorted()).toEqual(['team', 'team-owner']);
    kept = null;
    await tick();
    expect(got(lead)).toHaveLength(1);
  });

  test('this machine under load holds every message, and is told once', async () => {
    const held = { level: 'critical', reasons: ['cpu'], load1: 40, cores: 4 };
    const at = Date.now();
    writeLoad({ ...held, since: at, heldSince: at, at } as never);
    tells(tax, 'lead', 'Rates done.');
    ownerTells(db, team, to(docs), 'Start on the guide.', {}, clock.now);
    await tick();
    await tick();
    expect(daemon.typed).toEqual([]);
    expect(states().map(([, why]) => why)).toEqual(['load', 'load']);
    expect(notices().filter((x) => x.startsWith('Held: '))).toHaveLength(1);
  });

  test('a paused team’s wait until it goes on, the owner’s too', async () => {
    tells(tax, 'lead', 'Rates done.');
    ownerTells(db, team, to(docs), 'Start on the guide.', {}, clock.now);
    pauseTeam(db, team, 'owner', null, clock.now);
    await tick();
    expect(daemon.typed).toEqual([]);
    expect(states().map(([, why]) => why)).toEqual(['team-paused', 'team-paused']);
  });
});

describe('a sleeping session', () => {
  beforeEach(() => updateHosted(db, tax.id, { state: 'sleeping' }));

  test('is not woken by a session’s message, nor by the owner’s without Wake them too', async () => {
    tells(lead, to(tax), 'Use the new rates.');
    await tick();
    expect(states()).toEqual([['waits', 'asleep']]);
    ownerTells(db, team, to(tax), 'And the old ones?', {}, clock.now);
    await tick();
    expect(daemon.typed).toEqual([]);
  });

  test('is woken when the owner says so, or by the setting', async () => {
    ownerTells(db, team, to(tax), 'Go on.', { wake: true }, clock.now);
    await tick();
    expect(got(tax)).toEqual(['Go on.']);
    updateHosted(db, tax.id, { state: 'sleeping' });
    setSettings(db, { teamWakes: true });
    tells(lead, to(tax), 'Use the new rates.');
    await tick();
    expect(got(tax)).toHaveLength(2);
  });

  test('is not woken over the number that may run', async () => {
    setSettings(db, { sessionsAtOnce: 2 });
    ownerTells(db, team, to(tax), 'Go on.', { wake: true }, clock.now);
    await tick();
    expect(states()).toEqual([['waits', 'cap']]);
  });

  test('one wakes at a time', async () => {
    updateHosted(db, docs.id, { state: 'sleeping' });
    ownerTells(db, team, 'all', 'Go on.', { wake: true }, clock.now);
    await tick();
    expect(daemon.typed.map((x) => x.id).toSorted()).toHaveLength(2);
    await tick();
    expect(daemon.typed).toHaveLength(3);
  });
});

describe('what the owner is told', () => {
  test('nothing between a lead and its members; a member to another is told as ever', async () => {
    tells(lead, to(tax), 'Use the new rates.');
    tells(tax, 'lead', 'Will do.');
    await tick();
    expect(notices()).toEqual([]);
    for (const row of [lead, tax]) daemon.status.set(row.id, 'idle');
    tells(tax, 'all', 'The rates moved.');
    await tick();
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toContain('Tax rates');
  });

  test('done reaches the lead, and the next task may follow', async () => {
    sessionTells(db, as(lead), to(tax), 'Do the rates.', { day: 60, task: true }, clock.now);
    await tick();
    expect(memberNow(db, tax.id)?.task).toBe('Do the rates.');
    sessionSays(db, as(tax), 'done', 'all twelve', clock.now);
    const me = memberNow(db, tax.id);
    if (me) reportToLead(db, me, 'all twelve', 60, clock.now);
    await tick();
    expect(got(lead)[0]).toContain('Done: all twelve (its task: Do the rates.)');
  });
});

describe('money', () => {
  const today = () => teamSpentToday(db, team, (sid) => spent.get(sid) ?? 0, clock.now);

  test('a teammate’s message counts from where the session stood, until the owner comes', async () => {
    cost(lead, 10);
    tells(tax, 'lead', 'Rates done.');
    await tick();
    cost(lead, 12.5);
    expect(today()).toBeCloseTo(2.5);
    // The owner writes to it: from here on it is theirs.
    clock.now += MIN;
    updateHosted(db, lead.id, { promptedAt: clock.now });
    await tick();
    cost(lead, 20);
    expect(today()).toBeCloseTo(2.5);
  });

  test('the owner’s message costs the budget nothing; a session a teammate started does from its start', async () => {
    ownerTells(db, team, to(docs), 'Start on the guide.', {}, clock.now);
    await tick();
    cost(docs, 3);
    expect(today()).toBe(0);
    const made = session('Tax tests');
    const joined = joinStarter(db, as(lead), made.id, 'own', 'Test the rates', teamRules({}), T0);
    expect(joined?.id).toBe(team);
    startedByTeam(db, team, made.id, clock.now);
    cost(made, 4);
    expect(today()).toBeCloseTo(4);
  });

  test('its budget pauses the team, is told once, and lets it go on the next day', async () => {
    setLimits(db, team, { budgetUsd: 2 }, clock.now);
    cost(lead, 10);
    tells(tax, 'lead', 'Rates done.');
    await tick();
    expect(getTeam(db, team).pausedAt).toBeNull();
    cost(lead, 12);
    await tick();
    await tick();
    expect(getTeam(db, team)).toMatchObject({ pausedBy: 'vitrine', pausedWhy: 'budget' });
    expect(notices()).toEqual(['Paused by its budget: the team “Checkout”']);
    // A larger budget lets it go on at once.
    setLimits(db, team, { budgetUsd: 5 }, clock.now);
    await tick();
    expect(getTeam(db, team).pausedAt).toBeNull();
    cost(lead, 16);
    await tick();
    expect(getTeam(db, team).pausedBy).toBe('vitrine');
    // Midnight: what the open turn spends from now on is the new day's.
    await tick(15 * HOUR);
    expect(getTeam(db, team).pausedAt).toBeNull();
    expect(today()).toBe(0);
    cost(lead, 17);
    expect(today()).toBeCloseTo(1);
  });

  test('the owner’s own pause stays, whatever the budget says', async () => {
    setLimits(db, team, { budgetUsd: 2 }, clock.now);
    pauseTeam(db, team, 'owner', null, clock.now);
    await tick(20 * HOUR);
    expect(getTeam(db, team).pausedBy).toBe('owner');
  });
});

describe('the team’s own number of started sessions', () => {
  test('stands in place of one session’s, over all that its sessions started', async () => {
    const started = [session('One'), session('Two')];
    const by = [lead, tax];
    started.forEach((row, i) => {
      recordSend(db, row, as(by[i] as HostedRow), { via: 'new', text: 'work' }, clock.now);
    });
    const running = runningNow(db, await daemon.list());
    const caps = sessionCaps({ startedSessionsEach: 1 });
    const starter = `session:${lead.id}` as const;
    expect(teamCap(db, running, starter)).toBeNull();
    expect(capRefusal(caps, running, starter)).toContain('1 of 1 sessions that this session');
    setLimits(db, team, { maxRunning: 3 }, clock.now);
    expect(capRefusal(caps, running, starter, teamCap(db, running, starter))).toBeNull();
    setLimits(db, team, { maxRunning: 2 }, clock.now);
    expect(capRefusal(caps, running, starter, teamCap(db, running, starter))).toContain(
      '2 of 2 sessions that the team “Checkout” started',
    );
  });
});

describe('what a team costs, on its page', () => {
  const DAY = 24 * HOUR;
  /** Opus 5.5 output at $20 a million. */
  const spent = (row: HostedRow, at: number, usd: number) =>
    db
      .insert(usageHistory)
      .values({
        sessionId: row.claudeSessionId ?? '',
        day: dayOf(at),
        model: 'claude-opus-5-5',
        replies: 1,
        output: usd * 50_000,
      })
      .run();
  const joined = (row: HostedRow, at: number, left: number | null = null) =>
    db
      .update(teamMembers)
      .set({ joinedAt: at, leftAt: left })
      .where(eq(teamMembers.hostedId, row.id))
      .run();

  test('each session from the day it joined to the day it left, and its part of the week', () => {
    db.delete(usageHistory).run();
    joined(lead, T0 - 9 * DAY);
    joined(tax, T0 - DAY);
    joined(docs, T0 - 3 * DAY, T0 - 2 * DAY);
    // Before the last seven days, but in the team; then today.
    spent(lead, T0 - 8 * DAY, 4);
    spent(lead, T0, 2);
    // Before it joined, then after.
    spent(tax, T0 - 2 * DAY, 10);
    spent(tax, T0 - DAY, 1);
    // While it was in, then after it left.
    spent(docs, T0 - 3 * DAY, 3);
    spent(docs, T0, 4);
    const cost = teamCost(db, team, T0);
    expect(cost.todayUsd).toBeCloseTo(2);
    expect(cost.sinceUsd).toBeCloseTo(10);
    expect(cost.members[tax.id]?.sinceUsd).toBeCloseTo(1);
    expect(cost.members[docs.id]).toEqual({ todayUsd: 0, sinceUsd: 3 });
    // 6 of the 20 dollars that every session here cost in the week.
    expect(cost.weekShare).toBeCloseTo(6 / 20);
    db.delete(usageHistory).run();
    expect(teamCost(db, team, T0).weekShare).toBeNull();
  });
});

describe('what a review of the deliverer found', () => {
  const today = () => teamSpentToday(db, team, (sid) => spent.get(sid) ?? 0, clock.now);

  test('one refused before a key was pressed waits and is typed once that is over', async () => {
    for (const refused of [
      new DaemonError('Claude is waiting on a question in this session', 409),
      new DaemonUnavailable('/none'),
    ]) {
      const before = got(lead).length;
      daemon.status.set(lead.id, 'idle');
      tells(tax, 'lead', `Rates done, ${before}.`);
      daemon.refuses = refused;
      await tick();
      expect(states().at(-1)?.[0]).toBe('waits');
      daemon.refuses = null;
      await tick();
      expect(got(lead).length).toBe(before + 1);
    }
  });

  test('one refused again and again is given up, and says why', async () => {
    tells(tax, 'lead', 'Rates done.');
    daemon.refuses = new DaemonError('the folder /srv/shop is gone', 409);
    for (let i = 0; i < 6; i++) await tick();
    expect(states()).toEqual([['refused', 'the folder /srv/shop is gone']]);
  });

  test('with teams switched off nothing is typed; switched on again it is', async () => {
    tells(tax, 'lead', 'Rates done.');
    setSettings(db, { teams: 'off' });
    await tick();
    expect(got(lead)).toEqual([]);
    setSettings(db, { teams: 'on' });
    await tick();
    expect(got(lead)).toHaveLength(1);
  });

  test('a long-living session the owner paused is not begun by a teammate', async () => {
    makeLong(db, { sessionId: lead.claudeSessionId, hostedId: lead.id }, 'The cart', clock.now);
    setSettings(db, { longPaused: true });
    tells(tax, 'lead', 'Rates done.');
    await tick();
    expect([got(lead), states()]).toEqual([[], [['waits', 'session-paused']]]);
    ownerTells(db, team, 'lead', 'Go on with this.', {}, clock.now);
    await tick();
    expect(got(lead)).toEqual(['Go on with this.']);
  });

  test('a message does not start the count of wake-ups over, nor count as one', async () => {
    expect(chainFor(db, lead.id)).toBe(1);
    tells(tax, 'lead', 'Rates done.');
    await tick();
    expect(chainFor(db, lead.id)).toBe(1);
    // Its third wake-up in a row, then a message: the next is still the fourth.
    const wake = createTyped(
      db,
      {
        id: 'w-third',
        kind: 'long',
        payload: {},
        hostedId: lead.id,
        sessionId: lead.claudeSessionId,
        note: '',
      },
      clock.now,
    );
    db.update(schedules).set({ kind: 'wake' }).where(eq(schedules.id, 'w-third')).run();
    endRuns(db, lead.id, clock.now, 'next wake-up', 0);
    const base = { spendBase: 0, hostedId: lead.id, sessionId: lead.claudeSessionId };
    const at = clock.now + 1;
    const scheduleId = wake?.id ?? '';
    addRun(db, { ...base, scheduleId, dueAt: at, startedAt: at, outcome: 'fired', chain: 3 });
    expect(chainFor(db, lead.id)).toBe(4);
    clock.now += MIN;
    daemon.status.set(lead.id, 'idle');
    tells(docs, 'lead', 'The guide is done.');
    await tick();
    expect(chainFor(db, lead.id)).toBe(4);
  });

  test('a session that had no conversation yet when it was started counts after midnight too', async () => {
    const made = session('Tax tests');
    const sid = made.claudeSessionId;
    updateHosted(db, made.id, { claudeSessionId: null });
    joinStarter(db, as(lead), made.id, 'own', 'Test the rates', teamRules({}), T0);
    startedByTeam(db, team, made.id, clock.now);
    updateHosted(db, made.id, { claudeSessionId: sid });
    spent.set(sid ?? '', 4);
    await tick();
    await tick(15 * HOUR);
    spent.set(sid ?? '', 6);
    expect(today()).toBeCloseTo(2);
  });

  test('a prompt another session sent is not the owner’s touch', async () => {
    cost(lead, 10);
    tells(tax, 'lead', 'Rates done.');
    await tick();
    clock.now += MIN;
    recordSend(db, lead, as(tax), { via: 'prompt', text: 'And this' }, clock.now);
    updateHosted(db, lead.id, { promptedAt: clock.now + 200 });
    await tick();
    cost(lead, 13);
    expect(today()).toBeCloseTo(3);
  });

  test('a budget used up a second time the same day is told again', async () => {
    setLimits(db, team, { budgetUsd: 2 }, clock.now);
    tells(tax, 'lead', 'Rates done.');
    await tick();
    cost(lead, 2);
    await tick();
    setLimits(db, team, { budgetUsd: 5 }, clock.now);
    await tick();
    cost(lead, 6);
    await tick();
    expect(notices()).toHaveLength(2);
  });
});
