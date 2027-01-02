// `vitrine daemon ...`: the session daemon restarted when nothing works, and what that waits for
// (docs/sessions.md, "Restarting the daemon when nothing works"). Asking and calling off write the
// store, in the name of who runs the command; the web server waits, and restarts. Nothing here
// restarts anything: at once is the owner's, by ./install.sh --restart-sessions or vitrine session
// daemon --stop, which a session is refused (refuseAtOnce).
import {
  type Asker,
  askRestart,
  cancelRestart,
  mayChange,
  pendingRestart,
} from '../core/daemon-restart-store.ts';
import { tellAsked, tellCalledOff } from '../core/daemon-restart-told.ts';
import { type Db, open } from '../core/db.ts';
import { localUrl } from '../core/paths.ts';
import { timePrefs } from '../core/reminders.ts';
import { senderOf } from '../core/session-sends.ts';
import { getSettings } from '../core/settings.ts';
import { hello } from '../daemon/client.ts';
import { terminalToken } from '../daemon/paths.ts';
import { NO_DAEMON, NOT_SERVED, serviceOf } from '../daemon/service.ts';
import {
  endLine,
  RESTART_WAIT_MS,
  untilLine,
  WHEN_IDLE_COMMAND,
  waitsLine,
} from '../shared/daemon-restart.ts';
import { momentText } from '../shared/time-format.ts';
import type { DaemonRestartRequest, DaemonRestartResponse } from '../shared/types.ts';
import { parseDuration, parseWhen } from '../shared/when.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { insideSession } from './common.ts';

const CANCEL_COMMAND = 'vitrine daemon restart --cancel';
const SERVER_DOWN =
  'the web server does not answer: it is what waits and restarts, so nothing happens until it runs (vitrine doctor)';

/**
 * Ends the command inside a Claude Code session: what stops the daemon at once ends every other
 * session's turn, so a session asks for a quiet moment in its place.
 */
export function refuseAtOnce(does: 'stops' | 'restarts'): void {
  if (!insideSession()) return;
  die(
    `a session never ${does} the session daemon at once, which would end every running session: ask for a quiet moment with ${WHEN_IDLE_COMMAND}. ` +
      'At once is the owner’s, in a terminal outside any Claude Code session',
  );
}

/** What the server says of it, which alone knows what it waits for; null while it does not answer. */
export async function daemonNow(): Promise<DaemonRestartResponse | null> {
  try {
    const res = await fetch(`${localUrl()}/api/session-daemon`, {
      headers: { 'x-vitrine-token': terminalToken() },
      signal: AbortSignal.timeout(15_000),
    });
    return res.ok ? ((await res.json()) as DaemonRestartResponse) : null;
  } catch {
    return null;
  }
}

/** Who runs the command, as the request names them. */
export function askerOf(db: Db, env: Record<string, string | undefined> = process.env): Asker {
  const sender = senderOf(db, { id: 'vitrine', claudeSessionId: null, title: null }, env);
  return sender.by === 'owner'
    ? { by: 'owner' }
    : { by: 'session', sessionId: sender.sessionId, title: sender.title };
}

/** `--by`: a time to wait at most (12h), or the moment itself (07:00, tomorrow 6:30). */
export function waitOf(by: string | undefined, now: number): number {
  if (by === undefined) return RESTART_WAIT_MS;
  const span = parseDuration(by);
  if (span !== null) return span;
  const when = parseWhen(by, now);
  if ('error' in when) die(`--by: ${when.error}`);
  return when.at - now;
}

/** Why no restart can be asked for; null when one can. */
export async function askRefusal(deps = { hello, serviceOf }): Promise<string | null> {
  const daemon = await deps.hello();
  if (!daemon) return NO_DAEMON;
  return (await deps.serviceOf(daemon.pid)) ? null : NOT_SERVED;
}

const whose = (request: DaemonRestartRequest): string =>
  request.by === 'owner' ? 'the owner' : `the session “${request.title ?? 'without a title'}”`;

/** Asks in the store; what to print. Refused (CliError) where it may not. */
export function ask(db: Db, asker: Asker, waitMs: number, now = Date.now()): string[] {
  const asked = askRestart(db, asker, waitMs, now);
  if ('refused' in asked) die(`--by: ${asked.refused}`);
  const { outcome, request } = asked;
  const at = (ms: number) => momentText(ms, now, timePrefs(getSettings(db)));
  if (outcome === 'going') return ['the session daemon restarts at this moment'];
  if (outcome === 'kept') {
    return [
      `already asked by ${whose(request)}, ${at(request.askedAt)}, and that one stands: latest ${at(request.until)}`,
    ];
  }
  tellAsked(db, request, now);
  const own = asker.by === 'session' ? ' This session counts too: its turn has to end first.' : '';
  return [
    `${outcome === 'changed' ? 'changed' : 'asked'}: the session daemon restarts once nothing has worked for a minute, latest ${at(request.until)}.${own}`,
    `call it off with ${CANCEL_COMMAND}`,
  ];
}

/** Calls it off in the store; what to print. */
export function callOff(db: Db, asker: Asker, now = Date.now()): string {
  const request = pendingRestart(db);
  const done = cancelRestart(db, asker, now);
  if ('refused' in done) {
    if (done.refused === 'not-yours' && request) {
      die(`${whose(request)} asked for it, so only the owner calls it off: in Settings, Sessions`);
    }
    die(
      done.refused === 'going'
        ? 'the session daemon restarts at this moment: too late to call it off'
        : 'no restart of the session daemon waits',
      1,
    );
  }
  tellCalledOff(db, done.cancelled);
  return 'called off: the session daemon goes on as it is';
}

