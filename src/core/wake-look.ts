// One look at what a wake-up waits for (docs/scheduling.md, "Waiting for something to happen"). The
// command makes the first when the wait is set, so a mistyped one is refused at once; the server's
// clock makes the rest (src/server/wake-waits.ts). A look changes nothing and never throws: what
// could not be told is `trouble`, not "no".
//
// A check command runs as /bin/sh -c with no profile read, in the session's folder, with a short
// list of variables and the session's PATH, at most LOOK_LIMIT_MS. It is the session's own: it
// carries the session's markers, and the server names its process as the session's to the guards
// (startedFor in src/core/vault/caller.ts), so nothing it runs can pass for the owner.
import { realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import type { HostedSession } from '../shared/types.ts';
import { toolEnv } from './forge-cli.ts';
import { type HostedRow, liveRecordOf } from './hosted.ts';
import { KEPT_ENV, scriptArgv } from './routine-script.ts';
import { outputTail } from './routines.ts';
import { type Ran, runCommand } from './run.ts';
import type { LiveRecord } from './sessions.ts';
import { FORGE_TOOLS, type ForgeAsk, forgeArgs, readForge } from './wake-forge.ts';
import { type FileMark, LOOK_LIMIT_MS, type Look, type WakeOn } from './wake-when.ts';

/** The state of another session, and nothing else of it. */
export type SessionNow =
  | 'busy'
  | 'idle'
  | 'waiting'
  | 'starting'
  | 'sleeping'
  | 'archived'
  | 'gone';

export interface LookDeps {
  /** The session that waits, for its check command's environment. */
  self: { sessionId: string | null; terminal: string | null };
  /** Another session's state; null when it cannot be told now. */
  session: (id: string) => SessionNow | null;
  run?: typeof runCommand;
  env?: Record<string, string | undefined>;
  which?: (tool: string, path?: string) => string | null;
  /** Stops the look: the server is stopping. */
  signal?: AbortSignal;
  /** The check's process, from its start until it and what it left running are gone. */
  started?: (pid: number) => () => void;
}

// ------------------------------------------------------------------ a command

/** A check's environment: the kept names, the session's PATH and the markers that make it its own. */
export function checkEnv(
  base: Record<string, string | undefined>,
  path: string | null,
  self: LookDeps['self'],
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of KEPT_ENV) {
    const value = base[key];
    if (value) env[key] = value;
  }
  env.PATH = path || env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin';
  if (self.sessionId) env.CLAUDE_CODE_SESSION_ID = self.sessionId;
  if (self.terminal) env.VITRINE_TERMINAL = self.terminal;
  return env;
}

/** The last lines of a check's output that are kept. */
const KEPT_LINES = 10;
const KEPT_CHARS = 1000;
const tail = (ran: Ran): string => {
  const kept = outputTail(`${ran.out}${ran.err}`).split('\n').slice(-KEPT_LINES).join('\n').trim();
  return kept.length > KEPT_CHARS ? `…${kept.slice(-(KEPT_CHARS - 1))}` : kept;
};

/** What a check's run says: 0 is yes; a shell that found no such command is trouble, not no. */
export function readRan(ran: Ran): Look {
  const out = tail(ran);
  const said = (first: string) => (out ? `${first}\n${out}` : first);
  if (ran.failed) return { is: 'trouble', said: `it could not be started: ${ran.failed}` };
  if (ran.timedOut) {
    return { is: 'trouble', said: said(`it was stopped after ${LOOK_LIMIT_MS / 1000} seconds`) };
  }
  if (ran.code === 0) return { is: 'yes', said: said('it exited 0') };
  if (ran.code === 126 || ran.code === 127) {
    return { is: 'trouble', said: said(`the shell could not run it (exit ${ran.code})`) };
  }
  return ran.code === null
    ? { is: 'trouble', said: said(`it was ended by ${ran.signal ?? 'a signal'}`) }
    : { is: 'no', said: said(`it exited ${ran.code}`) };
}

async function commandLook(
  on: Extract<WakeOn, { kind: 'command' }>,
  folder: string,
  deps: LookDeps,
): Promise<Look> {
  let over = () => {};
  const group: { pid: number | null } = { pid: null };
  try {
    const ran = await (deps.run ?? runCommand)(scriptArgv(on.command), {
      cwd: folder,
      env: checkEnv(deps.env ?? process.env, on.path, deps.self),
      timeoutMs: LOOK_LIMIT_MS,
      maxBytes: 1 << 20,
      ...(deps.signal ? { signal: deps.signal } : {}),
      onStart: (pid) => {
        group.pid = pid;
        over = deps.started?.(pid) ?? over;
      },
    });
    return readRan(ran);
  } finally {
    // What it left in the background goes too: a check every minute must not pile up processes.
    if (group.pid !== null) {
      try {
        process.kill(-group.pid, 'SIGKILL');
      } catch {
        // nothing left, as nearly always
      }
    }
    over();
  }
}

// ------------------------------------------------------------------ a file

/** The file as it is now; null when there is none. */
export function fileMark(path: string): FileMark | null {
  try {
    const s = statSync(path);
    return { mtimeMs: s.mtimeMs, size: s.size, ino: s.ino };
  } catch {
    return null;
  }
}

