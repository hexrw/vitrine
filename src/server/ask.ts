// Ask: puts a question to a session without waking it or writing anything to it (docs/sessions.md,
// "Ask"). Claude Code answers from a copy it never saves (src/core/asks.ts has the command line);
// it may read and change nothing (src/hooks/ask-guard.ts), and Vitrine's own hooks record nothing
// of it. One function for the route
// (POST /api/hosted-sessions/:id/ask) and the command (`vitrine session ask`). The question, its
// answer and what it cost are kept in session_asks; no row of the session itself is touched.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { findClaude } from '../core/agent/claude.ts';
import {
  ASK_LIMIT_MS,
  ASKED_ELSEWHERE,
  type AskOutcome,
  askArgv,
  askOf,
  askSpendToday,
  asksOf,
  beginAsk,
  coldCostUsd,
  DEFAULT_ASK_DAY_USD,
  DEFAULT_ASK_USD,
  dayReached,
  endAsk,
  NO_COMMAND,
  NO_QUESTION,
  NOT_ASKED,
  noOutcome,
  QUESTION_CHARS,
  QUESTION_TOO_LONG,
  readOutcome,
  TOOK_TOO_LONG,
  tooDear,
} from '../core/asks.ts';
import { transcriptCache } from '../core/cache.ts';
import { claudeChildEnv } from '../core/claude-env.ts';
import { readContext } from '../core/compact.ts';
import type { Db } from '../core/db.ts';
import { folderTrusted } from '../core/folder-trust.ts';
import { hooksOffIn } from '../core/hooks-off.ts';
import { HostedError, liveRecordOf } from '../core/hosted.ts';
import { locateTranscript } from '../core/indexer.ts';
import { runCommand } from '../core/run.ts';
import { selfCommand } from '../core/self-command.ts';
import { readLive } from '../core/sessions.ts';
import { getSettings } from '../core/settings.ts';
import { managedSettingsFile } from '../core/skill-settings.ts';
import { getSession } from '../core/store.ts';
import { ASK_ENV, guardRefusal, guardSettings } from '../hooks/ask-guard.ts';
import { coldSend } from '../shared/cold-send.ts';
import type { SessionAsk, SessionAsksResponse } from '../shared/types.ts';
import { hostedOf, isDir } from './branch.ts';

/** The claude hosted sessions run ($VITRINE_SESSION_CLAUDE, src/daemon/launch.ts), else the machine's. */
const sessionClaude = (): string | null => process.env.VITRINE_SESSION_CLAUDE || findClaude();

export const NOTHING_TO_ASK =
  'Nothing to ask yet: this session has no conversation Vitrine can read.';
export const ASK_TRANSCRIPT_GONE =
  'This session cannot be asked: its transcript is gone from this machine.';
/** What `claude -p` does in a folder nobody was asked about: a terminal asks, and it never does. */
export const ASK_NOT_TRUSTED =
  'Not asked: Claude Code has not been told to trust this session’s folder, and answering there would run the folder’s own hooks and servers. Start a session there in a terminal and answer its question first.';
export const hooksAreOff = (file: string): string =>
  `Not asked: Claude Code’s hooks are turned off (disableAllHooks in ${file}), and a hook is what keeps a question from changing anything. Turning it on for a question would run your other hooks too.`;
export const NO_CLAUDE = 'The claude command was not found on this machine.';

export interface AskDeps {
  db: Db;
  /** Where claude is: the one hosted sessions run; tests hand their own. */
  claude?: () => string | null;
  /** How long an ask may take; tests hand less. */
  limitMs?: number;
  /** The managed settings' text, null without any: they may turn the guard off. Tests hand their own. */
  managed?: () => string | null;
  /** Whether Claude Code trusts the folder, as a start through the Agent SDK asks. */
  trusted?: (cwd: string) => boolean;
  /** The settings file that turns hooks off there, or null. */
  hooksOff?: (cwd: string) => string | null;
}

export interface StartedAsk {
  ask: SessionAsk;
  /** Once it is over: as kept, with its answer or why there is none. */
  done: Promise<SessionAsk>;
}

/** The asks this process runs, by id. */
const running = new Map<string, { stop: AbortController; done: Promise<SessionAsk> }>();

interface Asked {
  claudeId: string;
  cwd: string | null;
}

/** The session a reference names, as Branch takes one: hosted here, or only known to Vitrine. */
function askedSession(db: Db, ref: string): Asked {
  const row = hostedOf(db, ref);
  if (row) {
    // After /clear or a resume typed in it, the live file names the session it runs now.
    const claudeId = liveRecordOf(row, readLive())?.sessionId ?? row.claudeSessionId;
    if (!claudeId) throw new HostedError(NOTHING_TO_ASK, 409);
    return { claudeId, cwd: row.cwd };
  }
  const known = getSession(db, ref.trim());
  if (!known) throw new HostedError(`no session ${ref.trim()}`, 404);
  return { claudeId: known.id, cwd: known.cwd };
}

/** A file that is there and cannot be read says nothing good: '{' is refused as unreadable. */
function managedText(): string | null {
  const path = managedSettingsFile();
  if (!path || !existsSync(path)) return null;
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '{';
  }
}

