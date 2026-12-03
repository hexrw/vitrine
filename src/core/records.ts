// Work records: what a session recorded about its work (goal, criteria,
// decisions, verifications, untracked changes, questions for the owner, what
// the human did or decided). The shapes are in shared/types.ts; here they are
// checked, stored and read back. Common fields are columns; each kind's own
// fields live in `data` as JSON.
import { and, asc, eq, inArray, isNull, max } from 'drizzle-orm';
import {
  type HumanActionCategory,
  RECORD_KINDS,
  RECORD_STATES,
  type RecordAuthor,
  type RecordKind,
  type RejectedOption,
  type UntrackedTarget,
  type VerificationMethod,
  type WorkRecord,
} from '../shared/types.ts';
import { atomic, type Db, newId } from './db.ts';
import * as t from './schema.ts';

type RecordRow = typeof t.workRecords.$inferSelect;
type StateOf<K extends RecordKind> =
  | (typeof RECORD_STATES)[K]['open'][number]
  | (typeof RECORD_STATES)[K]['closed'][number];

/** Bad input: the message says what to fix. */
export class RecordError extends Error {}

const TEXT_MAX = 2000;
const LONG_MAX = 8000;
const METHODS: readonly VerificationMethod[] = ['browser', 'test', 'command', 'code', 'other'];
const TARGETS: readonly UntrackedTarget[] = ['server', 'database', 'service', 'file', 'other'];
const AUTHORS: readonly RecordAuthor[] = ['owner', 'agent', 'classifier'];
export const HUMAN_CATEGORIES: readonly HumanActionCategory[] = [
  'approved',
  'rejected',
  'cancelled',
  'checked',
  'manual',
  'supplied',
  'instructed',
  'other',
];

/** Each kind's own fields, beyond text, state and evidence. */
const FIELDS: Record<RecordKind, readonly string[]> = {
  goal: [],
  criterion: [],
  decision: ['why', 'rejected'],
  verification: ['method', 'notes'],
  untracked: ['target', 'where', 'undo'],
  question: ['defaultAction', 'answer'],
  human: ['category', 'asked', 'relatesTo'],
};

const statesOf = (kind: RecordKind): readonly string[] => [
  ...RECORD_STATES[kind].open,
  ...RECORD_STATES[kind].closed,
];
const isClosing = (kind: RecordKind, state: string) =>
  (RECORD_STATES[kind].closed as readonly string[]).includes(state);
const isKind = (value: unknown): value is RecordKind =>
  typeof value === 'string' && (RECORD_KINDS as readonly string[]).includes(value);

function text(value: unknown, name: string, max = TEXT_MAX): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new RecordError(`${name}: expected some text`);
  }
  if (value.length > max) throw new RecordError(`${name}: at most ${max} characters`);
  return value.trim();
}

/** Text or null; '' counts as null. */
function optionalText(value: unknown, name: string): string | null {
  if (value === null || (typeof value === 'string' && value.trim() === '')) return null;
  return text(value, name, LONG_MAX);
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], name: string): T {
  const found = allowed.find((a) => a === value);
  if (found === undefined) throw new RecordError(`${name}: one of ${allowed.join(', ')}`);
  return found;
}

function itemIds(value: unknown): number[] {
  if (!Array.isArray(value) || value.length > 100) {
    throw new RecordError('evidence: expected a list of item ids (at most 100)');
  }
  const ids = value.map((v) => {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v <= 0) {
      throw new RecordError('evidence: item ids are positive whole numbers');
    }
    return v;
  });
  return [...new Set(ids)];
}

function rejectedList(value: unknown): RejectedOption[] {
  if (!Array.isArray(value) || value.length > 20) {
    throw new RecordError('rejected: expected a list of { option, why } (at most 20)');
  }
  return value.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new RecordError('rejected: expected a list of { option, why }');
    }
    const e = entry as Record<string, unknown>;
    for (const key of Object.keys(e)) {
      if (key !== 'option' && key !== 'why')
        throw new RecordError(`rejected: unknown field ${key}`);
    }
    return {
      option: text(e.option, 'rejected.option'),
      why: e.why === undefined ? null : optionalText(e.why, 'rejected.why'),
    };
  });
}

interface Checked {
  text?: string;
  state?: string;
  evidence?: number[];
  /** The kind's own fields that were given. */
  data: Record<string, unknown>;
}

