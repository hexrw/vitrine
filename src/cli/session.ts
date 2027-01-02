// `vitrine session ...`: Claude Code sessions in terminals the session daemon keeps
// (src/daemon/). The commands talk to the daemon over its socket; list, rename, rm and
// import-herdr also work on the store alone when it is not running.
import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { withArchivedFrom } from '../core/archived-from.ts';
import { usd } from '../core/asks.ts';
import { blockerOf } from '../core/blocked.ts';
import { type Db, open } from '../core/db.ts';
import { sessionDiff } from '../core/diff.ts';
import {
  conversationText,
  deleteHosted,
  findHosted,
  getHosted,
  HostedError,
  type HostedRow,
  hasTerminal,
  listHosted,
  liveRecordOf,
  renameHosted,
  statusOf,
  TERMINAL_ENV,
  toHosted,
  updateHosted,
  withSdkStatus,
} from '../core/hosted.ts';
import { forgetDraft } from '../core/kept-drafts.ts';
import { dropForRemoved } from '../core/lifecycle.ts';
import { setLimitSwitch } from '../core/limit-wake.ts';
import { longHosted } from '../core/long/memory.ts';
import { localUrl } from '../core/paths.ts';
import { heldWhy } from '../core/plan-share.ts';
import { forgetReadMark } from '../core/read-marks.ts';
import { timePrefs } from '../core/reminders.ts';
import { rest } from '../core/rest.ts';
import { reviewPrompt } from '../core/review-text.ts';
import { type NamedComment, namedComments, ReviewError } from '../core/reviews.ts';
import { type HeldStart, newWakeId, wakeLimits } from '../core/schedule.ts';
import { createWake, pendingInFamily } from '../core/schedule-store.ts';
import { withSelfReasons } from '../core/self-control.ts';
import { noteTyped, pressesEnter } from '../core/sent-from.ts';
import {
  type Caps,
  capLine,
  capRefusal,
  runningNow,
  type Starter,
  sessionCaps,
  starterOf,
  teamCap,
} from '../core/session-cap.ts';
import { withThreads } from '../core/session-links.ts';
import {
  PAIR_PER_HOUR,
  pairRefusal,
  runsInside,
  senderOf,
  titleNow,
} from '../core/session-sends.ts';
import { readLive } from '../core/sessions.ts';
import { getSettings } from '../core/settings.ts';
import { mayStartByItself, type PlanAsk } from '../core/start-gate.ts';
import { tellHeld } from '../core/start-held.ts';
import { ensureSession } from '../core/store.ts';
import { teamMessagesDay } from '../core/team-messages.ts';
import { startedByTeam } from '../core/team-money.ts';
import {
  addStarted,
  forgetTeammate,
  type JoinAsk,
  joinProblem,
  joinStarter,
  TeamError,
  type TeamForNew,
  teamForNew,
  teamHolds,
  teamRules,
} from '../core/teams.ts';
import { newSessionPrompt, ticketOf } from '../core/ticket-start.ts';
import { keepStartTicket } from '../core/tickets/start-ticket.ts';
import { whereLine, whereNow, whereOf, wherePhrase } from '../core/where-running.ts';
import { archiveSessions, withLifecycle } from '../daemon/archive.ts';
import { call, DaemonConnection, DaemonError, DaemonUnavailable, hello } from '../daemon/client.ts';
import { SessionDaemon } from '../daemon/daemon.ts';
import { herdrPanes, importHerdr } from '../daemon/herdr.ts';
import { socketPath } from '../daemon/paths.ts';
import {
  modelRefusal,
  PROTOCOL,
  SDK_NO_TERMINAL,
  startOptionsRefusal,
} from '../daemon/protocol.ts';
import { daemonSdk } from '../daemon/sdk-load.ts';
import { stopRunning } from '../daemon/service.ts';
import { type TrustOutcome, watchTrust } from '../daemon/trust.ts';
import { startAsk, stopAsks } from '../server/ask.ts';
import { branchSession } from '../server/branch.ts';
import { resetClock } from '../server/limits.ts';
import { readPlan } from '../server/plan-gate.ts';
import { startKind, switchRefusal } from '../server/start-kind.ts';
import { blockedLine } from '../shared/blocked-words.ts';
import { CLAUDE_MISSING, COMMAND_NOT_FOUND } from '../shared/claude-missing.ts';
import { keyName } from '../shared/session-sends.ts';
import { cleanTitle } from '../shared/session-title.ts';
import { sleepReason } from '../shared/sleep-reason.ts';
import {
  ADD_DIRS_OPTION,
  CLAUDE_DEFAULT,
  checkStartOptions,
  EFFORT_OPTION,
  isDefaultStart,
  OWNER_ONLY,
  PERMISSION_OPTION,
  StartOptionsError,
  startDefaults,
} from '../shared/start-options.ts';
import type {
  DiffResponse,
  HostedBacking,
  HostedBranchResponse,
  HostedSession,
  HostedStartOptions,
  PlanHeld,
  SessionAsk,
  SessionStatus,
} from '../shared/types.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { refuseAtOnce } from './daemon.ts';
import { lastSaid, sdkSeen } from './hosted-status.ts';
import { longWanted, startLong } from './long.ts';
import { askForSelf, cancelSelf, isOwn, SELF_FLAGS, statusSelf } from './self-control.ts';
import { archiveAs, doneAs, sendAs, sentFirst } from './sent-by.ts';

export { runsInside };

const ID_ARG = {
  name: 'id',
  help: 'the session: its id or a prefix of it, or its Claude session id (or a prefix)',
};

/** A record by what the person typed; exits 1 with the reason when none or several match. */
function resolveRow(db: Db, ref: string | undefined): HostedRow {
  try {
    return findHosted(db, ref ?? '');
  } catch (error) {
    if (error instanceof HostedError) die(error.message, 1);
    throw error;
  }
}

/** Calls the daemon; its errors become `vitrine: <message>` with exit code 1. */
async function daemon<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof DaemonUnavailable || error instanceof DaemonError) die(error.message, 1);
    throw error;
  }
}

const short = (id: string | null) => (id ? id.slice(0, 8) : '-');

function sizeOfTerminal(): { cols: number; rows: number } | undefined {
  const { columns, rows } = process.stdout;
  return process.stdout.isTTY && columns && rows ? { cols: columns, rows } : undefined;
}

// ------------------------------------------------------------------ daemon

async function daemonCommand(input: Input): Promise<void> {
  if (input.flag('protocol')) {
    console.log(PROTOCOL);
    return;
  }
  if (input.flag('stop')) {
    await stopDaemon();
    return;
  }
  if (input.flag('check')) {
    const info = await hello();
    if (!info) die(`not running (socket ${socketPath()})`, 1);
    console.log(
      `running: protocol ${info.protocol}${info.bun ? `, Bun ${info.bun}` : ''}, pid ${info.pid}, ` +
        `${info.running} of ${info.sessions} sessions running, socket ${info.socket}`,
    );
    return;
  }
  const ms = (name: string) => {
    const value = Number(process.env[name]);
    return Number.isFinite(value) && value >= 0 ? value : undefined;
  };
  const d = new SessionDaemon({
    wakeGapMs: ms('VITRINE_SESSIONS_WAKE_GAP_MS'),
    aliveMs: ms('VITRINE_SESSIONS_ALIVE_MS'),
    notifyAfterMs: ms('VITRINE_NOTIFY_AFTER_MS'),
    scanMs: ms('VITRINE_SESSIONS_SCAN_MS'),
    envTimeoutMs: ms('VITRINE_SESSIONS_ENV_MS'),
    sdk: daemonSdk,
  });
  try {
    await d.start();
  } catch (error) {
    die(error instanceof Error ? error.message : String(error), 1);
  }
  let stopping = false;
  // Ctrl+C on a daemon run by hand is a stop on purpose; SIGTERM is on purpose only when a stop
  // intent was written first (install.sh, --stop): the machine shutting down sends it too.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => {
      if (stopping) return;
      stopping = true;
      d.stop(signal === 'SIGINT' ? 'interrupt' : null).finally(() => process.exit(0));
    });
  }
}

/**
 * Stops the running daemon on purpose: writes the stop intent, then sends it SIGTERM and waits
 * until it no longer answers. Under launchd or systemd the service starts it again. The owner's
 * alone: a session asks for a restart at a quiet moment.
 */
async function stopDaemon(): Promise<void> {
  refuseAtOnce('stops');
  const info = await hello();
  if (!info) die(`not running (socket ${socketPath()})`, 1);
  const why = await stopRunning(info.pid, 'command');
  if (why) die(why, 1);
  console.log(`stopped on purpose (pid ${info.pid}): no session resumes by itself`);
}

// -------------------------------------------------------------------- list

/** A session that does not run sleeps, as the pages say it, with why (`sleepReason`). */
function endedLine(s: HostedSession): string {
  if (s.archivedFrom) {
    const by = s.archivedFrom.title;
    return `sleeping (archived by ${by ? `the session “${by}”` : 'another session'})`;
  }
  const why = {
    idle: 'idle',
    archived: 'archived',
    'wake-up': 'until its wake-up',
    asked: 'asked for it',
    stopped: 'stopped by you',
    untrusted: 'folder not trusted',
    crashed:
      s.exitCode === COMMAND_NOT_FOUND
        ? `Claude Code not found, code ${COMMAND_NOT_FOUND}`
        : s.exitCode !== null
          ? `crashed, code ${s.exitCode}`
          : 'ended by a signal',
    exited: 'Claude Code exited',
    // The session daemon stopped, or it never ran here: nobody stopped the session itself.
    restart: null,
    never: null,
  }[sleepReason(s) ?? 'never'];
  return why ? `sleeping (${why})` : 'sleeping';
}

function statusLine(s: HostedSession): string {
  const state = stateLine(s);
  return s.blocker ? `${blockedLine({ ...s.blocker, why: null })} (${state})` : state;
}

function stateLine(s: HostedSession): string {
  // Not running here while its Claude session runs in another process: where, as far as known.
  if (s.state !== 'running' && s.liveElsewhere) {
    return whereLine(s.liveWhere).replace(/^R/, 'r');
  }
  if (s.state !== 'running') return endedLine(s);
  if (!s.status && s.dialog === 'trust') return 'asks to trust the folder';
  if (!s.status && s.dialog === 'shell') {
    return `waiting in the shell before Claude starts${s.dialogText ? `: "${s.dialogText}"` : ''}`;
  }
  return s.status ? `${s.status}${s.waitingFor ? ` (${s.waitingFor})` : ''}` : 'running';
}