const capOf = (db: Db): number => getSettings(db).askSpendUsd ?? DEFAULT_ASK_USD;

/** Starts an ask; every refusal comes before anything runs. */
export function startAsk(
  {
    db,
    claude = sessionClaude,
    limitMs = ASK_LIMIT_MS,
    managed = managedText,
    trusted = folderTrusted,
    hooksOff = hooksOffIn,
  }: AskDeps,
  asked: { ref: string; question: string },
): StartedAsk {
  const question = asked.question.trim();
  if (!question) throw new HostedError(NO_QUESTION, 400);
  if (question.length > QUESTION_CHARS) throw new HostedError(QUESTION_TOO_LONG, 400);
  if (question.startsWith('/')) throw new HostedError(NO_COMMAND, 400);
  const { claudeId, cwd } = askedSession(db, asked.ref);
  const path = locateTranscript(claudeId, cwd);
  if (!path) throw new HostedError(ASK_TRANSCRIPT_GONE, 409);
  if (!cwd) throw new HostedError(NOTHING_TO_ASK, 409);
  if (!isDir(cwd)) throw new HostedError(`no such folder: ${cwd}`, 409);
  if (!trusted(cwd)) throw new HostedError(ASK_NOT_TRUSTED, 409);
  const binary = claude();
  if (!binary) throw new HostedError(NO_CLAUDE, 409);
  const unguarded = guardRefusal(managed());
  if (unguarded) throw new HostedError(unguarded, 409);
  const off = hooksOff(cwd);
  if (off) throw new HostedError(hooksAreOff(off), 409);

  const capUsd = capOf(db);
  // Whoever asks, in a loop too: once the day's cap is reached nothing more is asked that day.
  const dayUsd = getSettings(db).askSpendDayUsd ?? DEFAULT_ASK_DAY_USD;
  if (askSpendToday(db, capUsd) >= dayUsd) throw new HostedError(dayReached(dayUsd), 409);
  const context = readContext(path);
  const cache = transcriptCache(path);
  const cold = coldSend({ cache, context }, Date.now());
  // Past the cap Claude Code ends without an answer, and the reading is paid for all the same.
  if (cold.cache === 'gone' && cold.tokens !== null && context?.model) {
    const cost = coldCostUsd(context.model, cold.tokens, cache?.lifetimeMs ?? 0);
    if (cost !== null && cost > capUsd) throw new HostedError(tooDear(cost, capUsd), 409);
  }

  const id = randomUUID();
  const ask = beginAsk(db, { id, sessionId: claudeId, question });
  const settings = guardSettings(selfCommand());
  const argv = askArgv({ claude: binary, sessionId: claudeId, copyId: id, capUsd, settings });
  const stop = new AbortController();
  const run = async (): Promise<SessionAsk> => {
    let outcome: AskOutcome;
    try {
      const ran = await runCommand(argv, {
        cwd,
        env: claudeChildEnv(process.env, { [ASK_ENV]: '1' }),
        stdin: new TextEncoder().encode(question),
        timeoutMs: limitMs,
        signal: stop.signal,
      });
      outcome = ran.failed
        ? noOutcome('failed', `Claude Code could not be started: ${ran.failed}`)
        : ran.aborted
          ? noOutcome('stopped', null)
          : ran.timedOut
            ? noOutcome('timeout', TOOK_TOO_LONG)
            : readOutcome(ran, capUsd);
    } catch (error) {
      outcome = noOutcome('failed', error instanceof Error ? error.message : String(error));
    } finally {
      running.delete(id);
    }
    const now = Date.now();
    endAsk(db, id, outcome, now);
    // Its session was removed for good meanwhile: said, though no longer kept.
    return askOf(db, id) ?? { ...ask, ...outcome, endedAt: now };
  };
  const done = run();
  // Nobody may be waiting for it (the route): what could not be kept is closed as cut off later.
  done.catch(() => {});
  running.set(id, { stop, done });
  return { ask, done };
}

/** A session's asks, newest first, with the most one may cost now. */
export function listAsks(db: Db, ref: string): SessionAsksResponse {
  const row = hostedOf(db, ref);
  const claudeId = row
    ? (liveRecordOf(row, readLive())?.sessionId ?? row.claudeSessionId)
    : askedSession(db, ref).claudeId;
  return { asks: claudeId ? asksOf(db, claudeId) : [], capUsd: capOf(db) };
}

/** Ends the ask of a session that runs now, its process with it; settles once it is over. */
export async function stopAsk(db: Db, ref: string): Promise<SessionAsk> {
  const now = listAsks(db, ref).asks.find((ask) => ask.state === 'running');
  if (!now) throw new HostedError(NOT_ASKED, 409);
  const mine = running.get(now.id);
  if (!mine) throw new HostedError(ASKED_ELSEWHERE, 409);
  mine.stop.abort();
  return mine.done;
}

/** Ends every ask this process runs: the server stops, or the command was interrupted. */
export async function stopAsks(): Promise<void> {
  const all = [...running.values()];
  for (const { stop } of all) stop.abort();
  await Promise.allSettled(all.map(({ done }) => done));
}
