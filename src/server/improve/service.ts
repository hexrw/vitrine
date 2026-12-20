// The improvements' reviewer's runner (docs/improvements.md, "The reviewer"): one batch, one
// fresh Agent SDK query on the helper's driver (src/core/agent/driver.ts) with the machine's
// claude, the reviewer's own prompt and only its tools, in its own folder (<data>/vitrine-improve,
// kept off the board). Nothing is resumed between runs. The run is recorded from its start; when
// it ends, by itself, at a cap (turns, tool calls, dollars), at the usage limits or by a failure,
// its record says why, the verdicts it recorded stay (each was whole) and the suggestions it did
// not reach go back to waiting. No file is changed here: verdicts and drafts are for the owner.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { type ClaudeCheck, checkClaude } from '../../core/agent/claude.ts';
import { type AgentSdk, agentEnv, loadSdk, startTurn, type Turn } from '../../core/agent/driver.ts';
import type { Db } from '../../core/db.ts';
import { APPLY_OFF, applyOn, CHANGED } from '../../core/improve-apply.ts';
import {
  type CloseContext,
  fileBudgets,
  lastPruneAt,
  nearBudget,
  nextPruneAt,
  notFollowedRules,
  openPrune,
  PRUNE_OFF,
  type PruneFacts,
  pruneInput,
  pruneOn,
  ruleEntries,
  shouldPrune,
} from '../../core/improve-close.ts';
import { raiseQuietly } from '../../core/inbox.ts';
import { claudeDir, homeDir } from '../../core/paths.ts';
import {
  gatherFacts,
  type ReviewDecision,
  type SweepMemory,
  shouldReview,
  statusOf,
} from '../../core/review-schedule.ts';
import { secret } from '../../core/secrets.ts';
import { IMPROVE_FOLDER } from '../../core/sessions.ts';
import {
  approveRest,
  type DecideResult,
  decideChange,
  listBatches,
  type RestResult,
} from '../../core/suggestion-decide.ts';
import {
  batchOf,
  closeRun,
  EvidenceMemo,
  openReview,
  REVIEW_EFFORT,
  REVIEW_MODEL,
  REVIEWER_OFF,
  RUN_TOOL_CALLS,
  RUN_TURNS,
  type RunEnd,
  type RunRow,
  recoverRuns,
  reviewerOn,
  reviewModel,
  runUsd,
} from '../../core/suggestion-review.ts';
import type {
  ImproveApplyResponse,
  ImproveBatch,
  ImproveBatchUndoResponse,
  ImproveDecision,
  ImproveRulesResponse,
  ImproveStatus,
} from '../../shared/types.ts';
import {
  type ApplyContext,
  applyChanges,
  changeExtra,
  type UndoResult,
  undoApply,
  undoBatch,
} from './apply.ts';
import { startApplyRun } from './apply-run.ts';
import { pruneMessage, reviewerPrompt, reviewMessage } from './prompt.ts';
import { IMPROVE_SERVER, type ReviewContext, reviewTools } from './tools.ts';

/** Where the reviewer works: <data>/vitrine-improve, made with mode 0700. */
export function improveFolder(): string {
  return join(homeDir(), IMPROVE_FOLDER);
}

export interface ReviewerOptions {
  db: Db;
  /** The Agent SDK (tests hand a fake); imported on first use otherwise. */
  sdk?: () => Promise<AgentSdk>;
  /** The machine's claude and its version (tests hand their own). */
  claude?: () => Promise<ClaudeCheck>;
  folder?: string;
  /** Claude Code's folder, whose CLAUDE.md and skills the tools read (tests: a temporary one). */
  claudeDir?: string;
  /** Vitrine's data folder, where applying keeps its backups (tests: a temporary one). */
  home?: string;
  /** Whether git tracks a file, for applying (tests hand their own). */
  tracked?: (path: string) => Promise<boolean>;
  now?: () => number;
  /** One run's caps: 12 turns, 20 tool calls and the setting improveRunUsd by default. */
  maxTurns?: number;
  maxToolCalls?: number;
  maxBudgetUsd?: number;
  /** The model; the setting improveModel (Opus 5.5) by default. */
  model?: string;
  /**
   * When the helper or the master last saw a rate-limit warning, or null: the sweep holds batches
   * for two hours after (src/core/review-schedule.ts).
   */
  limitSeen?: () => number | null;
  /** Where a session's transcript is, for a change card's excerpt (tests: a temporary one). */
  locate?: (sessionId: string, cwd: string | null) => string | null;
  /** Told when a run opens and when it closes (the pages' change stream). */
  notify?: () => void;
  /** Claude Code's standard error, for the server's log. */
  log?: (line: string) => void;
}

