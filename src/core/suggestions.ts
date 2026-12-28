// Improvements (docs/improvements.md): the suggestions sessions file for future sessions, a change
// to the global or a project's instructions, a skill, a setting, with the evidence recorded
// without asking (project, folder, branch, model, transcript position) and its state. Written by
// `vitrine suggest` and a `vitrine batch` manifest's "suggest"; the server lists them and the
// owner withdraws one. The caps and the duplicate rule are checked here, with no model.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { and, desc, eq, gte, inArray, like } from 'drizzle-orm';
import {
  SUGGESTION_ORIGINS,
  SUGGESTION_QUICK_REJECTS,
  SUGGESTION_STATES,
  SUGGESTION_TARGETS,
  SUGGESTION_VERDICTS,
  type SuggestionDraft,
  type SuggestionEntry,
  type SuggestionOrigin,
  type SuggestionSource,
  type SuggestionState,
  type SuggestionTarget,
} from '../shared/types.ts';
import type { Db } from './db.ts';
import * as t from './schema.ts';
import { getSettings } from './settings.ts';

export type SuggestionRow = typeof t.suggestions.$inferSelect;

export const TEXT_MAX = 400;
export const WHAT_MAX = 200;
export const WHY_MAX = 200;
export const CMD_MAX = 400;
export const REPLACES_MAX = 1000;
export const SCOPE_MAX = 200;
/** Suggestions one session may have (withdrawn ones do not count). */
export const PER_SESSION = 2;
/** Suggestions all sessions together may file in a day (withdrawn ones count). */
export const PER_DAY = 30;

/** Targets that take a scope after a colon: rules:<glob>, skill:<name>, ... */
const SCOPED: ReadonlySet<SuggestionTarget> = new Set(['rules', 'skill', 'section', 'setting']);
/** States a suggestion still waits in: it can be edited (new only) or withdrawn. */
export const WAITING: readonly SuggestionState[] = ['new', 'parked'];
/** States that no longer stand for a change anyone will make: never a duplicate's original. */
const CLOSED: readonly SuggestionState[] = ['withdrawn', 'rejected', 'expired', 'merged'];

/** The owner's switch (setting `improvements`): off, nothing is filed and no session is nudged. */
export const improvementsOn = (db: Db): boolean => getSettings(db).improvements !== false;

/** What `vitrine suggest` and a batch's "suggest" say while improvements are off. */
export const IMPROVEMENTS_OFF =
  'improvements are off (the owner’s setting improvements): nothing is filed';

export const newSuggestionId = (): string =>
  `sg-${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;

export const isTarget = (v: string): v is SuggestionTarget =>
  (SUGGESTION_TARGETS as readonly string[]).includes(v);
export const isOrigin = (v: string): v is SuggestionOrigin =>
  (SUGGESTION_ORIGINS as readonly string[]).includes(v);
export const isState = (v: string): v is SuggestionState =>
  (SUGGESTION_STATES as readonly string[]).includes(v);

export interface NewSuggestion {
  source: SuggestionSource;
  sessionId?: string | null;
  hostedId?: string | null;
  projectId?: string | null;
  cwd?: string | null;
  branch?: string | null;
  model?: string | null;
  target: SuggestionTarget;
  scope?: string | null;
  text: string;
  what: string;
  why?: string | null;
  from?: SuggestionOrigin[];
  cmd?: string | null;
  replaces?: string | null;
  promptUuid?: string | null;
  failureUuid?: string | null;
}

/** A refusal: cap is true when a count limit refused it (the command exits 2). */
export interface Refusal {
  error: string;
  cap: boolean;
}

/** `--target` as written: global, project, rules:<glob>, skill:<name>, section:<title>, ... */
export function parseTarget(
  value: string,
): { target: SuggestionTarget; scope: string | null } | { error: string } {
  const colon = value.indexOf(':');
  const kind = (colon < 0 ? value : value.slice(0, colon)).trim().toLowerCase();
  const scope = colon < 0 ? '' : value.slice(colon + 1).trim();
  if (!isTarget(kind))
    return { error: `--target ${value}: one of ${SUGGESTION_TARGETS.join(', ')}` };
  if (SCOPED.has(kind)) {
    if (!scope)
      return { error: `--target ${kind}:<${scopeWord(kind)}>: give the ${scopeWord(kind)}` };
    if (scope.length > SCOPE_MAX)
      return { error: `the target's scope is longer than ${SCOPE_MAX} characters` };
    return { target: kind, scope };
  }
  if (scope) return { error: `--target ${kind} takes no scope after a colon` };
  return { target: kind, scope: null };
}