/**
 * Whether `path` is in `root` once every link in it is followed. One that does not exist yet is
 * judged by the nearest folder above it that does.
 */
export function staysIn(path: string, root: string): boolean {
  let real: string;
  try {
    real = realpathSync(root);
  } catch {
    return false;
  }
  let at = path;
  let below = '';
  for (;;) {
    try {
      const full = join(realpathSync(at), below);
      return full === real || full.startsWith(real.endsWith(sep) ? real : real + sep);
    } catch {
      const up = dirname(at);
      if (up === at) return false;
      below = join(basename(at), below);
      at = up;
    }
  }
}

function fileLook(on: Extract<WakeOn, { kind: 'file' }>): Look {
  if (!staysIn(on.path, on.root)) {
    return {
      is: 'trouble',
      said: 'its folder is gone, or it now leads out of the session’s folder',
    };
  }
  const now = fileMark(on.path);
  if (!on.mark) {
    return now ? { is: 'yes', said: 'it is there' } : { is: 'no', said: 'it is not there yet' };
  }
  // One that went away may be on its way to being replaced: it has changed once there is one again.
  if (!now) return { is: 'no', said: 'it is gone, and nothing has replaced it yet' };
  const same =
    now.mtimeMs === on.mark.mtimeMs && now.size === on.mark.size && now.ino === on.mark.ino;
  return same ? { is: 'no', said: 'it has not changed' } : { is: 'yes', said: 'it changed' };
}

// ------------------------------------------------------------------ a session

/** A prompt counts as just sent for this long: an idle status from before it is the old one. */
const PROMPT_PENDING_MS = 60_000;

/** Another session's state from its record and the daemon's view of it. */
export function sessionNow(
  row: HostedRow | null,
  view: HostedSession | null,
  live: Map<string, LiveRecord>,
  now: number,
): SessionNow {
  if (!row) return 'gone';
  if (row.archivedAt !== null) return 'archived';
  if ((view?.state ?? row.state) !== 'running') return 'sleeping';
  const status = view?.status ?? null;
  if (status === null || status === 'ended') return 'starting';
  if (status !== 'idle') return status;
  const since = liveRecordOf(row, live)?.statusAt ?? null;
  const prompted = row.promptedAt ?? 0;
  return since !== null && since < prompted && now - prompted < PROMPT_PENDING_MS ? 'busy' : 'idle';
}

const NOW_WORDS: Record<SessionNow, string> = {
  busy: 'it works',
  idle: 'it rests: its turn has ended',
  waiting: 'it waits for an answer',
  starting: 'it is starting',
  sleeping: 'it does not run: it ended or sleeps',
  archived: 'it is archived',
  gone: 'it is no longer among the sessions here',
};
const HOLDS: Record<Extract<WakeOn, { kind: 'session' }>['goal'], readonly SessionNow[]> = {
  idle: ['idle', 'sleeping', 'archived', 'gone'],
  ended: ['sleeping', 'archived', 'gone'],
  waiting: ['waiting'],
};

export function sessionLook(
  on: Extract<WakeOn, { kind: 'session' }>,
  now: SessionNow | null,
): Look {
  if (now === null) return { is: 'trouble', said: 'the session daemon did not say its state' };
  const said = NOW_WORDS[now];
  if (HOLDS[on.goal].includes(now)) return { is: 'yes', said };
  return { is: now === 'archived' || now === 'gone' ? 'never' : 'no', said };
}

// ------------------------------------------------------------------ a forge

async function forgeLook(on: ForgeAsk, folder: string, deps: LookDeps): Promise<Look> {
  const tool = FORGE_TOOLS[on.forge];
  const which = deps.which ?? ((name: string) => Bun.which(name));
  const program = which(tool.command);
  if (!program)
    return { is: 'trouble', said: `${tool.label} is not installed, or not on the PATH` };
  const ran = await (deps.run ?? runCommand)([program, ...forgeArgs(on)], {
    cwd: folder,
    env: toolEnv(),
    timeoutMs: LOOK_LIMIT_MS,
    maxBytes: 4 << 20,
    ...(deps.signal ? { signal: deps.signal } : {}),
  });
  if (ran.failed)
    return { is: 'trouble', said: `${tool.command} could not be started: ${ran.failed}` };
  if (ran.timedOut) return { is: 'trouble', said: `${tool.command} did not answer in time` };
  if (ran.code !== 0) {
    const why = outputTail(ran.err || ran.out)
      .split('\n')
      .find((l) => l.trim());
    return { is: 'trouble', said: `${tool.command}: ${(why ?? `exit ${ran.code}`).slice(0, 200)}` };
  }
  return readForge(on, ran.out);
}

/** Looks once. `folder`: where a command runs and a forge's tool is asked. */
export async function lookAt(on: WakeOn, folder: string, deps: LookDeps): Promise<Look> {
  try {
    switch (on.kind) {
      case 'command':
        return await commandLook(on, folder, deps);
      case 'file':
        return fileLook(on);
      case 'session':
        return sessionLook(on, deps.session(on.id));
      default:
        return await forgeLook(on, folder, deps);
    }
  } catch (error) {
    return {
      is: 'trouble',
      said: error instanceof Error ? error.message.slice(0, 200) : 'it failed',
    };
  }
}
