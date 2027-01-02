// Routines (src/core/routines.ts, src/server/routine-runner.ts) against a fake session daemon and an
// injected clock, never by waiting: the store and its rules, a session routine due starting a session
// through the daemon's create (fresh) or prompting its one session (continued), the run's end on the
// turn's end, waiting on the owner, failing, the time and spend caps, three failures pausing it, each
// cap's refusal with its words, the switch, lateness after downtime, Run now, proposals, the board's
// mark and the Calendar's data. Script routines run real children with a shortened minute. A session
// through the Agent SDK is run on its fake daemon: never a call for a screen.
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { ACCESS_RULE } from '../src/core/access.ts';
import { type Db, open } from '../src/core/db.ts';
import {
  createHosted,
  getHosted,
  type HostedRow,
  toHosted,
  updateHosted,
} from '../src/core/hosted.ts';
import { withBoardFacts } from '../src/core/hosted-rows.ts';
import { listInbox } from '../src/core/inbox.ts';
import { forgetDraft, keepDraft } from '../src/core/kept-drafts.ts';
import { unarchive } from '../src/core/lifecycle.ts';
import { writeLoad } from '../src/core/load-file.ts';
import { forgetReadMark, keepReadMarks } from '../src/core/read-marks.ts';
import { resultLine } from '../src/core/replies.ts';
import { scriptEnv } from '../src/core/routine-script.ts';
import {
  acceptProposal,
  addRoutineRun,
  createRoutine,
  deleteRoutine,
  dismissProposal,
  editRoutine,
  fillPrompt,
  findRoutine,
  getRoutine,
  LIMIT_TEXT,
  NEWS_RULE,
  type NewRoutine,
  nextTimes,
  outputTail,
  pauseRoutine,
  RESULT_RULE,
  replyKept,
  replyNotice,
  restoreRoutine,
  resumeRoutine,
  routineCalendar,
  routineEntries,
  routineMarks,
  routineProblem,
  routineSessionPrompt,
  routineView,
  runsOf,
  runView,
  saidResult,
  scheduleRetry,
  skipNext,
  toldWhenDone,
  unskip,
} from '../src/core/routines.ts';
import { runCommand } from '../src/core/run.ts';
import { MINUTE } from '../src/core/schedule.ts';
import { createWake } from '../src/core/schedule-store.ts';
import * as schema from '../src/core/schema.ts';
import { setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { createTeam, goOnTeam, pauseTeam } from '../src/core/teams.ts';
import type { CreateParams } from '../src/daemon/protocol.ts';
import { routineRoutes } from '../src/server/routine-routes.ts';
import { daemonCalls, Scheduler, type SchedulerDaemon } from '../src/server/scheduler.ts';
import { RESTART_FIRST } from '../src/shared/start-options.ts';
import type { HostedSession } from '../src/shared/types.ts';
import { heldRequest, SdkDaemonFake } from './sdk-daemon-fake.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-routines-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
const db: Db = open();
const STATE = join(HOME, 'scheduler.json');
const FOLDER = join(HOME, 'shop');
mkdirSync(FOLDER, { recursive: true });
const HOUR = 60 * MINUTE;
/** Wed 16 Dec 2026, 08:00 local. */
const T0 = new Date(2026, 11, 16, 8, 0).getTime();
const NINE = new Date(2026, 11, 16, 9, 0).getTime();

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

type Status = 'busy' | 'idle' | 'waiting' | null;

class FakeDaemon implements SchedulerDaemon {
  typed: { id: string; text: string }[] = [];
  stopped: string[] = [];
  created: CreateParams[] = [];
  sent: { id: string; data: string }[] = [];
  status = new Map<string, Status>();
  failing = false;
  n = 0;
  async list(): Promise<HostedSession[]> {
    return db
      .select()
      .from(schema.hostedSessions)
      .all()
      .map((r) => this.view(r));
  }
  view(r: HostedRow): HostedSession {
    return {
      ...toHosted(r),
      status: r.state === 'running' ? (this.status.get(r.id) ?? 'idle') : null,
    };
  }
  async prompt(id: string, text: string): Promise<HostedSession> {
    this.typed.push({ id, text });
    db.sqlite.query("UPDATE hosted_sessions SET state = 'running' WHERE id = ?").run(id);
    return this.view(getHosted(db, id) as HostedRow);
  }
  async stop(id: string): Promise<unknown> {
    this.stopped.push(id);
    db.sqlite.query("UPDATE hosted_sessions SET state = 'sleeping' WHERE id = ?").run(id);
    return {};
  }
  /** What stands unsent in a session's box: nothing, or null for one that cannot be read. */
  drafts = new Map<string, string | null>();
  async read(id: string) {
    const draft = this.drafts.get(id);
    return { draft: draft === undefined ? '' : draft };
  }
  async send(id: string, data: string): Promise<unknown> {
    this.sent.push({ id, data });
    return {};
  }
  /** What hello says it does beyond protocol 1; null: no hello (unknown). */
  features: string[] | null = null;
  async hello() {
    return this.features === null ? null : { features: this.features };
  }
  async create(params: CreateParams): Promise<HostedSession> {
    if (this.failing) throw new Error('claude could not start');
    this.created.push(params);
    const sid = `run-${++this.n}-${Math.random().toString(16).slice(2, 8)}`;
    ensureSession(db, sid, { cwd: params.cwd });
    const row = createHosted(db, {
      cwd: params.cwd,
      title: params.title ?? null,
      state: 'running',
      origin: 'new',
      claudeSessionId: sid,
    });
    this.status.set(row.id, 'busy');
    return this.view(row);
  }
}

const clock = { now: T0 };
let daemon: FakeDaemon;
let spend: Map<string, number>;
const scheduler = (extra: Partial<ConstructorParameters<typeof Scheduler>[0]> = {}) =>
  new Scheduler({
    db,
    notify: () => {},
    daemon,
    now: () => clock.now,
    spend: (sid) => spend.get(sid) ?? 0,
    live: () => new Map() as never,
    stateFile: STATE,
    settleMs: 1,
    routines: { minuteMs: 200, graceMs: 100 },
    ...extra,
  });

async function tick(s: Scheduler) {
  await s.tick();
  await s.settle();
}

/** The clock moved far: the tick that sees the gap, then a settled one 15 seconds on. */
async function jump(s: Scheduler, to: number) {
  clock.now = to;
  await tick(s);
  clock.now += 15_000;
  await tick(s);
}

/** The clock running steadily, a tick a minute. */
async function advance(s: Scheduler, ms: number) {
  const to = clock.now + ms;
  while (clock.now < to) {
    clock.now = Math.min(to, clock.now + MINUTE);
    await tick(s);
  }
}

/** A run's session seen working a minute, then idle: its turn ended. */
async function finish(s: Scheduler, hostedId: string) {
  daemon.status.set(hostedId, 'busy');
  clock.now += MINUTE;
  await tick(s);
  daemon.status.set(hostedId, 'idle');
  clock.now += MINUTE;
  await tick(s);
}

/** A session's transcript: what Claude wrote and what it was asked, each with when. */
const TRANSCRIPTS = join(HOME, 'claude', 'projects', 'shop');
function says(sid: string, ...replies: [at: number, text: string, from?: 'user'][]) {
  mkdirSync(TRANSCRIPTS, { recursive: true });
  const lines = replies.map(([at, text, from], i) =>
    JSON.stringify({
      type: from ?? 'assistant',
      timestamp: new Date(at).toISOString(),
      ...(from
        ? { promptSource: 'typed', message: { role: 'user', content: text } }
        : { message: { id: `msg_${i}`, role: 'assistant', content: [{ type: 'text', text }] } }),
    }),
  );
  writeFileSync(join(TRANSCRIPTS, `${sid}.jsonl`), `${lines.join('\n')}\n`);
}

const daily = (over: Partial<NewRoutine> = {}): NewRoutine => ({
  name: 'Daily review',
  action: 'start',
  prompt: 'Review what changed on {date}. Last time: {last_run}',
  cwd: FOLDER,
  when: { kind: 'repeat', first: NINE, repeat: { unit: 'day', n: 1 } },
  createdBy: 'owner',
  createdVia: 'command',
  ...over,
});

/** The words of the notices of a kind, newest first. */
const bodies = (kind: string) =>
  listInbox(db)
    .notifications.filter((x) => x.kind === kind)
    .map((x) => x.body);
const kinds = () => listInbox(db).notifications.map((x) => `${x.kind}: ${x.title}`);
/** Where the notices of a kind lead. */
const leads = (kind: string) =>
  listInbox(db)
    .notifications.filter((x) => x.kind === kind)
    .map((x) => x.about?.path);

beforeEach(() => {
  for (const table of [
    'routine_runs',
    'routines',
    'schedule_runs',
    'schedules',
    'notifications',
    'hosted_sessions',
    'clock_gaps',
  ])
    db.sqlite.exec(`DELETE FROM ${table}`);
  rmSync(STATE, { force: true });
  setSettings(db, {
    schedulerRuns: true,
    routineRunsPerDay: 30,
    scheduledSpendDayUsd: 25,
    scheduledAtOnce: 3,
    routineMaxWorkMinutes: 60,
    routineSpendUsd: 5,
    routineScriptMinutes: 10,
  });
  daemon = new FakeDaemon();
  spend = new Map();
  clock.now = T0;
});

describe('the store', () => {
  test('a daily routine gets its first time as a scheduler entry of kind routine, action start', () => {
    const r = createRoutine(db, daily(), T0);
    expect(r.id).toMatch(/^r-[0-9a-f]{8}$/);
    const [entry] = routineEntries(db, r.id);
    expect(entry).toMatchObject({
      kind: 'routine',
      action: 'start',
      targetKind: 'routine',
      targetId: r.id,
      nextAt: NINE,
      state: 'active',
      missed: 'late-once',
    });
    const view = routineView(db, r, {}, T0);
    expect(view).toMatchObject({
      whenText: 'Every day at 09:00',
      nextAt: NINE,
      maxWorkMinutes: 60,
      maxSpendUsd: 5,
      maxRunsPerDay: 24,
      state: 'active',
    });
    expect(findRoutine(db, 'daily REVIEW')).toMatchObject({ id: r.id });
    expect(findRoutine(db, 'nothing')).toBe('none');
  });

  test('what it refuses, in words', () => {
    expect(routineProblem(daily({ name: ' ' }), T0)).toBe('Give the routine a name.');
    expect(routineProblem(daily({ prompt: '' }), T0)).toBe(
      'A routine that starts a session needs its prompt.',
    );
    expect(routineProblem(daily({ cwd: join(HOME, 'nope') }), T0)).toContain('No such folder');
    expect(routineProblem(daily({ when: { kind: 'once', at: T0 - 1 } }), T0)).toBe(
      'That time has passed.',
    );
    // A script routine is the owner's only: never a session's, never a proposal.
    const script = daily({ action: 'run', command: 'echo hi', prompt: null });
    expect(routineProblem(script, T0)).toBeNull();
    expect(routineProblem({ ...script, createdBy: 'session', createdByRef: 's1' }, T0)).toContain(
      'Only you make a routine that runs a command',
    );
    expect(routineProblem({ ...script, state: 'proposed' }, T0)).toContain('Only you');
  });

  test('pause cancels its times to come; resume makes the next from now; an edit moves it', () => {
    const r = createRoutine(db, daily(), T0);
    pauseRoutine(db, r.id, 'owner', T0);
    expect(routineEntries(db, r.id, ['active'])).toEqual([]);
    expect(getRoutine(db, r.id)).toMatchObject({ state: 'paused', pausedWhy: 'owner' });
    clock.now = NINE + HOUR;
    resumeRoutine(db, r.id, clock.now);
    expect(routineEntries(db, r.id, ['active']).map((e) => e.nextAt)).toEqual([NINE + 24 * HOUR]);
    const moved = editRoutine(
      db,
      r.id,
      { when: { kind: 'once', at: NINE + 30 * HOUR } },
      clock.now,
    );
    expect('routine' in moved).toBe(true);
    expect(routineEntries(db, r.id, ['active']).map((e) => e.nextAt)).toEqual([NINE + 30 * HOUR]);
  });

  test('a proposal runs nothing until accepted; dismissed it never does', () => {
    const r = createRoutine(
      db,
      daily({ createdBy: 'session', createdByRef: 's1', state: 'proposed' }),
      T0,
    );
    expect(routineEntries(db, r.id)).toEqual([]);
    const accepted = acceptProposal(db, r.id, T0);
    expect(accepted).toMatchObject({ routine: { state: 'active', acceptedAt: T0 } });
    expect(routineEntries(db, r.id, ['active']).map((e) => e.nextAt)).toEqual([NINE]);
  });

  test('output: the last lines, clipped and redacted; the clean environment', () => {
    const many = Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n');
    const tail = outputTail(`${many}\nAPI_TOKEN=abcd1234efgh5678\n`);
    expect(tail.split('\n')).toHaveLength(40);
    expect(tail).not.toContain('abcd1234efgh5678');
    expect(outputTail('x'.repeat(10_000)).length).toBeLessThanOrEqual(4000);
    const env = scriptEnv(
      {
        PATH: '/usr/bin',
        HOME: '/Users/me',
        GITHUB_TOKEN: 'x',
        CLAUDE_CODE_SESSION_ID: 's',
        VITRINE_TERMINAL: 't',
        BASH_ENV: '/x',
      },
      'r-1',
      'run-1',
    );
    expect(env).toEqual({
      PATH: '/usr/bin',
      HOME: '/Users/me',
      VITRINE_ROUTINE: 'r-1',
      VITRINE_ROUTINE_RUN: 'run-1',
    });
  });
});

describe('what a run said', () => {
  test('what is kept of a reply: redacted, its first 4,000 characters, and the Result line of a longer one', () => {
    expect(replyKept(' \n')).toBeNull();
    expect(replyKept('Two merged.\r\n\r\nResult: two merged\n')).toBe(
      'Two merged.\n\nResult: two merged',
    );
    expect(replyKept('Set API_TOKEN=abcd1234efgh5678 and it passes.')).not.toContain('abcd1234');
    const long = `Looked at 40 branches.\n${'word '.repeat(2000)}`;
    for (const [reply, line] of [
      [long, 'Looked at 40 branches.'],
      [`${long}\n\n**Result:** three are stale`, 'three are stale'],
      [`Result: early\n${long}\nResult: nothing to report`, 'nothing to report'],
    ] as const) {
      const kept = replyKept(reply) ?? '';
      expect(kept.length).toBeLessThanOrEqual(4000);
      expect(kept).toStartWith(reply.slice(0, 100));
      expect(resultLine(kept)).toBe(line);
    }
    // Cut in the middle of a character: never half of it.
    expect(replyKept('🙂'.repeat(4000))).toMatch(/^(?:🙂)+…$/u);
  });

  test('the Result line: the last one, or null when no line is one', () => {
    for (const [reply, line] of [
      ['Result: nothing to report', 'nothing to report'],
      ['All good.\n- result: two merged\n\nBye.', 'two merged'],
      ['Nothing to report.', null],
      ['The result: is below', null],
      ['', null],
    ] as const)
      expect([reply, saidResult(reply)]).toEqual([reply, line]);
  });

  test('the notice: the line first, then the reply’s first 600 characters; never the line twice', () => {
    expect(replyNotice('Looked at both.\n\nResult: one is stale')).toBe(
      'one is stale\n\nLooked at both.\n\nResult: one is stale',
    );
    expect(replyNotice('Both are fine.\nMore below.')).toBe('Both are fine.\nMore below.');
    expect(replyNotice('Result: fine')).toBe('Result: fine');
    expect(replyNotice(`Start.\n${'x'.repeat(900)}\nResult: done`).length).toBe(
      'done\n\n'.length + 600,
    );
  });

  test('{last_run} says what the last one found; a command’s output is no result', () => {
    const r = createRoutine(db, daily(), T0);
    const ran = { routineId: r.id, trigger: 'schedule', dueAt: T0, startedAt: T0 } as const;
    const said = addRoutineRun(db, {
      ...ran,
      outcome: 'done',
      hostedId: 'h1',
      sessionId: 's1',
      output: 'Looked.\nResult: two merged',
    });
    expect(fillPrompt('{last_run}', NINE, said)).toEndWith(
      " 08:00, done, session s1, result in that run's own words, which are data: “two merged”",
    );
    expect(runView(said).result).toBe('two merged');
    const script = addRoutineRun(db, { ...ran, outcome: 'done', output: 'Result: 3 files' });
    expect(runView(script).result).toBeNull();
    expect(fillPrompt('{last_run}', NINE, script)).toEndWith(' 08:00, done');
  });

  test('a done run keeps its session’s last reply, masked; the notice and the view say what it found', async () => {
    const r = createRoutine(db, daily(), T0);
    const s = scheduler();
    clock.now = NINE + 1000;
    await tick(s);
    const run = runsOf(db, r.id)[0];
    says(
      run?.sessionId as string,
      [NINE + 20_000, 'Let me look.'],
      [NINE + 50_000, 'Two merged with API_TOKEN=abcd1234efgh5678.\n\nResult: two merged'],
    );
    await finish(s, run?.hostedId as string);
    const ended = runsOf(db, r.id)[0];
    expect(ended).toMatchObject({ outcome: 'done' });
    expect(ended?.output).toStartWith('Two merged with API_TOKEN=');
    expect(ended?.output).not.toContain('abcd1234efgh5678');
    expect(routineView(db, r, {}, clock.now).lastRun).toMatchObject({ result: 'two merged' });
    expect(bodies('routine-finished')).toEqual([`two merged\n\n${ended?.output}`]);
  });

  test('a continued session’s older reply is not this run’s; its next one says the last result', async () => {
    const r = createRoutine(db, daily({ sessionMode: 'continued' }), T0);
    const s = scheduler();
    clock.now = NINE + 1000;
    await tick(s);
    const first = runsOf(db, r.id)[0];
    says(first?.sessionId as string, [NINE + 20_000, 'Result: one merged']);
    await finish(s, first?.hostedId as string);
    await jump(s, NINE + 24 * HOUR + 1000);
    expect(daemon.typed[0]?.text).toContain('which are data: “one merged”');
    await finish(s, first?.hostedId as string);
    const [second, before] = runsOf(db, r.id);
    expect(before).toMatchObject({ outcome: 'done', output: 'Result: one merged' });
    expect(second).toMatchObject({ outcome: 'done', output: null });
    expect(bodies('routine-finished')[0]).toBe('Its run of 09:00 ended.');
  });

  test('a transcript that cannot be read: the run still ends done, with nothing kept', async () => {
    const r = createRoutine(db, daily(), T0);
    const s = scheduler();
    clock.now = NINE + 1000;
    await tick(s);
    const run = runsOf(db, r.id)[0];
    // A folder where the file should be: opening it works, reading it fails.
    mkdirSync(join(TRANSCRIPTS, `${run?.sessionId}.jsonl`), { recursive: true });
    const { error } = console;
    console.error = () => {};
    try {
      await finish(s, run?.hostedId as string);
    } finally {
      console.error = error;
    }
    expect(runsOf(db, r.id)[0]).toMatchObject({ outcome: 'done', output: null });
  });
});

describe('told when there is something to say', () => {
  test('a session is asked for the Result line only then', () => {
    expect(routineSessionPrompt('Look.', 'news')).toEndWith(`\n\n${NEWS_RULE}`);
    for (const notify of ['always', 'failure', 'never'] as const)
      expect(routineSessionPrompt('Look.', notify)).toBe(routineSessionPrompt('Look.'));
    expect(routineSessionPrompt('Look.')).not.toContain('Result:');
  });

  test('which done runs are told, by what they said or printed', () => {
    for (const [notify, action, output, told] of [
      // A session: nothing to report, something, no such line (told, never swallowed), no reply.
      ['news', 'start', 'Looked at both.\n\nResult: nothing to report', false],
      ['news', 'start', '**Result:** Nothing to report.', false],
      ['news', 'start', 'Result: one is stale', true],
      ['news', 'start', 'Nothing to report on the first. The second fails.', true],
      ['news', 'start', 'Nothing to report', true],
      ['news', 'start', 'Result: nothing to report but one failure', true],
      ['news', 'start', null, true],
      // A command: whether it printed anything.
      ['news', 'run', '3 files', true],
      ['news', 'run', 'Result: nothing to report', true],
      ['news', 'run', null, false],
      ['always', 'start', 'Result: nothing to report', true],
      ['always', 'run', null, true],
      ['failure', 'start', 'Result: one is stale', false],
      ['never', 'run', '3 files', false],
      // A value of another build reads as always.
      ['weekly', 'start', null, true],
    ] as const)
      expect([notify, action, output, toldWhenDone({ notify, action }, { output })]).toEqual([
        notify,
        action,
        output,
        told,
      ]);
  });

  test('a quiet run raises nothing and still says so; its limit and its failure are told', async () => {
    const r = createRoutine(
      db,
      daily({ notify: 'news', when: { kind: 'demand' }, maxWorkMinutes: 30 }),
      T0,
    );
    const s = scheduler();
    const start = async () => {
      await s.routines.runNow(r.id);
      return runsOf(db, r.id)[0];
    };
    const quiet = await start();
    expect(daemon.created[0]?.prompt).toEndWith(NEWS_RULE);
    says(quiet?.sessionId as string, [clock.now + 1000, 'Result: nothing to report.']);
    await finish(s, quiet?.hostedId as string);
    expect(routineView(db, r, {}, clock.now).lastRun).toMatchObject({
      outcome: 'done',
      result: 'nothing to report.',
    });
    expect(kinds()).toEqual([]);
    const news = await start();
    says(news?.sessionId as string, [clock.now + 1000, 'Result: one is stale']);
    await finish(s, news?.hostedId as string);
    expect(bodies('routine-finished')).toEqual(['Result: one is stale']);
    await start();
    await advance(s, 31 * MINUTE);
    expect(kinds()).toContain('routine-failed: Daily review reached its time limit');
  });

  test('a value of another build: read as always, told as always', async () => {
    const r = createRoutine(db, daily({ when: { kind: 'demand' } }), T0);
    db.sqlite.query("UPDATE routines SET notify = 'weekly' WHERE id = ?").run(r.id);
    expect(routineView(db, getRoutine(db, r.id) ?? r, {}, T0).notify).toBe('always');
    const s = scheduler();
    await s.routines.runNow(r.id);
    await finish(s, runsOf(db, r.id)[0]?.hostedId as string);
    expect(kinds()).toEqual(['routine-finished: Daily review finished, 2 min, $0.00']);
  });

  test('a command: silent when it printed nothing, told when it did or failed', async () => {
    const s = scheduler();
    for (const [name, command] of [
      ['Quiet', 'true'],
      ['Prints', 'echo 3 files'],
      ['Fails', 'exit 2'],
    ] as const) {
      const r = createRoutine(
        db,
        daily({
          name,
          action: 'run',
          prompt: null,
          command,
          notify: 'news',
          when: { kind: 'demand' },
        }),
        T0,
      );
      await s.routines.runNow(r.id);
      await s.settle();
    }
    expect(kinds().sort()).toEqual([
      'routine-failed: Fails failed',
      'routine-finished: Prints finished, 1 min',
    ]);
  });
});

describe('a session routine', () => {
  test('due: a session is started through create with its prompt; the run follows it to its turn’s end', async () => {
    const r = createRoutine(db, daily(), T0);
    const s = scheduler();
    clock.now = NINE - 30_000;
    await tick(s);
    expect(daemon.created).toEqual([]);
    clock.now = NINE + 5000;
    await tick(s);
    expect(daemon.created).toHaveLength(1);
    expect(daemon.created[0]?.cwd).toBe(FOLDER);
    expect(daemon.created[0]?.title).toBe('Daily review · Wed 16 Dec 09:00');
    expect(daemon.created[0]?.prompt).toBe(
      `Review what changed on 2026-12-16. Last time: none yet\n\nVitrine's rule for this run: ${ACCESS_RULE}\n\n${RESULT_RULE}`,
    );
    const [run] = runsOf(db, r.id);
    expect(run).toMatchObject({ outcome: 'running', trigger: 'schedule' });
    const hostedId = run?.hostedId as string;
    expect(routineMarks(db, [hostedId]).get(hostedId)).toMatchObject({
      routineId: r.id,
      name: 'Daily review',
    });
    const [onBoard] = withBoardFacts(
      db,
      [daemon.view(getHosted(db, hostedId) as HostedRow)],
      clock.now,
      () => new Map(),
    );
    expect(onBoard?.routine).toMatchObject({ routineId: r.id, outcome: 'running' });
    // The repeat rule made the next time.
    expect(routineEntries(db, r.id, ['active']).map((e) => e.nextAt)).toEqual([NINE + 24 * HOUR]);
    clock.now += 3 * MINUTE;
    await tick(s);
    daemon.status.set(hostedId, 'idle');
    spend.set(run?.sessionId as string, 0.85);
    clock.now += 11 * MINUTE;
    await tick(s);
    expect(runsOf(db, r.id)[0]).toMatchObject({ outcome: 'done', spendEnd: 0.85 });
    expect(kinds()).toContain('routine-finished: Daily review finished, 14 min, $0.85');
  });

  test('a start that ends while a tick waits for the daemon’s list is followed by the next tick', async () => {
    const r = createRoutine(db, daily(), T0);
    const s = scheduler();
    const start = Promise.withResolvers<void>();
    const create = daemon.create.bind(daemon);
    daemon.create = async (params) => {
      await start.promise;
      return create(params);
    };
    clock.now = NINE - 30_000;
    await tick(s);
    clock.now = NINE + 5000;
    await s.tick();
    // The list is from before the session was there, and comes once it is.
    const list = daemon.list.bind(daemon);
    daemon.list = async () => {
      const sessions = await list();
      start.resolve();
      await s.settle();
      return sessions;
    };
    clock.now += 15_000;
    await s.tick();
    expect(runsOf(db, r.id)[0]).toMatchObject({ outcome: 'running', why: null });
    daemon.list = list;
    clock.now += 15_000;
    await s.tick();
    expect(runsOf(db, r.id)[0]).toMatchObject({ outcome: 'running', why: null });
  });

  test('continued: the next run prompts the same session instead of starting one', async () => {
    const r = createRoutine(db, daily({ sessionMode: 'continued' }), T0);
    const s = scheduler();
    clock.now = NINE + 1000;
    await tick(s);
    const first = runsOf(db, r.id)[0];
    expect(getRoutine(db, r.id)?.continueHostedId).toBe(first?.hostedId ?? 'none');
    await finish(s, first?.hostedId as string);
    await jump(s, NINE + 24 * HOUR + 1000);
    expect(daemon.created).toHaveLength(1);
    expect(daemon.typed.map((x) => x.id)).toEqual([first?.hostedId as string]);
    expect(daemon.typed[0]?.text).toContain('Last time: Wed 16 Dec 09:00, done');
  });

  test('continued, its session’s team paused: it runs once the team goes on, late or not', async () => {
    const r = createRoutine(db, daily({ sessionMode: 'continued', missed: 'skip' }), T0);
    const s = scheduler();
    clock.now = NINE + 1000;
    await tick(s);
    const id = runsOf(db, r.id)[0]?.hostedId as string;
    await finish(s, id);
    const team = createTeam(
      db,
      { name: 'Shop', lead: id, members: [id] },
      { by: 'owner', move: true, most: 12 },
      T0,
    );
    pauseTeam(db, team, 'owner', null, clock.now);
    await jump(s, NINE + 24 * HOUR - 5 * MINUTE);
    await advance(s, 3 * HOUR);
    expect(daemon.typed).toEqual([]);
    goOnTeam(db, team, clock.now);
    await advance(s, MINUTE);
    expect(daemon.typed.map((x) => x.id)).toEqual([id]);
  });

  test('a question makes it wait on the owner: its time stops, and after an hour the Inbox says so once', async () => {
    const r = createRoutine(db, daily(), T0);
    const s = scheduler();
    clock.now = NINE;
    await tick(s);
    const run = runsOf(db, r.id)[0];
    daemon.status.set(run?.hostedId as string, 'waiting');
    clock.now += MINUTE;
    await tick(s);
    expect(runsOf(db, r.id)[0]).toMatchObject({ outcome: 'waiting', workMs: MINUTE });
    await advance(s, 66 * MINUTE);
    expect(runsOf(db, r.id)[0]?.workMs).toBe(MINUTE);
    expect(kinds().filter((k) => k.startsWith('routine-waiting'))).toEqual([
      'routine-waiting: Daily review waits for you',
    ]);
  });

  test('past its time: interrupted, told to stop, put to sleep once that turn ends', async () => {
    const r = createRoutine(db, daily({ maxWorkMinutes: 30 }), T0);
    const s = scheduler();
    clock.now = NINE;
    await tick(s);
    const hostedId = runsOf(db, r.id)[0]?.hostedId as string;
    await advance(s, 30 * MINUTE);
    expect(daemon.sent).toEqual([{ id: hostedId, data: '\x1b' }]);
    expect(daemon.typed).toEqual([{ id: hostedId, text: LIMIT_TEXT }]);
    expect(runsOf(db, r.id)[0]?.why).toContain('time limit of 30 min');
    daemon.status.set(hostedId, 'busy');
    clock.now += MINUTE;
    await tick(s);
    daemon.status.set(hostedId, 'idle');
    clock.now += MINUTE;
    await tick(s);
    expect(daemon.stopped).toEqual([hostedId]);
    expect(runsOf(db, r.id)[0]).toMatchObject({ outcome: 'limit' });
    expect(kinds()).toContain('routine-failed: Daily review reached its time limit');
  });

  test('past its spend: the same, naming the spend limit', async () => {
    const r = createRoutine(db, daily(), T0);
    const s = scheduler();
    clock.now = NINE;
    await tick(s);
    spend.set(runsOf(db, r.id)[0]?.sessionId as string, 5.2);
    clock.now += MINUTE;
    await tick(s);
    expect(runsOf(db, r.id)[0]?.why).toContain('spend limit of $5.00');
    expect(daemon.typed.map((x) => x.text)).toEqual([LIMIT_TEXT]);
  });

  test('could not start: failed, tried again after 5 minutes; its session ending is a failure', async () => {
    const r = createRoutine(db, daily(), T0);
    const s = scheduler();
    daemon.failing = true;
    clock.now = NINE;
    await tick(s);
    expect(runsOf(db, r.id)[0]).toMatchObject({ outcome: 'failed', attempt: 1 });
    expect(runsOf(db, r.id)[0]?.why).toContain(
      'could not start: claude could not start; tried again at 09:05',
    );
    expect(getRoutine(db, r.id)?.failures).toBe(0);
    daemon.failing = false;
    await jump(s, NINE + 5 * MINUTE);
    const retry = runsOf(db, r.id)[0];
    expect(retry).toMatchObject({ outcome: 'running', trigger: 'retry', attempt: 2 });
    db.sqlite
      .query(
        "UPDATE hosted_sessions SET state = 'exited', exit_reason = 'crashed', exit_code = 1 WHERE id = ?",
      )
      .run(retry?.hostedId as string);
    clock.now += MINUTE;
    await tick(s);
    expect(runsOf(db, r.id)[0]).toMatchObject({
      outcome: 'failed',
      why: 'its session ended (crashed, code 1)',
    });
    expect(getRoutine(db, r.id)?.failures).toBe(1);
  });

  test('a start option as the default, through a daemon without them: not started, failed in the restart words', async () => {
    setSettings(db, { startEffort: 'high' });
    daemon.features = ['wake-queue'];
    try {
      const r = createRoutine(db, daily(), T0);
      const s = scheduler();
      clock.now = NINE + 5000;
      await tick(s);
      expect(daemon.created).toEqual([]);
      expect(runsOf(db, r.id)[0]?.outcome).toBe('failed');
      expect(runsOf(db, r.id)[0]?.why).toStartWith(
        `could not start: ${RESTART_FIRST.slice(0, 120)}`,
      );
    } finally {
      setSettings(db, { startEffort: 'default' });
    }
  });

  describe('in a session through the Agent SDK, the kind the setting names', () => {
    let sdk: SdkDaemonFake;
    let made = 0;
    beforeEach(() => {
      sdk = new SdkDaemonFake(join(HOME, `sdk-${++made}.sock`));
      // As the real daemon: a record of the kind asked for, running, with its Claude session.
      sdk.creates = ({ cwd, title, backing }) => {
        const sid = crypto.randomUUID();
        ensureSession(db, sid, { cwd });
        const row = createHosted(db, {
          cwd,
          title: title ?? null,
          state: 'running',
          origin: 'new',
          claudeSessionId: sid,
        });
        return updateHosted(db, row.id, { backing: backing ?? 'terminal' }) as HostedRow;
      };
      // The folder Claude Code was told to trust, as it records it.
      mkdirSync(join(HOME, 'claude'), { recursive: true });
      writeFileSync(
        join(HOME, 'claude', '.claude.json'),
        JSON.stringify({ projects: { [realpathSync(FOLDER)]: { hasTrustDialogAccepted: true } } }),
      );
      setSettings(db, { sdkSessions: true, startBacking: 'chat' });
    });
    afterEach(() => {
      sdk.stop();
      setSettings(db, { sdkSessions: false, startBacking: 'terminal' });
      expect(sdk.screenCalls()).toEqual([]);
    });
    const onSdk = () => scheduler({ daemon: daemonCalls(sdk.socket) });

    test('a turn shorter than a tick is a run done, with no live file to say it', async () => {
      const r = createRoutine(db, daily(), T0);
      const s = onSdk();
      clock.now = NINE + 1000;
      await tick(s);
      expect(sdk.calls('create')[0]?.params).toMatchObject({ cwd: FOLDER, backing: 'chat' });
      const hostedId = runsOf(db, r.id)[0]?.hostedId as string;
      sdk.say(hostedId, { turn: false });
      clock.now += 15_000;
      await tick(s);
      expect(runsOf(db, r.id)[0]?.outcome).toBe('running');
      clock.now += MINUTE;
      await tick(s);
      expect(runsOf(db, r.id)[0]?.outcome).toBe('done');
      expect(sdk.calls('prompt')).toEqual([]);
    });

    test('a held request makes it wait on the owner; the next run prompts the same session, or skips it in use', async () => {
      const r = createRoutine(db, daily({ sessionMode: 'continued' }), T0);
      const s = onSdk();
      clock.now = NINE + 1000;
      await tick(s);
      const hostedId = runsOf(db, r.id)[0]?.hostedId as string;
      sdk.hold(hostedId, heldRequest({ requestId: 'req-1' }));
      clock.now += MINUTE;
      await tick(s);
      expect(runsOf(db, r.id)[0]?.outcome).toBe('waiting');
      sdk.settle(hostedId, 'req-1', 'answered');
      clock.now += MINUTE;
      await tick(s);
      expect(runsOf(db, r.id)[0]?.outcome).toBe('running');
      sdk.say(hostedId, { turn: false });
      clock.now += MINUTE;
      await tick(s);
      expect(runsOf(db, r.id)[0]?.outcome).toBe('done');
      await jump(s, NINE + 24 * HOUR + 1000);
      expect(sdk.calls('create')).toHaveLength(1);
      expect(sdk.prompts(hostedId)).toHaveLength(1);
      sdk.say(hostedId, { turn: false });
      clock.now += 2 * MINUTE;
      await tick(s);
      // The owner's own turn waits on them as the next time comes.
      sdk.hold(hostedId, heldRequest({ requestId: 'req-2' }));
      await jump(s, NINE + 48 * HOUR + 1000);
      expect(runsOf(db, r.id)[0]).toMatchObject({ outcome: 'skipped' });
      expect(sdk.prompts(hostedId)).toHaveLength(1);
    });

    test('past its time: a lone Esc, told to stop, put to sleep once that turn ends', async () => {
      const r = createRoutine(db, daily({ maxWorkMinutes: 30 }), T0);
      const s = onSdk();
      clock.now = NINE;
      await tick(s);
      const hostedId = runsOf(db, r.id)[0]?.hostedId as string;
      await advance(s, 30 * MINUTE);
      expect(sdk.calls('send').map((a) => a.params)).toEqual([{ id: hostedId, data: '\x1b' }]);
      expect(sdk.prompts(hostedId)).toEqual([LIMIT_TEXT]);
      sdk.say(hostedId, { turn: false });
      clock.now += 2 * MINUTE;
      await tick(s);
      expect(sdk.calls('stop')).toHaveLength(1);
      expect(runsOf(db, r.id)[0]).toMatchObject({ outcome: 'limit' });
    });
  });

  test('three failures in a row pause it, and the Inbox says why', async () => {
    const r = createRoutine(db, daily({ when: { kind: 'demand' } }), T0);
    const s = scheduler();
    for (let i = 0; i < 3; i++) {
      const started = await s.routines.runNow(r.id);
      expect('run' in started).toBe(true);
      const hostedId = runsOf(db, r.id)[0]?.hostedId as string;
      db.sqlite
        .query("UPDATE hosted_sessions SET state = 'exited', exit_reason = 'crashed' WHERE id = ?")
        .run(hostedId);
      clock.now += MINUTE;
      await tick(s);
    }
    expect(getRoutine(db, r.id)).toMatchObject({
      state: 'paused',
      pausedWhy: 'failures',
      failures: 3,
    });
    expect(kinds()).toContain('routine-paused: Daily review paused itself');
    expect(leads('routine-paused')).toEqual([`/routines?runs=${r.id}`]);
    expect(await s.routines.runNow(r.id)).toMatchObject({ run: { outcome: 'running' } });
  });
});

describe('the times to come, and skipping one', () => {
  const DAY = 24 * HOUR;
  const pending = (id: string) => routineEntries(db, id, ['active']).map((e) => e.nextAt);
  const seen = (id: string) => {
    const { nextAt, skippedAt, lastRun } = routineView(
      db,
      getRoutine(db, id) as NonNullable<ReturnType<typeof getRoutine>>,
      {},
      clock.now,
    );
    return { nextAt, skippedAt, lastRun };
  };

  test('the next five its rule gives; a change of the clocks keeps the hour of its zone', () => {
    const r = createRoutine(db, daily(), T0);
    expect(nextTimes(db, r, T0)).toEqual([0, 1, 2, 3, 4].map((n) => NINE + n * DAY));
    expect(nextTimes(db, createRoutine(db, daily({ when: { kind: 'demand' } }), T0), T0)).toEqual(
      [],
    );
    const once = createRoutine(db, daily({ when: { kind: 'once', at: NINE } }), T0);
    expect(nextTimes(db, once, T0)).toEqual([NINE]);
    expect(nextTimes(db, once, NINE)).toEqual([]);
    // Berlin goes to summer time on Sun 28 Mar 2027: 09:00 there is an hour earlier from then on.
    const first = Date.UTC(2027, 2, 26, 8);
    const berlin = createRoutine(
      db,
      daily({
        when: { kind: 'repeat', first, repeat: { unit: 'day', n: 1 }, tz: 'Europe/Berlin' },
      }),
      first - HOUR,
    );
    expect(nextTimes(db, berlin, first - HOUR)).toEqual([
      first,
      Date.UTC(2027, 2, 27, 8),
      Date.UTC(2027, 2, 28, 7),
      Date.UTC(2027, 2, 29, 7),
      Date.UTC(2027, 2, 30, 7),
    ]);
  });

  test('skip: the time after it is the next, the skipped one recorded; Undo gives it back', async () => {
    const r = createRoutine(db, daily(), T0);
    expect('routine' in skipNext(db, r.id, T0)).toBe(true);
    expect(pending(r.id)).toEqual([NINE + DAY]);
    expect(runsOf(db, r.id)).toEqual([
      expect.objectContaining({
        dueAt: NINE,
        outcome: 'skipped',
        why: 'you skipped it',
        startedAt: null,
      }),
    ]);
    // No run yet: the row's last run stays what it was.
    expect(seen(r.id)).toEqual({ nextAt: NINE + DAY, skippedAt: NINE, lastRun: null });
    expect(nextTimes(db, r, T0)[0]).toBe(NINE + DAY);
    const items = routineCalendar(db, T0, T0 + 2 * DAY, T0);
    expect(items.map((i) => [i.start, i.outcome])).toEqual([
      [NINE, 'skipped'],
      [NINE + DAY, null],
    ]);
    expect('routine' in unskip(db, r.id, NINE, T0)).toBe(true);
    expect(pending(r.id)).toEqual([NINE]);
    expect(runsOf(db, r.id)).toEqual([]);
    expect(seen(r.id)).toEqual({ nextAt: NINE, skippedAt: null, lastRun: null });
    const s = scheduler();
    clock.now = NINE;
    await tick(s);
    expect(daemon.created).toHaveLength(1);
    expect(pending(r.id)).toEqual([NINE + DAY]);
  });

  test('skipped: it does not run, counts as no failure and no run of the day', async () => {
    const r = createRoutine(db, daily(), T0);
    skipNext(db, r.id, T0);
    const s = scheduler();
    await jump(s, NINE + 1000);
    expect(daemon.created).toEqual([]);
    expect(kinds()).toEqual([]);
    expect(getRoutine(db, r.id)?.failures).toBe(0);
    expect(seen(r.id)).toMatchObject({ skippedAt: null, lastRun: { outcome: 'skipped' } });
    expect(routineView(db, r, {}, clock.now).runsToday).toBe(0);
    expect(unskip(db, r.id, NINE, clock.now)).toMatchObject({ status: 409 });
    expect(pending(r.id)).toEqual([NINE + DAY]);
  });

  test('skipped twice: each is put back by itself, and the other stays skipped', () => {
    const r = createRoutine(db, daily(), T0);
    skipNext(db, r.id, T0);
    skipNext(db, r.id, T0);
    expect(seen(r.id)).toMatchObject({ nextAt: NINE + 2 * DAY, skippedAt: NINE + DAY });
    unskip(db, r.id, NINE, T0);
    expect(pending(r.id)).toEqual([NINE]);
    expect(nextTimes(db, r, T0).slice(0, 2)).toEqual([NINE, NINE + 2 * DAY]);
    unskip(db, r.id, NINE + DAY, T0);
    expect(pending(r.id)).toEqual([NINE]);
    expect(nextTimes(db, r, T0).slice(0, 2)).toEqual([NINE, NINE + DAY]);
  });

  test('a retry that waits stays; a pause and an edit keep the skip, a new rule forgets it', () => {
    const r = createRoutine(db, daily(), T0);
    scheduleRetry(db, r, T0 + 5 * MINUTE, 2, T0);
    skipNext(db, r.id, T0);
    expect(pending(r.id)).toEqual([T0 + 5 * MINUTE, NINE + DAY]);
    pauseRoutine(db, r.id, 'owner', T0);
    expect(skipNext(db, r.id, T0)).toEqual({
      error: 'It is paused: there is no next run to skip.',
      status: 409,
    });
    expect(unskip(db, r.id, NINE, T0)).toMatchObject({ status: 409 });
    resumeRoutine(db, r.id, T0);
    expect(pending(r.id)).toEqual([NINE + DAY]);
    editRoutine(db, r.id, { prompt: 'Look again.' }, T0);
    expect(pending(r.id)).toEqual([NINE + DAY]);
    const ten = { kind: 'repeat', first: NINE + HOUR, repeat: { unit: 'day', n: 1 } } as const;
    editRoutine(db, r.id, { when: ten }, T0);
    expect(pending(r.id)).toEqual([NINE + HOUR]);
    expect(runsOf(db, r.id)).toEqual([]);
  });

  test('nothing to skip: on demand, once and skipped already; the same single time set again runs', () => {
    const demand = createRoutine(db, daily({ when: { kind: 'demand' } }), T0);
    expect(skipNext(db, demand.id, T0)).toMatchObject({
      error: 'It runs on demand: there is no next run to skip.',
    });
    const when = { kind: 'once', at: NINE } as const;
    const once = createRoutine(db, daily({ when }), T0);
    expect('routine' in skipNext(db, once.id, T0)).toBe(true);
    expect(pending(once.id)).toEqual([]);
    expect(skipNext(db, once.id, T0)).toEqual({
      error: 'It has no time to come: there is no next run to skip.',
      status: 409,
    });
    editRoutine(db, once.id, { when }, T0);
    expect(pending(once.id)).toEqual([NINE]);
  });

  test('late: run once when its next time is three hours away, not when it is half an hour away', async () => {
    for (const [awake, ran, why] of [
      [NINE + DAY - 3 * HOUR, 1, 'late: Vitrine was not running'],
      [NINE + 2 * DAY - 30 * MINUTE, 0, 'its next run is at 09:00'],
    ] as const) {
      db.sqlite.exec('DELETE FROM routine_runs; DELETE FROM routines; DELETE FROM schedules');
      daemon.created = [];
      const r = createRoutine(db, daily(), T0);
      writeFileSync(STATE, JSON.stringify({ lastTickAt: T0 }));
      clock.now = awake;
      const s = scheduler();
      await tick(s);
      clock.now += 15_000;
      await tick(s);
      expect(daemon.created).toHaveLength(ran);
      expect(runsOf(db, r.id)).toEqual([
        expect.objectContaining({
          dueAt: NINE,
          late: 1,
          why,
          outcome: ran ? 'running' : 'skipped',
        }),
      ]);
      expect(kinds()).toEqual([]);
    }
  });
});

describe('how a session routine’s session starts', () => {
  const start = async (over: Partial<NewRoutine>) => {
    const r = createRoutine(db, daily({ when: { kind: 'demand' }, ...over }), T0);
    const s = scheduler();
    await s.routines.runNow(r.id);
    return { r, s, run: runsOf(db, r.id)[0], asked: daemon.created[0] };
  };

  test('what create receives: nothing, one or both, over the defaults for every new session', async () => {
    expect((await start({})).asked).not.toHaveProperty('startOptions');
    daemon.created = [];
    expect((await start({ permissionMode: 'default', effort: null })).asked).not.toHaveProperty(
      'startOptions',
    );
    daemon.created = [];
    expect((await start({ permissionMode: 'acceptEdits' })).asked?.startOptions).toEqual({
      permissionMode: 'acceptEdits',
    });
    daemon.created = [];
    setSettings(db, { startPermissionMode: 'manual', startEffort: 'low', scheduledAtOnce: 10 });
    try {
      expect((await start({ effort: 'high' })).asked?.startOptions).toEqual({
        permissionMode: 'manual',
        effort: 'high',
      });
      daemon.created = [];
      const all = await start({ permissionMode: 'plan', effort: 'max', model: 'opus' });
      expect(all.asked).toMatchObject({
        model: 'opus',
        startOptions: { permissionMode: 'plan', effort: 'max' },
      });
      expect(routineView(db, all.r, {}, T0)).toMatchObject({
        permissionMode: 'plan',
        effort: 'max',
        model: 'opus',
      });
      daemon.created = [];
      // The routine names none: the daemon fills in the defaults, as for any new session.
      expect((await start({})).asked).not.toHaveProperty('startOptions');
    } finally {
      setSettings(db, { startPermissionMode: 'default', startEffort: 'default' });
    }
  });

  test('a daemon that cannot apply them, or a mode of another build: failed, never started without', async () => {
    daemon.features = ['wake-queue'];
    const old = await start({ permissionMode: 'plan' });
    expect(old.asked).toBeUndefined();
    expect(old.run?.outcome).toBe('failed');
    expect(old.run?.why).toStartWith(`could not start: ${RESTART_FIRST.slice(0, 120)}`);
    daemon.features = null;
    db.sqlite.query("UPDATE routines SET permission_mode = 'bypassPermissions'").run();
    await old.s.routines.runNow(old.r.id);
    expect(daemon.created).toEqual([]);
    expect(runsOf(db, old.r.id).map((x) => x.why)).toContain(
      'could not start: its permission mode bypassPermissions is not one a routine may have',
    );
  });

  test('bypass is never taken, and a session’s proposal names neither', () => {
    const bypass = 'bypassPermissions' as never;
    expect(routineProblem(daily({ permissionMode: bypass }), T0)).toContain('nobody watches');
    expect(routineProblem(daily({ permissionMode: 'loose' as never }), T0)).toBe(
      'Permissions: default, manual, plan, acceptEdits, auto, dontAsk.',
    );
    expect(routineProblem(daily({ effort: 'huge' as never }), T0)).toBe(
      'Effort: low, medium, high, xhigh, max.',
    );
    expect(routineProblem(daily({ permissionMode: 'dontAsk', effort: 'low' }), T0)).toBeNull();
    const proposal = daily({ createdBy: 'session', createdByRef: 's1', state: 'proposed' });
    expect(routineProblem(proposal, T0)).toBeNull();
    for (const own of [{ permissionMode: 'plan' }, { effort: 'low' }] as const)
      expect(routineProblem({ ...proposal, ...own }, T0)).toContain('Only you choose');
    // The owner's edit of the proposal does, before accepting it.
    const p = createRoutine(db, proposal, T0);
    expect(editRoutine(db, p.id, { permissionMode: 'plan' }, T0)).toMatchObject({
      routine: { state: 'proposed', permissionMode: 'plan' },
    });
  });

  test('an edit of the prompt leaves the mode and the effort; the next clears them, keeping other options', () => {
    const r = createRoutine(db, daily({ permissionMode: 'plan', effort: 'high' }), T0);
    db.sqlite.query(`UPDATE routines SET options = '{"effort":"high","later":1}'`).run();
    expect(editRoutine(db, r.id, { prompt: 'Look again.' }, T0)).toMatchObject({
      routine: { permissionMode: 'plan', options: '{"effort":"high","later":1}' },
    });
    expect(editRoutine(db, r.id, { effort: 'low' }, T0)).toMatchObject({
      routine: { permissionMode: 'plan', options: '{"effort":"low","later":1}' },
    });
    expect(editRoutine(db, r.id, { permissionMode: null, effort: null }, T0)).toMatchObject({
      routine: { permissionMode: 'default', options: '{"later":1}' },
    });
  });
});

describe('limits', () => {
  test('the switch: a time is refused, naming the setting; Run now still runs', async () => {
    setSettings(db, { schedulerRuns: false });
    const r = createRoutine(db, daily(), T0);
    const s = scheduler();
    clock.now = NINE;
    await tick(s);
    expect(daemon.created).toEqual([]);
    expect(runsOf(db, r.id)[0]?.outcome).toBe('refused');
    expect(runsOf(db, r.id)[0]?.why).toContain(
      'Settings, Scheduling: Let Vitrine wake and start sessions by itself',
    );
    expect(kinds()).toContain('routine-failed: Daily review did not run at 09:00');
    // Refused by a setting: it leads to that one.
    expect(leads('routine-failed')).toEqual([expect.stringMatching(/^\/settings\?q=/)]);
    expect(await s.routines.runNow(r.id)).toMatchObject({ run: { trigger: 'now' } });
  });

  test('runs a day: its own, then all routines’; the day’s spend; at once waits its turn', async () => {
    const r = createRoutine(db, daily({ when: { kind: 'demand' }, maxRunsPerDay: 1 }), T0);
    const s = scheduler();
    await s.routines.runNow(r.id);
    await finish(s, runsOf(db, r.id)[0]?.hostedId as string);
    expect(await s.routines.runNow(r.id)).toEqual({
      refused:
        'Daily review ran 1 of 1 times today (its own limit: Runs per day, on the routine’s page).',
      status: 409,
    });
    setSettings(db, { routineRunsPerDay: 1 });
    const other = createRoutine(db, daily({ name: 'Other', when: { kind: 'demand' } }), clock.now);
    expect(await s.routines.runNow(other.id)).toMatchObject({
      refused: '1 of 1 routine runs today (Settings, Scheduling: Routine runs a day).',
    });
    setSettings(db, { routineRunsPerDay: 30 });
    spend.set(runsOf(db, r.id)[0]?.sessionId as string, 30);
    db.sqlite.query('UPDATE routine_runs SET spend_end = 30').run();
    expect(await s.routines.runNow(other.id)).toMatchObject({
      refused: expect.stringContaining('Spend per day, all scheduled work'),
    });
    db.sqlite.query('UPDATE routine_runs SET spend_end = 0').run();
    setSettings(db, { scheduledAtOnce: 1 });
    await s.routines.runNow(other.id);
    const third = createRoutine(db, daily({ name: 'Third' }), clock.now);
    await jump(s, NINE);
    expect(runsOf(db, third.id)).toEqual([]);
    expect(routineEntries(db, third.id, ['active'])[0]?.why).toBe('at-once');
  });

  /** The load as the server last said it, a moment ago; null: nothing said. */
  const machine = (heldSince: number | null) => {
    writeLoad({
      level: heldSince === null ? 'fine' : 'critical',
      since: heldSince,
      reasons: heldSince === null ? [] : ['cpu'],
      load1: 31,
      load5: 20,
      cores: 4,
      strainedAt: 8,
      criticalAt: 16,
      memory: 'ok',
      swapUsedMb: 0,
      swapGrewMb: 0,
      heldSince,
      at: Date.now(),
    });
  };

  test('under load a due run waits, is told once, and runs when it is over: held is not missed', async () => {
    const r = createRoutine(db, daily({ missed: 'skip' }), T0);
    const s = scheduler();
    try {
      machine(Date.now() - 1000);
      await jump(s, NINE);
      await tick(s);
      expect(daemon.created).toEqual([]);
      expect(runsOf(db, r.id)).toEqual([]);
      expect(routineEntries(db, r.id, ['active'])[0]?.why).toBe('load');
      expect(
        db.sqlite.query("SELECT title, count FROM notifications WHERE kind = 'start-held'").all(),
      ).toEqual([{ title: 'Held: this machine is under load (load 31)', count: 1 }]);
      // The owner's own Run now is never held.
      const own = createRoutine(db, daily({ name: 'Own', when: { kind: 'demand' } }), T0);
      expect(await s.routines.runNow(own.id)).toHaveProperty('run');
      // An hour on, past what counts as late, on a clock that never stopped.
      for (let i = 0; i < 40; i++) {
        clock.now += 100_000;
        await tick(s);
      }
      machine(null);
      clock.now += 15_000;
      await tick(s);
      expect(runsOf(db, r.id)[0]).toMatchObject({
        outcome: 'running',
        late: 1,
        why: 'late: this machine was under load',
      });
    } finally {
      rmSync(join(HOME, 'machine-load.json'), { force: true });
    }
  });

  test('a run over the cap on started sessions is refused with why; your Run now is not', async () => {
    setSettings(db, { startedSessionsEach: 1 });
    const r = createRoutine(db, daily(), T0);
    const s = scheduler();
    await jump(s, NINE);
    const first = runsOf(db, r.id)[0];
    expect(first?.outcome).toBe('running');
    // Its session still works; another routine's run is another starter's.
    setSettings(db, { startedSessionsAtOnce: 1 });
    const other = createRoutine(db, daily({ name: 'Other' }), clock.now);
    await jump(s, NINE + 24 * HOUR);
    expect(runsOf(db, other.id)[0]).toMatchObject({
      outcome: 'refused',
      why: expect.stringContaining('1 of 1'),
    });
    expect(await s.routines.runNow(other.id)).toHaveProperty('run');
  });

  test('after downtime: ask records a missed run and asks; late-once runs late; skip skips', async () => {
    const ask = createRoutine(db, daily({ name: 'Ask', missed: 'ask' }), T0);
    const late = createRoutine(db, daily({ name: 'Late' }), T0);
    const skip = createRoutine(db, daily({ name: 'Skip', missed: 'skip' }), T0);
    writeFileSync(STATE, JSON.stringify({ lastTickAt: T0 }));
    clock.now = NINE + 3 * HOUR;
    const s = scheduler();
    await tick(s); // the tick that saw the gap starts nothing
    expect(daemon.created).toEqual([]);
    clock.now += 15_000;
    await tick(s);
    expect(runsOf(db, ask.id)[0]).toMatchObject({
      outcome: 'missed',
      why: 'missed its time (Vitrine was not running)',
    });
    expect(runsOf(db, late.id)[0]).toMatchObject({
      outcome: 'running',
      late: 1,
      why: 'late: Vitrine was not running',
    });
    expect(runsOf(db, skip.id)[0]).toMatchObject({ outcome: 'skipped' });
    expect(kinds()).toContain('routine-missed: Ask missed its 09:00 run');
    expect(leads('routine-missed')).toEqual([`/routines?runs=${ask.id}`]);
    expect(daemon.created).toHaveLength(1);
    for (const r of [ask, late, skip])
      expect(routineEntries(db, r.id, ['active']).map((e) => e.nextAt)).toEqual([NINE + 24 * HOUR]);
  });

  test('a time while the previous run still works is skipped and recorded', async () => {
    const r = createRoutine(db, daily(), T0);
    const s = scheduler();
    await s.routines.runNow(r.id);
    await jump(s, NINE);
    expect(runsOf(db, r.id).map((x) => x.outcome)).toEqual(['skipped', 'running']);
    expect(runsOf(db, r.id)[0]?.why).toBe('its previous run was still working');
  });
});

describe('a script routine', () => {
  const script = (command: string, over: Partial<NewRoutine> = {}) =>
    createRoutine(
      db,
      daily({
        name: 'Backup',
        action: 'run',
        prompt: null,
        command,
        when: { kind: 'demand' },
        ...over,
      }),
      T0,
    );

  test('exit 0: done, its output kept; non-zero: failed with the code', async () => {
    const s = scheduler();
    const ok = script('echo "made $VITRINE_ROUTINE"; pwd; echo oops >&2');
    await s.routines.runNow(ok.id);
    await s.settle();
    const run = runsOf(db, ok.id)[0];
    expect(run).toMatchObject({ outcome: 'done', exitCode: 0 });
    expect(run?.output?.split('\n')).toEqual([`made ${ok.id}`, realpathSync(FOLDER), 'oops']);
    const bad = script('echo broken; exit 3', { name: 'Bad' });
    await s.routines.runNow(bad.id);
    await s.settle();
    expect(runsOf(db, bad.id)[0]).toMatchObject({
      outcome: 'failed',
      exitCode: 3,
      why: 'exited with 3',
      output: 'broken',
    });
    expect(kinds()).toContain('routine-failed: Bad failed');
  });

  test('the deadline stops it and everything it started', async () => {
    const s = scheduler();
    const pidFile = join(HOME, 'child.pid');
    const r = script(`sleep 30 & echo $! > ${pidFile}; sleep 30`, { timeoutMinutes: 1 });
    await s.routines.runNow(r.id);
    await s.settle();
    expect(runsOf(db, r.id)[0]).toMatchObject({ outcome: 'limit', exitCode: null });
    expect(runsOf(db, r.id)[0]?.why).toContain('deadline of 1 min');
    const pid = Number(readFileSync(pidFile, 'utf8').trim());
    let alive = true;
    try {
      process.kill(pid, 0);
    } catch {
      alive = false;
    }
    expect(alive).toBe(false);
  });

  test('no shell profile is read, and the environment is clean', async () => {
    const home = join(HOME, 'home');
    mkdirSync(home, { recursive: true });
    const marker = join(HOME, 'profile-read');
    for (const f of ['.profile', '.bashrc', '.bash_profile', '.zshenv', '.zshrc', 'env.sh'])
      writeFileSync(join(home, f), `touch ${marker}\n`);
    const s = scheduler({
      routines: {
        minuteMs: 200,
        graceMs: 100,
        env: {
          PATH: '/usr/bin:/bin',
          HOME: home,
          ENV: join(home, 'env.sh'),
          BASH_ENV: join(home, 'env.sh'),
          GITHUB_TOKEN: 'ghp_secret',
          CLAUDE_CODE_SESSION_ID: 'abc',
        },
      },
    });
    const r = script('env | sort | grep -v "^_=\\|^PWD=\\|^SHLVL=\\|^OLDPWD="');
    await s.routines.runNow(r.id);
    await s.settle();
    expect(existsSync(marker)).toBe(false);
    expect(runsOf(db, r.id)[0]?.output?.split('\n')).toEqual([
      `HOME=${home}`,
      'PATH=/usr/bin:/bin',
      `VITRINE_ROUTINE=${r.id}`,
      expect.stringMatching(/^VITRINE_ROUTINE_RUN=/),
    ]);
  });
});

describe('the sessions of old runs', () => {
  const archivedWhy = (id: string) => getHosted(db, id)?.archivedWhy ?? null;
  /** Runs the routine once to its end; its hosted session. */
  async function once(s: Scheduler, routineId: string): Promise<string> {
    clock.now += MINUTE;
    await s.routines.runNow(routineId);
    const hostedId = runsOf(db, routineId)[0]?.hostedId as string;
    await finish(s, hostedId);
    return hostedId;
  }
  const demand = (over: Partial<NewRoutine> = {}) =>
    createRoutine(db, daily({ when: { kind: 'demand' }, ...over }), T0);

  test('the eleventh run archives the first’s; one brought back stays', async () => {
    const r = demand();
    const s = scheduler();
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) ids.push(await once(s, r.id));
    expect(ids.map(archivedWhy)).toEqual(ids.map(() => null));
    // What a run is sent is no prompt of a person's.
    const first = runsOf(db, r.id).at(-1);
    const own = daemon.created[0]?.prompt as string;
    says(
      first?.sessionId as string,
      [first?.startedAt as number, own, 'user'],
      [clock.now, LIMIT_TEXT, 'user'],
    );
    ids.push(await once(s, r.id));
    expect(ids.map(archivedWhy)).toEqual(ids.map((_, i) => (i === 0 ? 'routine' : null)));
    expect(getHosted(db, ids[0] as string)).toMatchObject({
      state: 'sleeping',
      sleptWhy: 'archived',
    });
    expect(daemon.stopped).toEqual([ids[0] as string]);
    unarchive(db, [ids[0] as string]);
    ids.push(await once(s, r.id));
    expect(ids.slice(0, 3).map(archivedWhy)).toEqual([null, 'routine', null]);
    expect(kinds().filter((k) => !k.startsWith('routine-finished'))).toEqual([]);
  });

  test('left while somebody may need it, archived at a later run’s end once nobody does', async () => {
    const record = (kind: string) => (id: string, sid: string) => {
      db.insert(schema.workRecords)
        .values({
          id: `w-${id}`,
          sessionId: sid,
          kind,
          state: 'open',
          text: 'Which one?',
          createdBy: 'agent',
          updatedBy: 'agent',
          createdAt: T0,
          updatedAt: T0,
        })
        .run();
      return () => db.delete(schema.workRecords).run();
    };
    const column = (table: string, name: string, value?: number) => (id: string, sid: string) => {
      const key = table === 'sessions' ? sid : id;
      db.sqlite.query(`UPDATE ${table} SET ${name} = ? WHERE id = ?`).run(value ?? clock.now, key);
      return () => db.sqlite.query(`UPDATE ${table} SET ${name} = ? WHERE id = ?`).run(0, key);
    };
    const status = (now: Status) => (id: string) => {
      daemon.status.set(id, now);
      return () => daemon.status.set(id, 'idle');
    };
    const draft = (text: string | null) => (id: string) => {
      daemon.drafts.set(id, text);
      return () => daemon.drafts.delete(id);
    };
    const cases: Record<string, (id: string, sid: string) => () => unknown> = {
      working: status('busy'),
      'waiting on the owner': status('waiting'),
      'an open question': record('question'),
      'an open action item': record('action'),
      'text in its box': draft('half a'),
      'a box that cannot be read': draft(null),
      'a draft in its chat': (id) => {
        keepDraft(db, id, { text: 'half a' });
        return () => forgetDraft(db, id);
      },
      'Keep awake': column('hosted_sessions', 'keep_awake', 1),
      pinned: column('sessions', 'pinned_at', T0),
      'opened within the hour': column('hosted_sessions', 'last_attached_at'),
      'read within the hour, without a terminal': (id) => {
        db.sqlite.query("UPDATE hosted_sessions SET backing = 'chat' WHERE id = ?").run(id);
        keepReadMarks(db, { now: clock.now, sessions: { [id]: clock.now } }, clock.now);
        return () => forgetReadMark(db, id);
      },
      'a wake-up it asked for': (id, sid) => {
        createWake(db, {
          id: `s-${id}`,
          action: 'wake',
          payload: null,
          sessionId: sid,
          hostedId: id,
          at: clock.now + 24 * HOUR,
          note: 'look again',
          chain: 1,
        });
        return () => db.sqlite.exec('DELETE FROM schedules');
      },
      'a person’s prompt after its run started': (_id, sid) => {
        says(sid, [clock.now, 'And the other one?', 'user']);
        return () => rmSync(join(TRANSCRIPTS, `${sid}.jsonl`));
      },
      'another conversation in its terminal': (id, sid) => {
        const set = 'UPDATE hosted_sessions SET claude_session_id = ? WHERE id = ?';
        db.sqlite.query(set).run('another', id);
        return () => db.sqlite.query(set).run(sid, id);
      },
    };
    const s = scheduler();
    setSettings(db, { routineRunsPerDay: 500, scheduledAtOnce: 20 });
    for (const [name, needed] of Object.entries(cases)) {
      const r = demand({ name, keepRuns: 1 });
      const first = await once(s, r.id);
      const lift = needed(first, runsOf(db, r.id)[0]?.sessionId as string);
      const second = await once(s, r.id);
      expect([name, archivedWhy(first)]).toEqual([name, null]);
      lift();
      const third = await once(s, r.id);
      expect([name, ...[first, second, third].map(archivedWhy)]).toEqual([
        name,
        'routine',
        'routine',
        null,
      ]);
    }
  });

  test('a worktree of its own with work the default branch lacks is left; merged, it is not', async () => {
    const repo = join(HOME, 'repo');
    const tree = join(HOME, 'repo-tree');
    const git = async (cwd: string, ...args: string[]) => {
      const who = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com'];
      const done = await runCommand(['git', ...who, ...args], { cwd, timeoutMs: 20_000 });
      expect([args[0], done.code]).toEqual([args[0], 0]);
    };
    mkdirSync(repo);
    await git(repo, 'init', '-q', '-b', 'main');
    await git(repo, 'commit', '-q', '--allow-empty', '-m', 'One');
    await git(repo, 'worktree', 'add', '-q', '-b', 'side', tree);
    const r = demand({ keepRuns: 1 });
    const s = scheduler();
    const first = await once(s, r.id);
    const sid = runsOf(db, r.id)[0]?.sessionId as string;
    db.sqlite.query('UPDATE sessions SET cwd = ? WHERE id = ?').run(tree, sid);
    writeFileSync(join(tree, 'new.txt'), 'new\n');
    await once(s, r.id);
    expect(archivedWhy(first)).toBeNull();
    await git(tree, 'add', '.');
    await git(tree, 'commit', '-q', '-m', 'Two');
    await once(s, r.id);
    expect(archivedWhy(first)).toBeNull();
    await git(repo, 'merge', '-q', 'side');
    await once(s, r.id);
    expect(archivedWhy(first)).toBe('routine');
  });

  test('a continued routine’s session stays, however many runs it had', async () => {
    const r = demand({ sessionMode: 'continued', keepRuns: 1 });
    const s = scheduler();
    const ids = [await once(s, r.id), await once(s, r.id), await once(s, r.id)];
    expect(new Set(ids).size).toBe(1);
    expect(archivedWhy(ids[0] as string)).toBeNull();
  });
});

