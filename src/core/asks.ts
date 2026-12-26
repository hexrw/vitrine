// Ask (docs/sessions.md, "Ask"): a question to a session, answered by a copy of it that Claude Code
// never saves (`claude -p --resume <id> --fork-session --no-session-persistence`), so the session,
// its transcript and its state stay as they are. Here: the command line, what its answer cost and
// whether it read the session's prompt cache, and the asks kept per session (session_asks). It is
// run by src/server/ask.ts, for the route and for `vitrine session ask`.
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import type { SessionAsk, SessionAskState } from '../shared/types.ts';
import { FIVE_MINUTES } from './cache.ts';
import { atomic, type Db } from './db.ts';
import { HostedError } from './hosted.ts';
import { costOf, costTotal, type PricedTokens, rateOf } from './prices.ts';
import { dayStart } from './reminders.ts';
import * as t from './schema.ts';
import { pidAlive } from './sessions.ts';

/** How long an ask may take; then its process is ended. */
export const ASK_LIMIT_MS = 5 * 60_000;
/** How many are kept for each session, the newest; and all of today's, which the day's cap counts. */
export const ASKS_KEPT = 20;
/** How many may run at once on this machine, one per session. */
export const ASKS_AT_ONCE = 2;
export const QUESTION_CHARS = 20_000;
/** The most one ask may cost unless the setting says otherwise (`askSpendUsd`). */
export const DEFAULT_ASK_USD = 1;
/** The most a day's asks may cost together unless the setting says otherwise (`askSpendDayUsd`). */
export const DEFAULT_ASK_DAY_USD = 5;

/** Past its limit by this, a running ask whose process never reported is over. */
const STALE_MS = 60_000;

export const NO_QUESTION = 'Type a question first.';
export const QUESTION_TOO_LONG = `A question may have at most ${QUESTION_CHARS.toLocaleString('en-US')} characters.`;
/**
 * Claude Code would take it for a command, and what a command runs meets no guard. A nested skill's
 * name holds a slash too (/apps/web:deploy), so no path is told from a command here.
 */
export const NO_COMMAND =
  'A question cannot start with /, as a command does: put a word before it.';
export const ASKED_ALREADY =
  'This session is being asked something already: wait for the answer, or stop it.';
export const TOO_MANY_ASKS =
  'Two sessions are being asked something already: ask again once one has answered.';
export const NOT_ASKED = 'Nothing is being asked of this session now.';
export const ASKED_ELSEWHERE =
  'This was asked with vitrine session ask: stop it in its terminal, with Ctrl-C.';
export const CUT_OFF = 'Vitrine stopped before the answer came.';
export const TOOK_TOO_LONG = `No answer within ${ASK_LIMIT_MS / 60_000} minutes: it was ended.`;
export const NO_ANSWER = 'Claude Code ended without an answer.';