export type StartResult =
  | { run: RunRow; done: Promise<RunRow> }
  | { error: string; status: 403 | 409 };

/** Why a result's subtype means a cap stopped the run, or null. */
function capOf(subtype: string, turns: number, usd: number): string | null {
  if (subtype === 'error_max_turns') return `turns: the cap of ${turns} was reached`;
  if (subtype === 'error_max_budget_usd')
    return `dollars: the cap of $${usd.toFixed(2)} was reached`;
  return null;
}

/**
 * Starts one review batch: refused while the reviewer is off, while a run goes or when nothing
 * waits; otherwise the run is opened and its batch taken at once, and `done` settles with the
 * closed run's record.
 */
export function startReview(
  o: ReviewerOptions,
  trigger: 'owner' | 'schedule',
  usd: number = o.maxBudgetUsd ?? runUsd(o.db),
): StartResult {
  if (!reviewerOn(o.db)) return { error: REVIEWER_OFF, status: 403 };
  const now = o.now ?? Date.now;
  const opened = openReview(o.db, { trigger, model: o.model ?? reviewModel(o.db) }, now());
  if ('error' in opened) return opened;
  o.notify?.();
  return { run: opened.run, done: runReview(o, opened.run, opened.batch.length, usd) };
}

/** What closing the loop reads: the store, Claude Code's folder, the clock. */
const closeCtx = (o: ReviewerOptions, now: number): CloseContext => ({
  db: o.db,
  claudeDir: o.claudeDir ?? claudeDir(),
  now,
});

/**
 * Starts one prune batch (docs/improvements.md, "Closing the loop"): the loop-added rules past
 * their review date, as an ordinary batch whose changes the owner decides and applies as any.
 * Refused while improvePrune or the reviewer is off, while a run goes or with no rule due; the
 * caps are the caller's to check first (shouldPrune).
 */
export function startPrune(
  o: ReviewerOptions,
  trigger: 'owner' | 'schedule',
  usd: number = o.maxBudgetUsd ?? runUsd(o.db),
): StartResult {
  if (!pruneOn(o.db)) return { error: PRUNE_OFF, status: 403 };
  if (!reviewerOn(o.db)) return { error: REVIEWER_OFF, status: 403 };
  const now = o.now ?? Date.now;
  const input = pruneInput(closeCtx(o, now()));
  const model = o.model ?? reviewModel(o.db);
  const opened = openPrune(o.db, input, { trigger, model }, now());
  if ('error' in opened) return opened;
  o.notify?.();
  return { run: opened.run, done: runReview(o, opened.run, opened.batch.length, usd) };
}

/** The Inbox's line once a prune batch has changes waiting for the owner. */
function prunedLine(o: ReviewerOptions, run: RunRow, now: number): void {
  const waiting = batchOf(o.db, run.id).filter((r) => r.state === 'proposed').length;
  if (waiting === 0) return;
  raiseQuietly(
    o.db,
    {
      kind: 'improve-prune',
      title: `A prune batch waits: ${waiting} ${waiting === 1 ? 'change' : 'changes'} to decide`,
      body: 'The reviewer looked again at rules the loop added. Nothing is written until you approve and apply a change.',
      about: { type: 'page', id: 'improvements' },
      key: `improve-prune-${run.id}`,
    },
    { now },
  );
}

