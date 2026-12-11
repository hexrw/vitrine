// `vitrine compact`: Claude compacts its own session (docs/compaction.md).
//   compact path        the file the session's handoff goes to (the folder is made)
//   compact FOCUS       schedules `/compact FOCUS` for when this turn has ended, and with
//                       --continue a "continue from the handoff" prompt after it; the handoff is
//                       added to the session's page. Where it can type depends on where the session
//                       runs: a terminal of the session daemon ($VITRINE_TERMINAL) through the
//                       daemon's prompt call, a herdr pane ($HERDR_PANE_ID) through herdr's own
//                       `agent wait` and `agent prompt`; anywhere else it cannot, and says to ask the
//                       person to type it.
//   compact --cancel    takes back a compaction not sent yet
//   compact --run ID    the detached run that carries a request out (started by `compact FOCUS`)
// The run is a process of its own, started detached, so it outlives the turn and needs neither the
// web server nor a newer session daemon; one request per session is open at a time, and a run
// takes its request with an update only one process can win, so nothing is sent twice.
import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  compactionSince,
  handoffDir,
  handoffName,
  latestHandoff,
  notRunning,
  prepareHandoffDir,
  readContext,
} from '../core/compact.ts';
import {
  type CompactHost,
  type CompactRequest,
  claimRequest,
  createRequest,
  getRequest,
  listRequests,
  moveRequest,
  openRequest,
  updateRequest,
} from '../core/compact-store.ts';
import { type Db, open } from '../core/db.ts';
import { getHosted, liveRecordOf, statusOf, TERMINAL_ENV } from '../core/hosted.ts';
import { locateTranscript } from '../core/indexer.ts';
import { sessionUrl } from '../core/paths.ts';
import { runCommand } from '../core/run.ts';
import { readLive } from '../core/sessions.ts';
import { getSettings } from '../core/settings.ts';
import { addItem, getSession } from '../core/store.ts';
import { call } from '../daemon/client.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { sessionId } from './common.ts';
import { selfCommand } from './hook.ts';

/** The prompt that follows a compaction when Claude asked to go on. */
export const CONTINUE_PROMPT = 'Continue from the handoff.';
/** A handoff older than this is not taken as this compaction's. */
const HANDOFF_FRESH_MS = 2 * 3_600_000;

const envMs = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
/** How long the run waits for the turn to end. */
const idleWaitMs = () => envMs('VITRINE_COMPACT_IDLE_MS', 60 * 60_000);
/** How long the session must stay idle before /compact is typed. */
const settleMs = () => envMs('VITRINE_COMPACT_SETTLE_MS', 3000);
/** How long the compaction may take. */
const compactWaitMs = () => envMs('VITRINE_COMPACT_WAIT_MS', 15 * 60_000);
/** After /compact is typed, how long the session may look untouched before the run gives up. */
const takenUpMs = () => envMs('VITRINE_COMPACT_TAKEN_UP_MS', 90_000);

const clean = (text: string) => text.replace(/\s+/g, ' ').trim();
const clock = (ms: number) => new Date(ms).toTimeString().slice(0, 5);

// ------------------------------------------------------------------ where it runs

interface Place {
  host: CompactHost;
  target: string | null;
  /** Why it cannot type into this session, for host none. */
  why: string | null;
}

function herdrBin(): string | null {
  return process.env.VITRINE_HERDR_BIN || Bun.which('herdr');
}

/** Where this session runs, as far as typing into it goes. */
function placeOf(db: Db, sid: string): Place {
  const terminal = process.env[TERMINAL_ENV];
  if (terminal) {
    const row = getHosted(db, terminal);
    if (!row) return { host: 'none', target: null, why: `no Vitrine terminal ${terminal}` };
    if (row.claudeSessionId && row.claudeSessionId !== sid) {
      return {
        host: 'none',
        target: null,
        why: 'this Vitrine terminal runs another Claude session (is this a claude inside it?)',
      };
    }
    return { host: 'vitrine', target: terminal, why: null };
  }
  const pane = process.env.HERDR_PANE_ID;
  if (pane) {
    if (herdrBin()) return { host: 'herdr', target: pane, why: null };
    return { host: 'none', target: null, why: 'herdr is not on PATH' };
  }
  return {
    host: 'none',
    target: null,
    why: 'this session runs in neither a Vitrine terminal nor a herdr pane',
  };
}