async function listCommand(input: Input): Promise<void> {
  const sdk = input.flag('sdk');
  const terminal = input.flag('terminal');
  if (sdk && terminal) die('give --sdk or --terminal, not both');
  const long = input.flag('long');
  const brief = input.flag('short');
  if (long && brief) die('give --long or --short, not both');
  const db = open();
  let sessions: HostedSession[];
  let up = true;
  try {
    sessions = withSelfReasons(db, withLifecycle(db, await call('list', {})).map(withSdkStatus));
  } catch (error) {
    if (!(error instanceof DaemonUnavailable)) throw error;
    up = false;
    sessions = listHosted(db).map((row) => toHosted(row));
  }
  // A record not running here whose Claude session runs in another process: where it runs.
  const live = readLive();
  const elsewhere = (s: HostedSession) =>
    s.state !== 'running' && s.claudeSessionId ? live.get(s.claudeSessionId) : undefined;
  await whereNow(sessions.flatMap((s) => elsewhere(s) ?? []));
  sessions = sessions.map((s) => {
    const rec = elsewhere(s);
    return { ...s, liveElsewhere: !!rec, liveWhere: rec ? whereOf(rec) : null };
  });
  // Which were branched from another session, and from which (its id in the fourth column).
  sessions = withThreads(db, withArchivedFrom(db, sessions));
  // Which are long-living (docs/long-living.md): said of them, and the list may be of those alone.
  const living = longHosted(db);
  // And which cannot go on with something (docs/blocked.md).
  const blocked = blockerOf(
    db,
    sessions.flatMap((s) => s.claudeSessionId ?? []),
  );
  sessions = sessions.map((s) => ({
    ...s,
    long: living.has(s.id) ? { mode: 'long' as const } : null,
    blocker: (s.claudeSessionId && blocked.get(s.claudeSessionId)) || null,
  }));
  if (long || brief) sessions = sessions.filter((s) => (s.long !== null) === long);
  // By what they run in; the archived ones are then counted among those.
  if (sdk || terminal) sessions = sessions.filter((s) => hasTerminal(s) === terminal);
  // Archived sessions are out of the list unless asked for.
  const archived = sessions.filter((s) => s.archivedAt != null).length;
  if (input.flag('archived')) sessions = sessions.filter((s) => s.archivedAt != null);
  else if (!input.flag('all')) sessions = sessions.filter((s) => s.archivedAt == null);
  if (input.flag('json')) {
    console.log(JSON.stringify({ daemon: up, sessions }, null, 2));
    return;
  }
  if (!up) console.log('(the session daemon is not running: records only)');
  if (sessions.length === 0) {
    console.log(
      input.flag('archived')
        ? 'no archived sessions'
        : sdk
          ? 'no sessions through the Agent SDK'
          : long
            ? 'no long-living sessions (vitrine session mode long <id> makes one)'
            : 'no sessions (vitrine session new <folder>, or vitrine session import-herdr)',
    );
    if (archived > 0 && !input.flag('archived'))
      console.log(`${archived} archived: --archived lists them`);
    return;
  }
  const rows = sessions.map((s) => [
    short(s.id),
    hasTerminal(s) ? 'terminal' : 'sdk',
    statusLine(s),
    short(s.claudeSessionId),
    s.viewers > 0 ? String(s.viewers) : '',
    `${s.title ?? ''}${s.parentId ? ` (branch of ${short(s.parentId)})` : ''}${s.long ? ' (long-living)' : ''}  ${s.cwd}`,
  ]);
  if (archived > 0 && !input.flag('archived') && !input.flag('all')) {
    rows.push(['', '', `${archived} archived (--archived lists them)`, '', '', '']);
  }
  const head = ['ID', 'KIND', 'STATE', 'CLAUDE', 'VIEW', 'TITLE  FOLDER'];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
  for (const r of [head, ...rows]) {
    console.log(
      r
        .map((cell, i) => (i === r.length - 1 ? cell : cell.padEnd(widths[i] ?? 0)))
        .join('  ')
        .trimEnd(),
    );
  }
}

// ---------------------------------------------------------- archive, unarchive

/**
 * Archives sessions (stopping those that run, gently: they sleep) or brings them back. Works on
 * the records alone when no daemon runs, since then nothing runs. The session that runs the
 * command, named or with no id, is archived once its turn has ended (self-control.ts).
 */
async function archiveCommand(input: Input, archived: boolean): Promise<void> {
  const db = open();
  const refs = input.strs('id');
  if (!archived) {
    const back = refs.map((ref) => resolveRow(db, ref));
    const ids = back.map((row) => row.id);
    // One in the list already is brought back by nobody, and its own is no other's doing.
    const away = back.filter((row) => row.archivedAt != null && !runsInside(row));
    await archiveAs(db, away, () => archiveSessions(db, ids, false), 'unarchive');
    for (const id of ids) console.log(`brought back ${short(id)}`);
    return;
  }
  const rows = refs.map((ref) => resolveRow(db, ref));
  if (input.flag('cancel')) return cancelSelf(db, input, rows);
  if (input.flag('status')) return statusSelf(db, input, rows);
  const others = rows.filter((row) => !isOwn(row));
  if (others.length === 0) return askForSelf(db, input, 'archive');
  // --why never archives another session: the allow rule for it (src/hooks/settings.ts) lets a
  // session run that form with no permission prompt.
  for (const flag of ['why', 'anyway']) {
    if (input.str(flag) !== undefined || input.flag(flag)) {
      die(`--${flag} is for a session archiving itself; leave the ids out`);
    }
  }
  if (others.length < rows.length) {
    die(
      'one of these is the session that runs this: it archives itself on its own, with ' +
        'vitrine session archive --why "<what was finished>" and no ids',
    );
  }
  const ids = others.map((row) => row.id);
  // One archived already is archived by nobody now.
  const fresh = others.filter((row) => row.archivedAt == null);
  await archiveAs(db, fresh, () => archiveSessions(db, ids, true));
  for (const id of ids) console.log(`archived ${short(id)}`);
}

/**
 * The session that runs it goes to sleep once its turn has ended (self-control.ts). An id is only
 * for the owner's --status and --cancel.
 */
function sleepCommand(input: Input): void {
  const db = open();
  const ref = input.str('id');
  const named = ref ? [resolveRow(db, ref)] : [];
  if (input.flag('cancel')) cancelSelf(db, input, named);
  else if (input.flag('status')) statusSelf(db, input, named);
  else if (ref) {
    die(
      'an id goes with --status or --cancel only; to put another session to sleep: ' +
        `vitrine session stop ${ref}`,
    );
  } else askForSelf(db, input, 'sleep');
}

// --------------------------------------------------------------------- new

/** How often `--wait` asks again; tests make it short. */
const waitMs = () => Number(process.env.VITRINE_START_POLL_MS) || 5000;

/**
 * Whether a session may be started now: the caps on running sessions, and for one started from
 * inside a Claude Code session the gate of all that starts by itself (src/core/start-gate.ts). This
 * machine's load is waited out with `wait`; what the plan's kept share holds is kept for later
 * (keepStart). The owner at a shell is only told of the load.
 */
async function mayStart(caps: Caps, wait: boolean, start: HeldStart): Promise<Starter> {
  const db = open();
  const starter = starterOf(senderOf(db, { id: '', claudeSessionId: null, title: null }));
  const plan: PlanAsk = starter === 'owner' ? () => null : await readPlan(db);
  // A session of a paused team starts nothing either.
  const caller = starter.startsWith('session:') ? starter.slice('session:'.length) : '';
  const asked = () => mayStartByItself('session', Date.now(), plan, teamHolds(db).get(caller));
  const what = `a new session a session asked for (${start.title ?? start.cwd})`;
  let hold = asked();
  if (hold?.why === 'team-paused') {
    die(`${hold.words}: nothing was started, and nothing is queued. Do the work here.`, 2);
  }
  if (hold && starter === 'owner') console.error(`${hold.words}: started all the same`);
  else if (hold?.why === 'load') {
    tellHeld(db, hold, what, Date.now(), !wait);
    if (!wait) {
      die(
        `held: ${hold.words}. Nothing was started and nothing is queued. Do the work here, or run this again with --wait and run_in_background: true: it starts the session once the machine has room.`,
        2,
      );
    }
    console.log(`held: ${hold.words}; starts once the machine has room`);
    while (hold?.why === 'load') {
      await rest(waitMs());
      hold = asked();
      if (hold?.why === 'load') tellHeld(db, hold, what);
    }
  }
  if (hold?.why === 'plan-share') keepStart(db, start, hold.plan);
  if (starter === 'owner' && caps.all === 0) return starter;
  const running = runningNow(db, await daemon(() => call('list', {})));
  const over = capRefusal(caps, running, starter, teamCap(db, running, starter));
  if (over) die(over, 2);
  return starter;
}