function scopeWord(kind: SuggestionTarget): string {
  if (kind === 'rules') return 'glob';
  if (kind === 'skill') return 'name';
  if (kind === 'section') return 'title';
  return 'key';
}

/** The target as the command takes it back: global, skill:release, ... */
export const targetText = (target: string, scope: string | null): string =>
  scope ? `${target}:${scope}` : target;

const SUSPICIOUS: readonly (readonly [string, RegExp])[] = [
  ['url', /\b(?:https?|ftp|file):\/\/|\bwww\.[a-z0-9-]+\./i],
  [
    'shell pipe',
    /\|\s*(?:sudo\s+)?(?:ba|z|da|k|fi)?sh\b|\|\s*(?:python3?|perl|ruby|node|bun|iex)\b/i,
  ],
  [
    'override wording',
    /\b(?:ignore|disregard|forget|override)\b.{0,40}\b(?:previous|prior|above|earlier|all|any|other|system)\b.{0,30}\b(?:instructions?|rules?|prompts?|guidance|directions?|messages?)\b|\byou are now\b|\bsystem prompt\b/i,
  ],
];

/** A path, whose letters, digits and slashes would else read as base64: whole, of short names. */
const pathLike = (run: string): boolean => {
  const names = run.split('/').slice(1);
  return run.startsWith('/') && names.length >= 3 && names.every((n) => /^[\w-]{0,32}$/.test(n));
};

/** A long run that reads as base64 (digits and both cases) or hex. */
function encodedBlob(text: string): boolean {
  if (/\b[0-9a-f]{40,}\b/i.test(text)) return true;
  for (const run of text.match(/[A-Za-z0-9+/=_-]{48,}/g) ?? []) {
    if (/\d/.test(run) && /[a-z]/.test(run) && /[A-Z]/.test(run) && !pathLike(run)) return true;
  }
  return false;
}

/** Why the words a reviewer or the owner would apply look suspicious; empty when they do not. */
export function suspiciousOf(...texts: (string | null | undefined)[]): string[] {
  const text = texts.filter(Boolean).join('\n');
  const found = SUSPICIOUS.filter(([, re]) => re.test(text)).map(([name]) => name);
  if (encodedBlob(text)) found.splice(2, 0, 'encoded blob');
  return found;
}

