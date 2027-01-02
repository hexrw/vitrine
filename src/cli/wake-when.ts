// What `vitrine wake` and `vitrine wake-check` wait for in place of a time (docs/scheduling.md,
// "Waiting for something to happen"): the --when options read, what may not be waited for refused,
// and the first look made, so a mistyped file, number or command is told at once and something that
// has happened already sets nothing.
//
// A check command has a command of its own, `wake-check`: every install lets `vitrine wake` run
// without a permission prompt, and an allow rule must never let a command run another one.
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { neverOf } from '../core/auto-accept.ts';
import type { Db } from '../core/db.ts';
import { parseRemote } from '../core/forge.ts';
import { gitRead, gitReadEnv } from '../core/git.ts';
import { findHosted, getHosted, type HostedRow, withSdkStatus } from '../core/hosted.ts';
import { neverRunLines } from '../core/never-run-file.ts';
import { runCommand } from '../core/run.ts';
import { readLive } from '../core/sessions.ts';
import { classify, compile, readConfig } from '../core/slot-config.ts';
import { getSession } from '../core/store.ts';
import { isBranch, isNumber } from '../core/wake-forge.ts';
import { fileMark, type LookDeps, lookAt, sessionNow, staysIn } from '../core/wake-look.ts';
import {
  BY_DEFAULT_MS,
  BY_MAX_MS,
  EVERY_DEFAULT_MS,
  EVERY_MIN_MS,
  type Look,
  newWait,
  PULL_GOALS,
  SESSION_GOALS,
  type WaitForge,
  type WakeOn,
  type WakeWait,
} from '../core/wake-when.ts';
import { call } from '../daemon/client.ts';
import { baseName, parseShell, unwrap } from '../hooks/shell.ts';
import { neverRunFound } from '../shared/never-run.ts';
import type { AppSettings } from '../shared/types.ts';
import { parseDuration, parseWhen } from '../shared/when.ts';
import { die, type Input } from './args.ts';

/** The options that say what to wait for. */
export const WHEN_OPTIONS = ['when-file', 'when-session', 'when-pr', 'when-run'] as const;

/** Nothing was set: it has happened already. */
export const EXIT_ALREADY = 4;

/** What was asked: the note, and what to wait for when it is no time. */
export interface AskedWait {
  note: string;
  /** null: --in or --at. */
  when: { option: string; value: string; goal: string | null } | null;
}

/**
 * The words after the options: the note, and before it, for a session or a pull request, which of
 * its states is meant (`--when-pr 12 merged "note"`).
 */
export function askedWait(input: Input, command: string | null): AskedWait {
  const words = [...input.strs('note')];
  const given = WHEN_OPTIONS.filter((o) => input.str(o) !== undefined);
  if (given.length > 1) die(`give one of ${given.map((o) => `--${o}`).join(' and ')}, not both`, 1);
  const option = given[0];
  let goal: string | null = null;
  if (option === 'when-session' || option === 'when-pr') {
    const goals: readonly string[] = option === 'when-pr' ? PULL_GOALS : SESSION_GOALS;
    if (words.length > 1) {
      goal = words.shift() ?? '';
      if (!goals.includes(goal)) die(`--${option}: one of ${goals.join(', ')}, got '${goal}'`, 1);
    } else {
      if (goals.includes(words[0] ?? '')) die(`give the note after ${words[0]}`, 1);
      goal = goals[0] ?? null;
    }
  }
  if (words.length > 1) die(`unexpected argument: ${words.slice(1).join(' ')}`, 1);
  const when =
    command !== null
      ? { option: 'command', value: command, goal: null }
      : option
        ? { option, value: input.str(option) ?? '', goal }
        : null;
  return { note: words[0] ?? '', when };
}

/** Its last moment: --by, a length of time or a time; twelve hours from now without. */
export function lastMoment(by: string | undefined, now: number): number {
  if (by === undefined) return now + BY_DEFAULT_MS;
  const ms = parseDuration(by);
  let at: number;
  if (ms !== null) at = now + ms;
  else {
    const parsed = parseWhen(by, now);
    if ('error' in parsed) return die(`--by: ${parsed.error}`, 1);
    at = parsed.at;
  }
  if (at <= now) die(`--by ${by}: that time has passed`, 1);
  if (at - now > BY_MAX_MS) die('--by: a wait lasts at most 7 days', 1);
  return at;
}

// ------------------------------------------------------------------ where it may look

/** The checkout a folder is in and the repository behind it; null outside git. */
async function checkoutOf(dir: string): Promise<{ top: string; repository: string } | null> {
  const ran = await runCommand(
    gitRead([
      '-C',
      dir,
      'rev-parse',
      '--path-format=absolute',
      '--show-toplevel',
      '--git-common-dir',
    ]),
    { timeoutMs: 5000, env: gitReadEnv() },
  );
  const [top, repository] = ran.code === 0 ? ran.out.trim().split('\n') : [];
  return top && repository ? { top, repository } : null;
}

/**
 * The folders a session may wait in: its own, and the checkout it stands in when that is one of the
 * same repository (a worktree).
 */
async function foldersOf(own: string, here: string): Promise<string[]> {
  const [mine, now] = await Promise.all([checkoutOf(own), checkoutOf(here)]);
  return mine && now && mine.repository === now.repository ? [own, now.top] : [own];
}

async function forgeOf(folder: string): Promise<WaitForge> {
  const ran = await runCommand(gitRead(['-C', folder, 'config', '--get', 'remote.origin.url']), {
    timeoutMs: 5000,
    env: gitReadEnv(),
  });
  const forge = parseRemote(ran.out)?.forge;
  if (forge === 'github' || forge === 'gitlab') return forge;
  return die('refused: this folder’s repository has no origin on GitHub or GitLab to ask', 1);
}