async function newCommand(input: Input): Promise<void> {
  const folder = resolve(input.str('folder') ?? '.');
  try {
    if (!statSync(folder).isDirectory()) die(`not a folder: ${folder}`, 1);
  } catch {
    die(`no such folder: ${folder}`, 1);
  }
  if (input.flag('carry-on') && insideSession()) {
    die(
      'whether a session carries on by itself after a plan limit is the owner’s to say: in its menu, Carry on after a limit',
      1,
    );
  }
  const size = sizeOfTerminal();
  const model = input.str('model')?.trim() || null;
  if (model) {
    // An older daemon ignores the model and would start the default one: asked first.
    const refused = modelRefusal(model, await hello());
    if (refused) die(refused, 1);
  }
  const settings = getSettings(open());
  const defaults = startDefaults(settings);
  const startOptions = startOptionsOf(input, defaults);
  if (!isDefaultStart(startOptions ?? defaults)) {
    // A daemon that would start claude without them is not asked: refused in words instead.
    const refused = startOptionsRefusal(startOptions ?? defaults, await hello());
    if (refused) die(refused, 1);
  }
  const { backing, refused: notSdk } = await startKind({
    asked: askedKindOf(input),
    cwd: folder,
    options: startOptions ?? defaults,
    settings,
    hello: () => hello(),
  });
  if (notSdk) die(notSdk, 1);
  // A ticket named and no --prompt: its first prompt, made as the create route makes it.
  const typed = input.str('prompt') ?? null;
  const resume = input.str('resume') ?? null;
  const ticket = input.str('ticket')?.trim() || null;
  const prompt = newSessionPrompt(open(), {
    typed,
    resume,
    ticket,
    start: !input.flag('no-start'),
    cwd: folder,
  });
  const long = longWanted(input, settings.longDefault === true);
  const team = teamAsked(input, settings);
  const caps = sessionCaps(settings);
  const starter = await mayStart(caps, input.flag('wait'), {
    cwd: folder,
    title: input.str('title') ?? null,
    prompt,
    resume,
    model,
    backing,
    team: team.join,
    ticket: ticketOf(open(), ticket, folder),
  });
  const askedAt = Date.now();
  const session = await daemon(() =>
    call('create', {
      cwd: folder,
      title: input.str('title') ?? null,
      prompt,
      resume,
      ...(model ? { model } : {}),
      ...(startOptions ? { startOptions } : {}),
      ...(backing === 'chat' ? { backing } : {}),
      ...size,
      sshAuthSock: process.env.SSH_AUTH_SOCK ?? null,
    }),
  );
  keepStartTicket(open(), session.id, ticketOf(open(), ticket, folder));
  const started = getHosted(open(), session.id);
  if (input.flag('carry-on')) setLimitSwitch(open(), session.id, true);
  if (started) sentFirst(open(), started, prompt, askedAt);
  const joined = joinTeam(team, session.id, prompt, settings);
  if (long) startLong(open(), session.id, resume, input.str('purpose') ?? null);
  const pid = session.pid === null ? '' : ` (pid ${session.pid})`;
  console.log(`started ${session.id}${pid} in ${session.cwd}`);
  if (starter !== 'owner') {
    const running = runningNow(open(), await daemon(() => call('list', {})));
    console.log(capLine(caps, running, starter, teamCap(open(), running, starter)));
  }
  if (joined) console.log(joined);
  if (prompt && prompt !== typed) console.log(`starts on the ticket: ${prompt}`);
  if (backing === 'chat') {
    // No terminal to attach to, and none that asks about the folder: it was checked before.
    console.log(`runs through the Agent SDK, without a terminal: open it at ${localUrl()}`);
    return;
  }
  console.log(`attach: vitrine session attach ${short(session.id)}`);
  await trustCheck(session.id, input.flag('trust'));
}

interface TeamAsked {
  /** A session's own team; null: as the setting teamJoinStarted says. */
  join: JoinAsk;
  /** The team the owner named. */
  named: TeamForNew | null;
}

/** What --team, --in-team and --no-team ask for, refused before anything starts. */
function teamAsked(input: Input, settings: ReturnType<typeof getSettings>): TeamAsked {
  const [own, none, named] = [input.flag('team'), input.flag('no-team'), input.str('in-team')];
  if (Number(own) + Number(none) + Number(named !== undefined) > 1) {
    die('give one of --team, --in-team and --no-team');
  }
  if (named !== undefined) {
    if (insideSession())
      die('only the owner names a team with --in-team; --team is this session’s own', 2);
    try {
      return { join: 'none', named: teamForNew(open(), { id: named }, settings) };
    } catch (error) {
      if (error instanceof TeamError) die(error.message, 1);
      throw error;
    }
  }
  if (own) {
    const caller = senderOf(open(), { id: '', claudeSessionId: null, title: null });
    if (caller.by === 'owner')
      die('--team is for a session’s own team: name one with --in-team <id>');
    const problem = joinProblem(open(), caller, teamRules(settings));
    if (problem) die(`not started: ${problem}`, 2);
  }
  return { join: own ? 'own' : none ? 'none' : null, named: null };
}

/** The session just started into its team, and the line that says so; null for none. */
function joinTeam(
  asked: TeamAsked,
  id: string,
  prompt: string | null,
  settings: ReturnType<typeof getSettings>,
): string | null {
  const db = open();
  if (asked.named) {
    return addStarted(db, asked.named, id, prompt, settings)
      ? 'it is in the team'
      : 'it is in no team';
  }
  const caller = senderOf(db, { id, claudeSessionId: null, title: null });
  const team = joinStarter(db, caller, id, asked.join, prompt, teamRules(settings));
  if (team) startedByTeam(db, team.id, id);
  return team && `in the team “${team.name}” with this session: vitrine team`;
}

/** Held for the plan's limits: not started now. Not a failure (1) nor a refusal (2). */
const EXIT_HELD = 3;

/**
 * A start from inside a session that the plan's kept share holds (docs/scheduling.md): it is kept
 * as a wake-up of the session that asks, which starts it once there is room, and the command ends
 * with when. One Vitrine does not run, or with its wake-ups all taken, is told to come back.
 */
function keepStart(db: ReturnType<typeof open>, start: HeldStart, held: PlanHeld): never {
  const now = Date.now();
  const settings = getSettings(db);
  const prefs = timePrefs(settings);
  const why = heldWhy(held, 'the owner');
  const until = held.until === null ? null : resetClock(held.until, now, prefs);
  const terminal = process.env[TERMINAL_ENV];
  const row = terminal ? getHosted(db, terminal) : null;
  const sid = process.env.CLAUDE_CODE_SESSION_ID || row?.claudeSessionId || null;
  const limits = wakeLimits(settings);
  const pending = row && sid ? pendingInFamily(db, { hostedId: row.id, sessionId: sid }) : 0;
  if (!row || !sid || !limits.on || pending >= limits.pendingPerSession) {
    die(
      `not started: ${why}. ${until ? `Ask again after ${until}` : 'Ask again later'}, or do the work in this session if it cannot wait.`,
      EXIT_HELD,
    );
  }
  ensureSession(db, sid, { cwd: process.cwd() });
  const id = newWakeId();
  createWake(
    db,
    {
      id,
      action: 'wake',
      hostedId: row.id,
      sessionId: sid,
      at: now,
      note: `Start ${start.title ?? start.cwd}${start.prompt ? `: ${start.prompt.slice(0, 200)}` : ''}`,
      chain: 0,
      payload: { as: 'start', by: 'session', sleeps: false, start },
    },
    now,
  );
  die(
    `held, not started yet: ${why}. It starts by itself ${until ? `at ${until}` : 'once the plan has room'} (${id}); the owner is told. Do not start it again: vitrine wake --list shows it, vitrine wake --cancel ${id} drops it.`,
    EXIT_HELD,
  );
}

/**
 * What `--sdk` or `--terminal` asks for; null with neither (the setting startBacking says). The
 * owner's to choose, as the start options: refused inside a Claude Code session.
 */
export function askedKindOf(
  input: Pick<Input, 'flag'>,
  env: Record<string, string | undefined> = process.env,
): HostedBacking | null {
  const sdk = input.flag('sdk');
  const terminal = input.flag('terminal');
  if (!sdk && !terminal) return null;
  if (sdk && terminal) die('give --sdk or --terminal, not both');
  const long = input.flag('long');
  const brief = input.flag('short');
  if (long && brief) die('give --long or --short, not both');
  if (env[TERMINAL_ENV] || env.CLAUDE_CODE_SESSION_ID) die(OWNER_ONLY, 1);
  return sdk ? 'chat' : 'terminal';
}

/**
 * The start options `vitrine session new`'s flags ask for: the defaults with each flag given in
 * place of its option (`default` for Claude Code's own; --add-dir in place of the default
 * folders), checked; undefined when no flag is given (the daemon fills in the defaults). Inside
 * a Claude Code session, hosted or not, the flags are refused: the options are the owner's to
 * choose.
 */
export function startOptionsOf(
  input: Pick<Input, 'str' | 'strs'>,
  defaults: HostedStartOptions,
  env: Record<string, string | undefined> = process.env,
): HostedStartOptions | undefined {
  const mode = input.str(PERMISSION_OPTION.flag)?.trim();
  const effort = input.str(EFFORT_OPTION.flag)?.trim();
  const dirs = input.strs(ADD_DIRS_OPTION.flag);
  if (mode === undefined && effort === undefined && dirs.length === 0) return undefined;
  // Inside any Claude Code session (one Vitrine runs, or one in a terminal), an agent asks.
  if (env[TERMINAL_ENV] || env.CLAUDE_CODE_SESSION_ID) die(OWNER_ONLY, 1);
  const record: Record<string, unknown> = { ...defaults };
  if (mode !== undefined) record.permissionMode = mode || CLAUDE_DEFAULT;
  if (effort !== undefined) record.effort = effort || CLAUDE_DEFAULT;
  if (dirs.length > 0) record.addDirs = dirs.map((d) => resolve(d));
  try {
    return checkStartOptions(record);
  } catch (error) {
    if (error instanceof StartOptionsError) die(`start options: ${error.message}`, 1);
    throw error;
  }
}

/**
 * Watches a new session until Claude is up, or shows its folder trust dialog (a folder Claude
 * Code has not been told to trust). With `answer`, chooses the dialog's "Yes" and presses Enter
 * once it is seen chosen; otherwise says in one line that the session waits there (see
 * daemon/trust.ts). A login shell that waits on the owner before Claude is up is named in one
 * line too; with `answer` the watch goes on until Claude comes up.
 */
async function trustCheck(id: string, answer: boolean): Promise<TrustOutcome> {
  const inShell = (line: string | null) =>
    `the session waits in the shell before Claude starts${line ? ` ("${line}")` : ''}: ` +
    `answer it with vitrine session attach ${short(id)}`;
  const outcome = await daemon(() =>
    watchTrust(open(), id, answer, {
      // With --trust the watch goes on: the dialog is answered once Claude is up.
      onShell: (line) =>
        console.log(
          answer
            ? `${inShell(line)}; the trust dialog is answered once Claude shows it`
            : inShell(line),
        ),
    }),
  );
  if (outcome === 'asks') {
    console.log(
      `the session waits at Claude Code's folder trust dialog: answer it with ` +
        `vitrine session attach ${short(id)}` +
        (answer ? ' (its Yes could not be seen chosen)' : ', or start sessions here with --trust'),
    );
  } else if (outcome === 'trusted') {
    console.log("trusted the folder (Claude Code's trust dialog asked)");
  } else if (outcome === 'ended') {
    const why = startFailure(getHosted(open(), id));
    if (why) die(why, 1);
  }
  return outcome;
}

/**
 * Watches a session a command woke, as trustCheck does a new one, and stops the command with the
 * reason when it ended before Claude was up. One without a terminal the daemon checked already.
 */
async function wokenCheck(id: string): Promise<void> {
  if ((await trustCheck(id, false)) !== 'ended') return;
  die(`Claude Code ended as it started. What it printed: vitrine session read ${short(id)}`, 1);
}