// ------------------------------------------------------------------ path

function pathCommand(input: Input): void {
  const sid = sessionId(input);
  const where = handoffDir(process.cwd(), getSettings(open()).compactHandoffDir ?? '');
  prepareHandoffDir(where);
  console.log(resolve(where.dir, handoffName(sid, new Date())));
}

// ------------------------------------------------------------------ schedule

function handoffFor(input: Input, db: Db, sid: string): string | null {
  const given = input.str('handoff');
  if (given) {
    const path = resolve(given);
    if (!existsSync(path) || !statSync(path).isFile()) die(`no such file: ${given}`, 1);
    return path;
  }
  if (input.flag('no-handoff')) return null;
  const where = handoffDir(process.cwd(), getSettings(db).compactHandoffDir ?? '');
  const found = latestHandoff(where.dir, sid, Date.now() - HANDOFF_FRESH_MS);
  if (found) return found.path;
  return die(
    `no handoff of this session in ${where.dir} from the last two hours: write one first ` +
      '(vitrine compact path gives its file), or pass --no-handoff to compact without one',
    1,
  );
}

async function schedule(input: Input): Promise<void> {
  const sid = sessionId(input);
  const focus = clean(input.str('focus') ?? '');
  if (!focus) die('compact: give a one-line focus for the summary');
  if (focus.length > 500) die('compact: the focus is one line, at most 500 characters');
  const db = open();
  const open$ = openRequest(db, sid);
  if (open$) {
    die(
      `a compaction of this session is already ${open$.state === 'waiting' ? 'scheduled' : 'under way'} ` +
        `(since ${clock(open$.createdAt)}, focus "${open$.focus}"); vitrine compact --cancel takes ` +
        'a scheduled one back',
      1,
    );
  }
  const handoff = handoffFor(input, db, sid);
  const place = placeOf(db, sid);
  const wantsMore = input.flag('continue');
  const transcript = locateTranscript(sid, getSession(db, sid)?.cwd ?? process.cwd());
  const request = createRequest(db, sid, {
    focus,
    continueAfter: wantsMore,
    handoff,
    itemId: null,
    host: place.host,
    target: place.target,
    tokens: readContext(transcript)?.tokens ?? null,
    cwd: process.cwd(),
  });
  if (!request) die('a compaction of this session is already scheduled', 1);
  if (handoff) {
    const item = await addItem(db, sid, {
      kind: 'text',
      title: 'Handoff before compaction',
      caption: focus,
      section: 'Handoffs',
      src: handoff,
      meta: { source: handoff },
    });
    updateRequest(db, request.id, { itemId: item });
  }
  const command = `/compact ${focus}`;
  if (place.host === 'none') {
    console.log(
      `Vitrine cannot type into this session: ${place.why}. Ask the person to run, once this ` +
        `turn has ended:\n\n  ${command}\n${handoff ? `\nThe handoff: ${handoff}\n` : ''}` +
        `${handoff ? `On the board: ${sessionUrl(sid)}\n` : ''}` +
        'After the compaction Vitrine gives the session its handoff back.',
    );
    return;
  }
  const args = [...selfCommand(), 'compact', '--run', request.id];
  const child = spawn(args[0] ?? 'vitrine', args.slice(1), {
    detached: true,
    stdio: 'ignore',
    env: process.env,
    cwd: process.cwd(),
  });
  child.unref();
  const goOn = wantsMore && getSettings(db).compactContinue !== false;
  console.log(
    `Compaction scheduled (${place.host === 'vitrine' ? 'Vitrine terminal' : 'herdr pane'} ` +
      `${place.target}): once this turn has ended, Vitrine types\n\n  ${command}\n\n` +
      `${goOn ? `and after it "${CONTINUE_PROMPT}"` : 'and the session then waits for the person'}. ` +
      `${handoff ? `Handoff: ${handoff} (on the board: ${sessionUrl(sid)}). ` : ''}` +
      'End your turn now in one line; start nothing new. vitrine compact --cancel takes it back.',
  );
}

