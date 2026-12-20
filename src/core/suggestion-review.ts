// The improvements' reviewer in the store (docs/improvements.md, "The reviewer"): the batch a run
// takes, the verdicts it records and the state moves they make, the runs' records and the
// reviewer's own notes. No model and no file is written here: the runner
// (src/server/improve/service.ts) and the reviewer's tools (src/server/improve/tools.ts) call these.
//
// State moves: a batch takes waiting suggestions (new -> in review); a verdict moves one in the
// run's batch, or a parked one, to proposed (accept, merge, rewrite: the group's first, which
// carries the change), merged (the group's others), parked or rejected. A verdict is one
// transaction: all its suggestions move or none. When the run ends, those it did not reach go
// back to new, out of the batch.
import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  type ImproveRunEntry,
  type ImproveRunOutcome,
  SUGGESTION_VERDICTS,
  type SuggestionDraft,
  type SuggestionState,
  type SuggestionVerdict,
} from '../shared/types.ts';
import { atomic, type Db } from './db.ts';
import { locateTranscript } from './indexer.ts';
import * as t from './schema.ts';
import { getSettings } from './settings.ts';
import { getSuggestion, improvementsOn, normalized, type SuggestionRow } from './suggestions.ts';

export type RunRow = typeof t.improveRuns.$inferSelect;
export type NoteRow = typeof t.improveNotes.$inferSelect;

/** Suggestions one run takes at most, oldest first (the design's batch). */
export const BATCH_MAX = 20;
/**
 * One run's caps: turns and tool calls are fixed; the dollars are the setting improveRunUsd, whose
 * default this is.
 */
export const RUN_TURNS = 12;
export const RUN_TOOL_CALLS = 20;
export const RUN_USD = 1.5;
/** The reviewer's default model (setting improveModel) and its effort. */
export const REVIEW_MODEL = 'claude-opus-5-5';
export const REVIEW_EFFORT = 'medium';
/** The reviewer's notes: at most 40 items of 200 characters. */
export const NOTES_MAX = 40;
export const NOTE_CHARS = 200;
export const REASON_MAX = 140;
export const TOPIC_MAX = 60;
export const DRAFT_TARGET_MAX = 300;
export const DRAFT_HEADING_MAX = 200;
export const DRAFT_TEXT_MAX = 3000;
export const DRAFT_REPLACES_MAX = 4000;
/** The rejection rules of the reviewer's rubric. */
export const RULES = ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8'] as const;
/** A note may not hold this much of a batch suggestion's change word for word. */
const NOTE_COPY_CHARS = 40;

const TOPIC = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CHANGES: readonly SuggestionVerdict[] = ['accept', 'merge', 'rewrite'];
const OUTCOMES: readonly ImproveRunOutcome[] = ['running', 'done', 'capped', 'limited', 'failed'];

const hex8 = () => crypto.randomUUID().replace(/-/g, '').slice(0, 8);
export const newRunId = (): string => `ir-${hex8()}`;
const newNoteId = (): string => `in-${hex8()}`;

/** The owner's switch for the reviewer (setting improveReviewer), under the improvements' one. */
export const reviewerOn = (db: Db): boolean =>
  improvementsOn(db) && getSettings(db).improveReviewer === true;

/** The model a run uses: the setting improveModel, Opus 5.5 by default. */
export const reviewModel = (db: Db): string => getSettings(db).improveModel ?? REVIEW_MODEL;

/** One run's dollars at list price: the setting improveRunUsd, $1.50 by default. */
export const runUsd = (db: Db): number => getSettings(db).improveRunUsd ?? RUN_USD;

/** What the route answers while the reviewer is off. */
export const REVIEWER_OFF =
  'The reviewer is off; turn on Review suggestions in Settings, under Improvements.';

// ------------------------------------------------------------------ runs

export function getRun(db: Db, id: string): RunRow | null {
  return db.select().from(t.improveRuns).where(eq(t.improveRuns.id, id)).get() ?? null;
}

/** The run going now, if one is. */
export function runningRun(db: Db): RunRow | null {
  return db.select().from(t.improveRuns).where(eq(t.improveRuns.outcome, 'running')).get() ?? null;
}

/** The newest runs first. */
export function listRuns(db: Db, limit = 20): RunRow[] {
  return db
    .select()
    .from(t.improveRuns)
    .orderBy(desc(t.improveRuns.startedAt), desc(t.improveRuns.id))
    .limit(limit)
    .all();
}