export const usd = (n: number): string => (n > 0 && n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`);

export const overBudget = (cap: number): string =>
  `It reached the most one question may cost (${usd(cap)}) before it could answer.`;
export const dayReached = (cap: number): string =>
  `Today’s questions to sessions have reached the most they may cost in a day (${usd(cap)}): ask again after midnight, or raise Spend per day, all questions in Settings, Sessions.`;
export const tooDear = (cost: number, cap: number): string =>
  `Its prompt cache is gone: reading the conversation again costs about ${usd(cost)} at list price, more than one question may cost (${usd(cap)}; Settings, Sessions).`;

// ------------------------------------------------------------------ the command line

export interface AskLine {
  claude: string;
  /** The Claude session asked. */
  sessionId: string;
  /** The copy's session id: the ask's own, known before it starts, so nothing takes it for a session. */
  copyId: string;
  capUsd: number;
  /** The settings that guard it (guardSettings in src/hooks/ask-guard.ts). */
  settings: string;
}

/**
 * The command, its question on standard input. Nothing here may change the prompt the session's
 * own requests begin with (tools, a system prompt, plan mode), or its prompt cache is not read.
 * No model is named: a resumed session keeps the one it was saved on.
 */
export function askArgv(line: AskLine): string[] {
  return [
    line.claude,
    '-p',
    '--resume',
    line.sessionId,
    '--fork-session',
    '--session-id',
    line.copyId,
    '--no-session-persistence',
    '--output-format',
    'json',
    '--permission-mode',
    'dontAsk',
    '--max-budget-usd',
    String(line.capUsd),
    '--settings',
    line.settings,
  ];
}

/**
 * What reading `tokens` again costs at list price once the cache is gone: they are written to the
 * cache anew. Null for a model the price table does not know.
 */
export function coldCostUsd(model: string, tokens: number, lifetimeMs: number): number | null {
  const short = lifetimeMs === FIVE_MINUTES;
  const rate = rateOf(model, { input: 0, cacheRead: 0, cacheWrite: tokens });
  const parts = costOf(model, rate, {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite5m: short ? tokens : 0,
    cacheWrite1h: short ? 0 : tokens,
    webSearch: 0,
  });
  return parts ? costTotal(parts) : null;
}

// ------------------------------------------------------------------ the answer

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {};
const count = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;

/** What an ask came to, as kept. */
export interface AskOutcome {
  state: Exclude<SessionAskState, 'running'>;
  answer: string | null;
  /** Why there is no answer, in words. */
  error: string | null;
  model: string | null;
  costUsd: number | null;
  tokens: SessionAsk['tokens'];
  cacheRead: boolean | null;
}

export const noOutcome = (state: AskOutcome['state'], error: string | null): AskOutcome => ({
  state,
  answer: null,
  error,
  model: null,
  costUsd: null,
  tokens: null,
  cacheRead: null,
});

/** `--output-format json`'s result: one object, or the last of the run's messages. */
function resultOf(out: string): Obj | null {
  let value: unknown;
  try {
    value = JSON.parse(out);
  } catch {
    return null;
  }
  if (Array.isArray(value)) value = value.findLast((m) => obj(m).type === 'result');
  const found = obj(value);
  return Object.keys(found).length > 0 ? found : null;
}

/**
 * Whether the conversation came from the prompt cache. Each turn sends all of it, so what was read
 * at full price or written anew is held against the size of one turn: less than half of it, and
 * the cache was there. Null when nothing was counted.
 */
export function readFromCache(
  tokens: { input: number; cacheRead: number; cacheWrite: number },
  turns: number,
): boolean | null {
  const all = tokens.input + tokens.cacheRead + tokens.cacheWrite;
  if (all === 0) return null;
  return tokens.input + tokens.cacheWrite < all / Math.max(1, turns) / 2;
}

/** The run's usage, priced by the price table; a model it does not know costs what Claude Code says. */
function priced(result: Obj): Pick<AskOutcome, 'model' | 'costUsd' | 'tokens' | 'cacheRead'> {
  const usage = obj(result.usage);
  const turns = Math.max(1, count(result.num_turns));
  const tokens = {
    input: count(usage.input_tokens),
    output: count(usage.output_tokens),
    cacheRead: count(usage.cache_read_input_tokens),
    cacheWrite: count(usage.cache_creation_input_tokens),
  };
  const split = obj(usage.cache_creation);
  const hour = count(split.ephemeral_1h_input_tokens);
  const five = count(split.ephemeral_5m_input_tokens);
  // Without the split, the API's own default: five minutes.
  const hourShare = hour + five > 0 ? hour / (hour + five) : 0;
  let cost: number | null = null;
  let main: { model: string; size: number } | null = null;
  for (const [model, raw] of Object.entries(obj(result.modelUsage))) {
    const u = obj(raw);
    const input = count(u.inputTokens);
    const cacheRead = count(u.cacheReadInputTokens);
    const cacheWrite = count(u.cacheCreationInputTokens);
    const spent: PricedTokens = {
      input,
      output: count(u.outputTokens),
      cacheRead,
      cacheWrite5m: cacheWrite * (1 - hourShare),
      cacheWrite1h: cacheWrite * hourShare,
      webSearch: count(u.webSearchRequests),
    };
    // A price by a request's size: the counts are the whole run's, so one turn's share of them.
    const rate = rateOf(model, {
      input: input / turns,
      cacheRead: cacheRead / turns,
      cacheWrite: cacheWrite / turns,
      speed: typeof usage.speed === 'string' ? usage.speed : undefined,
      geo: typeof usage.inference_geo === 'string' ? usage.inference_geo : undefined,
    });
    const parts = costOf(model, rate, spent);
    cost = (cost ?? 0) + (parts ? costTotal(parts) : count(u.costUSD));
    const size = input + cacheRead + cacheWrite;
    if (!main || size > main.size) main = { model, size };
  }
  const counted = tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite > 0;
  const said = result.total_cost_usd;
  return {
    model: main?.model ?? null,
    costUsd: cost ?? (typeof said === 'number' && Number.isFinite(said) ? said : null),
    tokens: counted ? tokens : null,
    cacheRead: readFromCache(tokens, turns),
  };
}

/** What Claude Code printed, as an ask's outcome. */
export function readOutcome(ran: { out: string; err: string }, capUsd: number): AskOutcome {
  const result = resultOf(ran.out);
  if (!result) {
    const said = (ran.err.trim() || ran.out.trim()).slice(0, 500);
    return noOutcome('failed', said || NO_ANSWER);
  }
  const spent = priced(result);
  const text = typeof result.result === 'string' ? result.result.trim() : '';
  if (result.is_error !== true && text) {
    return { state: 'answered', answer: text, error: null, ...spent };
  }
  const errors = Array.isArray(result.errors)
    ? result.errors.filter((e): e is string => typeof e === 'string')
    : [];
  const why =
    result.subtype === 'error_max_budget_usd'
      ? overBudget(capUsd)
      : text || errors.join(' ').trim() || NO_ANSWER;
  return { state: 'failed', answer: null, error: why.slice(0, 500), ...spent };
}

// ------------------------------------------------------------------ the asks kept

type Row = typeof t.sessionAsks.$inferSelect;

const STATES: readonly SessionAskState[] = ['running', 'answered', 'stopped', 'timeout', 'failed'];

export function askView(row: Row): SessionAsk {
  const state = STATES.find((s) => s === row.state) ?? 'failed';
  return {
    id: row.id,
    sessionId: row.sessionId,
    question: row.question,
    state,
    answer: row.answer,
    error: row.error,
    model: row.model,
    costUsd: row.costUsd,
    tokens:
      row.inputTokens === null
        ? null
        : {
            input: row.inputTokens,
            output: row.outputTokens ?? 0,
            cacheRead: row.cacheReadTokens ?? 0,
            cacheWrite: row.cacheWriteTokens ?? 0,
          },
    cacheRead: row.cacheRead === null ? null : row.cacheRead === 1,
    createdAt: row.createdAt,
    endedAt: row.endedAt,
  };
}

const over = (row: Row, now: number): boolean =>
  now - row.createdAt > ASK_LIMIT_MS + STALE_MS ||
  row.runnerPid === null ||
  !pidAlive(row.runnerPid);

/** The asks that run now; one whose Vitrine process is gone is closed, with why. */
function runningAsks(db: Db, now: number): Row[] {
  const rows = db.select().from(t.sessionAsks).where(eq(t.sessionAsks.state, 'running')).all();
  const gone = rows.filter((row) => over(row, now));
  if (gone.length > 0) {
    db.update(t.sessionAsks)
      .set({ state: 'failed', error: CUT_OFF, endedAt: now })
      .where(
        and(
          inArray(
            t.sessionAsks.id,
            gone.map((row) => row.id),
          ),
          eq(t.sessionAsks.state, 'running'),
        ),
      )
      .run();
  }
  return rows.filter((row) => !gone.includes(row));
}

/** A session's asks, the newest first. */
export function asksOf(db: Db, sessionId: string, now = Date.now()): SessionAsk[] {
  runningAsks(db, now);
  return db
    .select()
    .from(t.sessionAsks)
    .where(eq(t.sessionAsks.sessionId, sessionId))
    .orderBy(desc(t.sessionAsks.createdAt), desc(t.sessionAsks.id))
    .all()
    .map(askView);
}

export function askOf(db: Db, id: string): SessionAsk | null {
  const row = db.select().from(t.sessionAsks).where(eq(t.sessionAsks.id, id)).get();
  return row ? askView(row) : null;
}

/**
 * Takes a place for an ask: one per session and ASKS_AT_ONCE on this machine, whichever process
 * asks (the server, or a command), so both count in the store. Refused in words, never queued.
 */
export function beginAsk(
  db: Db,
  ask: { id: string; sessionId: string; question: string },
  now = Date.now(),
): SessionAsk {
  return atomic(db, () => {
    const running = runningAsks(db, now);
    if (running.some((row) => row.sessionId === ask.sessionId)) {
      throw new HostedError(ASKED_ALREADY, 409);
    }
    if (running.length >= ASKS_AT_ONCE) throw new HostedError(TOO_MANY_ASKS, 409);
    const row = db
      .insert(t.sessionAsks)
      .values({ ...ask, state: 'running', runnerPid: process.pid, createdAt: now })
      .returning()
      .get();
    return askView(row);
  });
}

/**
 * What the asks started since midnight cost at list price. One whose price is not known though it
 * ran (still running, stopped, ended at its time limit, cut off) counts as the most one may cost:
 * what it spent is spent all the same.
 */
export function askSpendToday(db: Db, capUsd: number, now = Date.now()): number {
  const rows = db
    .select({
      state: t.sessionAsks.state,
      error: t.sessionAsks.error,
      costUsd: t.sessionAsks.costUsd,
    })
    .from(t.sessionAsks)
    .where(gte(t.sessionAsks.createdAt, dayStart(now)))
    .all();
  const ran = (row: { state: string; error: string | null }) =>
    ['running', 'stopped', 'timeout'].includes(row.state) || row.error === CUT_OFF;
  return rows.reduce((sum, row) => sum + (row.costUsd ?? (ran(row) ? capUsd : 0)), 0);
}

/** Keeps what an ask came to, and only the newest ASKS_KEPT of its session and today's. */
export function endAsk(db: Db, id: string, outcome: AskOutcome, now = Date.now()): void {
  atomic(db, () => {
    const row = db
      .update(t.sessionAsks)
      .set({
        state: outcome.state,
        answer: outcome.answer,
        error: outcome.error,
        ...(outcome.model ? { model: outcome.model } : {}),
        costUsd: outcome.costUsd,
        inputTokens: outcome.tokens?.input ?? null,
        outputTokens: outcome.tokens?.output ?? null,
        cacheReadTokens: outcome.tokens?.cacheRead ?? null,
        cacheWriteTokens: outcome.tokens?.cacheWrite ?? null,
        cacheRead: outcome.cacheRead === null ? null : outcome.cacheRead ? 1 : 0,
        runnerPid: null,
        endedAt: now,
      })
      .where(eq(t.sessionAsks.id, id))
      .returning()
      .get();
    // Its session was removed for good meanwhile.
    if (!row) return;
    const old = asksOf(db, row.sessionId, now)
      .filter((ask) => ask.state !== 'running')
      .slice(ASKS_KEPT)
      .filter((ask) => ask.createdAt < dayStart(now))
      .map((ask) => ask.id);
    if (old.length > 0) db.delete(t.sessionAsks).where(inArray(t.sessionAsks.id, old)).run();
  });
}
