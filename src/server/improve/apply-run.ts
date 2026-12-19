// The reviewer's apply mode (docs/improvements.md, "Applying"): one run of the same reviewer, for
// the approved changes whose section changed since they were drafted (check 2 refused them). The
// agent re-reads each target and either names where the change now fits (apply_change's heading:
// the anchor moved, no word of the approved text changes) or sends it back to the owner with a new
// fit (refit_change: the change is proposed again). The server places the approved text word for
// word and runs every check of src/server/improve/apply.ts; a refusal is final for that file in
// this run. The run is recorded in improve_runs with mode apply; its writes form one Apply, with
// its backups, its record and its Inbox line.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { checkClaude } from '../../core/agent/claude.ts';
import {
  type AgentTool,
  agentEnv,
  loadSdk,
  startTurn,
  ToolRefusal,
  type Turn,
} from '../../core/agent/driver.ts';
import { newApplyBatch } from '../../core/improve-apply.ts';
import * as t from '../../core/schema.ts';
import { secret } from '../../core/secrets.ts';
import { IMPROVE_FOLDER } from '../../core/sessions.ts';
import {
  closeRun,
  DRAFT_HEADING_MAX,
  DRAFT_REPLACES_MAX,
  DRAFT_TEXT_MAX,
  newRunId,
  REVIEW_EFFORT,
  REVIEW_MODEL,
  RUN_TOOL_CALLS,
  RUN_TURNS,
  type RunEnd,
  type RunRow,
  reviewModel,
  runningRun,
  runUsd,
} from '../../core/suggestion-review.ts';
import { getSuggestion, parseDraft } from '../../core/suggestions.ts';
import type { ImproveApplyResult } from '../../shared/types.ts';
import { type ApplyContext, applyOne, finishBatch } from './apply.ts';
import { reviewerPrompt } from './prompt.ts';
import type { ReviewerOptions } from './service.ts';
import { asData, draftHash, IMPROVE_SERVER, type ReviewContext, reviewTools } from './tools.ts';

/** The run's first message: which changes, and where to start. */
export function applyMessage(runId: string, count: number): string {
  return `Apply mode, run ${runId}: ${count} approved change${count === 1 ? '' : 's'} whose section changed since drafting. Start with get_approved.`;
}

/** A refitted change goes back to the owner: proposed again, with the agent's new fit as its draft. */
export function refitChange(
  ctx: Pick<ApplyContext, 'db' | 'claudeDir'>,
  id: string,
  fit: { heading?: string | null; replaces?: string | null; text: string; why: string },
  now: number,
): void {
  const row = getSuggestion(ctx.db, id);
  const draft = row ? parseDraft(row.draft) : null;
  if (!row || !draft || row.state !== 'approved') {
    throw new ToolRefusal(`${id} is not an approved change of this run.`);
  }
  const heading = fit.heading ?? null;
  const next = {
    ...draft,
    heading,
    replaces: fit.replaces ?? null,
    text: fit.text,
    sectionHash: draftHash(ctx, draft.target, draft.projectId ?? row.projectId, heading),
  };
  ctx.db
    .update(t.suggestions)
    .set({
      state: 'proposed',
      stateAt: now,
      stateBy: 'reviewer',
      updatedAt: now,
      draft: JSON.stringify(next),
      verdictReason: fit.why.slice(0, 140),
      decidedAt: null,
      decidedBy: null,
      approvedText: null,
      rejectedReason: null,
      rejectedQuick: null,
    })
    .where(eq(t.suggestions.id, id))
    .run();
}

