// The owner's decisions on the reviewer's proposed changes (docs/improvements.md, "Deciding"): the
// batches with their changes for the Improvements page, one decision per change, "approve the
// rest" of a batch, To do's entry per batch waiting, and the owner's last rejections for the
// reviewer's later runs. Approval writes no file: the approved text waits for the applying phase.
//
// State moves, the owner's only: proposed -> approved (the drafted text, or the owner's edit of it
// word for word) or rejected (a one-line reason and/or a quick choice), and back to proposed
// ("later" on a decided change) while nothing is applied. A suggestion the reviewer rejected,
// parked or merged, one not judged yet and an applied change take no decision here.
import { and, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import {
  type ImproveBatch,
  type ImproveChange,
  type ImproveDecision,
  type ImproveFlag,
  SUGGESTION_QUICK_REJECTS,
  SUGGESTION_VERDICTS,
  type SuggestionQuickReject,
  type SuggestionVerdict,
  type TodoImprovements,
} from '../shared/types.ts';
import { atomic, type Db } from './db.ts';
import * as t from './schema.ts';
import {
  batchOf,
  DRAFT_TEXT_MAX,
  type EvidenceMemo,
  evidenceOf,
  getRun,
  listRuns,
  type RunRow,
  runView,
} from './suggestion-review.ts';
import {
  getSuggestion,
  improvementsOn,
  parseDraft,
  type SuggestionRow,
  suggestionView,
  targetText,
} from './suggestions.ts';

/** Runs whose batches the page shows, newest first. */
export const BATCHES_SHOWN = 10;
/** The owner's rejections each later run is given, newest first (the design's 20). */
export const REJECTIONS_GIVEN = 20;
/** A rejection's one-line reason, at most. */
export const OWNER_REASON_MAX = 200;
/** A change card's excerpt of the transcript line behind it. */
export const EXCERPT_CHARS = 300;

/** Who decides: only the owner, from a browser page. */
export const DECIDED_BY = 'owner';

/** The verdicts that draft a change; the group's first suggestion carries it. */
const CHANGE_VERDICTS: string[] = ['accept', 'merge', 'rewrite'];

/** Words whose loss makes a replacing change weaker than the lines it replaces. */
const GUARDS = [
  /\bnever\b/i,
  /\bmust\b/i,
  /\balways\b/i,
  /\bonly\b/i,
  /\blimits?\b/i,
  /\bconfirm/i,
  /\bask first\b/i,
  /\bread[- ]only\b/i,
];

type Locate = (sessionId: string, cwd: string | null) => string | null;

/** A suggestion carrying a drafted change: the first of an accept, merge or rewrite. */
export const isChange = (r: SuggestionRow): boolean =>
  r.verdict !== null && CHANGE_VERDICTS.includes(r.verdict) && r.mergedInto === null;

/** The text an approval as drafted stores: the draft's new lines, else the suggestion's words. */
export const draftedText = (r: SuggestionRow): string => parseDraft(r.draft)?.text ?? r.text;

/** A change that replaces lines holding a guard word (never, must, ...) its new text lacks. */
export function weakens(replaces: string | null | undefined, text: string): boolean {
  if (!replaces) return false;
  return GUARDS.some((g) => g.test(replaces) && !g.test(text));
}

function flagsOf(lead: SuggestionRow, merged: SuggestionRow[]): ImproveFlag[] {
  const draft = parseDraft(lead.draft);
  const replaces = draft ? draft.replaces : lead.replaces;
  const all = [lead, ...merged];
  const flags: ImproveFlag[] = [];
  if (replaces) flags.push('replaces');
  if (weakens(replaces, lead.approvedText ?? draftedText(lead))) flags.push('weakens');
  if (all.some((r) => !!r.suspicious)) flags.push('suspicious');
  if (all.some((r) => r.source === 'vitrine')) flags.push('vitrine');
  return flags;
}

/** Fields a change card gains from outside the store's rows (where Apply writes, its apply). */
export type ChangeExtra = (lead: SuggestionRow) => Partial<ImproveChange>;

function changeOf(
  lead: SuggestionRow,
  merged: SuggestionRow[],
  locate?: Locate,
  memo?: EvidenceMemo,
  extra?: ChangeExtra,
): ImproveChange {
  const sessions = [
    ...new Set([lead, ...merged].flatMap((r) => (r.sessionId ? [r.sessionId] : []))),
  ];
  return {
    suggestion: suggestionView(lead),
    merged: merged.map(suggestionView),
    flags: flagsOf(lead, merged),
    sessions,
    ...(lead.state === 'proposed'
      ? {
          excerpt: (memo
            ? memo.of(lead, EXCERPT_CHARS, locate)
            : evidenceOf(lead, EXCERPT_CHARS, locate)
          ).excerpt,
        }
      : {}),
    ...(extra ? extra(lead) : {}),
  };
}

const waitingFirst = (r: SuggestionRow): number => (r.state === 'proposed' ? 0 : 1);

/** A run's batch for the page, or null when it judged nothing (yet). */
export function batchView(
  db: Db,
  run: RunRow,
  locate?: Locate,
  memo?: EvidenceMemo,
  extra?: ChangeExtra,
): ImproveBatch | null {
  const rows = batchOf(db, run.id);
  if (!rows.some((r) => r.verdict !== null)) return null;
  const leads = rows.filter(isChange);
  // A stable sort: proposed first, then decided, each oldest first as batchOf gives them.
  const changes = [...leads]
    .sort((a, b) => waitingFirst(a) - waitingFirst(b))
    .map((lead) =>
      changeOf(
        lead,
        rows.filter((m) => m.mergedInto === lead.id),
        locate,
        memo,
        extra,
      ),
    );
  const waiting = leads.filter((r) => r.state === 'proposed');
  const byTarget = new Map<string, number>();
  for (const r of waiting) byTarget.set(r.target, (byTarget.get(r.target) ?? 0) + 1);
  const verdicts: Partial<Record<SuggestionVerdict, number>> = {};
  for (const r of rows) {
    const v = SUGGESTION_VERDICTS.find((x) => x === r.verdict);
    if (v) verdicts[v] = (verdicts[v] ?? 0) + 1;
  }
  return {
    run: runView(run),
    changes,
    waiting: waiting.length,
    byTarget: [...byTarget]
      .map(([target, count]) => ({ target, count }))
      .sort((a, b) => b.count - a.count),
    verdicts,
    others: rows
      .filter((r) => r.verdict === 'reject' || r.verdict === 'park' || r.verdict === 'keep')
      .map(suggestionView),
  };
}

/**
 * The last runs' batches: those with changes waiting first, then newest first. With a memo, a
 * waiting change's excerpt is read again only when its transcript changed.
 */
export function listBatches(
  db: Db,
  locate?: Locate,
  memo?: EvidenceMemo,
  extra?: ChangeExtra,
): ImproveBatch[] {
  const batches = listRuns(db, BATCHES_SHOWN).flatMap((run) => {
    const b = batchView(db, run, locate, memo, extra);
    return b ? [b] : [];
  });
  return [...batches].sort((a, b) => (b.waiting > 0 ? 1 : 0) - (a.waiting > 0 ? 1 : 0));
}

// ------------------------------------------------------------------ decisions

/** A request body read as a decision, or why it does not read. */
export function readDecision(body: unknown): ImproveDecision | { error: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return {
      error: 'A decision is a JSON object: { "decision": "approve" | "reject" | "later" }.',
    };
  }
  const b = body as Record<string, unknown>;
  const decision = b.decision;
  if (decision !== 'approve' && decision !== 'reject' && decision !== 'later') {
    return { error: 'decision is approve, reject or later.' };
  }
  const out: ImproveDecision = { decision };
  if (b.text !== undefined && b.text !== null) {
    if (typeof b.text !== 'string') return { error: 'text is a string.' };
    if (b.text.trim() === '') return { error: 'The edited text is empty.' };
    if (b.text.length > DRAFT_TEXT_MAX) {
      return { error: `The edited text is longer than ${DRAFT_TEXT_MAX} characters.` };
    }
    if (decision !== 'approve') return { error: 'Only an approval takes text.' };
    out.text = b.text;
  }
  if (b.reason !== undefined && b.reason !== null) {
    if (typeof b.reason !== 'string') return { error: 'reason is a string.' };
    const reason = b.reason.replace(/\s+/g, ' ').trim();
    if (reason.length > OWNER_REASON_MAX) {
      return { error: `The reason is longer than ${OWNER_REASON_MAX} characters.` };
    }
    if (reason && decision !== 'reject') return { error: 'Only a rejection takes a reason.' };
    if (reason) out.reason = reason;
  }
  if (b.quick !== undefined && b.quick !== null) {
    const quick = SUGGESTION_QUICK_REJECTS.find((q) => q === b.quick);
    if (!quick) return { error: `quick is one of ${SUGGESTION_QUICK_REJECTS.join(', ')}.` };
    if (decision !== 'reject') return { error: 'Only a rejection takes a quick choice.' };
    out.quick = quick;
  }
  if (decision === 'reject' && !out.reason && !out.quick) {
    return { error: 'A rejection takes a one-line reason or a quick choice.' };
  }
  return out;
}