/** One batch from start to end: the closed run's record, or why it could not start. */
export async function reviewBatch(
  o: ReviewerOptions,
  trigger: 'owner' | 'schedule' = 'owner',
): Promise<RunRow | { error: string; status: 403 | 409 }> {
  const started = startReview(o, trigger);
  return 'error' in started ? started : started.done;
}

/** Runs the opened run's query to its end and closes the run; never throws. */
async function runReview(
  o: ReviewerOptions,
  run: RunRow,
  count: number,
  maxBudgetUsd: number,
): Promise<RunRow> {
  const now = o.now ?? Date.now;
  const maxTurns = o.maxTurns ?? RUN_TURNS;
  let turn: Turn | null = null;
  const ctx: ReviewContext = {
    db: o.db,
    runId: run.id,
    now,
    claudeDir: o.claudeDir ?? claudeDir(),
    calls: 0,
    maxCalls: o.maxToolCalls ?? RUN_TOOL_CALLS,
    capped: null,
    stop: () => void turn?.interrupt(),
  };
  let end: RunEnd = { outcome: 'failed', error: 'the run ended without a result' };
  let sessionId: string | null = null;
  let limited: string | null = null;
  try {
    const claude = await (o.claude ?? checkClaude)();
    if (!claude.ok) {
      end = { outcome: 'failed', error: claude.why };
    } else {
      const sdk = await (o.sdk ?? loadSdk)();
      const folder = o.folder ?? improveFolder();
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      turn = startTurn({
        sdk,
        claude: claude.path,
        cwd: folder,
        prompt: run.mode === 'prune' ? pruneMessage(run.id, count) : reviewMessage(run.id, count),
        resume: null,
        systemPrompt: reviewerPrompt(undefined, run.mode === 'prune'),
        model: run.model ?? REVIEW_MODEL,
        effort: REVIEW_EFFORT,
        server: IMPROVE_SERVER,
        tools: reviewTools(ctx),
        maxTurns,
        maxBudgetUsd,
        env: agentEnv(process.env, secret('anthropicApiKey') ?? null),
        ...(o.log ? { stderr: o.log } : {}),
      });
      for await (const event of turn) {
        if (event.t === 'session') sessionId = event.id;
        else if (event.t === 'limit') {
          // At the limit, or near it before any work: the run ends and the rest waits.
          if (
            event.status === 'rejected' ||
            (event.status === 'allowed_warning' && ctx.calls === 0)
          ) {
            limited ??=
              event.status === 'rejected'
                ? 'usage limits: the limit was reached'
                : 'usage limits: near the limit as the run began';
            await turn.interrupt();
          }
        } else if (event.t === 'tool') {
          if (ctx.capped) await turn.interrupt();
        } else if (event.t === 'result') {
          const cap = capOf(event.subtype, maxTurns, maxBudgetUsd);
          end = {
            outcome: cap ? 'capped' : event.ok ? 'done' : 'failed',
            error: cap ?? (event.ok ? null : event.errors.join('; ') || event.subtype),
            turns: event.turns,
            costUsd: event.totalCostUsd,
            inputTokens: event.inputTokens,
            outputTokens: event.outputTokens,
          };
        }
      }
    }
  } catch (error) {
    end = { outcome: 'failed', error: error instanceof Error ? error.message : String(error) };
  } finally {
    turn?.close();
  }
  if (limited) end = { ...end, outcome: 'limited', error: limited };
  else if (ctx.capped) end = { ...end, outcome: 'capped', error: ctx.capped };
  let closed: RunRow | null = null;
  try {
    closed = closeRun(
      o.db,
      run.id,
      { ...end, toolCalls: ctx.calls, claudeSessionId: sessionId },
      now(),
    );
  } catch (error) {
    o.log?.(`reviewer: closing ${run.id} failed: ${String(error)}\n`);
  }
  if (closed?.mode === 'prune') prunedLine(o, closed, now());
  o.notify?.();
  return closed ?? run;
}