/** The apply mode's tools: the approved changes, read_target, apply_change, refit_change, finish. */
export function applyTools(
  review: ReviewContext,
  apply: ApplyContext,
  run: { batch: string; ids: readonly string[]; agree: readonly string[] },
  results: Map<string, ImproveApplyResult>,
  finished: { lines: string[] | null },
): AgentTool[] {
  const mine = (id: string) => {
    if (!run.ids.includes(id)) throw new ToolRefusal(`${id} is not a change of this run.`);
    if (results.has(id)) throw new ToolRefusal(`${id} was settled already in this run.`);
  };
  const refusedFiles = new Set<string>();
  const readTarget = reviewTools(review).find((x) => x.name === 'read_target');
  const tools: AgentTool[] = [
    {
      name: 'get_approved',
      description:
        'The approved changes of this run: each with its target, the heading and lines it was drafted against, the text the owner approved (placed word for word) and why it is here: its section changed since it was drafted. Call it first, once.',
      readOnly: true,
      input: {},
      run: async () => ({
        changes: run.ids.flatMap((id) => {
          const row = getSuggestion(apply.db, id);
          const draft = row ? parseDraft(row.draft) : null;
          if (!row || !draft) return [];
          return [
            {
              id,
              target: draft.target,
              project: draft.projectId ?? row.projectId,
              heading: draft.heading ?? null,
              replaces: draft.replaces ? asData('the lines it replaces', draft.replaces) : null,
              approved: asData('the approved text', row.approvedText ?? draft.text),
            },
          ];
        }),
      }),
    },
    ...(readTarget ? [readTarget] : []),
    {
      name: 'apply_change',
      description:
        'Places one approved change, unchanged, under heading (the heading it now belongs under; omit it for the end of the file). The server places the approved text word for word, finds the lines it replaces exactly, checks the budget and the marked blocks, backs up and writes. A refusal is final for that file in this run.',
      readOnly: false,
      input: {
        id: z.string().min(1).max(40),
        heading: z.string().max(DRAFT_HEADING_MAX).optional(),
      },
      run: async (args) => {
        const a = args as { id: string; heading?: string };
        mine(a.id);
        const row = getSuggestion(apply.db, a.id);
        const target = row ? (parseDraft(row.draft)?.target ?? row.target) : '';
        if (refusedFiles.has(target)) {
          throw new ToolRefusal('The server refused this file earlier in this run: leave it.');
        }
        const r = await applyOne(apply, a.id, run.batch, run.agree.includes(a.id), {
          heading: a.heading ?? null,
        });
        results.set(a.id, r);
        if (r.outcome !== 'applied') refusedFiles.add(target);
        return { outcome: r.outcome, why: r.why ?? null };
      },
    },
    {
      name: 'refit_change',
      description:
        'Sends a change back to the owner when it cannot be placed without changing a word of the approved text: the new fit (heading, the lines it would replace as they read now, the text) and why, in one line. The owner decides it again.',
      readOnly: false,
      input: {
        id: z.string().min(1).max(40),
        heading: z.string().max(DRAFT_HEADING_MAX).optional(),
        replaces: z.string().max(DRAFT_REPLACES_MAX).optional(),
        text: z.string().min(1).max(DRAFT_TEXT_MAX),
        why: z.string().min(1).max(140),
      },
      run: async (args) => {
        const a = args as {
          id: string;
          heading?: string;
          replaces?: string;
          text: string;
          why: string;
        };
        mine(a.id);
        refitChange(apply, a.id, a, apply.now());
        results.set(a.id, { suggestionId: a.id, outcome: 'refused', why: `Refitted: ${a.why}` });
        return { refitted: a.id };
      },
    },
    {
      name: 'finish',
      description: 'Ends the run with one line per change: applied, refitted or refused, and why.',
      readOnly: false,
      input: { lines: z.array(z.string().min(1).max(300)).max(40) },
      run: async (args) => {
        finished.lines = (args as { lines: string[] }).lines;
        review.stop?.();
        return { finished: true };
      },
    },
  ];
  // read_target comes counted from the review tools; the others are counted here, the same way.
  return tools.map((tool) => ({
    ...tool,
    run: async (args) => {
      if (tool === readTarget) return tool.run(args);
      review.calls += 1;
      if (review.calls > review.maxCalls) {
        review.capped ??= `tool calls: the cap of ${review.maxCalls} was reached`;
        review.stop?.();
        throw new ToolRefusal('This run has used all its tool calls. Stop now.');
      }
      return tool.run(args);
    },
  }));
}