/** Why a session that ended before Claude was up did not start, and what to do; null for none. */
export function startFailure(
  row: Pick<HostedRow, 'id' | 'exitReason' | 'exitCode'> | null,
): string | null {
  if (row?.exitReason !== 'crashed') return null;
  const ref = short(row.id);
  if (row.exitCode === COMMAND_NOT_FOUND) {
    return `${CLAUDE_MISSING} This session then starts with: vitrine session wake ${ref}`;
  }
  const how = row.exitCode === null ? 'a signal ended it' : `it ended with code ${row.exitCode}`;
  return `Claude Code did not start: ${how}. What it printed: vitrine session read ${ref}`;
}

// ------------------------------------------------------------------ attach

/** ^\ and the like: the byte a control key sends. */
export function parseDetachKey(text: string): number {
  const char = (/^\^(.)$/.exec(text) ?? /^(?:ctrl|c)-(.)$/i.exec(text))?.[1];
  const code = char ? char.toUpperCase().charCodeAt(0) : -1;
  if (code < 0x40 || code > 0x5f) {
    die(`--detach-key: a control key such as ^\\ or ^], got '${text}'`);
  }
  return code - 0x40;
}

/** Leaves the modes a program may have set, so the terminal is usable after detaching. */
const RESTORE =
  '\x1b[?25h\x1b[?2004l\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?1004l' +
  '\x1b[>4;0m\x1b[<u\x1b[0m';

/**
 * Follows whether a stream left the terminal on the alternate screen, so detaching leaves it
 * only then (leaving it when not on it would also move the cursor to a saved position).
 */
export class AltScreen {
  on = false;

  see(bytes: Uint8Array): void {
    const text = Buffer.from(bytes).toString('latin1');
    const re = new RegExp(`${String.fromCharCode(27)}\\[\\?(?:1049|1047|47)([hl])`, 'g');
    for (let m = re.exec(text); m; m = re.exec(text)) this.on = m[1] === 'h';
  }
}

/** Why no session attaches, to itself neither: what is typed there is recorded nowhere. */
const OWNER_ATTACHES =
  'only the owner opens a session in a terminal, with vitrine session attach outside a Claude Code session: to send it something use vitrine session prompt or keys, which record who sent it; to see its screen, vitrine session read';

async function attachCommand(input: Input): Promise<void> {
  if (insideSession()) die(OWNER_ATTACHES, 1);
  const stdin = process.stdin;
  if (!stdin.isTTY || !process.stdout.isTTY) die('attach needs a terminal (stdin and stdout)', 1);
  const db = open();
  const row = resolveRow(db, input.str('id'));
  if (!hasTerminal(row)) die(SDK_NO_TERMINAL, 1);
  const detachKey = parseDetachKey(input.str('detach-key') ?? '^\\');
  const readOnly = input.flag('read-only');
  const alt = new AltScreen();
  let exitCode = 0;
  let note = '';
  let done: () => void = () => {};
  const finished = new Promise<void>((r) => {
    done = r;
  });
  const conn = await daemon(() =>
    DaemonConnection.open({
      message: (m) => {
        if (m.t === 'exit') {
          const how = m.stopped
            ? 'was stopped'
            : m.signal
              ? `ended by ${m.signal}`
              : `exited (code ${m.code})`;
          note =
            !m.stopped && m.code === COMMAND_NOT_FOUND
              ? `${CLAUDE_MISSING} This session then starts with: vitrine session wake ${short(row.id)}`
              : `the session ${how}; wake it with: vitrine session wake ${short(row.id)}`;
          conn.close();
        } else if (m.t === 'removed') {
          note = 'the session was removed';
          conn.close();
        } else if (m.t === 'error') {
          note = m.message;
          exitCode = 1;
          conn.close();
        } else if (m.t === 'attached' && m.session.state !== 'running') {
          note = `the session is ${m.session.state}; this is its last screen (vitrine session attach --wake ${short(row.id)} resumes it)`;
        }
      },
      output: (bytes) => {
        alt.see(bytes);
        process.stdout.write(bytes);
      },
      screen: (bytes) => {
        // The snapshot sets the alternate screen again when the program is on it.
        process.stdout.write(`${alt.on ? '\x1b[?1049l' : ''}\x1b[!p\x1b[H\x1b[2J`);
        alt.on = false;
        alt.see(bytes);
        process.stdout.write(bytes);
      },
      close: () => done(),
    }),
  );
  const size = sizeOfTerminal();
  conn.send({
    t: 'attach',
    session: row.id,
    ...size,
    wake: input.flag('wake') ? 'any' : true,
    readOnly,
  });
  stdin.setRawMode(true);
  stdin.resume();
  // Typed here, not in a view of the page: its prompt hook asks where (docs/sent-from.md).
  const typed = (keys: Uint8Array) => {
    if (pressesEnter(keys)) noteTyped(db, row.id, { kind: 'terminal' });
    conn.input(keys);
  };
  stdin.on('data', (chunk: Buffer | string) => {
    const data = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    const at = data.indexOf(detachKey);
    if (at >= 0) {
      if (at > 0 && !readOnly) typed(data.subarray(0, at));
      note = note || `detached from ${short(row.id)}`;
      conn.send({ t: 'detach' });
      conn.close();
      return;
    }
    if (!readOnly) typed(data);
  });
  const onResize = () => {
    const now = sizeOfTerminal();
    if (now) conn.send({ t: 'resize', ...now });
  };
  process.on('SIGWINCH', onResize);
  await finished;
  process.off('SIGWINCH', onResize);
  stdin.setRawMode(false);
  stdin.pause();
  process.stdout.write(`${alt.on ? '\x1b[?1049l' : ''}${RESTORE}\r\n`);
  if (note) process.stderr.write(`vitrine: ${note}\n`);
  process.exitCode = exitCode;
  // stdin keeps the event loop alive otherwise
  process.exit(exitCode);
}

// ------------------------------------------------------------ prompt, keys

const KEYS: Record<string, string> = {
  enter: '\r',
  return: '\r',
  tab: '\t',
  'shift-tab': '\x1b[Z',
  btab: '\x1b[Z',
  esc: '\x1b',
  escape: '\x1b',
  space: ' ',
  backspace: '\x7f',
  bs: '\x7f',
  delete: '\x1b[3~',
  del: '\x1b[3~',
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  left: '\x1b[D',
  home: '\x1b[H',
  end: '\x1b[F',
  pageup: '\x1b[5~',
  pagedown: '\x1b[6~',
};

/** The bytes of one key: a name from KEYS, ctrl-x / C-x, alt-x / M-x, or one character. */
export function keyBytes(name: string): string {
  const named = KEYS[name.toLowerCase()];
  if (named !== undefined) return named;
  const ctrl = /^(?:ctrl-|c-|\^)(.)$/i.exec(name)?.[1];
  if (ctrl) {
    const code = ctrl.toUpperCase().charCodeAt(0);
    if (code >= 0x40 && code <= 0x5f) return String.fromCharCode(code - 0x40);
  }
  const alt = /^(?:alt-|m-)(.+)$/i.exec(name)?.[1];
  if (alt) return `\x1b${keyBytes(alt)}`;
  if ([...name].length === 1) return name;
  return die(
    `keys: unknown key '${name}' (names: ${Object.keys(KEYS).join(', ')}, ctrl-x, alt-x, or one character)`,
  );
}

async function keysCommand(input: Input): Promise<void> {
  const db = open();
  const row = resolveRow(db, input.str('id'));
  const given = input.strs('key');
  const data = given.map((k) => keyBytes(k)).join('');
  // Without a terminal only a lone Esc means something: it interrupts the turn.
  if (!hasTerminal(row) && data !== '\x1b') die(SDK_NO_TERMINAL, 1);
  await daemon(() =>
    sendAs(db, row, { via: 'keys', keys: given.map(keyName) }, () =>
      call('send', { id: row.id, data }),
    ),
  );
}

/** The daemon presses Enter just before it answers `prompt`: this much earlier at most. */
const ENTER_SLACK_MS = 100;
/** How long `prompt` waits for Claude to take a prompt up, by default. */
const ACCEPT_DEFAULT_S = 10;

async function promptCommand(input: Input): Promise<void> {
  const db = open();
  const row = resolveRow(db, input.str('id'));
  let text = input.str('text') ?? '';
  if (text === '-') text = await Bun.stdin.text();
  await typePrompt(db, row, text, input);
}

/** Types `text` into a session under the caller's name, and waits as the options say. */
async function typePrompt(db: Db, row: HostedRow, text: string, input: Input): Promise<void> {
  const until = input.flag('wait') ? untilSet(input) : null;
  const timeout = timeoutMs(input);
  const acceptMs = Math.max(0, (input.num('accept-timeout') ?? ACCEPT_DEFAULT_S) * 1000);
  const claudeBefore = row.claudeSessionId;
  const sender = senderOf(db, row);
  const over = pairRefusal(db, row, sender, {
    hour: PAIR_PER_HOUR,
    day: teamMessagesDay(getSettings(db)),
  });
  if (over) die(over, 1);
  await daemon(async () => {
    try {
      await sendAs(db, row, { via: 'prompt', text }, () =>
        call('prompt', { id: row.id, text, force: input.flag('force') }),
      );
    } catch (error) {
      // A sleeping session is woken for it: one that ended again while starting says why.
      const now = getHosted(db, row.id);
      const why = now && now.exitedAt !== row.exitedAt ? startFailure(now) : null;
      if (why && row.state !== 'running') die(`the prompt was not sent. ${why}`, 1);
      throw error;
    }
  });
  // When Enter was pressed: the daemon records it; one that does not is close enough by now.
  const enteredAt = Math.max(Date.now() - ENTER_SLACK_MS, getHosted(db, row.id)?.promptedAt ?? 0);
  updateHosted(db, row.id, { promptedAt: enteredAt });
  if (!(await takenUp(db, row.id, enteredAt, claudeBefore, acceptMs))) {
    die(
      `the prompt was not taken up within ${acceptMs / 1000} s: Claude still says ` +
        `${stateNow(db, row.id)} (vitrine session read ${short(row.id)} shows the screen)`,
      1,
    );
  }
  if (!until) return;
  await finishWait(db, row.id, until, timeout, false);
}