// ------------------------------------------------------------------ cancel

function cancel(input: Input): void {
  const sid = sessionId(input);
  const db = open();
  const request = openRequest(db, sid);
  if (!request) {
    console.log('nothing scheduled');
    return;
  }
  if (!moveRequest(db, request.id, 'waiting', { state: 'cancelled', reason: 'cancelled' })) {
    console.log(
      `the /compact was already typed at ${clock(request.sentAt ?? request.updatedAt)}; it cannot be taken back`,
    );
    return;
  }
  if (request.pid) {
    try {
      process.kill(request.pid, 'SIGTERM');
    } catch {
      // ended already
    }
  }
  console.log(`cancelled the compaction scheduled at ${clock(request.createdAt)}`);
}

function status(input: Input): void {
  const sid = sessionId(input);
  const rows = listRequests(open(), sid, 5);
  if (rows.length === 0) {
    console.log('no compaction asked for in this session');
    return;
  }
  for (const r of rows) {
    console.log(
      `${clock(r.createdAt)} ${r.state}${r.reason && r.state !== 'cancelled' ? ` (${r.reason})` : ''}: ${r.focus}`,
    );
  }
}

// ------------------------------------------------------------------ the run

function fail(db: Db, request: CompactRequest, reason: string): void {
  updateRequest(db, request.id, { state: 'failed', reason, pid: null });
}

/** Still the request's own: not cancelled meanwhile. */
const stillWaiting = (db: Db, id: string) => getRequest(db, id)?.state === 'waiting';

type Waited =
  | { kind: 'idle' }
  | { kind: 'asleep' }
  | { kind: 'cancelled' }
  | { kind: 'timeout' }
  | { kind: 'stopped'; why: string };

/**
 * Waits until the hosted session has been idle for the settle time: the turn that asked ended.
 * A session the daemon's stop put to sleep meanwhile is woken by the prompt that types /compact
 * (`asleep`); one the owner, a rule or Claude itself ended is given up on (notRunning).
 */
async function hostedIdle(db: Db, request: CompactRequest, until: number): Promise<Waited> {
  let idleSince: number | null = null;
  for (;;) {
    if (!stillWaiting(db, request.id)) return { kind: 'cancelled' };
    const row = request.target ? getHosted(db, request.target) : null;
    if (!row) return { kind: 'stopped', why: 'the session was removed' };
    if (row.claudeSessionId && row.claudeSessionId !== request.sessionId) {
      return { kind: 'stopped', why: 'the terminal runs another Claude session now' };
    }
    if (row.state !== 'running') {
      const verdict = notRunning(row);
      return verdict.wake ? { kind: 'asleep' } : { kind: 'stopped', why: verdict.why };
    }
    const status = statusOf(liveRecordOf(row, readLive()));
    const now = Date.now();
    if (status === 'idle') {
      idleSince ??= now;
      if (now - idleSince >= settleMs()) return { kind: 'idle' };
    } else idleSince = null;
    if (now >= until) return { kind: 'timeout' };
    await Bun.sleep(300);
  }
}

/** Waits for the compaction to show in the transcript; null when it does not within the time. */
async function compacted(
  db: Db,
  request: CompactRequest,
  sentAt: number,
  notTakenUp: () => boolean,
): Promise<{ at: number } | 'stalled' | null> {
  const cwd = getSession(db, request.sessionId)?.cwd ?? null;
  const end = sentAt + compactWaitMs();
  for (;;) {
    const found = compactionSince(locateTranscript(request.sessionId, cwd), sentAt);
    if (found) return found;
    if (Date.now() - sentAt >= takenUpMs() && notTakenUp()) return 'stalled';
    if (Date.now() >= end) return null;
    await Bun.sleep(500);
  }
}