/** Checks a record's fields for a kind; `creating` also requires what a new record needs. */
function check(kind: RecordKind, body: Record<string, unknown>, creating: boolean): Checked {
  const allowed = new Set([
    'text',
    'state',
    'evidence',
    ...FIELDS[kind],
    ...(creating ? ['kind'] : []),
  ]);
  const unknown = Object.keys(body).filter((key) => !allowed.has(key));
  if (unknown.length > 0) {
    throw new RecordError(`not a field of a ${kind} record: ${unknown.join(', ')}`);
  }
  const out: Checked = { data: {} };
  if (body.text !== undefined || creating) out.text = text(body.text, 'text');
  if (body.state !== undefined) out.state = oneOf(body.state, statesOf(kind), 'state');
  if (body.evidence !== undefined) out.evidence = itemIds(body.evidence);
  const d = out.data;
  if (body.why !== undefined) d.why = optionalText(body.why, 'why');
  if (body.rejected !== undefined) d.rejected = rejectedList(body.rejected);
  if (body.method !== undefined) d.method = oneOf(body.method, METHODS, 'method');
  if (body.notes !== undefined) d.notes = optionalText(body.notes, 'notes');
  if (body.target !== undefined) d.target = oneOf(body.target, TARGETS, 'target');
  if (body.where !== undefined) d.where = text(body.where, 'where');
  if (body.undo !== undefined) d.undo = optionalText(body.undo, 'undo');
  if (body.defaultAction !== undefined)
    d.defaultAction = optionalText(body.defaultAction, 'defaultAction');
  if (body.answer !== undefined) d.answer = optionalText(body.answer, 'answer');
  if (body.category !== undefined) d.category = oneOf(body.category, HUMAN_CATEGORIES, 'category');
  if (body.asked !== undefined) {
    if (typeof body.asked !== 'boolean') {
      throw new RecordError('asked: true when the session asked for it, false when not');
    }
    d.asked = body.asked;
  }
  if (body.relatesTo !== undefined) {
    const id = body.relatesTo;
    if (id !== null && (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id))) {
      throw new RecordError('relatesTo: the id of a record of this session, or null');
    }
    d.relatesTo = id;
  }
  if (creating) {
    if (kind === 'verification' && out.state === undefined) {
      throw new RecordError(
        'state: a verification needs its result (passed, failed, partial, blocked)',
      );
    }
    if (kind === 'verification' && d.method === undefined) {
      throw new RecordError(`method: one of ${METHODS.join(', ')}`);
    }
    if (kind === 'untracked' && (d.target === undefined || d.where === undefined)) {
      throw new RecordError('an untracked change needs target and where');
    }
    if (kind === 'human' && (d.category === undefined || d.asked === undefined)) {
      throw new RecordError(
        `a human action needs category (${HUMAN_CATEGORIES.join(', ')}) and asked (true or false)`,
      );
    }
  }
  return out;
}

/** A record a human action relates to must be another record of the same session. */
function checkRelated(db: Db, sessionId: string, related: unknown, self: string | null): void {
  if (typeof related !== 'string') return;
  const row = db
    .select({ sessionId: t.workRecords.sessionId })
    .from(t.workRecords)
    .where(eq(t.workRecords.id, related))
    .get();
  if (!row || row.sessionId !== sessionId || related === self) {
    throw new RecordError(`relatesTo: no other record ${related} in this session`);
  }
}

function asObject(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new RecordError('expected a JSON object');
  }
  return body as Record<string, unknown>;
}

function parseData(json: string | null): Record<string, unknown> {
  if (!json) return {};
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);

function stateOf<K extends RecordKind>(kind: K, state: string): StateOf<K> {
  const all = statesOf(kind);
  return (all.includes(state) ? state : all[0]) as StateOf<K>;
}

function toRecord(row: RecordRow, evidence: number[]): WorkRecord | null {
  if (!isKind(row.kind)) return null;
  const d = parseData(row.data);
  const author = (v: string) => AUTHORS.find((a) => a === v) ?? 'agent';
  const base = {
    id: row.id,
    sessionId: row.sessionId,
    text: row.text,
    evidence,
    position: row.position,
    createdBy: author(row.createdBy),
    updatedBy: author(row.updatedBy),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    closedAt: row.closedAt,
  };
  switch (row.kind) {
    case 'goal':
      return { ...base, kind: 'goal', state: stateOf('goal', row.state) };
    case 'criterion':
      return { ...base, kind: 'criterion', state: stateOf('criterion', row.state) };
    case 'decision':
      return {
        ...base,
        kind: 'decision',
        state: stateOf('decision', row.state),
        why: strOrNull(d.why),
        rejected: Array.isArray(d.rejected)
          ? d.rejected.flatMap((r: unknown) => {
              if (!r || typeof r !== 'object') return [];
              const e = r as Record<string, unknown>;
              const option = strOrNull(e.option);
              return option ? [{ option, why: strOrNull(e.why) }] : [];
            })
          : [],
      };
    case 'verification':
      return {
        ...base,
        kind: 'verification',
        state: stateOf('verification', row.state),
        method: METHODS.find((m) => m === d.method) ?? 'other',
        notes: strOrNull(d.notes),
      };
    case 'untracked':
      return {
        ...base,
        kind: 'untracked',
        state: stateOf('untracked', row.state),
        target: TARGETS.find((m) => m === d.target) ?? 'other',
        where: strOrNull(d.where) ?? '',
        undo: strOrNull(d.undo),
      };
    case 'question':
      return {
        ...base,
        kind: 'question',
        state: stateOf('question', row.state),
        defaultAction: strOrNull(d.defaultAction),
        answer: strOrNull(d.answer),
      };
    case 'human':
      return {
        ...base,
        kind: 'human',
        state: stateOf('human', row.state),
        category: HUMAN_CATEGORIES.find((c) => c === d.category) ?? 'other',
        asked: d.asked === true,
        relatesTo: strOrNull(d.relatesTo),
      };
  }
}

