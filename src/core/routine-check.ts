// A routine's check before its session (docs/scheduling.md, "A check first"): the owner's command
// line, run as a routine's command is (/bin/sh with no profile, the same few names of environment,
// a deadline that stops everything it started), which says with its exit whether a session starts at
// all. What it printed goes to that session as data. No model has any part in it. The rules the form
// shares are src/shared/routine-check.ts; the runner is src/server/routine-runner.ts.
import { homedir } from 'node:os';
import { stripVTControlCharacters } from 'node:util';
import { neverRunFound } from '../shared/never-run.ts';
import { CHECK_FAILED_FROM, checkFieldProblem, checkVerdict } from '../shared/routine-check.ts';
import type { RoutineCheck, RoutineCheckTried, RoutineRunCheck } from '../shared/types.ts';
import { neverOf } from './auto-accept.ts';
import { DATA_ONLY, fenced } from './fence.ts';
import { neverRunLines } from './never-run-file.ts';
import { redact } from './redact.ts';
import { runForSession, scriptArgv } from './routine-script.ts';
import type { Ran, runCommand } from './run.ts';

/** What is kept of a check's output, and given to the session: its last characters. */
export const CHECK_OUTPUT_MAX = 4000;
/** Read and dropped past this, however much it prints. */
const CHECK_BYTES = 1 << 20;

/**
 * Why a command line is no check, in words, or null: it runs unattended, so a command on the
 * owner's never-run list (docs/chat.md) and what Vitrine never does by itself (the never list of
 * src/core/auto-accept.ts, with `own`, the owner's setting `autoAcceptNever`) are refused as it is
 * saved, and again right before each run. `cwd`: the folder it would run in.
 */
export function checkProblem(
  check: RoutineCheck,
  cwd: string | null = null,
  own: readonly string[] = [],
): string | null {
  const wrong = checkFieldProblem(check);
  if (wrong) return wrong.message;
  const place = { home: process.env.HOME || homedir(), cwd };
  const barred = neverRunFound(check.command, neverRunLines(), place);
  if (barred?.line === null)
    return "This check is nested too deep to be held against this machine's never-run list, so Vitrine does not run it. Write it in simpler parts.";
  if (barred)
    return `This check is on this machine's never-run list (“${barred.line}”), so Vitrine does not run it. A check only looks.`;
  const never = neverOf({ tool: 'Bash', input: { command: check.command }, cwd: null }, own);
  return never
    ? `This check ${never}, which Vitrine never runs by itself. A check only looks; leave the rest to the session.`
    : null;
}

// Control characters but line breaks and tabs, and the marks that hide text or turn it around: what
// is typed into a session is only what a person would see.
const UNSEEN =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: taking them out is the point
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

/** The end of what a check printed: plain text, redacted, at most CHECK_OUTPUT_MAX characters. */
export function checkTail(text: string): string | null {
  const seen = stripVTControlCharacters(text).replace(/\r\n?/g, '\n').replace(UNSEEN, '');
  const plain = redact(seen);
  const all = plain.trimEnd().replace(/^\n+/, '');
  if (!all.trim()) return null;
  if (all.length <= CHECK_OUTPUT_MAX) return all;
  // Never half of a character.
  return `…${all.slice(-(CHECK_OUTPUT_MAX - 1)).replace(/^[\udc00-\udfff]/, '')}`;
}

/** What a session is told its routine's check printed: between marks, and said to be data. */
export const checkData = (printed: string): string =>
  fenced(
    "ROUTINE'S CHECK",
    `what this routine's check printed before this session started, ${DATA_ONLY}`,
    printed.split('\n'),
  );

/** How a check failed, in words: only for the verdict `failed`. */
function failedWords(check: RoutineCheck & { seconds: number }, ran: Ran): string {
  if (ran.failed) return `its check could not start: ${ran.failed}`;
  if (ran.timedOut) return `its check was stopped at its time limit of ${check.seconds} s`;
  if (ran.code === null) return `its check was ended by ${ran.signal ?? 'a signal'}`;
  if (ran.code === 127) return 'its check’s command was not found (exit 127)';
  if (ran.code === 126) return 'its check’s command cannot be run (exit 126)';
  return ran.code >= CHECK_FAILED_FROM
    ? `its check failed with exit ${ran.code}`
    : `its check exited with ${ran.code}, which is not its “nothing to do” (${check.nothingExit})`;
}

export interface CheckRunning {
  run: typeof runCommand;
  cwd: string;
  env: Record<string, string>;
  now: () => number;
  /** How long a second of its deadline is (tests shorten it). */
  secondMs?: number;
  graceMs?: number;
  signal?: AbortSignal;
  /** For one a session proposed: names its process as that session's (runForSession). */
  started?: (pid: number) => () => void;
}

/** Runs a check, once, and says what follows from it. */
export async function runCheck(
  check: RoutineCheck & { seconds: number },
  o: CheckRunning,
): Promise<RoutineCheckTried> {
  const started = o.now();
  const argv = scriptArgv(check.command);
  const options = {
    cwd: o.cwd,
    env: o.env,
    timeoutMs: check.seconds * (o.secondMs ?? 1000),
    ...(o.graceMs === undefined ? {} : { graceMs: o.graceMs }),
    maxBytes: CHECK_BYTES,
    ...(o.signal ? { signal: o.signal } : {}),
  };
  const ran = o.started
    ? await runForSession(o.run, argv, options, o.started)
    : await o.run(argv, options);
  const exit = ran.failed || ran.timedOut ? null : ran.code;
  const verdict = checkVerdict(exit, check.nothingExit ?? null);
  return {
    verdict,
    exit,
    ms: Math.max(0, o.now() - started),
    output: checkTail(`${ran.out}${ran.err}`),
    why: verdict === 'failed' ? failedWords(check, ran) : null,
  };
}

/** What stays with the run of it. */
export const checkKept = ({ exit, ms, output }: RoutineRunCheck): RoutineRunCheck => ({
  exit,
  ms,
  output,
});