export function runView(r: RunRow): ImproveRunEntry {
  return {
    id: r.id,
    mode: r.mode === 'apply' || r.mode === 'prune' ? r.mode : 'review',
    trigger: r.trigger,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    suggestions: r.suggestions,
    verdicts: r.verdicts,
    model: r.model,
    turns: r.turns,
    toolCalls: r.toolCalls,
    costUsd: r.costUsd,
    outcome: OUTCOMES.find((o) => o === r.outcome) ?? 'failed',
    error: r.error,
  };
}

/** The suggestions a run's batch took (and parked ones it judged), oldest first. */
export function batchOf(db: Db, runId: string): SuggestionRow[] {
  return db
    .select()
    .from(t.suggestions)
    .where(eq(t.suggestions.batchId, runId))
    .orderBy(asc(t.suggestions.createdAt), asc(t.suggestions.id))
    .all();
}

export type OpenResult = { run: RunRow; batch: SuggestionRow[] } | { error: string; status: 409 };

/**
 * Opens a run and takes its batch: up to 20 new suggestions, oldest first, moved to in review.
 * Refused while another run goes or when nothing waits.
 */
export function openReview(
  db: Db,
  o: { trigger: 'owner' | 'schedule'; model?: string },
  now: number,
): OpenResult {
  return atomic(db, () => {
    const busy = runningRun(db);
    if (busy) return { error: `A reviewer run is going (${busy.id}).`, status: 409 as const };
    const waiting = db
      .select({ id: t.suggestions.id })
      .from(t.suggestions)
      .where(eq(t.suggestions.state, 'new'))
      .orderBy(asc(t.suggestions.createdAt), asc(t.suggestions.id))
      .limit(BATCH_MAX)
      .all()
      .map((r) => r.id);
    if (waiting.length === 0) {
      return { error: 'No suggestion is waiting for review.', status: 409 as const };
    }
    const run: RunRow = {
      id: newRunId(),
      mode: 'review',
      trigger: o.trigger,
      startedAt: now,
      endedAt: null,
      suggestions: waiting.length,
      verdicts: 0,
      model: o.model ?? REVIEW_MODEL,
      claudeSessionId: null,
      turns: null,
      toolCalls: 0,
      costUsd: null,
      inputTokens: null,
      outputTokens: null,
      outcome: 'running',
      error: null,
    };
    db.insert(t.improveRuns).values(run).run();
    db.update(t.suggestions)
      .set({
        state: 'in review',
        stateAt: now,
        stateBy: 'reviewer',
        batchId: run.id,
        updatedAt: now,
      })
      .where(inArray(t.suggestions.id, waiting))
      .run();
    return { run, batch: batchOf(db, run.id) };
  });
}

/** What a run learnt by its end. */
export interface RunEnd {
  outcome: Exclude<ImproveRunOutcome, 'running'>;
  error?: string | null;
  claudeSessionId?: string | null;
  turns?: number | null;
  toolCalls?: number;
  costUsd?: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
}

/**
 * Closes a run with how it ended. The suggestions it did not reach go back to new, out of the
 * batch; verdicts it recorded stay (each was whole). A run already closed is left as it is.
 */
export function closeRun(db: Db, runId: string, end: RunEnd, now: number): RunRow | null {
  return atomic(db, () => {
    const run = getRun(db, runId);
    if (run?.outcome !== 'running') return run;
    // A prune batch's rules it did not reach are withdrawn: the next prune asks about them again.
    const left =
      run.mode === 'prune'
        ? { state: 'withdrawn', stateAt: now, stateBy: 'vitrine', updatedAt: now }
        : { state: 'new', stateAt: now, stateBy: 'reviewer', batchId: null, updatedAt: now };
    db.update(t.suggestions)
      .set(left)
      .where(and(eq(t.suggestions.batchId, runId), eq(t.suggestions.state, 'in review')))
      .run();
    const fields = {
      endedAt: now,
      outcome: end.outcome,
      error: end.error ?? null,
      claudeSessionId: end.claudeSessionId ?? run.claudeSessionId,
      turns: end.turns ?? run.turns,
      toolCalls: end.toolCalls ?? run.toolCalls,
      costUsd: end.costUsd ?? run.costUsd,
      inputTokens: end.inputTokens ?? run.inputTokens,
      outputTokens: end.outputTokens ?? run.outputTokens,
    };
    db.update(t.improveRuns).set(fields).where(eq(t.improveRuns.id, runId)).run();
    return { ...run, ...fields };
  });
}

/** Runs a stopped server left open: closed as failed, their batches back to new. */
export function recoverRuns(db: Db, now: number): number {
  const open = db
    .select({ id: t.improveRuns.id })
    .from(t.improveRuns)
    .where(eq(t.improveRuns.outcome, 'running'))
    .all();
  for (const r of open) {
    closeRun(db, r.id, { outcome: 'failed', error: 'the server stopped during the run' }, now);
  }
  return open.length;
}