/** Evidence per record: item ids in item order, trashed items left out. */
function evidenceOf(db: Db, recordIds: string[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  if (recordIds.length === 0) return out;
  const rows = db
    .select({ recordId: t.workRecordEvidence.recordId, itemId: t.workRecordEvidence.itemId })
    .from(t.workRecordEvidence)
    .innerJoin(t.items, eq(t.items.id, t.workRecordEvidence.itemId))
    .where(and(inArray(t.workRecordEvidence.recordId, recordIds), isNull(t.items.trashedAt)))
    .orderBy(asc(t.workRecordEvidence.itemId))
    .all();
  for (const row of rows) out.set(row.recordId, [...(out.get(row.recordId) ?? []), row.itemId]);
  return out;
}

/** Every record of a session: kind by kind in RECORD_KINDS order, each in its own order. */
export function listRecords(db: Db, sessionId: string): WorkRecord[] {
  const rows = db
    .select()
    .from(t.workRecords)
    .where(eq(t.workRecords.sessionId, sessionId))
    .orderBy(asc(t.workRecords.position), asc(t.workRecords.createdAt), asc(t.workRecords.id))
    .all();
  const evidence = evidenceOf(
    db,
    rows.map((r) => r.id),
  );
  const rank = (kind: RecordKind) => RECORD_KINDS.indexOf(kind);
  return rows
    .map((row) => toRecord(row, evidence.get(row.id) ?? []))
    .filter((r): r is WorkRecord => r !== null)
    .sort((a, b) => rank(a.kind) - rank(b.kind));
}

export function getRecord(db: Db, id: string): WorkRecord | null {
  const row = db.select().from(t.workRecords).where(eq(t.workRecords.id, id)).get();
  return row ? toRecord(row, evidenceOf(db, [id]).get(id) ?? []) : null;
}

/** Evidence must be items of the record's own session that are on its page. */
function setEvidence(db: Db, record: RecordRow, ids: number[], now: number): void {
  if (ids.length > 0) {
    const found = db
      .select({ id: t.items.id })
      .from(t.items)
      .where(
        and(
          inArray(t.items.id, ids),
          eq(t.items.sessionId, record.sessionId),
          isNull(t.items.trashedAt),
        ),
      )
      .all();
    const missing = ids.filter((id) => !found.some((f) => f.id === id));
    if (missing.length > 0) {
      throw new RecordError(
        `evidence: no item ${missing.map((id) => `#${id}`).join(', ')} in this session`,
      );
    }
  }
  db.delete(t.workRecordEvidence).where(eq(t.workRecordEvidence.recordId, record.id)).run();
  for (const itemId of ids) {
    db.insert(t.workRecordEvidence).values({ recordId: record.id, itemId, createdAt: now }).run();
  }
}

/**
 * Adds a record (a WorkRecordInput) to a session. Returns null when there is
 * no such session; throws RecordError when the input is not a valid record.
 */
export function createRecord(
  db: Db,
  sessionId: string,
  input: unknown,
  by: RecordAuthor,
): WorkRecord | null {
  const body = asObject(input);
  if (!isKind(body.kind)) throw new RecordError(`kind: one of ${RECORD_KINDS.join(', ')}`);
  const kind = body.kind;
  const checked = check(kind, body, true);
  return atomic(db, () => {
    const session = db
      .select({ id: t.sessions.id })
      .from(t.sessions)
      .where(eq(t.sessions.id, sessionId))
      .get();
    if (!session) return null;
    checkRelated(db, sessionId, checked.data.relatesTo, null);
    const now = Date.now();
    const state = checked.state ?? statesOf(kind)[0] ?? 'open';
    const last = db
      .select({ n: max(t.workRecords.position) })
      .from(t.workRecords)
      .where(and(eq(t.workRecords.sessionId, sessionId), eq(t.workRecords.kind, kind)))
      .get();
    const row = db
      .insert(t.workRecords)
      .values({
        id: newId(),
        sessionId,
        kind,
        state,
        text: checked.text ?? '',
        data: Object.keys(checked.data).length > 0 ? JSON.stringify(checked.data) : null,
        position: (last?.n ?? 0) + 1,
        createdBy: by,
        updatedBy: by,
        createdAt: now,
        updatedAt: now,
        closedAt: isClosing(kind, state) ? now : null,
      })
      .returning()
      .get();
    if (checked.evidence) setEvidence(db, row, checked.evidence, now);
    return getRecord(db, row.id);
  });
}

/**
 * Changes a record (a WorkRecordPatch). Returns null when there is no such
 * record; throws RecordError when the patch does not fit the record's kind.
 */
export function updateRecord(
  db: Db,
  id: string,
  patch: unknown,
  by: RecordAuthor,
): WorkRecord | null {
  const body = asObject(patch);
  return atomic(db, () => {
    const row = db.select().from(t.workRecords).where(eq(t.workRecords.id, id)).get();
    if (!row || !isKind(row.kind)) return null;
    const kind = row.kind;
    const checked = check(kind, body, false);
    checkRelated(db, row.sessionId, checked.data.relatesTo, id);
    const now = Date.now();
    const state = checked.state ?? row.state;
    const closedAt = isClosing(kind, state)
      ? isClosing(kind, row.state)
        ? row.closedAt
        : now
      : null;
    const data = { ...parseData(row.data), ...checked.data };
    db.update(t.workRecords)
      .set({
        text: checked.text ?? row.text,
        state,
        data: Object.keys(data).length > 0 ? JSON.stringify(data) : null,
        updatedBy: by,
        updatedAt: now,
        closedAt: closedAt ?? null,
      })
      .where(eq(t.workRecords.id, id))
      .run();
    if (checked.evidence) setEvidence(db, row, checked.evidence, now);
    return getRecord(db, id);
  });
}

/** Moves a record to one of its kind's closing states (a RecordClose). */
export function closeRecord(
  db: Db,
  id: string,
  input: unknown,
  by: RecordAuthor,
): WorkRecord | null {
  const body = asObject(input);
  const row = db
    .select({ kind: t.workRecords.kind })
    .from(t.workRecords)
    .where(eq(t.workRecords.id, id))
    .get();
  if (!row || !isKind(row.kind)) return null;
  const closing = RECORD_STATES[row.kind].closed as readonly string[];
  const state = oneOf(body.state, closing, 'state');
  const patch: Record<string, unknown> = { state };
  if (body.answer !== undefined) {
    if (row.kind !== 'question') throw new RecordError('answer: only a question has one');
    patch.answer = body.answer;
  }
  for (const key of Object.keys(body)) {
    if (key !== 'state' && key !== 'answer') throw new RecordError(`unknown field ${key}`);
  }
  return updateRecord(db, id, patch, by);
}

/** A session's record of a kind by its position (the n of c2, v1 in the CLI). */
export function findRecord(
  db: Db,
  sessionId: string,
  kind: RecordKind,
  position: number,
): WorkRecord | null {
  const row = db
    .select({ id: t.workRecords.id })
    .from(t.workRecords)
    .where(
      and(
        eq(t.workRecords.sessionId, sessionId),
        eq(t.workRecords.kind, kind),
        eq(t.workRecords.position, position),
      ),
    )
    .get();
  return row ? getRecord(db, row.id) : null;
}

/** Adds items to a record's evidence, keeping what it had. Null when there is no such record. */
export function addEvidence(
  db: Db,
  id: string,
  itemIds: number[],
  by: RecordAuthor,
): WorkRecord | null {
  return atomic(db, () => {
    const record = getRecord(db, id);
    if (!record) return null;
    return updateRecord(db, id, { evidence: [...new Set([...record.evidence, ...itemIds])] }, by);
  });
}

/** Open questions per session, for the board. */
export function openQuestionCounts(db: Db): Map<string, number> {
  const rows = db
    .select({ sessionId: t.workRecords.sessionId })
    .from(t.workRecords)
    .where(and(eq(t.workRecords.kind, 'question'), isNull(t.workRecords.closedAt)))
    .all();
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.sessionId, (counts.get(row.sessionId) ?? 0) + 1);
  return counts;
}