export type DecideResult = { row: SuggestionRow } | { error: string; status: 404 | 409 };

type SuggestionSet = Partial<typeof t.suggestions.$inferInsert>;

function write(db: Db, id: string, set: SuggestionSet): SuggestionRow {
  db.update(t.suggestions).set(set).where(eq(t.suggestions.id, id)).run();
  const row = getSuggestion(db, id);
  if (!row) throw new Error(`suggestion ${id} vanished`);
  return row;
}

const UNDECIDED: SuggestionSet = {
  decidedAt: null,
  decidedBy: null,
  approvedText: null,
  rejectedReason: null,
  rejectedQuick: null,
};

/**
 * The owner decides one change, in one transaction: approve (as drafted, or `text` stored word for
 * word) or reject a proposed one; "later" leaves a proposed one as it is and puts a decided one
 * back to proposed while nothing is applied. Any other move is refused (409).
 */
export function decideChange(
  db: Db,
  id: string,
  d: ImproveDecision,
  now: number,
  by = DECIDED_BY,
): DecideResult {
  return atomic(db, (): DecideResult => {
    const row = getSuggestion(db, id);
    if (!row) return { error: `No suggestion ${id}.`, status: 404 };
    if (!isChange(row)) {
      return {
        error: `${id} is ${row.state} and carries no drafted change: only the reviewer's proposed changes take the owner's decision.`,
        status: 409,
      };
    }
    const moved = { stateAt: now, stateBy: by, updatedAt: now };
    if (d.decision === 'later') {
      if (row.state === 'proposed') return { row };
      if (row.state !== 'approved' && row.state !== 'rejected') {
        return {
          error: `${id} is ${row.state}: a decision is undone only while nothing is applied.`,
          status: 409,
        };
      }
      return { row: write(db, id, { state: 'proposed', ...moved, ...UNDECIDED }) };
    }
    if (row.state !== 'proposed') {
      return {
        error: `${id} is ${row.state}: only a proposed change is approved or rejected (undo the decision first).`,
        status: 409,
      };
    }
    if (d.decision === 'approve') {
      return {
        row: write(db, id, {
          state: 'approved',
          ...moved,
          ...UNDECIDED,
          decidedAt: now,
          decidedBy: by,
          approvedText: d.text ?? draftedText(row),
        }),
      };
    }
    return {
      row: write(db, id, {
        state: 'rejected',
        ...moved,
        ...UNDECIDED,
        decidedAt: now,
        decidedBy: by,
        rejectedReason: d.reason ?? null,
        rejectedQuick: d.quick ?? null,
      }),
    };
  });
}