// -------------------------------------------------------------- verdicts

export interface VerdictInput {
  /** The suggestions it covers: one, or a group judged once; a change's group is led by the first. */
  ids: string[];
  verdict: SuggestionVerdict;
  topic: string;
  reason: string;
  /** For a rejection: R1 to R8. */
  rule?: string | null;
  /** For accept, merge and rewrite: the drafted change. */
  draft?: SuggestionDraft | null;
}

export type VerdictResult = { moved: { id: string; state: SuggestionState }[] } | { error: string };

const isRule = (v: unknown): v is (typeof RULES)[number] =>
  typeof v === 'string' && (RULES as readonly string[]).includes(v);

/** Why a verdict cannot be recorded as given, before the store is read; null when it reads. */
export function verdictProblem(v: VerdictInput): string | null {
  if (v.ids.length === 0) return 'Name at least one suggestion.';
  if (new Set(v.ids).size !== v.ids.length) return 'Name each suggestion once.';
  if (v.ids.length > BATCH_MAX * 2) return `At most ${BATCH_MAX * 2} suggestions in one verdict.`;
  if (!SUGGESTION_VERDICTS.includes(v.verdict)) {
    return `The verdict is one of ${SUGGESTION_VERDICTS.join(', ')}.`;
  }
  if (!TOPIC.test(v.topic) || v.topic.length > TOPIC_MAX) {
    return `The topic is a kebab-case key of at most ${TOPIC_MAX} characters (test-output-links).`;
  }
  const reason = v.reason.trim();
  if (!reason) return 'Give the reason.';
  if (reason.length > REASON_MAX) return `The reason is at most ${REASON_MAX} characters.`;
  if (v.verdict === 'keep' && v.ids.length !== 1) return 'Keep names one rule of the prune batch.';
  if (v.verdict === 'reject' && !isRule(v.rule)) return 'A rejection names its rule, R1 to R8.';
  if (v.verdict !== 'reject' && v.rule) return 'Only a rejection names a rule.';
  const changes = CHANGES.includes(v.verdict);
  if (changes && !v.draft) return `A ${v.verdict} verdict carries the drafted change.`;
  if (!changes && v.draft) return 'Only accept, merge and rewrite carry a change.';
  const d = v.draft;
  if (d) {
    if (!d.target.trim() || d.target.length > DRAFT_TARGET_MAX) return 'Name the change’s target.';
    // No new text removes the lines it replaces (a prune's "remove").
    if (!d.text.trim() && !(d.replaces ?? '').trim()) return 'The change needs its new text.';
    if (d.text.length > DRAFT_TEXT_MAX)
      return `The new text is at most ${DRAFT_TEXT_MAX} characters.`;
    if ((d.replaces ?? '').length > DRAFT_REPLACES_MAX) {
      return `The replaced lines are at most ${DRAFT_REPLACES_MAX} characters.`;
    }
    if ((d.heading ?? '').length > DRAFT_HEADING_MAX) {
      return `The heading is at most ${DRAFT_HEADING_MAX} characters.`;
    }
    if (!Number.isInteger(d.tokens) || d.tokens < 0 || d.tokens > 10_000) {
      return 'Estimate the change’s tokens per session (a whole number).';
    }
  }
  return null;
}

/** The state a verdict leaves its i-th suggestion in. */
const stateFor = (verdict: SuggestionVerdict, i: number): SuggestionState =>
  verdict === 'reject' || verdict === 'keep'
    ? 'rejected'
    : verdict === 'park'
      ? 'parked'
      : i === 0
        ? 'proposed'
        : 'merged';

/**
 * Records one verdict for one suggestion or a group, in one transaction: each must be in this
 * run's batch and still in review, or parked (a parked one may join a group). Refused whole
 * otherwise, and once the run has ended.
 */