// ------------------------------------------------------------------ what may not run

/** Why a command may not be a check; null when it may. */
export function checkRefusal(
  command: string,
  cwd: string,
  never: readonly string[],
): string | null {
  const barred = neverRunFound(command, neverRunLines(), {
    home: process.env.HOME || homedir(),
    cwd,
  });
  if (barred?.line === null) {
    return 'it is nested too deep to be held against the never-run list: write it in simpler parts';
  }
  if (barred)
    return `it is on the never-run list (“${barred.line}”), which holds for every session`;
  const held = neverOf({ tool: 'Bash', input: { command }, cwd }, never);
  if (held) return `it ${held}, which Vitrine never runs by itself`;
  if (parseShell(command).some((c) => baseName(unwrap(c.argv).argv[0] ?? '') === 'claude')) {
    return 'it starts Claude, and nothing but a plain command runs while a session waits';
  }
  const slot = readConfig();
  const heavy = slot.enabled ? classify(command, compile(slot), cwd) : null;
  return heavy
    ? 'it is heavy work, which waits for the heavy slot: run that yourself, and wait here for what it leaves behind'
    : null;
}

// ------------------------------------------------------------------ set

export interface WaitContext {
  db: Db;
  sid: string;
  hosted: HostedRow | null;
  settings: Partial<AppSettings>;
  now: number;
  by: number;
  /** --every, for a check command. */
  every: string | undefined;
}

async function onOf(when: NonNullable<AskedWait['when']>, c: WaitContext) {
  const own = c.hosted?.cwd ?? getSession(c.db, c.sid)?.cwd ?? process.cwd();
  const here = process.cwd();
  const roots = await foldersOf(own, here);
  const folder = roots.some((root) => staysIn(here, root)) ? here : own;
  const value = when.value.trim();
  let on: WakeOn;
  if (when.option === 'command') {
    if (!value) die('give the command to run as a check', 1);
    const refused = checkRefusal(value, folder, c.settings.autoAcceptNever ?? []);
    if (refused) die(`refused: ${refused}`, 1);
    const every = c.every === undefined ? EVERY_DEFAULT_MS : parseDuration(c.every);
    if (every === null) die(`--every ${c.every}: not a length of time (30s, 2m, 10m)`, 1);
    if (every < EVERY_MIN_MS) die('--every: at least 30 seconds', 1);
    on = { kind: 'command', command: value, path: process.env.PATH ?? null, everyMs: every };
  } else if (when.option === 'when-file') {
    const path = resolve(here, value);
    const root = value ? roots.find((r) => staysIn(path, r)) : undefined;
    if (!root) {
      die(`refused: ${value || 'that'} is not inside this session’s folder or its worktree`, 1);
    }
    on = { kind: 'file', path, root, name: value, mark: fileMark(path) };
  } else if (when.option === 'when-session') {
    let row: HostedRow;
    try {
      row = findHosted(c.db, value);
    } catch (error) {
      return die(error instanceof Error ? error.message : String(error), 1);
    }
    if (row.id === c.hosted?.id) die('a session cannot wait for itself', 1);
    const goal = SESSION_GOALS.find((g) => g === when.goal) ?? 'idle';
    on = { kind: 'session', id: row.id, ref: value, goal };
  } else {
    const ref = value.replace(/^[#!](?=\d)/, '');
    const goal = PULL_GOALS.find((g) => g === when.goal) ?? 'checks';
    if (when.option === 'when-run') {
      if (!isNumber(ref)) die(`--when-run ${value}: give the run’s number`, 1);
      on = { kind: 'run', run: ref, forge: await forgeOf(folder) };
    } else {
      if (!isNumber(ref) && !(goal === 'checks' && isBranch(ref))) {
        die(
          `--when-pr ${value}: give the pull request’s number${goal === 'checks' ? ', or a branch' : ''}`,
          1,
        );
      }
      on = { kind: 'pull', ref, goal, forge: await forgeOf(folder), mark: null };
    }
  }
  return { on, folder };
}

/** The other sessions' states, from the daemon. */
async function sessionStates(db: Db, now: number): Promise<LookDeps['session']> {
  const views = await call('list', {}, { timeoutMs: 5000 })
    .then((all) => all.map(withSdkStatus))
    .catch(() => null);
  const live = readLive();
  return (id) =>
    views && sessionNow(getHosted(db, id), views.find((v) => v.id === id) ?? null, live, now);
}

/**
 * The wait as asked, its first look made: `already` says what is there when it has happened, and
 * nothing is to be set. Dies with why when it cannot be waited for.
 */
export async function waitFor(
  when: NonNullable<AskedWait['when']>,
  c: WaitContext,
): Promise<{ wait: WakeWait } | { already: Look }> {
  const { on, folder } = await onOf(when, c);
  const first = await lookAt(on, folder, {
    self: { sessionId: c.sid, terminal: c.hosted?.id ?? null },
    session: on.kind === 'session' ? await sessionStates(c.db, c.now) : () => null,
  });
  if (first.is === 'yes') return { already: first };
  if (first.is === 'never') die(`nothing set, for it cannot happen: ${first.said}`, 1);
  if (first.is === 'trouble') die(`refused, for it cannot be looked at: ${first.said}`, 1);
  if (on.kind === 'pull') on.mark = first.mark ?? null;
  return { wait: newWait(on, { folder, by: c.by, now: Date.now(), first }) };
}