/**
 * The reviewer as the server holds it: its switch, a batch started by hand or by the hourly sweep,
 * and what it keeps of its sweeps (in memory: the next sweep after a restart says it again).
 */
export class Reviewer {
  readonly #o: ReviewerOptions;
  readonly #memory: SweepMemory = { hold: null, sweptAt: null };
  /** The waiting changes' excerpts, read again only when their transcript changed. */
  readonly #evidence = new EvidenceMemo();

  constructor(o: ReviewerOptions) {
    this.#o = o;
    // Runs a stopped server left open: closed as failed, their suggestions back to waiting.
    recoverRuns(o.db, (o.now ?? Date.now)());
  }

  enabled(): boolean {
    return reviewerOn(this.#o.db);
  }

  #now(): number {
    return (this.#o.now ?? Date.now)();
  }

  /**
   * The hourly sweep (src/server/serve.ts): starts one batch, without waiting for it, when
   * shouldReview says so, with at most what is left of the week's dollars; otherwise keeps why. A
   * batch larger than one run's 20 leaves the rest to a later sweep.
   */
  sweep(): ReviewDecision {
    const now = this.#now();
    this.#memory.sweptAt = now;
    const facts = gatherFacts(this.#o.db, now, { limitSeenAt: this.#o.limitSeen?.() ?? null });
    const decision = shouldReview(now, facts);
    if (!decision.run) {
      this.#memory.hold = { reason: decision.hold, why: decision.why, at: now };
      // No review batch: a prune batch may start instead, never both in one sweep.
      if (pruneOn(this.#o.db)) {
        const prune = shouldPrune(now, facts, this.#pruneFacts(now));
        if (prune.run) this.#started(startPrune(this.#o, 'schedule', prune.usd));
      }
      return decision;
    }
    const started = this.start('schedule', decision.usd);
    if ('error' in started) {
      this.#memory.hold = { reason: 'refused', why: started.error, at: now };
      return { run: false, hold: 'refused', why: started.error };
    }
    this.#memory.hold = null;
    return decision;
  }

  /** What the prune decision reads of the loop's rules and files. */
  #pruneFacts(now: number): PruneFacts {
    const c = closeCtx(this.#o, now);
    const entries = ruleEntries(c);
    const lastAt = lastPruneAt(this.#o.db);
    return {
      on: pruneOn(this.#o.db),
      lastAt,
      due: entries.filter((x) => x.entry.reviewAt <= now && !x.entry.pruning).length,
      near: nearBudget(
        fileBudgets(
          c,
          entries.map((x) => x.rule),
        ),
      ),
    };
  }

  /** A started run goes on after the answer; its failure is only logged. */
  #started(started: StartResult): StartResult {
    if (!('error' in started)) {
      started.done.catch((error: unknown) => this.#o.log?.(`reviewer: ${String(error)}\n`));
    }
    return started;
  }

  /**
   * The owner's Prune now: refused with one sentence while improvePrune or the reviewer is off, a
   * run goes, no rule is due or a cap holds (the week's batches or dollars, the usage limits, a
   * heavy day).
   */
  prune(): StartResult {
    const now = this.#now();
    const facts = gatherFacts(this.#o.db, now, { limitSeenAt: this.#o.limitSeen?.() ?? null });
    const d = shouldPrune(now, facts, this.#pruneFacts(now), true);
    if (!d.run) return { error: d.why, status: d.hold === 'off' ? 403 : 409 };
    return this.#started(startPrune(this.#o, 'owner', d.usd));
  }

  /** The loop's rules with recurrence and cost, the files against their budgets, the prune's state. */
  rules(): ImproveRulesResponse {
    const now = this.#now();
    const c = closeCtx(this.#o, now);
    const entries = ruleEntries(c);
    const lastAt = lastPruneAt(this.#o.db);
    const on = pruneOn(this.#o.db);
    const p: PruneFacts = {
      on,
      lastAt,
      due: entries.filter((x) => x.entry.reviewAt <= now && !x.entry.pruning).length,
      near: 0,
    };
    const facts = gatherFacts(this.#o.db, now, {
      limitSeenAt: this.#o.limitSeen?.() ?? null,
      spend: on,
    });
    const d = shouldPrune(now, facts, p, true);
    return {
      rules: entries.map((x) => x.entry),
      files: fileBudgets(
        c,
        entries.map((x) => x.rule),
      ),
      notFollowed: notFollowedRules(this.#o.db).slice(0, 20),
      prune: { on, lastAt, nextAt: nextPruneAt(lastAt), due: p.due, blocked: d.run ? null : d.why },
      now,
    };
  }

  /** The page's view: switches, what waits, the last runs, the week, the last hold. */
  status(): ImproveStatus {
    return { ...statusOf(this.#o.db, this.#now(), this.#memory), apply: applyOn(this.#o.db) };
  }

  /** The last runs' batches with their changes, those with changes waiting first. */
  batches(): ImproveBatch[] {
    return listBatches(this.#o.db, this.#o.locate, this.#evidence, changeExtra(this.#apply()));
  }

  /** What applying works with: the store, Claude Code's folder, the data folder, the clock. */
  #apply(): ApplyContext {
    return {
      db: this.#o.db,
      claudeDir: this.#o.claudeDir ?? claudeDir(),
      home: this.#o.home ?? homeDir(),
      now: () => this.#now(),
      ...(this.#o.notify ? { notify: this.#o.notify } : {}),
      ...(this.#o.tracked ? { tracked: this.#o.tracked } : {}),
    };
  }

  /** The setting improveApply (with improvements on). */
  applying(): boolean {
    return applyOn(this.#o.db);
  }

  /** Applies approved changes (src/server/improve/apply.ts); refused while improveApply is off. */
  async apply(
    ids: readonly string[],
    agree: readonly string[],
  ): Promise<ImproveApplyResponse | { error: string; status: 403 }> {
    if (!this.applying()) return { error: APPLY_OFF, status: 403 };
    const ctx = this.#apply();
    const out = await applyChanges(ctx, ids, agree);
    // Changes whose section moved go to the reviewer's apply mode, while the reviewer is on.
    const moved = out.results.filter((r) => r.why === CHANGED).map((r) => r.suggestionId);
    if (moved.length === 0 || !reviewerOn(this.#o.db)) return out;
    const started = startApplyRun(this.#o, ctx, moved, agree);
    if ('error' in started) return out;
    started.done.catch((error: unknown) => this.#o.log?.(`reviewer: ${String(error)}\n`));
    return { ...out, refitting: moved };
  }

  /** Undo of one apply; it works while improveApply is off too, so a change can be taken back. */
  undo(id: string, confirm?: string | null): UndoResult {
    return undoApply(this.#apply(), id, confirm);
  }

  /** Undo of a whole Apply, newest first. */
  undoBatch(batch: string): ImproveBatchUndoResponse {
    return undoBatch(this.#apply(), batch);
  }

  /** The owner's decision on one change (src/core/suggestion-decide.ts); the pages are told. */
  decide(id: string, d: ImproveDecision): DecideResult {
    const result = decideChange(this.#o.db, id, d, this.#now());
    if ('row' in result) this.#o.notify?.();
    return result;
  }

  /** Every change of a batch still proposed approved as drafted; the pages are told. */
  approveRest(runId: string): RestResult {
    const result = approveRest(this.#o.db, runId, this.#now());
    if ('approved' in result) this.#o.notify?.();
    return result;
  }

  /**
   * Starts a batch, with `usd` as its dollar cap (the setting's by default); the run goes on after
   * the answer.
   */
  start(trigger: 'owner' | 'schedule', usd?: number): StartResult {
    return this.#started(startReview(this.#o, trigger, usd));
  }
}