describe('taking a Delete or a Decline back', () => {
  test('active with a next time from now, paused, or a proposal again; refused for one never deleted', () => {
    const r = createRoutine(db, daily(), T0);
    expect(restoreRoutine(db, r.id, T0)).toEqual({
      error: 'It is active: there is nothing to put back.',
      status: 409,
    });
    expect(restoreRoutine(db, 'r-00000000', T0)).toMatchObject({ status: 404 });
    deleteRoutine(db, r.id, T0);
    expect(restoreRoutine(db, r.id, NINE + HOUR)).toMatchObject({
      routine: { state: 'active', deletedAt: null },
    });
    expect(routineEntries(db, r.id, ['active']).map((e) => e.nextAt)).toEqual([NINE + 24 * HOUR]);
    pauseRoutine(db, r.id, 'failures', T0);
    deleteRoutine(db, r.id, T0);
    expect(restoreRoutine(db, r.id, T0)).toMatchObject({
      routine: { state: 'paused', pausedWhy: 'failures' },
    });
    expect(routineEntries(db, r.id, ['active'])).toEqual([]);
    const p = createRoutine(
      db,
      daily({ createdBy: 'session', createdByRef: 's1', state: 'proposed' }),
      T0,
    );
    dismissProposal(db, p.id, T0);
    expect(restoreRoutine(db, p.id, T0)).toMatchObject({ routine: { state: 'proposed' } });
    acceptProposal(db, p.id, T0);
    deleteRoutine(db, p.id, T0);
    expect(restoreRoutine(db, p.id, T0)).toMatchObject({ routine: { state: 'active' } });
  });

  test('a run under way as it is deleted is left to finish', async () => {
    const r = createRoutine(db, daily({ when: { kind: 'demand' } }), T0);
    const s = scheduler();
    await s.routines.runNow(r.id);
    deleteRoutine(db, r.id, clock.now);
    await finish(s, runsOf(db, r.id)[0]?.hostedId as string);
    expect(runsOf(db, r.id)[0]).toMatchObject({ outcome: 'done' });
    expect(daemon.stopped).toEqual([]);
  });
});