/** `path:12-18 words`, `path:12 words`, or `path words` for the whole file. */
export function commentAsked(given: string): NamedComment {
  const m = /^(\S+?)(?::(\d+)(?:-(\d+))?)?\s+(\S[\s\S]*)$/.exec(given.trim());
  if (!m) die(`expected "PATH:FROM-TO words" (or PATH:LINE, or PATH alone), not ${given}`);
  const from = m[2] ? Number(m[2]) : null;
  return { path: m[1] ?? '', from, to: m[3] ? Number(m[3]) : from, text: m[4] ?? '' };
}

const REVIEW_FILES = 40;

/** What a session changed, per repository: where to look, for who is about to review it. */
function changesSaid(diff: DiffResponse): string {
  const lines: string[] = [];
  for (const r of diff.repositories ?? [diff]) {
    if (r.state !== 'ready') continue;
    const base = r.baseSha ? `, ${r.baseSha.slice(0, 12)}..${(r.headSha ?? '').slice(0, 12)}` : '';
    lines.push(`${r.repository ?? '?'}${r.branch ? ` (${r.branch}${base})` : ''}`);
    const files = [
      ...r.files.map((f) => `  ${f.path}  +${f.added ?? '-'} -${f.removed ?? '-'}`),
      ...r.uncommitted.map((f) => `  ${f.path}  not committed`),
    ];
    lines.push(...files.slice(0, REVIEW_FILES));
    if (files.length > REVIEW_FILES) lines.push(`  and ${files.length - REVIEW_FILES} more`);
  }
  return lines.length > 0 ? lines.join('\n') : 'this session has no changes on record';
}

async function reviewCommand(input: Input): Promise<void> {
  const db = open();
  const row = resolveRow(db, input.str('id'));
  if (!row.claudeSessionId) die('this session has not started yet: it changed nothing', 1);
  const asked = input.strs('comment').map(commentAsked);
  if (asked.length === 0) {
    console.log(changesSaid(await sessionDiff(db, row.claudeSessionId)));
    console.log('comment with -m "PATH:FROM-TO words", once for each comment');
    return;
  }
  const sender = senderOf(db, row);
  if (sender.by === 'self') die('a session does not review itself this way: change the files', 1);
  const text = await namedComments(db, row.claudeSessionId, asked)
    .then((comments) =>
      reviewPrompt(
        comments,
        sender.by === 'owner' ? undefined : (sender.title ?? sender.sessionId ?? 'unnamed'),
      ),
    )
    .catch((error) => {
      if (error instanceof ReviewError) die(error.message, 1);
      throw error;
    });
  if (input.flag('dry-run')) return console.log(text);
  await typePrompt(db, row, text, input);
  console.log(`sent ${asked.length === 1 ? 'a comment' : `${asked.length} comments`}`);
}

/**
 * Whether Claude took a prompt up: it went busy or waiting, its status or its session changed
 * after `since` (a quick command such as /clear may never look busy), or it exited (/exit).
 */
async function takenUp(
  db: Db,
  id: string,
  since: number,
  claudeBefore: string | null,
  timeout: number,
): Promise<boolean> {
  const end = Date.now() + timeout;
  for (;;) {
    const row = getHosted(db, id);
    if (row?.state !== 'running') return true;
    // Without a terminal the daemon's answer says it: the message is Claude's, or in its queue.
    if (!hasTerminal(row)) return true;
    const live = liveRecordOf(row, readLive());
    const status = statusOf(live);
    if (status === 'busy' || status === 'waiting') return true;
    if (live && (live.statusAt ?? live.updatedAt ?? 0) >= since) return true;
    if (live && claudeBefore !== null && live.sessionId !== claudeBefore) return true;
    if (Date.now() >= end) return false;
    await rest(100);
  }
}

// -------------------------------------------------------------------- wait

type Until = SessionStatus | 'exited';
const UNTIL: readonly Until[] = ['idle', 'waiting', 'busy', 'exited'];

function untilSet(input: Input): Set<Until> {
  const given = input.strs('until');
  const set = new Set<Until>();
  for (const word of given.length > 0 ? given : ['idle', 'waiting']) {
    const known = UNTIL.find((u) => u === word);
    if (!known) die(`--until: one of ${UNTIL.join(', ')}, got '${word}'`);
    else set.add(known);
  }
  return set;
}

function timeoutMs(input: Input): number {
  const seconds = input.num('timeout');
  return seconds === undefined ? Number.POSITIVE_INFINITY : Math.max(0, seconds * 1000);
}

/** A prompt counts as just sent for this long: until its status changes, a wait looks past it. */
const PROMPT_PENDING_MS = 60_000;

interface Seen {
  state: Until | 'starting' | 'gone';
  /** When Claude last set its status (statusUpdatedAt); 0 when unknown. */
  changedAt: number;
  /** When a prompt was last submitted; null when never. */
  promptedAt: number | null;
}

/** The session now: Claude's status while running, `exited` once it is not. */
function observe(db: Db, id: string): Seen {
  const row = getHosted(db, id);
  if (!row) return { state: 'gone', changedAt: 0, promptedAt: null };
  if (row.state !== 'running') {
    return { state: 'exited', changedAt: row.exitedAt ?? 0, promptedAt: row.promptedAt };
  }
  const live = liveRecordOf(row, readLive());
  return {
    state: statusOf(live) ?? 'starting',
    changedAt: live?.statusAt ?? live?.updatedAt ?? 0,
    promptedAt: row.promptedAt,
  };
}

const stateNow = (db: Db, id: string) => observe(db, id).state;

/**
 * Polls until the state is one of `until`; 'timeout' or the state reached. A state counts only
 * when it is news:
 *   - after a prompt (one submitted in the last minute), a status Claude set before it is the
 *     old one: `wait --until idle` right after `prompt` waits for the turn the prompt started;
 *   - with `next`, the state must be reached after the wait began: one the session is in when
 *     it starts counts only once it has left it.
 * Exiting always counts.
 */
export async function waitFor(
  db: Db,
  id: string,
  until: Set<string>,
  timeout: number,
  next: boolean,
): Promise<string> {
  const started = Date.now();
  const end = started + timeout;
  let left = false;
  for (;;) {
    const seen = (await sdkSeen(db, id)) ?? observe(db, id);
    if (seen.state === 'gone' || seen.state === 'exited') return seen.state;
    if (!until.has(seen.state)) left = true;
    else {
      const pending =
        seen.promptedAt !== null &&
        Date.now() - seen.promptedAt < PROMPT_PENDING_MS &&
        seen.changedAt < seen.promptedAt;
      const fresh = left || (next ? seen.changedAt > started : !pending);
      if (fresh) return seen.state;
    }
    if (Date.now() >= end) return 'timeout';
    await rest(Math.min(300, Math.max(10, end - Date.now())));
  }
}

async function finishWait(
  db: Db,
  id: string,
  until: Set<Until>,
  timeout: number,
  next: boolean,
): Promise<void> {
  const state = await waitFor(db, id, until, timeout, next);
  if (state === 'timeout') {
    die(`timed out (${(await sdkSeen(db, id))?.state ?? stateNow(db, id)})`, 1);
  }
  if (state === 'gone') die('the session was removed', 1);
  if (state === 'exited' && !until.has('exited')) die('the session exited', 1);
  console.log(state);
}

async function waitCommand(input: Input): Promise<void> {
  const db = open();
  const row = resolveRow(db, input.str('id'));
  await finishWait(db, row.id, untilSet(input), timeoutMs(input), input.flag('next'));
}

// -------------------------------------------------------- read, stop, wake

async function readCommand(input: Input): Promise<void> {
  const row = resolveRow(open(), input.str('id'));
  const lines = input.num('lines');
  const result = await daemon(() => call('read', { id: row.id, ...(lines ? { lines } : {}) }));
  // Without a terminal it is Claude's last reply, with no box or status lines to leave out.
  const text =
    input.flag('conversation') && hasTerminal(row) ? conversationText(result.text) : result.text;
  const said = text || lastSaid(open(), row);
  if (said) console.log(said);
}

async function stopCommand(input: Input): Promise<void> {
  const db = open();
  const row = resolveRow(db, input.str('id'));
  // Its own terminal: stopped now, the command would end with it in the middle of its turn.
  if (isOwn(row)) return askForSelf(db, input, 'sleep');
  const running = row.state === 'running';
  const stop = () => call('stop', { id: row.id });
  // One that does not run is not stopped by this: no record of who.
  const session = await daemon(() => (running ? sendAs(db, row, { via: 'stop' }, stop) : stop()));
  // Asked to stop, it stopped: the code Claude Code ends with when hung up (129) is no news.
  if (running && session.state !== 'running') console.log(`${short(session.id)} stopped`);
  else if (running) console.log(`${short(session.id)} still running`);
  else console.log(`${short(session.id)} was not running: ${endedLine(session)}`);
}

async function wakeCommand(input: Input): Promise<void> {
  const db = open();
  const row = resolveRow(db, input.str('id'));
  const wake = () =>
    call('wake', {
      id: row.id,
      ...sizeOfTerminal(),
      sshAuthSock: process.env.SSH_AUTH_SOCK ?? null,
    });
  // One that runs is not woken by this: no record of who.
  const session = await daemon(() =>
    row.state === 'running' ? wake() : doneAs(db, row, { via: 'wake' }, wake),
  );
  if (row.state !== 'running' && hasTerminal(session)) await wokenCheck(session.id);
  console.log(
    `${short(session.id)} running (pid ${session.pid})` +
      (session.claudeSessionId ? `, resuming ${session.claudeSessionId}` : ''),
  );
}

/** Why a session may not switch itself: the switch ends the process that runs the command. */
const NOT_ITSELF =
  'A session cannot switch itself: that would stop the Claude Code that runs this command. Ask the owner to do it.';

/** Why it switches no other: what a session runs in is the owner's choice, as --sdk is. */
const OWNER_SWITCHES =
  'only the owner moves a session between a terminal and the Agent SDK: with vitrine session switch outside a Claude Code session';

async function switchCommand(input: Input): Promise<void> {
  const row = resolveRow(open(), input.str('id'));
  const to: HostedBacking = input.str('to') === 'sdk' ? 'chat' : 'terminal';
  if (runsInside(row)) die(NOT_ITSELF, 1);
  if (insideSession()) die(OWNER_SWITCHES, 1);
  const settings = getSettings(open());
  const refused = await switchRefusal({ to, cwd: row.cwd, settings, hello: () => hello() });
  if (refused) die(refused, 1);
  const done = await daemon(() => call('switchBacking', { id: row.id, to }));
  if (!done.ok) die(done.why, 1);
  const { state } = await daemon(() => call('get', { id: row.id }));
  // The login shell's PATH decides there; the Agent SDK's sessions find Claude Code elsewhere too.
  if (to === 'terminal' && state === 'running') await wokenCheck(row.id);
  console.log(
    `${short(row.id)} ${state === 'running' ? 'runs' : 'sleeps; it wakes'} ` +
      (to === 'chat' ? 'through the Agent SDK, without a terminal' : 'in a terminal'),
  );
}