async function restartCommand(input: Input): Promise<void> {
  const db = open();
  const asker = askerOf(db);
  if (input.flag('cancel')) {
    if (input.flag('when-idle') || input.str('by')) die('--cancel stands alone');
    console.log(callOff(db, asker));
    return;
  }
  if (!input.flag('when-idle')) {
    refuseAtOnce('restarts');
    die(
      `say when: ${WHEN_IDLE_COMMAND}. At once, which ends what works now: ./install.sh --restart-sessions`,
    );
  }
  const waitMs = waitOf(input.str('by'), Date.now());
  const refused = await askRefusal();
  if (refused) die(refused, 1);
  for (const line of ask(db, asker, waitMs)) console.log(line);
  const now = await daemonNow();
  console.log(now ? `now: ${waitsLine(now)}` : SERVER_DOWN);
}

/** What `vitrine daemon status` prints, and doctor's lines on a restart that waits. */
export function restartLines(db: Db, r: DaemonRestartResponse | null, now = Date.now()): string[] {
  const request = pendingRestart(db);
  const prefs = timePrefs(getSettings(db));
  if (request) {
    return [
      `waits to restart when nothing works: ${r ? waitsLine(r) : SERVER_DOWN}`,
      `${untilLine(request, now, prefs)}; call it off with ${CANCEL_COMMAND}`,
    ];
  }
  return r?.last ? [endLine(r.last, now, prefs)] : [];
}

async function statusCommand(input: Input): Promise<void> {
  const db = open();
  const r = await daemonNow();
  if (input.flag('json')) {
    if (!r) die(SERVER_DOWN, 1);
    const request = r.request;
    const mine = request ? mayChange(request, askerOf(db)) : false;
    console.log(JSON.stringify({ ...r, mayCancel: mine }, null, 2));
    return;
  }
  const daemon = r ? r.daemon : await hello();
  if (!daemon) console.log(NO_DAEMON);
  else {
    const since = momentText(daemon.startedAt, Date.now(), timePrefs(getSettings(db)));
    console.log(`the session daemon runs, started ${since}`);
    if (r?.daemon?.older) {
      console.log(
        `it runs an older build than the one installed${r.request ? '' : `; to restart it when nothing works: ${WHEN_IDLE_COMMAND}`}`,
      );
    }
    if (r?.daemon?.lacks.length) {
      console.log(`not in it until it is restarted: ${r.daemon.lacks.join(', ')}`);
    }
  }
  for (const line of restartLines(db, r)) console.log(line);
}

export const DAEMON: CommandSpec[] = [
  {
    name: 'daemon status',
    group: 'sessions',
    summary: 'The session daemon, and the restart that waits for a quiet moment',
    details: [
      'Says whether the session daemon runs an older build than the one installed, what that build ' +
        'can do and it cannot, and, while a restart was asked for with vitrine daemon restart ' +
        '--when-idle, what that waits for, who asked and the latest moment. vitrine daemon alone ' +
        'says the same.',
    ],
    examples: ['vitrine daemon status', 'vitrine daemon status --json'],
    options: [{ name: 'json', type: 'boolean', help: 'one JSON object' }],
    run: statusCommand,
  },
  {
    name: 'daemon restart',
    group: 'sessions',
    summary: 'Restart the session daemon once nothing works',
    details: [
      'Asks once; the web server then waits until nothing has worked for a minute, and restarts ' +
        'the session daemon, which takes up the installed build. Nothing works means: no running ' +
        'session is in a turn, has a permission prompt or a question waiting, is starting, has ' +
        'text typed and not sent or runs something in the background, no key was typed in the ' +
        'last 2 minutes, no routine runs, no wake-up or routine is due within 3 minutes, and ' +
        'this computer is not critically loaded.',
      'One restart waits at a time: asking again gives it a new latest moment. When that passes ' +
        'without a quiet minute nothing is restarted, and the Inbox says so once (the setting ' +
        'daemonRestartAnyway restarts then all the same, for a request of the owner’s).',
      'Each running session ends and keeps its conversation. Up to sessionEagerResume of them, ' +
        'those whose prompt cache is alive, are brought back at once; the others sleep until ' +
        'opened. The Inbox says when it was done.',
      'A Claude Code session may ask, and the owner is told, with Cancel. It changes or calls off ' +
        'only what it asked for itself. At once is the owner’s: ./install.sh --restart-sessions.',
    ],
    examples: [
      'vitrine daemon restart --when-idle',
      'vitrine daemon restart --when-idle --by 12h',
      'vitrine daemon restart --when-idle --by "tomorrow 07:00"',
      'vitrine daemon restart --cancel',
    ],
    options: [
      { name: 'when-idle', type: 'boolean', help: 'once nothing works' },
      {
        name: 'by',
        type: 'string',
        metavar: 'WHEN',
        help: 'the latest moment: 12h, 2d, 07:00 (default 24h, from 5 minutes to 7 days)',
      },
      { name: 'cancel', type: 'boolean', help: 'call off the one that waits' },
    ],
    run: restartCommand,
  },
];
