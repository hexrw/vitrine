// `vitrine compact`: Claude compacts its own session (docs/compaction.md).
//   compact path        the file the session's handoff goes to (the folder is made)
//   compact FOCUS       takes the handoff on standard input (a here-document) or from
//                       --handoff-file and saves it at the rule's path itself, so Claude never
//                       writes the file; then schedules `/compact FOCUS` for when this turn has
//                       ended, and with --continue a "continue from the handoff" prompt after it;
//                       the handoff is added to the session's page. --save-only saves the handoff
//                       and schedules nothing (a checkpoint). Where it can type depends on where the session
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
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import {
  checkHandoff,
  compactionSince,
  HANDOFF_MAX_BYTES,
  handoffDir,
  handoffName,
  notRunning,
  prepareHandoffDir,
  readContext,
  saveHandoff,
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
/** How the skill passes the handoff, for the refusal that says so. */
const HANDOFF_HOW =
  `pass it as a here-document: vitrine compact "<focus>" <<'END_HANDOFF', then the handoff, ` +
  'then END_HANDOFF alone on its line (the vitrine-compact skill shows it); or --handoff-file ' +
  'FILE; or --no-handoff to compact without one';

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
/** How long standard input may stay open with nothing on it before it counts as no handoff. */
const stdinWaitMs = () => envMs('VITRINE_COMPACT_STDIN_MS', 3000);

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

// ------------------------------------------------------------------ the handoff

/**
 * Standard input, when something is on it: a here-document or a pipe. Null for a terminal, for an
 * empty input (Claude Code's Bash tool gives /dev/null), and for one left open with nothing on it
 * for stdinWaitMs. Reads at most one byte past the limit, so an oversized one is told apart.
 */
export async function readStdin(): Promise<Uint8Array | null> {
  if (process.stdin.isTTY) return null;
  const reader = Bun.stdin.stream().getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const quiet = new Promise<'quiet'>((done) => {
    timer = setTimeout(() => done('quiet'), stdinWaitMs());
  });
  try {
    const first = await Promise.race([reader.read(), quiet]);
    clearTimeout(timer);
    if (first === 'quiet') {
      void reader.cancel().catch(() => {});
      // Nothing more is read; an open input must not keep the command alive.
      process.stdin.destroy?.();
      return null;
    }
    let next = first;
    while (!next.done && size <= HANDOFF_MAX_BYTES) {
      chunks.push(next.value);
      size += next.value.byteLength;
      next = await reader.read();
    }
    if (!next.done) void reader.cancel().catch(() => {});
  } finally {
    clearTimeout(timer);
  }
  return size === 0 ? null : Buffer.concat(chunks);
}

/** True when `path` is `dir` or inside it. */
const inside = (dir: string, path: string) => {
  const rel = relative(dir, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

/**
 * A handoff file Claude already has: a regular file in the working folder or the handoffs folder
 * (it is copied into the handoffs folder and onto the board, so it is never read from elsewhere).
 */
function handoffFile(given: string, dir: string): Uint8Array {
  let path: string;
  try {
    path = realpathSync(resolve(given));
    if (!statSync(path).isFile()) throw new Error('not a file');
  } catch {
    return die(`no such file: ${given}`, 1);
  }
  const folders = [process.cwd(), dir].map((d) => {
    try {
      return realpathSync(d);
    } catch {
      return resolve(d);
    }
  });
  if (!folders.some((folder) => inside(folder, path))) {
    die(
      `${given}: a handoff file must be in the working folder or the handoffs folder; pass ` +
        'the handoff as a here-document instead',
      1,
    );
  }
  if (statSync(path).size > HANDOFF_MAX_BYTES) {
    die(
      `the handoff is over ${HANDOFF_MAX_BYTES / 1000} kB: keep facts, paths, ids and next steps`,
      1,
    );
  }
  return readFileSync(path);
}

/**
 * The handoff given with the command, saved at the rule's path: from --handoff-file, else
 * standard input. Null with --no-handoff; refused when none is given, empty or too long.
 */
async function takeHandoff(input: Input, db: Db, sid: string): Promise<string | null> {
  const where = handoffDir(process.cwd(), getSettings(db).compactHandoffDir ?? '');
  const file = input.str('handoff-file');
  if (!file && input.flag('no-handoff')) return null;
  const body = file ? handoffFile(file, where.dir) : await readStdin();
  if (!body) die(`no handoff given: ${HANDOFF_HOW}`, 1);
  const wrong = checkHandoff(body);
  if (wrong) die(wrong, 1);
  const path = saveHandoff(where, sid, body);
  const lines = Buffer.from(body).toString('utf8').trimEnd().split('\n').length;
  console.log(`Handoff saved: ${path} (${lines} line${lines === 1 ? '' : 's'})`);
  return path;
}

async function saveOnly(input: Input): Promise<void> {
  const sid = sessionId(input);
  if (input.flag('no-handoff')) die('compact: --save-only saves a handoff; give one');
  await takeHandoff(input, open(), sid);
  console.log(
    'A checkpoint: no compaction scheduled. It comes back after any compaction; carry on.',
  );
}

// ------------------------------------------------------------------ schedule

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
  const handoff = await takeHandoff(input, db, sid);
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
      `${handoff ? `The handoff is on the board: ${sessionUrl(sid)}. ` : ''}` +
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
  if (input.flag('save-only')) return saveOnly(input);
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
    summary:
      'Save the handoff given on standard input, then compact this session once the turn has ended',
    details: [
      'The handoff comes with the command: on standard input, as a here-document with a quoted ' +
        "delimiter (<<'END_HANDOFF', so the shell changes nothing in it), or --handoff-file " +
        'for a file in the working folder. Vitrine saves it at the path vitrine compact path ' +
        'prints and prints that path; Claude never writes the file itself. Without one it ' +
        `refuses, unless --no-handoff; empty or over ${HANDOFF_MAX_BYTES / 1000} kB it refuses. ` +
        '--save-only saves it and schedules nothing (a checkpoint).',
      "The handoff is added to the session's page. In a Vitrine terminal or a herdr pane a " +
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
      {
        name: 'handoff-file',
        type: 'string',
        metavar: 'FILE',
        help: 'the handoff from a file in the working folder, not standard input',
      },
      { name: 'no-handoff', type: 'boolean', help: 'compact without a handoff' },
      {
        name: 'save-only',
        type: 'boolean',
        help: 'save the handoff as a checkpoint; schedule nothing',
      },
      { name: 'cancel', type: 'boolean', help: 'take back a compaction not typed yet' },
      { name: 'status', type: 'boolean', help: "this session's latest compactions asked for" },
      { name: 'run', type: 'string', metavar: 'ID', help: '(internal) carry out a request' },
    ],
    examples: [
      `vitrine compact "PRJ-123 coupon form: PR open, review next" --continue <<'END_HANDOFF'\n` +
        '# Handoff: PRJ-123 coupon form\n## Next\n1. Review comments on the pull request\n' +
        'END_HANDOFF',
      `vitrine compact --save-only <<'END_HANDOFF' ... END_HANDOFF`,
      'vitrine compact --cancel',
    ],
    run: compact,
  },
];