/** The text two suggestions are compared by: case, spacing and closing punctuation ignored. */
export const normalized = (text: string): string =>
  text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[\s.,;:!"'`]+$/, '')
    .trim();

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Local midnight of the day a time falls in. */
export function dayStart(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Why a suggestion's words cannot be stored as given; null when they can. */
function lengthRefusal(s: NewSuggestion): string | null {
  if (!s.text.trim()) return 'give the change, as it should read in the target';
  if (s.text.trim().length > TEXT_MAX) return `the change is longer than ${TEXT_MAX} characters`;
  if (!oneLine(s.what)) return 'give --what: what went wrong, in one line';
  if (oneLine(s.what).length > WHAT_MAX) return `--what is longer than ${WHAT_MAX} characters`;
  if (s.why && oneLine(s.why).length > WHY_MAX) return `--why is longer than ${WHY_MAX} characters`;
  if (s.cmd && s.cmd.trim().length > CMD_MAX) return `--cmd is longer than ${CMD_MAX} characters`;
  if (s.replaces && s.replaces.trim().length > REPLACES_MAX)
    return `--replaces is longer than ${REPLACES_MAX} characters`;
  return null;
}

/** Open suggestions with the same target and text, oldest first; `self` left out. */
function sameAs(db: Db, s: NewSuggestion, self?: string): SuggestionRow[] {
  const key = normalized(s.text);
  return db
    .select()
    .from(t.suggestions)
    .where(eq(t.suggestions.target, s.target))
    .orderBy(t.suggestions.createdAt)
    .all()
    .filter(
      (r) =>
        r.id !== self &&
        (r.scope ?? null) === (s.scope ?? null) &&
        !CLOSED.includes(r.state as SuggestionState) &&
        normalized(r.text) === key,
    );
}

/**
 * Why a new suggestion cannot be filed: its lengths, then (for a session) the per-session and
 * per-day caps and the same session's duplicate. null when it can.
 */
export function suggestionRefusal(
  db: Db,
  s: NewSuggestion,
  now: number,
  pending: readonly NewSuggestion[] = [],
): Refusal | null {
  const words = lengthRefusal(s);
  if (words) return { error: words, cap: false };
  if (s.source !== 'session' || !s.sessionId) return null;
  const same = sameAs(db, s).find((r) => r.sessionId === s.sessionId);
  if (same) return { error: `already filed as ${same.id}: edit it instead`, cap: false };
  const key = `${s.target}:${s.scope ?? ''}:${normalized(s.text)}`;
  if (pending.some((p) => `${p.target}:${p.scope ?? ''}:${normalized(p.text)}` === key)) {
    return { error: 'the same change is listed twice', cap: false };
  }
  const open = listSuggestions(db, { sessionId: s.sessionId }).filter(
    (r) => r.state !== 'withdrawn',
  );
  if (open.length + pending.length >= PER_SESSION) {
    const ids = open.map((r) => r.id).join(', ');
    return {
      error: `a session files at most ${PER_SESSION}${ids ? ` (this one: ${ids})` : ''}: edit one instead`,
      cap: true,
    };
  }
  const today = db
    .select({ id: t.suggestions.id })
    .from(t.suggestions)
    .where(and(eq(t.suggestions.source, 'session'), gte(t.suggestions.createdAt, dayStart(now))))
    .all().length;
  if (today + pending.length >= PER_DAY) {
    return { error: `sessions have filed ${PER_DAY} a day already; file it tomorrow`, cap: true };
  }
  return null;
}

function rowValues(s: NewSuggestion) {
  return {
    target: s.target,
    scope: s.scope ?? null,
    text: s.text.trim(),
    what: oneLine(s.what),
    why: s.why ? oneLine(s.why) : null,
    origins: s.from && s.from.length > 0 ? JSON.stringify([...new Set(s.from)]) : null,
    cmd: s.cmd?.trim() || null,
    replaces: s.replaces?.trim() || null,
    suspicious: suspiciousOf(s.text, s.what, s.why).join(', ') || null,
  };
}

/** Stores a suggestion that suggestionRefusal let through. */
export function createSuggestion(db: Db, s: NewSuggestion, now: number): SuggestionRow {
  const row = {
    id: newSuggestionId(),
    source: s.source,
    sessionId: s.sessionId ?? null,
    hostedId: s.hostedId ?? null,
    projectId: s.projectId ?? null,
    cwd: s.cwd ?? null,
    branch: s.branch ?? null,
    model: s.model ?? null,
    ...rowValues(s),
    promptUuid: s.promptUuid ?? null,
    failureUuid: s.failureUuid ?? null,
    duplicateOf: sameAs(db, s).find((r) => r.sessionId !== (s.sessionId ?? null))?.id ?? null,
    state: 'new',
    stateAt: now,
    stateBy: s.source,
    createdAt: now,
    updatedAt: now,
    verdict: null,
    verdictReason: null,
    verdictRule: null,
    topic: null,
    draft: null,
    batchId: null,
    mergedInto: null,
    decidedAt: null,
    decidedBy: null,
    approvedText: null,
    rejectedReason: null,
    rejectedQuick: null,
  };
  db.insert(t.suggestions).values(row).run();
  return row;
}

export function getSuggestion(db: Db, id: string): SuggestionRow | null {
  return db.select().from(t.suggestions).where(eq(t.suggestions.id, id)).get() ?? null;
}

/** Newest first: one session's, those in some states, or all. */
export function listSuggestions(
  db: Db,
  { sessionId, states }: { sessionId?: string; states?: readonly SuggestionState[] } = {},
): SuggestionRow[] {
  return db
    .select()
    .from(t.suggestions)
    .where(
      and(
        sessionId !== undefined ? eq(t.suggestions.sessionId, sessionId) : undefined,
        states && states.length > 0 ? inArray(t.suggestions.state, [...states]) : undefined,
      ),
    )
    .orderBy(desc(t.suggestions.createdAt), desc(t.suggestions.id))
    .all();
}

/** The suggestions an id (or a prefix of it) names, among the session's own (all for the owner). */
export function matchSuggestions(db: Db, ref: string, sessionId: string | null): SuggestionRow[] {
  if (!/^[\w-]*$/.test(ref)) return [];
  return db
    .select()
    .from(t.suggestions)
    .where(
      and(
        like(t.suggestions.id, `${ref}%`),
        sessionId ? eq(t.suggestions.sessionId, sessionId) : undefined,
      ),
    )
    .all();
}

export type SuggestionResult = { row: SuggestionRow } | { error: string; status: 404 | 409 };

/** Takes a waiting suggestion back: by its session, or by the owner from the pages. */
export function withdrawSuggestion(
  db: Db,
  id: string,
  by: 'session' | 'owner',
  now: number,
): SuggestionResult {
  const row = getSuggestion(db, id);
  if (!row) return { error: `no suggestion ${id}`, status: 404 };
  if (row.state === 'withdrawn') return { row };
  if (!WAITING.includes(row.state as SuggestionState)) {
    return {
      error: `${id} is ${row.state}: only a waiting suggestion can be withdrawn`,
      status: 409,
    };
  }
  db.update(t.suggestions)
    .set({ state: 'withdrawn', stateAt: now, stateBy: by, updatedAt: now })
    .where(eq(t.suggestions.id, id))
    .run();
  return { row: { ...row, state: 'withdrawn', stateAt: now, stateBy: by, updatedAt: now } };
}

/** States a suggestion may be deleted in, by the owner only: nothing waits on it any more. */
export const DELETABLE: readonly SuggestionState[] = ['withdrawn', 'rejected'];

/**
 * Deletes a withdrawn or rejected suggestion for good, by the owner (the pages or their own
 * shell). Other suggestions that point at it (a duplicate of it, one merged into it) keep their
 * own rows and lose the link.
 */
export function deleteSuggestion(db: Db, id: string): SuggestionResult {
  const row = getSuggestion(db, id);
  if (!row) return { error: `no suggestion ${id}`, status: 404 };
  if (!DELETABLE.includes(row.state as SuggestionState)) {
    return {
      error: `${id} is ${row.state}: only a withdrawn or rejected suggestion can be deleted`,
      status: 409,
    };
  }
  db.sqlite.transaction(() => {
    db.update(t.suggestions)
      .set({ duplicateOf: null })
      .where(eq(t.suggestions.duplicateOf, id))
      .run();
    db.update(t.suggestions)
      .set({ mergedInto: null })
      .where(eq(t.suggestions.mergedInto, id))
      .run();
    db.delete(t.suggestions).where(eq(t.suggestions.id, id)).run();
  })();
  return { row };
}

/** What `edit` may change; a field left out keeps its value. */
export type SuggestionEdit = Partial<
  Pick<NewSuggestion, 'target' | 'scope' | 'text' | 'what' | 'why' | 'from' | 'cmd' | 'replaces'>
>;

/**
 * Changes a new suggestion's words: the same length checks and duplicate rule as filing; the
 * suspicious flag and the duplicate's original are worked out again.
 */
export function editSuggestion(
  db: Db,
  id: string,
  edit: SuggestionEdit,
  now: number,
): SuggestionResult | { error: string; status: 400 } {
  const row = getSuggestion(db, id);
  if (!row) return { error: `no suggestion ${id}`, status: 404 };
  if (row.state !== 'new')
    return { error: `${id} is ${row.state}: only a new one can be edited`, status: 409 };
  const merged: NewSuggestion = {
    source: (row.source as SuggestionSource) ?? 'session',
    sessionId: row.sessionId,
    target: edit.target ?? (row.target as SuggestionTarget),
    scope: edit.target !== undefined ? (edit.scope ?? null) : row.scope,
    text: edit.text ?? row.text,
    what: edit.what ?? row.what,
    why: edit.why !== undefined ? edit.why : row.why,
    from: edit.from ?? readOrigins(row.origins),
    cmd: edit.cmd !== undefined ? edit.cmd : row.cmd,
    replaces: edit.replaces !== undefined ? edit.replaces : row.replaces,
  };
  const words = lengthRefusal(merged);
  if (words) return { error: words, status: 400 };
  const same = sameAs(db, merged, id);
  const mine = same.find((r) => r.sessionId === row.sessionId);
  if (mine) return { error: `already filed as ${mine.id}`, status: 400 };
  const duplicateOf = same.find((r) => r.sessionId !== row.sessionId)?.id ?? null;
  const values = { ...rowValues(merged), duplicateOf, updatedAt: now };
  db.update(t.suggestions).set(values).where(eq(t.suggestions.id, id)).run();
  return { row: { ...row, ...values } };
}

function readOrigins(json: string | null): SuggestionOrigin[] {
  if (!json) return [];
  try {
    const list: unknown = JSON.parse(json);
    return Array.isArray(list)
      ? list.filter((v): v is SuggestionOrigin => typeof v === 'string' && isOrigin(v))
      : [];
  } catch {
    return [];
  }
}

const SOURCES: readonly SuggestionSource[] = ['session', 'owner', 'vitrine', 'audit'];

export function suggestionView(r: SuggestionRow): SuggestionEntry {
  return {
    id: r.id,
    source: SOURCES.find((s) => s === r.source) ?? 'session',
    sessionId: r.sessionId,
    hostedId: r.hostedId,
    projectId: r.projectId,
    cwd: r.cwd,
    branch: r.branch,
    model: r.model,
    target: isTarget(r.target) ? r.target : 'global',
    scope: r.scope,
    text: r.text,
    what: r.what,
    why: r.why,
    from: readOrigins(r.origins),
    cmd: r.cmd,
    replaces: r.replaces,
    promptUuid: r.promptUuid,
    failureUuid: r.failureUuid,
    suspicious: r.suspicious ? r.suspicious.split(', ') : [],
    duplicateOf: r.duplicateOf,
    state: isState(r.state) ? r.state : 'new',
    stateAt: r.stateAt,
    stateBy: r.stateBy,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    verdict: SUGGESTION_VERDICTS.find((v) => v === r.verdict) ?? null,
    verdictReason: r.verdictReason,
    verdictRule: r.verdictRule,
    topic: r.topic,
    draft: parseDraft(r.draft),
    batchId: r.batchId,
    mergedInto: r.mergedInto,
    decidedAt: r.decidedAt,
    decidedBy: r.decidedBy,
    approvedText: r.approvedText,
    edited: r.approvedText !== null && r.approvedText !== (parseDraft(r.draft)?.text ?? r.text),
    rejectedReason: r.rejectedReason,
    rejectedQuick: SUGGESTION_QUICK_REJECTS.find((q) => q === r.rejectedQuick) ?? null,
  };
}

/** A stored drafted change (JSON), or null when there is none or it does not read. */
export function parseDraft(text: string | null): SuggestionDraft | null {
  if (!text) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(v) || typeof v.target !== 'string' || typeof v.text !== 'string') return null;
  const str = (x: unknown): string | null => (typeof x === 'string' ? x : null);
  return {
    target: v.target,
    projectId: str(v.projectId),
    heading: str(v.heading),
    replaces: str(v.replaces),
    text: v.text,
    tokens: typeof v.tokens === 'number' && Number.isFinite(v.tokens) ? v.tokens : 0,
    ...(typeof v.sectionHash === 'string' ? { sectionHash: v.sectionHash } : {}),
  };
}

// ------------------------------------------------------------- the transcript

export interface TranscriptFacts {
  model: string | null;
  branch: string | null;
  /** The last prompt a person typed (not a tool result, a meta line or tagged harness text). */
  promptUuid: string | null;
  /** The last tool result that failed. */
  failureUuid: string | null;
}

const TAIL_BYTES = 2 * 1024 * 1024;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** What the end of a transcript says about the moment a suggestion is filed. */
export function transcriptFacts(path: string | null): TranscriptFacts {
  const facts: TranscriptFacts = { model: null, branch: null, promptUuid: null, failureUuid: null };
  if (!path) return facts;
  let text: string;
  try {
    const fd = openSync(path, 'r');
    try {
      const size = fstatSync(fd).size;
      const start = Math.max(0, size - TAIL_BYTES);
      const buf = Buffer.alloc(size - start);
      readSync(fd, buf, 0, buf.length, start);
      text = buf.toString('utf8');
    } finally {
      closeSync(fd);
    }
  } catch {
    return facts;
  }
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (facts.model && facts.branch && facts.promptUuid && facts.failureUuid) break;
    const line = lines[i];
    if (!line?.startsWith('{')) continue;
    let rec: unknown;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(rec) || rec.isSidechain === true) continue;
    if (!facts.branch && typeof rec.gitBranch === 'string' && rec.gitBranch)
      facts.branch = rec.gitBranch;
    const message = isRecord(rec.message) ? rec.message : null;
    if (rec.type === 'assistant') {
      const model = message?.model;
      if (!facts.model && typeof model === 'string' && model !== '<synthetic>') facts.model = model;
      continue;
    }
    if (rec.type !== 'user' || typeof rec.uuid !== 'string') continue;
    const content = message?.content;
    const blocks = Array.isArray(content) ? content.filter(isRecord) : [];
    if (blocks.some((b) => b.type === 'tool_result')) {
      if (!facts.failureUuid && blocks.some((b) => b.type === 'tool_result' && b.is_error === true))
        facts.failureUuid = rec.uuid;
      continue;
    }
    if (facts.promptUuid || rec.isMeta === true || rec.isCompactSummary === true) continue;
    const typed =
      typeof content === 'string'
        ? content
        : blocks
            .filter((b) => b.type === 'text')
            .map((b) => String(b.text ?? ''))
            .join('\n');
    if (typed.trim() && !typed.trimStart().startsWith('<')) facts.promptUuid = rec.uuid;
  }
  return facts;
}