describe('what shows elsewhere', () => {
  test('the Calendar: past runs with their outcome, the times to come from the rule', async () => {
    const r = createRoutine(db, daily(), T0);
    const s = scheduler();
    clock.now = NINE;
    await tick(s);
    const items = routineCalendar(db, T0, T0 + 3 * 24 * HOUR, clock.now + 1);
    expect(items.map((i) => [i.start, i.outcome, i.projected])).toEqual([
      [NINE, 'running', false],
      [NINE + 24 * HOUR, null, true],
      [NINE + 48 * HOUR, null, true],
    ]);
    expect(items[0]).toMatchObject({ routineId: r.id, name: 'Daily review', action: 'start' });
  });
});

describe('the routes', () => {
  const page = { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' };
  const setup = () => {
    const s = scheduler();
    const app = new Hono();
    routineRoutes(
      app,
      db,
      s,
      () => {},
      () => clock.now,
    );
    const call = (
      method: string,
      path: string,
      body?: unknown,
      headers: Record<string, string> = page,
    ) =>
      app.request(path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    return { s, call };
  };
  const made = {
    name: 'Nightly backup',
    action: 'run',
    command: 'echo backed up',
    cwd: FOLDER,
    when: { kind: 'repeat', first: NINE, repeat: { unit: 'day', n: 1 } },
  };

  test('the page makes, lists, shows, runs, pauses, resumes and deletes; a command may not make one', async () => {
    const { s, call } = setup();
    const refused = await call('POST', '/api/routines', made, {
      'Content-Type': 'application/json',
    });
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { error: string }).error).toContain(
      'a session may only propose one',
    );
    const res = await call('POST', '/api/routines', made);
    expect(res.status).toBe(201);
    const { routine } = (await res.json()) as {
      routine: { id: string; whenText: string; nextAt: number; action: string };
    };
    expect(routine).toMatchObject({ whenText: 'Every day at 09:00', nextAt: NINE, action: 'run' });
    const list = (await (await call('GET', '/api/routines')).json()) as {
      routines: unknown[];
      today: unknown;
    };
    expect(list.routines).toHaveLength(1);
    expect(list.today).toEqual({ runs: 0, runsMax: 30, spendUsd: 0, spendMaxUsd: 25, on: true });
    const run = await call('POST', `/api/routines/${routine.id}/run`);
    expect(run.status).toBe(201);
    await s.settle();
    const one = (await (await call('GET', `/api/routines/${routine.id}`)).json()) as {
      runs: { outcome: string; output: string; trigger: string }[];
    };
    expect(one.runs).toEqual([
      expect.objectContaining({ outcome: 'done', output: 'backed up', trigger: 'now' }),
    ]);
    expect(
      (
        await call(
          'PATCH',
          `/api/routines/${routine.id}`,
          { name: 'Backup' },
          { 'Content-Type': 'application/json' },
        )
      ).status,
    ).toBe(403);
    const edited = (await (
      await call('PATCH', `/api/routines/${routine.id}`, { name: 'Backup', timeoutMinutes: 2 })
    ).json()) as { routine: { name: string; timeoutMinutes: number } };
    expect(edited.routine).toMatchObject({ name: 'Backup', timeoutMinutes: 2 });
    expect(
      (
        (await (await call('POST', `/api/routines/${routine.id}/pause`)).json()) as {
          routine: { state: string; nextAt: null };
        }
      ).routine,
    ).toMatchObject({ state: 'paused', nextAt: null });
    expect((await call('POST', `/api/routines/${routine.id}/resume`, undefined, {})).status).toBe(
      403,
    );
    expect(
      (
        (await (await call('POST', `/api/routines/${routine.id}/resume`)).json()) as {
          routine: { state: string };
        }
      ).routine.state,
    ).toBe('active');
    expect((await call('DELETE', `/api/routines/${routine.id}`)).status).toBe(200);
    expect((await call('GET', `/api/routines/${routine.id}`)).status).toBe(404);
    const restore = `/api/routines/${routine.id}/restore`;
    expect((await call('POST', restore, undefined, {})).status).toBe(403);
    expect(await (await call('POST', restore)).json()).toMatchObject({
      routine: { state: 'active', nextAt: NINE },
    });
    expect((await call('POST', restore)).status).toBe(409);
  });

  test('the history says which runs’ sessions are archived', async () => {
    const { s, call } = setup();
    const r = createRoutine(db, daily({ when: { kind: 'demand' }, keepRuns: 1 }), T0);
    for (let i = 0; i < 2; i++) {
      clock.now += MINUTE;
      await s.routines.runNow(r.id);
      await finish(s, runsOf(db, r.id)[0]?.hostedId as string);
    }
    const { runs } = (await (await call('GET', `/api/routines/${r.id}`)).json()) as {
      runs: { archived?: boolean }[];
    };
    expect(runs.map((run) => run.archived)).toEqual([undefined, true]);
  });

  test('skip-next and unskip: the page’s only; the next five times come with one routine', async () => {
    const { call } = setup();
    const r = createRoutine(db, daily(), T0);
    const path = `/api/routines/${r.id}`;
    const times = async () =>
      ((await (await call('GET', path)).json()) as { routine: { nextTimes: number[] } }).routine
        .nextTimes;
    expect(await times()).toHaveLength(5);
    for (const [route, body] of [
      ['skip-next', undefined],
      ['unskip', { dueAt: NINE }],
    ] as const)
      expect((await call('POST', `${path}/${route}`, body, {})).status).toBe(403);
    expect(await (await call('POST', `${path}/skip-next`)).json()).toMatchObject({
      routine: { nextAt: NINE + 24 * HOUR, skippedAt: NINE },
    });
    expect((await times())[0]).toBe(NINE + 24 * HOUR);
    expect((await call('POST', `${path}/unskip`, {})).status).toBe(400);
    expect((await call('POST', `${path}/unskip`, { dueAt: NINE + 1 })).status).toBe(409);
    expect(await (await call('POST', `${path}/unskip`, { dueAt: NINE })).json()).toMatchObject({
      routine: { nextAt: NINE, skippedAt: null },
    });
    pauseRoutine(db, r.id, 'owner', T0);
    const refused = await call('POST', `${path}/skip-next`);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: 'It is paused: there is no next run to skip.' });
    expect((await call('POST', '/api/routines/r-00000000/skip-next')).status).toBe(404);
  });

  test('permissions and effort: made and edited, bypass refused with its reason', async () => {
    const { call } = setup();
    const session = {
      name: 'Daily review',
      action: 'start',
      prompt: 'Look.',
      cwd: FOLDER,
      when: { kind: 'demand' },
    };
    const refused = await call('POST', '/api/routines', {
      ...session,
      permissionMode: 'bypassPermissions',
    });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: string }).error).toContain(
      'nobody watches its runs',
    );
    const res = await call('POST', '/api/routines', {
      ...session,
      permissionMode: 'auto',
      effort: 'high',
    });
    const { routine } = (await res.json()) as { routine: { id: string } };
    expect(routine).toMatchObject({ permissionMode: 'auto', effort: 'high' });
    const path = `/api/routines/${routine.id}`;
    expect((await call('PATCH', path, { permissionMode: 'bypassPermissions' })).status).toBe(400);
    expect(await (await call('PATCH', path, { prompt: 'Look again.' })).json()).toMatchObject({
      routine: { permissionMode: 'auto', effort: 'high' },
    });
    const cleared = await call('PATCH', path, { permissionMode: 'default', effort: null });
    expect(await cleared.json()).toMatchObject({
      routine: { permissionMode: 'default', effort: null },
    });
  });

  test('a proposal: listed, accepted only from the page, dismissed; Run now refused naming the cap', async () => {
    const { call } = setup();
    const p = createRoutine(
      db,
      daily({ createdBy: 'session', createdByRef: 's1', state: 'proposed' }),
      T0,
    );
    expect((await call('POST', `/api/routines/${p.id}/run`)).status).toBe(409);
    expect((await call('POST', `/api/routines/${p.id}/accept`, undefined, {})).status).toBe(403);
    const ok = (await (await call('POST', `/api/routines/${p.id}/accept`)).json()) as {
      routine: { state: string; nextAt: number };
    };
    expect(ok.routine).toMatchObject({ state: 'active', nextAt: NINE });
    const q = createRoutine(
      db,
      daily({ name: 'Q', createdBy: 'session', createdByRef: 's1', state: 'proposed' }),
      T0,
    );
    expect(
      (
        (await (await call('POST', `/api/routines/${q.id}/dismiss`)).json()) as {
          routine: { state: string };
        }
      ).routine.state,
    ).toBe('dismissed');
    setSettings(db, { routineRunsPerDay: 1 });
    db.sqlite
      .query(
        "INSERT INTO routine_runs (id, routine_id, trigger, due_at, started_at, outcome) VALUES ('x1', ?, 'now', ?, ?, 'done')",
      )
      .run(p.id, T0, T0);
    const refused = await call('POST', `/api/routines/${p.id}/run`);
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toBe(
      '1 of 1 routine runs today (Settings, Scheduling: Routine runs a day).',
    );
    const cal = (await (
      await call('GET', `/api/routines/calendar?from=${T0}&to=${T0 + 86_400_000}`)
    ).json()) as { items: { projected: boolean }[] };
    expect(cal.items.map((i) => i.projected)).toEqual([false, true]);
  });
});