export function recordVerdict(db: Db, runId: string, v: VerdictInput, now: number): VerdictResult {
  const problem = verdictProblem(v);
  if (problem) return { error: problem };
  return atomic(db, () => {
    const run = getRun(db, runId);
    if (run?.outcome !== 'running') return { error: 'This run has ended.' };
    const prune = run.mode === 'prune';
    if (v.verdict === 'keep' && !prune) return { error: 'Keep is for a prune batch’s rules only.' };
    if (v.verdict === 'park' && prune) {
      return { error: 'A prune batch keeps, changes or removes a rule; it parks none.' };
    }
    if (prune && v.ids.some((id) => getSuggestion(db, id)?.batchId !== runId)) {
      return { error: 'A prune batch judges only its own rules.' };
    }
    for (const id of v.ids) {
      const row = getSuggestion(db, id);
      if (!row) return { error: `No suggestion ${id}.` };
      const ours = row.state === 'in review' && row.batchId === runId;
      if (!ours && row.state !== 'parked') {
        return {
          error: `${id} is ${row.state}: only a suggestion of this batch still in review, or a parked one, takes a verdict.`,
        };
      }
    }
    const lead = v.ids[0] ?? null;
    const changes = CHANGES.includes(v.verdict);
    const moved = v.ids.map((id, i) => {
      const state = stateFor(v.verdict, i);
      db.update(t.suggestions)
        .set({
          state,
          stateAt: now,
          stateBy: 'reviewer',
          updatedAt: now,
          batchId: runId,
          verdict: v.verdict,
          verdictReason: v.reason.trim(),
          verdictRule: v.verdict === 'reject' ? (v.rule ?? null) : null,
          topic: v.topic,
          draft: i === 0 && v.draft ? JSON.stringify(v.draft) : null,
          mergedInto: changes && i > 0 ? lead : null,
        })
        .where(eq(t.suggestions.id, id))
        .run();
      return { id, state };
    });
    db.update(t.improveRuns)
      .set({ verdicts: run.verdicts + 1 })
      .where(eq(t.improveRuns.id, runId))
      .run();
    return { moved };
  });
}

// ------------------------------------------------------------------ notes

export function listNotes(db: Db): NoteRow[] {
  return db
    .select()
    .from(t.improveNotes)
    .orderBy(asc(t.improveNotes.createdAt), asc(t.improveNotes.id))
    .all();
}

export type NotesResult = { notes: NoteRow[] } | { error: string };

/** Thrown inside the notes' transaction so that its removal is rolled back too. */
class NotesFull extends Error {}

/**
 * Removes notes by id and adds new ones, in one transaction; refused whole past 40 items, a note
 * over 200 characters, or one that copies a batch suggestion's change.
 */