/** Whether the command runs in a Claude Code session or in a terminal Vitrine gave one. */
const insideSession = (env: Record<string, string | undefined> = process.env): boolean =>
  !!(env.CLAUDE_CODE_SESSION_ID || env[TERMINAL_ENV]);

/** Why a session branches none, itself included: a branch starts a Claude Code, which costs. */
const OWNER_BRANCHES =
  'only the owner branches a session: with Branch in its menu, or with vitrine session branch outside a Claude Code session';

async function branchCommand(input: Input): Promise<void> {
  if (insideSession()) die(OWNER_BRANCHES, 2);
  let done: HostedBranchResponse;
  try {
    done = await daemon(() =>
      branchSession(
        { db: open(), sshAuthSock: process.env.SSH_AUTH_SOCK ?? null },
        {
          ref: input.str('id') ?? '',
          at: input.str('at') ?? null,
          name: input.str('name') ?? null,
          prompt: input.str('prompt') ?? null,
        },
      ),
    );
  } catch (error) {
    if (error instanceof HostedError) die(error.message, 1);
    throw error;
  }
  const { session, parentId, cut } = done;
  console.log(`branched ${short(parentId)} as ${session.id}: ${session.title ?? session.cwd}`);
  if (cut) console.log('it was in the middle of a turn: the copy ends at its last finished reply');
  if (session.backing === 'chat') {
    console.log(`runs through the Agent SDK, without a terminal: open it at ${localUrl()}`);
    return;
  }
  console.log(`attach: vitrine session attach ${short(session.id)}`);
  await trustCheck(session.id, false);
}

/** Why no session asks another: an answer costs, and an agent could ask in a loop. */
const OWNER_ASKS =
  'only the owner asks a session this way: with Ask in its menu, or with vitrine session ask outside a Claude Code session';

async function askCommand(input: Input): Promise<void> {
  if (insideSession()) die(OWNER_ASKS, 2);
  let started: ReturnType<typeof startAsk>;
  try {
    started = startAsk(
      { db: open() },
      { ref: input.str('id') ?? '', question: input.str('question') ?? '' },
    );
  } catch (error) {
    if (error instanceof HostedError) die(error.message, 1);
    throw error;
  }
  // Its process has a group of its own, which Ctrl-C does not reach.
  const interrupted = () => void stopAsks();
  process.on('SIGINT', interrupted);
  process.on('SIGTERM', interrupted);
  const ask = await started.done;
  process.off('SIGINT', interrupted);
  process.off('SIGTERM', interrupted);
  // The answer alone on standard output; what it cost beside it.
  if (ask.answer !== null) console.log(ask.answer);
  if (ask.costUsd !== null)
    console.error(`cost ${usd(ask.costUsd)} at list price${cacheNote(ask)}`);
  if (ask.state === 'stopped') die('stopped before the answer came', 130);
  if (ask.answer === null) die(ask.error ?? 'no answer came', 1);
}

const cacheNote = (ask: SessionAsk): string =>
  ask.cacheRead === null
    ? ''
    : ask.cacheRead
      ? '; read from its prompt cache'
      : '; its prompt cache was gone, so the whole conversation was read again';

/** Why no session removes one, itself included: it cannot be undone, and takes the owner's draft along. */
const OWNER_REMOVES =
  'only the owner removes a session for good: with Remove in its menu, or with vitrine session rm outside a Claude Code session; vitrine session archive puts one away';

async function rmCommand(input: Input): Promise<void> {
  if (insideSession()) die(OWNER_REMOVES, 2);
  const db = open();
  const row = resolveRow(db, input.str('id'));
  try {
    await call('remove', { id: row.id });
  } catch (error) {
    if (error instanceof DaemonError) die(error.message, 1);
    if (!(error instanceof DaemonUnavailable)) throw error;
    // No daemon: nothing runs, the record alone goes.
    deleteHosted(db, row.id);
  }
  // Removed for good: its open questions and action items are dropped, with why; up to when it was
  // read and what was written in its chat go.
  forgetReadMark(db, row.id);
  forgetDraft(db, row.id);
  forgetTeammate(db, row.id);
  const dropped = dropForRemoved(db, row.claudeSessionId);
  console.log(
    `removed ${short(row.id)} (${row.title ?? row.cwd})` +
      (dropped.length > 0 ? '; its open questions and action items are dropped' : ''),
  );
}

async function renameCommand(input: Input): Promise<void> {
  const db = open();
  const row = resolveRow(db, input.str('id'));
  const title = input.str('title') ?? null;
  const rename = async () => {
    try {
      await call('rename', { id: row.id, title });
    } catch (error) {
      if (!(error instanceof DaemonUnavailable)) throw error;
      renameHosted(db, row.id, title);
    }
  };
  const was = titleNow(db, row.claudeSessionId) ?? row.title;
  // Given the title it has, it is not renamed: no record of who.
  await daemon(() =>
    row.title === cleanTitle(title) ? rename() : doneAs(db, row, { via: 'rename', was }, rename),
  );
  console.log(`${short(row.id)} is now "${getHosted(db, row.id)?.title ?? ''}"`);
}

// ------------------------------------------------------------- import-herdr

async function importCommand(input: Input): Promise<void> {
  const db = open();
  let panes: Awaited<ReturnType<typeof herdrPanes>>;
  try {
    panes = await herdrPanes();
  } catch (error) {
    die(`import-herdr: ${error instanceof Error ? error.message : String(error)}`, 1);
  }
  const dryRun = input.flag('dry-run');
  const rows = importHerdr(db, panes, { dryRun });
  await whereNow(rows.flatMap((r) => (r.process ? [r.process] : [])));
  if (input.flag('json')) {
    console.log(JSON.stringify(rows, null, 2));
    return;
  }
  for (const r of rows) {
    const what =
      r.action === 'add' ? (dryRun ? 'would add' : `added ${short(r.id)}`) : `skipped: ${r.action}`;
    // It runs somewhere: in herdr only when its process is there now (src/core/where-running.ts).
    const where = wherePhrase(whereOf(r.process));
    const live = r.live
      ? `  (running elsewhere${where ? `, ${where}` : ''}: close it there before opening it here)`
      : '';
    console.log(
      `${r.pane.paneId.padEnd(8)} ${short(r.pane.claudeSessionId)}  ${what}  "${r.title}"  ${r.cwd ?? '?'}${live}`,
    );
  }
  const added = rows.filter((r) => r.action === 'add').length;
  console.log(
    `${added} session${added === 1 ? '' : 's'} ${dryRun ? 'would be added' : 'added'}, sleeping` +
      (dryRun ? ' (dry run: nothing changed)' : ''),
  );
}

// ------------------------------------------------------------------- specs

const UNTIL_OPTION = {
  name: 'until',
  type: 'string' as const,
  multiple: true,
  choices: UNTIL,
  help: 'a state to wait for: idle, waiting (on the owner), busy or exited (default idle and waiting)',
};
const TIMEOUT_OPTION = {
  name: 'timeout',
  type: 'float' as const,
  metavar: 'SECONDS',
  help: 'give up after this many seconds (exit 1)',
};