async function runHosted(db: Db, request: CompactRequest, goOn: boolean): Promise<void> {
  const target = request.target ?? '';
  const waited = await hostedIdle(db, request, Date.now() + idleWaitMs());
  if (waited.kind === 'cancelled') return;
  if (waited.kind === 'timeout') {
    return fail(
      db,
      request,
      `the session was not idle within ${Math.round(idleWaitMs() / 60_000)} min`,
    );
  }
  if (waited.kind === 'stopped') return fail(db, request, `${waited.why} before the /compact`);
  const sentAt = Date.now();
  if (!moveRequest(db, request.id, 'waiting', { state: 'compacting', sentAt })) return;
  try {
    // A sleeping session wakes first, in its turn; the call returns once the line is typed.
    await call(
      'prompt',
      { id: target, text: `/compact ${request.focus}` },
      { timeoutMs: waited.kind === 'asleep' ? 300_000 : 120_000 },
    );
  } catch (error) {
    return fail(db, request, `the daemon refused the prompt: ${(error as Error).message}`);
  }
  const typedAt = Date.now();
  const stalled = () => {
    const row = getHosted(db, target);
    const live = row ? liveRecordOf(row, readLive()) : undefined;
    return statusOf(live) === 'idle' && (live?.statusAt ?? 0) < typedAt;
  };
  const done = await compacted(db, request, sentAt, stalled);
  if (done === null || done === 'stalled') {
    return fail(
      db,
      request,
      done === 'stalled'
        ? 'the /compact was not taken up'
        : `no compaction within ${Math.round(compactWaitMs() / 60_000)} min of the /compact`,
    );
  }
  moveRequest(db, request.id, 'compacting', {
    state: 'compacted',
    compactedAt: done.at,
    pid: null,
  });
  if (!goOn) return;
  const settled = await hostedIdleAfter(db, target, Date.now() + 5 * 60_000);
  if (!settled) return updateRequest(db, request.id, { reason: 'not idle after compacting' });
  try {
    await call('prompt', { id: target, text: CONTINUE_PROMPT });
    moveRequest(db, request.id, 'compacted', { state: 'continued' });
  } catch (error) {
    updateRequest(db, request.id, { reason: `continue refused: ${(error as Error).message}` });
  }
}

/** Idle for the settle time after the compaction; false when not within the time. */
async function hostedIdleAfter(db: Db, target: string, until: number): Promise<boolean> {
  let idleSince: number | null = null;
  for (;;) {
    const row = getHosted(db, target);
    if (row?.state !== 'running') return false;
    const now = Date.now();
    if (statusOf(liveRecordOf(row, readLive())) === 'idle') {
      idleSince ??= now;
      if (now - idleSince >= settleMs()) return true;
    } else idleSince = null;
    if (now >= until) return false;
    await Bun.sleep(300);
  }
}

async function herdr(args: string[], timeoutMs: number) {
  const bin = herdrBin();
  if (!bin) return { ok: false, why: 'herdr is not on PATH' };
  const ran = await runCommand([bin, ...args], { timeoutMs: timeoutMs + 10_000 });
  if (ran.failed) return { ok: false, why: ran.failed };
  if (ran.timedOut) return { ok: false, why: `herdr ${args[1]} did not answer` };
  if (ran.code !== 0) {
    return { ok: false, why: clean(`herdr ${args[1]}: ${ran.err || ran.out}`).slice(0, 300) };
  }
  return { ok: true, why: null };
}