export function updateNotes(
  db: Db,
  runId: string,
  change: { add: string[]; remove: string[] },
  now: number,
): NotesResult {
  const add = change.add.map((n) => n.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const long = add.find((n) => n.length > NOTE_CHARS);
  if (long) return { error: `A note is at most ${NOTE_CHARS} characters.` };
  try {
    return notesChange(db, runId, add, change.remove, now);
  } catch (error) {
    if (error instanceof NotesFull) return { error: error.message };
    throw error;
  }
}

function notesChange(
  db: Db,
  runId: string,
  add: string[],
  remove: string[],
  now: number,
): NotesResult {
  return atomic(db, () => {
    const copied = batchOf(db, runId)
      .map((r) => normalized(r.text))
      .filter((text) => text.length >= NOTE_COPY_CHARS);
    for (const note of add) {
      const n = normalized(note);
      for (const text of copied) {
        for (let i = 0; i + NOTE_COPY_CHARS <= text.length; i += 10) {
          if (n.includes(text.slice(i, i + NOTE_COPY_CHARS))) {
            return { error: 'Notes keep patterns, not suggestion text: write it in your words.' };
          }
        }
      }
    }
    if (remove.length > 0) {
      db.delete(t.improveNotes).where(inArray(t.improveNotes.id, remove)).run();
    }
    const kept = listNotes(db).length;
    if (kept + add.length > NOTES_MAX) {
      // Nothing changes: the removal above is undone with the rest.
      throw new NotesFull(`At most ${NOTES_MAX} notes; ${kept} are kept. Remove some first.`);
    }
    for (const text of add) {
      db.insert(t.improveNotes).values({ id: newNoteId(), text, runId, createdAt: now }).run();
    }
    return { notes: listNotes(db) };
  });
}

// --------------------------------------------------------------- evidence

/** How far back in a transcript the evidence is looked for. */
const EVIDENCE_TAIL_BYTES = 8 * 1024 * 1024;

export interface Evidence {
  /** What the transcript position names: the owner's prompt, or the failed tool result. */
  kind: 'owner prompt' | 'failure' | 'none';
  /** Its text, clipped; null when the transcript or the line is gone. */
  excerpt: string | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The text of a transcript line's message: a prompt's words or a tool result's output. */
function lineText(rec: Record<string, unknown>): string {
  const message = isRecord(rec.message) ? rec.message : null;
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const b of content) {
    if (!isRecord(b)) continue;
    if (b.type === 'text' && typeof b.text === 'string') parts.push(b.text);
    if (b.type === 'tool_result') {
      if (typeof b.content === 'string') parts.push(b.content);
      else if (Array.isArray(b.content)) {
        for (const c of b.content) {
          if (isRecord(c) && c.type === 'text' && typeof c.text === 'string') parts.push(c.text);
        }
      }
    }
  }
  return parts.join('\n');
}

function tail(path: string, bytes: number): string | null {
  try {
    const fd = openSync(path, 'r');
    try {
      const size = fstatSync(fd).size;
      const start = Math.max(0, size - bytes);
      const buf = Buffer.alloc(size - start);
      readSync(fd, buf, 0, buf.length, start);
      return buf.toString('utf8');
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

/**
 * The transcript line a suggestion points at (the owner's prompt for --from owner, else the failed
 * tool result), clipped to `max` characters. Read only; nothing else of the transcript is given.
 */
export function evidenceOf(
  row: SuggestionRow,
  max: number,
  locate: (sessionId: string, cwd: string | null) => string | null = locateTranscript,
): Evidence {
  const uuid = row.promptUuid ?? row.failureUuid;
  const kind = row.promptUuid ? 'owner prompt' : row.failureUuid ? 'failure' : 'none';
  if (!uuid || !row.sessionId) return { kind, excerpt: null };
  const path = locate(row.sessionId, row.cwd);
  return excerptIn(path ? tail(path, EVIDENCE_TAIL_BYTES) : null, uuid, kind, max);
}

/** The words of the line with this uuid in a transcript's tail, clipped to `max` characters. */
function excerptIn(
  text: string | null,
  uuid: string,
  kind: Evidence['kind'],
  max: number,
): Evidence {
  if (!text) return { kind, excerpt: null };
  const needle = `"uuid":"${uuid}"`;
  for (const line of text.split('\n')) {
    if (!line.includes(needle)) continue;
    try {
      const rec: unknown = JSON.parse(line);
      if (!isRecord(rec) || rec.uuid !== uuid) continue;
      const words = lineText(rec).trim();
      return { kind, excerpt: words.length > max ? `${words.slice(0, max - 1)}…` : words };
    } catch {
      // a torn line: look on
    }
  }
  return { kind, excerpt: null };
}

/** How a transcript is read for its evidence: its size and modification time, and its tail. */
export interface TranscriptReader {
  /** Null when the file is gone. */
  stat(path: string): { size: number; mtimeMs: number } | null;
  tail(path: string, bytes: number): string | null;
}

const FILE_READER: TranscriptReader = {
  stat: (path) => {
    try {
      const s = statSync(path);
      return { size: s.size, mtimeMs: s.mtimeMs };
    } catch {
      return null;
    }
  },
  tail,
};

/** Changes whose evidence is remembered at most; the oldest read is forgotten first. */
const MEMO_MAX = 500;

/**
 * evidenceOf, remembering what was read per change: a transcript whose size and modification time
 * are those it was read at is not read again (each read takes up to 8 MiB). For the batches' list,
 * which the page asks for on every change of the store.
 */
export class EvidenceMemo {
  readonly #reader: TranscriptReader;
  readonly #kept = new Map<string, { size: number; mtimeMs: number; evidence: Evidence }>();

  constructor(reader: TranscriptReader = FILE_READER) {
    this.#reader = reader;
  }

  of(
    row: SuggestionRow,
    max: number,
    locate: (sessionId: string, cwd: string | null) => string | null = locateTranscript,
  ): Evidence {
    const uuid = row.promptUuid ?? row.failureUuid;
    const kind = row.promptUuid ? 'owner prompt' : row.failureUuid ? 'failure' : 'none';
    if (!uuid || !row.sessionId) return { kind, excerpt: null };
    const path = locate(row.sessionId, row.cwd);
    const seen = path ? this.#reader.stat(path) : null;
    if (!path || !seen) return { kind, excerpt: null };
    const key = `${row.id}\n${uuid}\n${max}\n${path}`;
    const kept = this.#kept.get(key);
    if (kept && kept.size === seen.size && kept.mtimeMs === seen.mtimeMs) return kept.evidence;
    const evidence = excerptIn(this.#reader.tail(path, EVIDENCE_TAIL_BYTES), uuid, kind, max);
    this.#kept.delete(key);
    this.#kept.set(key, { ...seen, evidence });
    if (this.#kept.size > MEMO_MAX) {
      const oldest = this.#kept.keys().next().value;
      if (oldest !== undefined) this.#kept.delete(oldest);
    }
    return evidence;
  }
}