/**
 * Starts the apply run for the changes check 2 refused: refused while another run goes. The run
 * goes on after the answer; `done` settles with its closed record.
 */
export function startApplyRun(
  o: ReviewerOptions,
  apply: ApplyContext,
  ids: readonly string[],
  agree: readonly string[],
): { run: RunRow; done: Promise<RunRow> } | { error: string } {
  if (runningRun(o.db)) return { error: 'Another reviewer run is going.' };
  const now = apply.now();
  const id = newRunId();
  o.db
    .insert(t.improveRuns)
    .values({
      id,
      mode: 'apply',
      trigger: 'owner',
      startedAt: now,
      suggestions: ids.length,
      model: o.model ?? reviewModel(o.db),
      outcome: 'running',
    })
    .run();
  const run = o.db.select().from(t.improveRuns).where(eq(t.improveRuns.id, id)).get();
  if (!run) return { error: 'The run could not be recorded.' };
  o.notify?.();
  return { run, done: applyRun(o, apply, run, ids, agree) };
}

async function applyRun(
  o: ReviewerOptions,
  apply: ApplyContext,
  run: RunRow,
  ids: readonly string[],
  agree: readonly string[],
): Promise<RunRow> {
  let turn: Turn | null = null;
  const review: ReviewContext = {
    db: o.db,
    runId: run.id,
    now: apply.now,
    claudeDir: apply.claudeDir,
    calls: 0,
    maxCalls: o.maxToolCalls ?? RUN_TOOL_CALLS,
    capped: null,
    stop: () => void turn?.interrupt(),
  };
  const batch = newApplyBatch();
  const results = new Map<string, ImproveApplyResult>();
  const finished: { lines: string[] | null } = { lines: null };
  const maxTurns = o.maxTurns ?? RUN_TURNS;
  let end: RunEnd = { outcome: 'failed', error: 'the run ended without a result' };
  let sessionId: string | null = null;
  try {
    const claude = await (o.claude ?? checkClaude)();
    if (!claude.ok) {
      end = { outcome: 'failed', error: claude.why };
    } else {
      const sdk = await (o.sdk ?? loadSdk)();
      const folder = o.folder ?? join(apply.home, IMPROVE_FOLDER);
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      turn = startTurn({
        sdk,
        claude: claude.path,
        cwd: folder,
        prompt: applyMessage(run.id, ids.length),
        resume: null,
        systemPrompt: reviewerPrompt(true),
        model: run.model ?? REVIEW_MODEL,
        effort: REVIEW_EFFORT,
        server: IMPROVE_SERVER,
        tools: applyTools(review, apply, { batch, ids, agree }, results, finished),
        maxTurns,
        maxBudgetUsd: o.maxBudgetUsd ?? runUsd(o.db),
        env: agentEnv(process.env, secret('anthropicApiKey') ?? null),
        ...(o.log ? { stderr: o.log } : {}),
      });
      for await (const event of turn) {
        if (event.t === 'session') sessionId = event.id;
        else if (event.t === 'tool' && review.capped) await turn.interrupt();
        else if (event.t === 'result') {
          end = {
            outcome: event.ok ? 'done' : 'failed',
            error: event.ok ? null : event.errors.join('; ') || event.subtype,
            turns: event.turns,
            costUsd: event.totalCostUsd,
            inputTokens: event.inputTokens,
            outputTokens: event.outputTokens,
          };
        }
      }
      // finish interrupts the turn: a run that finished is done, whatever the interrupt left.
      if (finished.lines) end = { ...end, outcome: 'done', error: null };
    }
  } catch (error) {
    end = { outcome: 'failed', error: error instanceof Error ? error.message : String(error) };
  } finally {
    turn?.close();
  }
  if (review.capped) end = { ...end, outcome: 'capped', error: review.capped };
  finishBatch(apply, batch, [...results.values()]);
  const closed = closeRun(
    o.db,
    run.id,
    { ...end, toolCalls: review.calls, claudeSessionId: sessionId },
    apply.now(),
  );
  o.notify?.();
  return closed ?? run;
}