async function runHerdr(db: Db, request: CompactRequest, goOn: boolean): Promise<void> {
  const pane = request.target ?? '';
  const idle = ['--until', 'idle', '--until', 'done'];
  const waited = await herdr(
    ['agent', 'wait', pane, ...idle, '--timeout', String(idleWaitMs())],
    idleWaitMs(),
  );
  if (!stillWaiting(db, request.id)) return;
  if (!waited.ok) return fail(db, request, `the turn did not end: ${waited.why}`);
  await Bun.sleep(settleMs());
  const sentAt = Date.now();
  if (!moveRequest(db, request.id, 'waiting', { state: 'compacting', sentAt })) return;
  const sent = await herdr(
    [
      'agent',
      'prompt',
      pane,
      `/compact ${request.focus}`,
      '--wait',
      ...idle,
      '--timeout',
      String(compactWaitMs()),
    ],
    compactWaitMs(),
  );
  if (!sent.ok) return fail(db, request, `the /compact failed: ${sent.why}`);
  const done = await compacted(db, request, sentAt, () => false);
  if (done === null || done === 'stalled') {
    return fail(db, request, 'herdr typed the /compact, but no compaction followed');
  }
  moveRequest(db, request.id, 'compacting', {
    state: 'compacted',
    compactedAt: done.at,
    pid: null,
  });
  if (!goOn) return;
  await Bun.sleep(settleMs());
  const more = await herdr(['agent', 'prompt', pane, CONTINUE_PROMPT], 30_000);
  if (more.ok) moveRequest(db, request.id, 'compacted', { state: 'continued' });
  else updateRequest(db, request.id, { reason: `continue failed: ${more.why}` });
}

async function run(id: string): Promise<void> {
  const db = open();
  const request = getRequest(db, id);
  if (!request || !claimRequest(db, id, process.pid)) return;
  // Asked to continue, and the setting lets it.
  const goOn = request.continueAfter && getSettings(db).compactContinue !== false;
  try {
    if (request.host === 'vitrine') await runHosted(db, request, goOn);
    else if (request.host === 'herdr') await runHerdr(db, request, goOn);
  } catch (error) {
    fail(db, request, `stopped: ${(error as Error).message}`);
  }
}

// ------------------------------------------------------------------ the commands

async function compact(input: Input): Promise<void> {
  const runId = input.str('run');
  if (runId) return run(runId);
  if (input.flag('cancel')) return cancel(input);
  if (input.flag('status')) return status(input);
  return schedule(input);
}

export const COMPACT: CommandSpec[] = [
  {
    name: 'compact path',
    group: 'run',
    summary: "Print the file this session's handoff goes to, before compacting",
    details: [
      'In the folder the Handoffs folder setting or $VITRINE_HANDOFF_DIR names, else ' +
        ".claude/handoffs in the project's main checkout (made with a .gitignore that keeps it " +
        'out of the repository). The name holds the date, the time and the session.',
    ],
    session: true,
    examples: ['vitrine compact path'],
    run: pathCommand,
  },
  {
    name: 'compact',
    group: 'run',
    summary: 'Compact this session once the turn has ended, after its handoff is written',
    details: [
      "The handoff (the session's newest in the handoffs folder from the last two hours, or " +
        "--handoff) is added to the session's page. In a Vitrine terminal or a herdr pane a " +
        'detached run waits for the turn to end, types /compact FOCUS, waits for the compaction ' +
        'and, with --continue (and the Continue after compacting setting on), prompts the ' +
        `session "${CONTINUE_PROMPT}". Anywhere else it says to ask the person to type /compact. ` +
        'After the compaction the session-start hook gives the session its handoff back.',
    ],
    session: true,
    args: [{ name: 'focus', count: '?', help: 'one line: what the summary should keep' }],
    options: [
      {
        name: 'continue',
        type: 'boolean',
        help: 'more approved work is queued: continue from the handoff after compacting',
      },
      { name: 'handoff', type: 'string', metavar: 'FILE', help: 'the handoff, when elsewhere' },
      { name: 'no-handoff', type: 'boolean', help: 'compact without a handoff' },
      { name: 'cancel', type: 'boolean', help: 'take back a compaction not typed yet' },
      { name: 'status', type: 'boolean', help: "this session's latest compactions asked for" },
      { name: 'run', type: 'string', metavar: 'ID', help: '(internal) carry out a request' },
    ],
    examples: [
      'vitrine compact path',
      'vitrine compact "PRJ-123 coupon form: PR open, review next" --continue',
      'vitrine compact --cancel',
    ],
    run: compact,
  },
];