export type RestResult = { approved: number } | { error: string; status: 404 | 409 };

/** Every change of a batch still proposed approved as drafted; refused while its run goes. */
export function approveRest(db: Db, runId: string, now: number, by = DECIDED_BY): RestResult {
  return atomic(db, (): RestResult => {
    const run = getRun(db, runId);
    if (!run) return { error: `No reviewer run ${runId}.`, status: 404 };
    if (run.outcome === 'running') {
      return {
        error: 'This batch is still under review; approve the rest once its run has ended.',
        status: 409,
      };
    }
    const rest = batchOf(db, runId).filter((r) => isChange(r) && r.state === 'proposed');
    for (const r of rest) {
      write(db, r.id, {
        state: 'approved',
        stateAt: now,
        stateBy: by,
        updatedAt: now,
        ...UNDECIDED,
        decidedAt: now,
        decidedBy: by,
        approvedText: draftedText(r),
      });
    }
    return { approved: rest.length };
  });
}

// ------------------------------------------------------------------ what others read

/** One of the owner's rejections, as a later run gets it. */
export interface OwnerRejection {
  id: string;
  topic: string | null;
  /** The target in words (Skill: review). */
  target: string;
  reason: string | null;
  quick: SuggestionQuickReject | null;
  at: number;
}

/** The owner's last rejections of proposed changes, newest first, with their topic keys. */
export function ownerRejections(db: Db, limit = REJECTIONS_GIVEN): OwnerRejection[] {
  return db
    .select()
    .from(t.suggestions)
    .where(
      and(
        eq(t.suggestions.state, 'rejected'),
        isNotNull(t.suggestions.decidedAt),
        inArray(t.suggestions.verdict, CHANGE_VERDICTS),
      ),
    )
    .orderBy(desc(t.suggestions.decidedAt), desc(t.suggestions.id))
    .limit(limit)
    .all()
    .map((r) => ({
      id: r.id,
      topic: r.topic,
      target: targetText(r.target, r.scope),
      reason: r.rejectedReason,
      quick: SUGGESTION_QUICK_REJECTS.find((q) => q === r.rejectedQuick) ?? null,
      at: r.decidedAt ?? 0,
    }));
}

/** To do's entries: one per batch with changes waiting, newest first; none while improvements are off. */
export function todoImprovements(db: Db): TodoImprovements[] {
  if (!improvementsOn(db)) return [];
  const rows = db
    .select({ batchId: t.suggestions.batchId, target: t.suggestions.target })
    .from(t.suggestions)
    .where(
      and(
        eq(t.suggestions.state, 'proposed'),
        isNull(t.suggestions.mergedInto),
        isNotNull(t.suggestions.batchId),
        inArray(t.suggestions.verdict, CHANGE_VERDICTS),
      ),
    )
    .all();
  const byRun = new Map<string, { waiting: number; global: number }>();
  for (const r of rows) {
    if (!r.batchId) continue;
    const c = byRun.get(r.batchId) ?? { waiting: 0, global: 0 };
    c.waiting += 1;
    if (r.target === 'global') c.global += 1;
    byRun.set(r.batchId, c);
  }
  return [...byRun]
    .flatMap(([runId, c]): TodoImprovements[] => {
      const run = getRun(db, runId);
      return run ? [{ runId, waiting: c.waiting, global: c.global, at: run.startedAt }] : [];
    })
    .sort((a, b) => b.at - a.at);
}