export const SESSION: CommandSpec[] = [
  {
    name: 'session list',
    group: 'sessions',
    summary: 'List the sessions Vitrine runs',
    details: [
      "Each session's short id, what it runs in (terminal, or sdk: through the Agent SDK), state (running, exited, sleeping) or, while running, Claude's " +
        'own status (busy, waiting, idle), its Claude session id, attached viewers, title and ' +
        'folder. Without the session daemon, the records alone.',
      'A session branched from another (its conversation copied into a session of its own) says ' +
        '"branch of" and the first characters of the Claude session id it was copied from; with ' +
        '--json that id is parentId. A long-living one says so after its title.',
    ],
    options: [
      { name: 'json', type: 'boolean', help: 'print { daemon, sessions: HostedSession[] }' },
      { name: 'archived', type: 'boolean', help: 'list the archived sessions only' },
      { name: 'all', type: 'boolean', help: 'list archived sessions too' },
      { name: 'sdk', type: 'boolean', help: 'only those that run through the Agent SDK' },
      { name: 'terminal', type: 'boolean', help: 'only those that run in a terminal' },
      { name: 'long', type: 'boolean', help: 'only the long-living ones' },
      { name: 'short', type: 'boolean', help: 'only the short-living ones' },
    ],
    run: listCommand,
  },
  {
    name: 'session new',
    group: 'sessions',
    summary: 'Start claude in a folder, in a new terminal or through the Agent SDK',
    details: [
      'The terminal runs claude (or claude --resume ID) in the folder, with the environment your ' +
        "login shell's start-up files set up (read without a terminal, so nothing they ask shows " +
        'there); it keeps running when nothing is attached. The session daemon must run.',
      'It then watches the screen until Claude is up: when Claude Code asks whether to trust ' +
        'a new folder, it says so in one line, or with --trust answers Yes: it moves the choice ' +
        'to Yes with the arrow keys and presses Enter only once the screen shows Yes chosen (that ' +
        'dialog only, recognised by its words and options; anything else is left to you). When ' +
        'the terminal had to start through your login shell and the shell waits on you before ' +
        'Claude is up, it says so; with --trust it goes on watching until Claude is up.',
      '--model starts this one claude with that model (an alias such as sonnet or opus, or a ' +
        'full name), as claude --model does: Claude Code writes nothing to its settings, so ' +
        'other sessions keep the default. Typing /model in a session instead saves the choice ' +
        'as the default for every new session. A later wake starts with the default again.',
      '--permission-mode, --effort and --add-dir choose how claude starts for this session ' +
        '(claude --permission-mode, --effort, --add-dir), in place of the defaults in Settings, ' +
        'Sessions (the settings startPermissionMode, startEffort, startAddDirs); default is Claude ' +
        "Code's own. The session keeps them for every later start, a resume included. Only the " +
        'owner chooses them: run from inside a Claude Code session, these flags are refused. A ' +
        'session daemon started before start options existed applies none: the start is refused ' +
        'until it has been restarted.',
      '--sdk runs the session through the Agent SDK, without a terminal: you work with it in ' +
        'the chat. It needs the setting sdkSessions, a session daemon that can run it, a folder ' +
        'Claude Code already trusts (start the first session there in a terminal) and any ' +
        'permission mode but bypassPermissions; otherwise the start is refused and says why. ' +
        '--terminal starts a terminal whatever the setting startBacking says. With neither, that ' +
        'setting decides, and a terminal starts where the Agent SDK cannot run. Only the owner ' +
        'chooses them, as the flags above.',
      'Run from inside a session while the plan’s share is kept for the owner (the setting ' +
        'planKeepFrom), the start is held: it is kept as a wake-up of that session, begins by ' +
        'itself once the 5-hour window has reset, and the command says when and exits 3.',
      '--ticket names the ticket the session is for. With no --prompt (and no --resume, no ' +
        '--no-start) and the setting ticketStartsWork on, the session starts on it at once with ' +
        'the setting ticketStartPrompt, its key, title and link filled in from what Vitrine knows ' +
        'of it; a --prompt always comes first.',
      'From inside a Claude Code session the start is held while this machine is critical (load ' +
        'or memory; `vitrine presence` says): it exits 2 and nothing is queued, or with --wait ' +
        '(run it in the background) it waits and then starts. It is also refused, with exit 2 ' +
        'and the count, over the caps on running sessions: 3 that one session started and 6 that ' +
        'sessions, routines and the Master started together, unless Settings, This machine’s ' +
        'load, says otherwise. The answer to a start says how many run of how many.',
    ],
    args: [{ name: 'folder', help: 'the folder claude works in' }],
    options: [
      { name: 'resume', type: 'string', metavar: 'ID', help: 'a Claude session to resume' },
      { name: 'title', type: 'string', short: 't', help: 'its title (default: the folder name)' },
      { name: 'prompt', type: 'string', short: 'p', help: 'the first prompt' },
      {
        name: 'ticket',
        type: 'string',
        metavar: 'KEY',
        help: 'the ticket it is for: with no --prompt it starts on it at once (ticketStartPrompt)',
      },
      {
        name: 'wait',
        type: 'boolean',
        help: 'from inside a session: while this machine is under load, wait for it to have room',
      },
      {
        name: 'no-start',
        type: 'boolean',
        help: 'with --ticket: make no first prompt, the session waits',
      },
      {
        name: 'carry-on',
        type: 'boolean',
        help: 'after a plan limit stops it, tell it once to go on, a minute after the reset',
      },
      {
        name: 'model',
        type: 'string',
        short: 'm',
        metavar: 'NAME',
        help: "the model for this session only (claude --model); Claude Code's default stays",
      },
      {
        name: PERMISSION_OPTION.flag,
        type: 'string',
        metavar: 'MODE',
        help: `what claude may do without asking: ${[CLAUDE_DEFAULT, ...PERMISSION_OPTION.choices.map((c) => c.value)].join(', ')} (default: the setting startPermissionMode)`,
      },
      {
        name: EFFORT_OPTION.flag,
        type: 'string',
        metavar: 'LEVEL',
        help: `how much claude thinks: ${[CLAUDE_DEFAULT, ...EFFORT_OPTION.choices.map((c) => c.value)].join(', ')} (default: the setting startEffort)`,
      },
      {
        name: ADD_DIRS_OPTION.flag,
        type: 'string',
        metavar: 'FOLDER',
        multiple: true,
        help: `another folder claude may work in, at most ${ADD_DIRS_OPTION.max} (default: the setting startAddDirs)`,
      },
      {
        name: 'sdk',
        type: 'boolean',
        help: 'run it through the Agent SDK, without a terminal (default: the setting startBacking)',
      },
      {
        name: 'terminal',
        type: 'boolean',
        help: 'run it in a terminal, whatever the setting startBacking says',
      },
      {
        name: 'long',
        type: 'boolean',
        help: 'make it long-living: its memory comes back after every compaction (default: the setting longDefault)',
      },
      { name: 'no-long', type: 'boolean', help: 'make it short-living, whatever longDefault says' },
      {
        name: 'team',
        type: 'boolean',
        help: 'from inside a session: into that session’s team (default: the setting teamJoinStarted)',
      },
      { name: 'no-team', type: 'boolean', help: 'from inside a session: into no team' },
      {
        name: 'in-team',
        type: 'string',
        metavar: 'ID',
        help: 'into this team (vitrine team list); outside a session only',
      },
      {
        name: 'purpose',
        type: 'string',
        metavar: 'TEXT',
        help: 'with --long: what it is for, the first line of its charter',
      },
      {
        name: 'trust',
        type: 'boolean',
        help: "answer Claude Code's folder trust dialog with Yes when it shows (nothing else)",
      },
    ],
    examples: [
      'vitrine session new ~/Work/shop -t "Coupon fix" -p "Fix the coupon total"',
      'vitrine session new ~/Work/new-repo --trust -p "Set the project up"',
      'vitrine session new ~/Work/shop/.claude/worktrees/prj-123 --ticket PRJ-123',
      'vitrine session new ~/Work/shop -m sonnet -p "Try the checkout on the cheaper model"',
      'vitrine session new ~/Work/sandbox --permission-mode plan --effort high',
      'vitrine session new ~/Work/shop --sdk -p "Fix the coupon total"',
      'vitrine session new ~/Work/shop --long --purpose "Keep the shop’s tests green"',
      'vitrine session new ~/Work/shop --resume 2bbb1491-7803-4411-9eb1-f6966f81b562',
    ],
    run: newCommand,
  },
  {
    name: 'session attach',
    group: 'sessions',
    summary: 'Open a session in this terminal (detach with Ctrl-\\)',
    details: [
      'Shows the screen and scrollback, then live output; what you type goes to the session. ' +
        "The session takes this terminal's size while you type in it. A sleeping session wakes; " +
        'an exited one shows its last screen unless --wake. Detaching leaves it running.',
      'Refused inside a Claude Code session: prompt and keys send, and read shows the screen.',
    ],
    args: [ID_ARG],
    options: [
      { name: 'wake', type: 'boolean', help: 'resume an exited session too' },
      { name: 'read-only', type: 'boolean', help: 'watch only: no typing, no resizing' },
      {
        name: 'detach-key',
        type: 'string',
        metavar: 'KEY',
        help: 'the key that detaches, such as ^] (default ^\\)',
      },
    ],
    run: attachCommand,
  },
  {
    name: 'session prompt',
    group: 'sessions',
    summary: 'Type a prompt into a session and submit it (slash commands too)',
    details: [
      'A sleeping session wakes first and the prompt waits until Claude is ready. Refused while ' +
        'Claude waits on a question (it would answer it) unless --force. Returns once Claude has ' +
        'taken the prompt up (it went busy, or its status or session changed); exits 1 when it ' +
        'did not within --accept-timeout. With --wait, it then waits until --until.',
      'A wait that follows (here or `vitrine session wait`) waits for the turn the prompt ' +
        'started: a status Claude set before the prompt does not count.',
    ],
    args: [ID_ARG, { name: 'text', help: 'the prompt; - reads it from stdin' }],
    options: [
      { name: 'force', type: 'boolean', help: 'type it even while Claude waits on a question' },
      { name: 'wait', type: 'boolean', help: 'wait for the turn to end' },
      UNTIL_OPTION,
      TIMEOUT_OPTION,
      {
        name: 'accept-timeout',
        type: 'float',
        metavar: 'SECONDS',
        help: `how long Claude may take to take the prompt up (default ${ACCEPT_DEFAULT_S})`,
      },
    ],
    examples: [
      'vitrine session prompt 3f2a "/compact keep the test plan" --wait',
      'vitrine session prompt "$VITRINE_TERMINAL" "/compact keep the plan" --wait --timeout 900',
    ],
    run: promptCommand,
  },
  {
    name: 'session review',
    group: 'sessions',
    summary: "Comment on lines of another session's changes, sent to it as one prompt",
    details: [
      'Without -m it prints what the session changed: its repositories, branch and files. With -m, ' +
        'once for each comment, it types one prompt that quotes each file, its lines as they are ' +
        'now and the words, as `vitrine session prompt` types one.',
      'Inside a Claude Code session the prompt says that the comments are from that session and ' +
        'not the owner. They are not kept with the comments the owner writes on the page.',
    ],
    args: [ID_ARG],
    options: [
      {
        name: 'comment',
        type: 'string',
        short: 'm',
        multiple: true,
        metavar: 'TEXT',
        help: '"PATH:FROM-TO words", "PATH:LINE words", or "PATH words" for the whole file',
      },
      { name: 'dry-run', type: 'boolean', help: 'print the prompt and send nothing' },
      { name: 'force', type: 'boolean', help: 'type it even while Claude waits on a question' },
      { name: 'wait', type: 'boolean', help: 'wait for the turn to end' },
      UNTIL_OPTION,
      TIMEOUT_OPTION,
      {
        name: 'accept-timeout',
        type: 'float',
        metavar: 'SECONDS',
        help: `how long Claude may take to take the prompt up (default ${ACCEPT_DEFAULT_S})`,
      },
    ],
    examples: [
      'vitrine session review 3f2a',
      'vitrine session review 3f2a -m "src/cart/total.ts:12-18 Round after the subtraction."',
    ],
    run: reviewCommand,
  },
  {
    name: 'session keys',
    group: 'sessions',
    summary: 'Press keys in a session: enter, esc, tab, up, ctrl-c, y...',
    args: [
      ID_ARG,
      { name: 'key', count: '+', help: 'key names, ctrl-x, alt-x, or single characters' },
    ],
    examples: ['vitrine session keys 3f2a esc', 'vitrine session keys 3f2a down enter'],
    run: keysCommand,
  },
  {
    name: 'session wait',
    group: 'sessions',
    summary: "Wait until a session is idle, waits on you, or exited (from Claude's own status)",
    details: [
      "The status is Claude Code's own (its live session file), not read from the screen. " +
        'Prints the state reached; exits 1 on a timeout, or when the session exits and exited ' +
        'was not asked for.',
      'Right after a prompt (vitrine session prompt, within a minute, before Claude changed ' +
        'its status) the status from before the prompt does not count: --until idle means the ' +
        "prompt's turn ended. --next asks the same of any wait: a state the session is in when " +
        'the wait begins counts only once it has left it. Inside a hosted session ' +
        '$VITRINE_TERMINAL is its own id.',
    ],
    args: [ID_ARG],
    options: [
      UNTIL_OPTION,
      TIMEOUT_OPTION,
      {
        name: 'next',
        type: 'boolean',
        help: 'only a state reached after the wait began (the next idle, not the current one)',
      },
    ],
    examples: [
      'vitrine session wait 3f2a --until idle --timeout 3600',
      'vitrine session wait "$VITRINE_TERMINAL" --until idle --timeout 3600',
      'vitrine session wait 3f2a --until idle --next',
    ],
    run: waitCommand,
  },
  {
    name: 'session read',
    group: 'sessions',
    summary: "Print a session's screen as text",
    details: ['A session through the Agent SDK has no screen: its last reply is printed instead.'],
    args: [ID_ARG],
    options: [
      {
        name: 'lines',
        type: 'int',
        help: 'the last N lines, scrollback included (default: the visible screen)',
      },
      {
        name: 'conversation',
        type: 'boolean',
        help: "the conversation only: Claude Code's input box and the status lines under it left out",
      },
    ],
    examples: ['vitrine session read 3f2a --conversation --lines 60'],
    run: readCommand,
  },
  {
    name: 'session stop',
    group: 'sessions',
    summary: 'End a session (hang up its terminal); wake resumes it later',
    details: [
      'Prints "stopped" once it has ended. The record keeps how its last process ended: ' +
        'stopped when asked to, or the exit code of one that ended on its own (session list).',
      'Given its own id, a session goes to sleep once its turn has ended, as with session sleep. ' +
        'Given another one’s, from inside a session, who stopped it is recorded and the owner told.',
    ],
    args: [ID_ARG],
    run: stopCommand,
  },
  {
    name: 'session sleep',
    group: 'sessions',
    summary: 'Put this session itself to sleep once its turn has ended; opening it resumes it',
    details: [
      'For a session Vitrine runs, when the person tells it to go to sleep, never on its own ' +
        'judgment and not from a subagent. Nothing happens at once: end the turn, and Vitrine ' +
        'then closes its terminal (or its Agent SDK process) and what it runs in the background. ' +
        'Its questions stay open and its wake-ups still wake it; a scheduled compaction goes first. ' +
        'When a new prompt comes before that, the session is not put to sleep and the request is ' +
        'dropped: the newer word wins.',
      'Another session: vitrine session stop ID. The setting sessionSelfControl turns it off.',
      'The owner, at a shell outside any session, gives --status or --cancel the id of the session ' +
        'it is about, whichever of sleep and archive it scheduled. Inside a session both are about ' +
        'that session.',
      'Exit status: 0 scheduled, 2 the setting is off, 3 not a session Vitrine runs, 1 anything else.',
    ],
    args: [
      {
        name: 'id',
        count: '?',
        help: "with --status or --cancel, outside a session: the session's id (or its first characters)",
      },
    ],
    options: [
      { name: 'why', type: 'string', metavar: 'TEXT', help: 'one line on why (optional)' },
      ...SELF_FLAGS,
    ],
    examples: [
      'vitrine session sleep',
      'vitrine session sleep --cancel',
      'vitrine session sleep --status 3f2a',
    ],
    run: sleepCommand,
  },
  {
    name: 'session switch',
    group: 'sessions',
    summary: 'Move a session between a terminal and the Agent SDK',
    details: [
      'The conversation goes on: its Claude Code ends and resumes as the other kind, or, when it ' +
        'sleeps, wakes as that kind. Refused while Claude works or waits for an answer, with ' +
        'text in the input box, or with something running in the background; refused inside a ' +
        'Claude Code session, for itself and for any other. --to sdk needs the setting sdkSessions; --to terminal never does.',
      'Permissions granted for the session only are asked for again.',
    ],
    args: [ID_ARG],
    options: [
      {
        name: 'to',
        type: 'string',
        metavar: 'KIND',
        choices: ['terminal', 'sdk'],
        required: true,
        help: 'terminal, or sdk (the Agent SDK, no terminal: used in the chat)',
      },
    ],
    examples: ['vitrine session switch 3f2a --to sdk'],
    run: switchCommand,
  },
  {
    name: 'session branch',
    group: 'sessions',
    summary: 'Start a copy of a session’s conversation as a session of its own',
    details: [
      'The original goes on untouched. The copy starts in the same folder, in a terminal or ' +
        'through the Agent SDK as the original runs, with its model and start options. Files are ' +
        'not copied: both sessions work in the same folder.',
      'While the original works, the copy ends at its last finished reply. --at ends it at an ' +
        'earlier message, by the id of its line in the transcript.',
      'Only the owner branches: refused inside a Claude Code session.',
    ],
    args: [ID_ARG],
    options: [
      { name: 'at', type: 'string', metavar: 'UUID', help: 'the message the copy ends at' },
      {
        name: 'name',
        type: 'string',
        metavar: 'NAME',
        help: 'its title (default: the original’s, with "(branch)")',
      },
      { name: 'prompt', type: 'string', short: 'p', metavar: 'TEXT', help: 'its first prompt' },
    ],
    examples: ['vitrine session branch 3f2a --name "Try the other layout"'],
    run: branchCommand,
  },
  {
    name: 'session ask',
    group: 'sessions',
    summary: 'Ask a session something without waking it or writing anything to it',
    details: [
      'Claude Code answers from a copy of the conversation that is never saved: the session, its ' +
        'transcript and its state stay as they are, whether it runs, sleeps or is archived. The ' +
        'answer goes to standard output, what it cost to standard error.',
      'It may read files and change nothing: every tool but Read, Grep, Glob and LS is refused to ' +
        'it. It has five minutes, and costs at most askSpendUsd (vitrine settings).',
      'One question per session at a time, and two at once on this machine. Ctrl-C ends it.',
      'Only the owner asks: refused inside a Claude Code session.',
    ],
    args: [ID_ARG, { name: 'question', help: 'the question, in quotes' }],
    examples: ['vitrine session ask 3f2a "What is left to do on the cart?"'],
    run: askCommand,
  },
  {
    name: 'session wake',
    group: 'sessions',
    summary: 'Resume a sleeping or exited session (claude --resume)',
    details: [
      'Refused while its Claude session still runs anywhere else (herdr, another terminal): ' +
        'two processes on one session would corrupt it.',
    ],
    args: [ID_ARG],
    run: wakeCommand,
  },
  {
    name: 'session archive',
    group: 'sessions',
    summary:
      'Archive sessions, or with no id this one: out of the list and the board, put to sleep',
    details: [
      'Nothing is deleted. Bring back in the browser, or session unarchive, brings one back. ' +
        'session list --archived lists them. Archiving drops the open questions and action items ' +
        'the session has for the owner (they stay readable, and can be reopened) and cancels its ' +
        'wake-ups. A session that archives another one is recorded with it and the owner told.',
      'With no id, or its own, a session archives itself, when the person tells it to wrap up and ' +
        'archive, never on its own judgment and not from a subagent: finish and record the work, ' +
        'run it with --why first and no ids, end the turn. (That form and session sleep are the ' +
        'ones the installed allow rules let a session run without a permission prompt.) ' +
        'It is archived once the turn has ended, and the owner ' +
        'gets one notification with the why. When a new prompt comes before that, it is not ' +
        'archived and the request is dropped: the newer word wins.',
      'Refused for itself while a question waits for the owner (--anyway passes that), a wake-up ' +
        'is pending or a compaction is scheduled, and while the setting sessionSelfControl is off. ' +
        'Exit status then: 2 the setting is off, 3 not a session Vitrine runs, 1 anything else.',
    ],
    args: [
      {
        name: 'id',
        count: '*',
        help: 'session ids (or their first characters); none: this session itself',
      },
    ],
    options: [
      {
        name: 'why',
        type: 'string',
        metavar: 'TEXT',
        help: 'for itself, required, refused with other ids: what was finished, in one line',
      },
      { name: 'anyway', type: 'boolean', help: 'for itself: even with questions open' },
      ...SELF_FLAGS,
    ],
    examples: [
      'vitrine session archive --why "Coupon form shipped, pull request merged"',
      'vitrine session archive 3f2a 9c1d',
    ],
    run: (input) => archiveCommand(input, true),
  },
  {
    name: 'session unarchive',
    group: 'sessions',
    summary: 'Bring archived sessions back into the list and the board (they stay asleep)',
    args: [{ name: 'id', count: '+', help: 'session ids (or their first characters)' }],
    run: (input) => archiveCommand(input, false),
  },
  {
    name: 'session rename',
    group: 'sessions',
    summary: "Change a session's title",
    args: [ID_ARG, { name: 'title', help: 'the new title' }],
    run: renameCommand,
  },
  {
    name: 'session rm',
    group: 'sessions',
    summary: 'Remove a session: ends it when running and forgets its record and screen',
    details: ["Claude's own transcript stays; claude --resume still finds it."],
    args: [ID_ARG],
    run: rmCommand,
  },
  {
    name: 'session import-herdr',
    group: 'sessions',
    summary: "Make sleeping sessions of herdr's Claude panes, to open them here",
    details: [
      'Reads herdr pane list (read-only; it never asks herdr to change anything) and adds a ' +
        'sleeping session for each Claude pane not hosted yet: its folder (from the transcript), ' +
        'title and Claude session id. Close a pane in herdr before opening it here: waking is ' +
        'refused while its Claude session still runs.',
    ],
    options: [
      { name: 'dry-run', type: 'boolean', help: 'show what would be added, add nothing' },
      { name: 'json', type: 'boolean', help: 'print the plan as JSON' },
    ],
    run: importCommand,
  },
  {
    name: 'session daemon',
    group: 'sessions',
    summary: 'Run the session daemon (install.sh runs it as a service)',
    details: [
      'Owns one terminal per session and serves them on <data>/terminals/daemon.sock (mode ' +
        '0600). Sessions that were running when it last stopped come back sleeping. Stopping ' +
        'it ends every terminal.',
      'After a forced stop (a crash, a kill, the machine restarting) it resumes a few of the ' +
        'sessions that ran, by the sessionEagerResume rule; after a stop on purpose (--stop, ' +
        'install.sh, Ctrl+C) none. --stop says so before it stops the daemon.',
      'Inside a Claude Code session --stop is refused, since it ends the turn of every other ' +
        'session: vitrine daemon restart --when-idle waits for a quiet moment.',
    ],
    options: [
      { name: 'check', type: 'boolean', help: 'say whether one runs, and exit 1 when none does' },
      { name: 'protocol', type: 'boolean', help: 'print the protocol version of this binary' },
      {
        name: 'stop',
        type: 'boolean',
        help: 'stop the running daemon on purpose (a service starts it again); not inside a session',
      },
    ],
    run: daemonCommand,
  },
];
