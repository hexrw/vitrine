// Work records: what a session recorded about its work (goal, criteria,
// decisions, verifications, untracked changes, questions for the owner, what
// the human did or decided, action items for the owner). The shapes are in
// shared/types.ts; here they are checked, stored and read back. Common fields
// are columns; each kind's own fields live in `data` as JSON. Every write that
// changes a record's text, state or fields also stores it as a new version.
import { and, asc, desc, eq, inArray, isNull, max, type SQL, sql } from 'drizzle-orm';
import { readSent } from '../shared/sent-from.ts';
import { typedWords } from '../shared/typed-words.ts';
import {
  ACTION_KINDS,
  type ActionKind,
  type AnswerDelivery,
  type AnswerFrom,
  type CheckLabel,
  type EarlierAnswer,
  type HumanActionCategory,
  type HumanActionRecord,
  type OwnerWord,
  type QuestionAttachment,
  type QuestionRecord,
  RECORD_KINDS,
  RECORD_STATES,
  type RecordAuthor,
  type RecordKind,
  type RecordVersion,
  type RejectedOption,
  type SessionNote,
  type SettledBy,
  type UntrackedTarget,
  type VerificationMethod,
  type VerificationRecord,
  type WorkRecord,
} from '../shared/types.ts';
import { compactionTimes } from './compactions.ts';
import { atomic, type Db, newId } from './db.ts';
import {
  attachedItemIds,
  attachmentsOf,
  checkAttachments,
  checkChoices,
  checkDetail,
  choicesOf,
  RICH_LIMITS,
} from './question-rich.ts';
import * as t from './schema.ts';
import { itemsByIds } from './store.ts';
import { endPutOff } from './todo-later.ts';

type RecordRow = typeof t.workRecords.$inferSelect;
type VersionRow = typeof t.workRecordVersions.$inferSelect;
type StateOf<K extends RecordKind> =
  | (typeof RECORD_STATES)[K]['open'][number]
  | (typeof RECORD_STATES)[K]['closed'][number];

/** Bad input: the message says what to fix. */
export class RecordError extends Error {}

const TEXT_MAX = 2000;
const LONG_MAX = 8000;
/** A draft is the text to post or send: a long comment or message fits. */
const DRAFT_MAX = 20_000;
/** An action item's handle: a short slug. */
const KEY = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const METHODS: readonly VerificationMethod[] = [
  'browser',
  'screen',
  'test',
  'command',
  'code',
  'other',
];
/** Steps to reproduce a check: at most this many. */
const STEPS_MAX = 20;
/** The answers a question offers: at most this many, each this long. */
const OPTIONS_MAX = 10;
const OPTION_MAX = 200;
/** What the owner says of a check the session reported they did. */
const OWNER_WORDS: readonly OwnerWord[] = ['confirmed', 'disputed'];
const TARGETS: readonly UntrackedTarget[] = ['server', 'database', 'service', 'file', 'other'];
const AUTHORS: readonly RecordAuthor[] = ['owner', 'agent', 'classifier', 'system'];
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
  criterion: ['doneWhen', 'na'],
  decision: ['why', 'rejected', 'finding', 'outOfScope'],
  verification: [
    'method',
    'notes',
    'command',
    'at',
    'steps',
    'expect',
    'checkYourself',
    'notVerified',
    'why',
    'na',
    'meets',
    'red',
  ],
  untracked: ['target', 'where', 'undo'],
  question: [
    'defaultAction',
    'answer',
    'options',
    'detail',
    'choices',
    'multiple',
    'freeText',
    'attachments',
    'closedWhy',
  ],
  human: ['category', 'asked', 'relatesTo', 'ownerWord'],
  action: ['actionKind', 'where', 'to', 'draft', 'why', 'key', 'closedWhy'],
};

/**
 * How a question or an action item was closed when its author alone does not say it, kept in its
 * data as closedVia (written by Vitrine's own code, never by an input): chat, by `vitrine human
 * --re` from the owner's words in the chat; archived, by Vitrine when its session was archived or
 * removed. A change of state forgets it, with closedWhy.
 */
export type ClosedVia = 'chat' | 'archived';

/** States only Vitrine sets (an expiry). */
const SYSTEM_STATES = new Set(['expired']);

const statesOf = (kind: RecordKind): readonly string[] => [
  ...RECORD_STATES[kind].open,
  ...RECORD_STATES[kind].closed,
];
const isClosing = (kind: RecordKind, state: string) =>
  (RECORD_STATES[kind].closed as readonly string[]).includes(state);
const isKind = (value: unknown): value is RecordKind =>
  typeof value === 'string' && (RECORD_KINDS as readonly string[]).includes(value);

const fail = (message: string): never => {
  throw new RecordError(message);
};

/** Words of a record. Some are typed into a terminal later, so none of them is a key there. */
function text(value: unknown, name: string, max = TEXT_MAX): string {
  const words = typeof value === 'string' ? typedWords(value).trim() : '';
  if (!words) throw new RecordError(`${name}: expected some text`);
  if ((value as string).length > max) throw new RecordError(`${name}: at most ${max} characters`);
  return words;
}

/** Text or null; '' counts as null. */
function optionalText(value: unknown, name: string): string | null {
  if (value === null || (typeof value === 'string' && value.trim() === '')) return null;
  return text(value, name, LONG_MAX);
}

/** The text as written, kept exactly (a draft); blank counts as null. */
function verbatim(value: unknown, name: string, max: number): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw new RecordError(`${name}: expected some text, or null`);
  if (value.trim() === '') return null;
  if (value.length > max) throw new RecordError(`${name}: at most ${max} characters`);
  return value;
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

/** Steps in order, each some text; an empty list clears them. */
function stepList(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > STEPS_MAX) {
    throw new RecordError(`steps: expected a list of steps (at most ${STEPS_MAX})`);
  }
  return value.map((step, n) => text(step, `steps[${n}]`));
}

/** The answers a question offers, in order; an empty list clears them. */
function optionList(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > OPTIONS_MAX) {
    throw new RecordError(`options: expected a list of answers (at most ${OPTIONS_MAX})`);
  }
  return [...new Set(value.map((option, n) => text(option, `options[${n}]`, OPTION_MAX)))];
}

/** Record ids (criteria a check meets): checked against the session when stored. */
function idList(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.length > 50) {
    throw new RecordError(`${name}: expected a list of record ids (at most 50)`);
  }
  const ids = value.map((id) => {
    if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id)) {
      throw new RecordError(`${name}: expected record ids`);
    }
    return id;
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
  /** An action item's handle (a column, not in data); null clears it. */
  key?: string | null;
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
  if (body.command !== undefined) d.command = optionalText(body.command, 'command');
  if (body.at !== undefined) d.at = optionalText(body.at, 'at');
  if (body.steps !== undefined) d.steps = stepList(body.steps);
  if (body.expect !== undefined) d.expect = optionalText(body.expect, 'expect');
  if (body.checkYourself !== undefined) {
    d.checkYourself = optionalText(body.checkYourself, 'checkYourself');
  }
  if (body.notVerified !== undefined) {
    if (typeof body.notVerified !== 'boolean') {
      throw new RecordError('notVerified: true when it was not verified, else false');
    }
    d.notVerified = body.notVerified;
  }
  if (body.na !== undefined) d.na = optionalText(body.na, 'na');
  if (body.meets !== undefined) d.meets = idList(body.meets, 'meets');
  if (body.red !== undefined) d.red = optionalText(body.red, 'red');
  if (body.doneWhen !== undefined) d.doneWhen = optionalText(body.doneWhen, 'doneWhen');
  if (body.target !== undefined) d.target = oneOf(body.target, TARGETS, 'target');
  if (body.where !== undefined) {
    d.where = kind === 'action' ? optionalText(body.where, 'where') : text(body.where, 'where');
  }
  if (body.actionKind !== undefined) {
    d.actionKind = oneOf(body.actionKind, ACTION_KINDS, 'actionKind');
  }
  if (body.to !== undefined) d.to = optionalText(body.to, 'to');
  if (body.draft !== undefined) d.draft = verbatim(body.draft, 'draft', DRAFT_MAX);
  if (body.key !== undefined) {
    if (body.key !== null && (typeof body.key !== 'string' || !KEY.test(body.key))) {
      throw new RecordError('key: a short slug (letters, digits, . _ -; at most 64), or null');
    }
    out.key = body.key === null ? null : body.key.toLowerCase();
  }
  if (body.undo !== undefined) d.undo = optionalText(body.undo, 'undo');
  if (body.defaultAction !== undefined)
    d.defaultAction = optionalText(body.defaultAction, 'defaultAction');
  if (body.answer !== undefined) d.answer = optionalText(body.answer, 'answer');
  if (body.closedWhy !== undefined) d.closedWhy = optionalText(body.closedWhy, 'closedWhy');
  if (body.options !== undefined) d.options = optionList(body.options);
  if (body.detail !== undefined) d.detail = checkDetail(body.detail, fail);
  if (body.choices !== undefined) {
    const choices = checkChoices(body.choices, fail);
    d.choices = choices;
    d.options = choices.map((c) => c.label);
  } else if (body.options !== undefined && !creating) {
    // New plain options leave no help behind for answers no longer offered.
    d.choices = null;
  }
  for (const flag of ['multiple', 'freeText', 'finding', 'outOfScope'] as const) {
    if (body[flag] === undefined) continue;
    if (typeof body[flag] !== 'boolean') throw new RecordError(`${flag}: true or false`);
    d[flag] = body[flag];
  }
  if (body.attachments !== undefined) {
    d.attachments = checkAttachments(
      body.attachments,
      'attachments',
      RICH_LIMITS.attachments,
      fail,
    );
  }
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
  if (body.ownerWord !== undefined) {
    if (creating) throw new RecordError('ownerWord: said of a record that is there already');
    d.ownerWord = oneOf(body.ownerWord, OWNER_WORDS, 'ownerWord');
  }
  if (creating) {
    // Not verified: blocked, so a build that does not know the field never shows it passed.
    if (kind === 'verification' && d.notVerified === true) {
      if (out.state !== undefined && out.state !== 'blocked') {
        throw new RecordError('state: a check that was not verified has no result');
      }
      out.state = 'blocked';
      d.method ??= 'other';
      if (typeof d.why !== 'string') throw new RecordError('why: say why it was not verified');
    }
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
    if (kind === 'action' && d.actionKind === undefined) d.actionKind = 'manual';
  }
  return out;
}

/** Bad states for this writer: only Vitrine expires a record. */
function checkState(state: string | undefined, by: RecordAuthor): void {
  if (state !== undefined && SYSTEM_STATES.has(state) && by !== 'system') {
    throw new RecordError(`state: ${state} is set by Vitrine itself, when nobody changed it`);
  }
}

/**
 * The owner's answer to a check the session reported they did, put into `checked` with its time:
 * confirmed keeps the record as it is, disputed retracts it. Only the owner gives it, so no
 * session can confirm its own report, and only on a report. A session that then changes what the
 * record says has written a new report: the owner's answer was to the words they read.
 */
function applyOwnerWord(row: RecordRow, checked: Checked, by: RecordAuthor, now: number): void {
  const word = checked.data.ownerWord;
  const data = parseData(row.data);
  const before = ownerWordOf(data.ownerWord);
  if (word === undefined) {
    const rewritten =
      checked.text !== undefined ||
      checked.state !== undefined ||
      Object.keys(checked.data).length > 0;
    if (before && by !== 'owner' && rewritten) checked.data.ownerWord = null;
    return;
  }
  if (by !== 'owner') {
    throw new RecordError('ownerWord: only the owner says it, on the session’s page');
  }
  if (data.category !== 'checked' || row.createdBy === 'owner' || row.state !== 'done') {
    throw new RecordError('ownerWord: only of a check the session reported the owner did');
  }
  if (Object.keys(checked.data).length > 1 || checked.text !== undefined || checked.state) {
    throw new RecordError('ownerWord: given alone');
  }
  checked.data.ownerWord = before?.word === word ? before : { word, at: now };
  if (word === 'disputed') checked.state = 'retracted';
}

/** The criteria a check meets must be criteria of the same session. */
function checkMeets(db: Db, sessionId: string, ids: unknown): void {
  if (!Array.isArray(ids) || ids.length === 0) return;
  const found = db
    .select({ id: t.workRecords.id })
    .from(t.workRecords)
    .where(
      and(
        inArray(t.workRecords.id, ids as string[]),
        eq(t.workRecords.sessionId, sessionId),
        eq(t.workRecords.kind, 'criterion'),
      ),
    )
    .all();
  const missing = (ids as string[]).filter((id) => !found.some((f) => f.id === id));
  if (missing.length > 0) {
    throw new RecordError(`meets: no criterion ${missing.join(', ')} in this session`);
  }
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
const authorOf = (v: string | null): RecordAuthor | null =>
  v === null ? null : (AUTHORS.find((a) => a === v) ?? 'agent');

function stateOf<K extends RecordKind>(kind: K, state: string): StateOf<K> {
  const all = statesOf(kind);
  return (all.includes(state) ? state : all[0]) as StateOf<K>;
}

/** How a check was confirmed, in one word: what it ran, saw, only read, or did not check. */
export function labelOf(check: Pick<VerificationRecord, 'method' | 'notVerified'>): CheckLabel {
  if (check.notVerified) return 'not-checked';
  switch (check.method) {
    case 'browser':
    case 'screen':
      return 'seen';
    case 'code':
      return 'read';
    default:
      return 'ran';
  }
}

const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

const VIAS = ['now', 'next'] as const;
const DELIVERY_STATES = ['waiting', 'sending', 'sent', 'delivered'] as const;

/** An answer's delivery as stored (AnswerDelivery); null when absent or unreadable. */
export function deliveryOf(value: unknown): AnswerDelivery | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const d = value as Record<string, unknown>;
  const via = VIAS.find((v) => v === d.via);
  const state = DELIVERY_STATES.find((s) => s === d.state);
  if (!via || !state || typeof d.at !== 'number') return null;
  const f = d.failed as Record<string, unknown> | null | undefined;
  const failed =
    f && typeof f === 'object' && typeof f.at === 'number' && typeof f.reason === 'string'
      ? { at: f.at, reason: f.reason }
      : null;
  const wait = d.wait === 'held' || d.wait === 'taken' ? d.wait : null;
  return { via, state, at: d.at, failed, ...(wait ? { wait } : {}) };
}

/** The owner's answer to a reported check as stored; null when absent or unreadable. */
function ownerWordOf(value: unknown): HumanActionRecord['ownerWord'] {
  if (!value || typeof value !== 'object') return null;
  const { word, at } = value as Record<string, unknown>;
  const known = OWNER_WORDS.find((w) => w === word);
  return known && typeof at === 'number' ? { word: known, at } : null;
}

const FROMS: readonly AnswerFrom[] = ['page', 'phone', 'computer', 'master', 'command', 'claude'];
const fromOf = (value: unknown): AnswerFrom | null => FROMS.find((f) => f === value) ?? null;

/**
 * The owner's answers before this one and what changed it (src/core/changed-answers.ts), kept in
 * the question's data by Vitrine's own code; nothing for a question answered once.
 */
function changedOf(
  d: Record<string, unknown>,
): Pick<QuestionRecord, 'earlier' | 'change' | 'answerFrom'> {
  const earlier = (Array.isArray(d.earlier) ? d.earlier : []).flatMap((e: unknown) => {
    if (!e || typeof e !== 'object') return [];
    const { answer, at, from } = e as Record<string, unknown>;
    if (typeof at !== 'number') return [];
    return [{ answer: strOrNull(answer), at, from: fromOf(from) } satisfies EarlierAnswer];
  });
  const c = d.change as { at?: unknown; why?: unknown } | null | undefined;
  const from = fromOf(d.answerFrom);
  return {
    ...(earlier.length > 0 ? { earlier } : {}),
    ...(typeof c?.at === 'number' ? { change: { at: c.at, why: strOrNull(c.why) } } : {}),
    ...(from ? { answerFrom: from } : {}),
  };
}

/** What a session noted about its own question (late-answers.ts); nothing for one without. */
function notesOf(d: Record<string, unknown>): Pick<QuestionRecord, 'remember' | 'wentOn'> {
  const note = (value: unknown): SessionNote | null => {
    const { text, at } = (value ?? {}) as { text?: unknown; at?: unknown };
    return typeof text === 'string' && typeof at === 'number' ? { text, at } : null;
  };
  const remember = note(d.remember);
  const wentOn = note(d.wentOn);
  return { ...(remember ? { remember } : {}), ...(wentOn ? { wentOn } : {}) };
}

/** How a closed question or action item was settled (SettledBy), and why it was dropped. */
function settledOf(
  base: { closedAt: number | null; closedBy: RecordAuthor | null },
  d: Record<string, unknown>,
): { settledBy: SettledBy | null; closedWhy: string | null } {
  const closedWhy = base.closedAt === null ? null : strOrNull(d.closedWhy);
  if (base.closedAt === null) return { settledBy: null, closedWhy };
  // A changed answer is the owner's, given in Vitrine, whoever closed the question before.
  if (d.change) return { settledBy: 'owner', closedWhy };
  const via = d.closedVia;
  if (via === 'archived' || via === 'chat') return { settledBy: via, closedWhy };
  const by = base.closedBy;
  const settledBy: SettledBy = by === 'owner' ? 'owner' : by === 'system' ? 'system' : 'session';
  return { settledBy, closedWhy };
}

function toRecord(row: RecordRow, evidence: number[]): WorkRecord | null {
  if (!isKind(row.kind)) return null;
  const d = parseData(row.data);
  const author = (v: string) => authorOf(v) ?? 'agent';
  const sentFrom = readSent(d.sentFrom);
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
    closedBy: row.closedAt === null ? null : (authorOf(row.closedBy) ?? author(row.updatedBy)),
    ...(sentFrom ? { sentFrom } : {}),
  };
  switch (row.kind) {
    case 'goal':
      return { ...base, kind: 'goal', state: stateOf('goal', row.state) };
    case 'criterion':
      return {
        ...base,
        kind: 'criterion',
        state: stateOf('criterion', row.state),
        doneWhen: strOrNull(d.doneWhen),
        na: strOrNull(d.na),
      };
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
        finding: d.finding === true,
        outOfScope: d.outOfScope === true,
      };
    case 'verification': {
      const method = METHODS.find((m) => m === d.method) ?? 'other';
      const notVerified = d.notVerified === true;
      return {
        ...base,
        kind: 'verification',
        state: stateOf('verification', row.state),
        method,
        notes: strOrNull(d.notes),
        label: labelOf({ method, notVerified }),
        command: strOrNull(d.command),
        at: strOrNull(d.at),
        steps: strList(d.steps),
        expect: strOrNull(d.expect),
        checkYourself: strOrNull(d.checkYourself),
        notVerified,
        why: strOrNull(d.why),
        na: strOrNull(d.na),
        meets: strList(d.meets),
        red: strOrNull(d.red),
      };
    }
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
        options: strList(d.options),
        delivery: deliveryOf(d.delivery),
        detail: strOrNull(d.detail),
        choices: choicesOf(d.choices),
        multiple: d.multiple === true,
        freeText: d.freeText !== false,
        attachments: attachmentsOf(d.attachments),
        waitingUntil: null,
        ...changedOf(d),
        ...notesOf(d),
        ...settledOf(base, d),
      };
    case 'human':
      return {
        ...base,
        kind: 'human',
        state: stateOf('human', row.state),
        category: HUMAN_CATEGORIES.find((c) => c === d.category) ?? 'other',
        asked: d.asked === true,
        relatesTo: strOrNull(d.relatesTo),
        ownerWord: ownerWordOf(d.ownerWord),
      };
    case 'action':
      return {
        ...base,
        kind: 'action',
        state: stateOf('action', row.state),
        actionKind: ACTION_KINDS.find((k): k is ActionKind => k === d.actionKind) ?? 'manual',
        where: strOrNull(d.where),
        to: strOrNull(d.to),
        draft: strOrNull(d.draft),
        why: strOrNull(d.why),
        key: row.key,
        ...settledOf(base, d),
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
  return withAttached(
    db,
    rows
      .map((row) => toRecord(row, evidence.get(row.id) ?? []))
      .filter((r): r is WorkRecord => r !== null)
      .sort((a, b) => rank(a.kind) - rank(b.kind)),
  );
}

/**
 * The records of these kinds of several sessions, by session, read at once: each list in
 * listRecords' order, without what that adds from other tables (a record's evidence is empty here).
 * Not for questions, whose attachments and waits are among it.
 */
export function recordsOfKinds(
  db: Db,
  sessionIds: readonly string[],
  kinds: readonly Exclude<RecordKind, 'question'>[],
): Map<string, WorkRecord[]> {
  const out = new Map<string, WorkRecord[]>();
  if (sessionIds.length === 0) return out;
  const rows = db
    .select()
    .from(t.workRecords)
    .where(
      and(
        inArray(t.workRecords.sessionId, [...sessionIds]),
        inArray(t.workRecords.kind, [...kinds]),
      ),
    )
    .orderBy(asc(t.workRecords.position), asc(t.workRecords.createdAt), asc(t.workRecords.id))
    .all();
  for (const row of rows) {
    const record = toRecord(row, []);
    if (!record) continue;
    const list = out.get(row.sessionId);
    if (list) list.push(record);
    else out.set(row.sessionId, [record]);
  }
  for (const list of out.values()) {
    list.sort((a, b) => RECORD_KINDS.indexOf(a.kind) - RECORD_KINDS.indexOf(b.kind));
  }
  return out;
}

/**
 * Questions as the pages read them: each item attachment with its item as it is now (null once
 * deleted or trashed), until when a call waits for the answer (question_waits), and how often the
 * session was compacted since it asked.
 */
function withAttached(db: Db, records: WorkRecord[]): WorkRecord[] {
  const questions = records.filter((r): r is QuestionRecord => r.kind === 'question');
  if (questions.length === 0) return records;
  const ids = questions.flatMap((q) => [
    ...(q.attachments ?? []),
    ...(q.choices ?? []).flatMap((c) => c.attachments),
  ]);
  const items = itemsByIds(
    db,
    ids.flatMap((a) => (a.kind === 'item' ? [a.itemId] : [])),
  );
  const fill = (list: QuestionAttachment[], sessionId: string) => {
    for (const a of list) {
      if (a.kind !== 'item') continue;
      const item = items.get(a.itemId);
      a.item = item?.sessionId === sessionId ? item : null;
    }
  };
  const open = questions.filter((q) => q.state === 'open').map((q) => q.id);
  const waits = new Map(
    open.length === 0
      ? []
      : db
          .select({ id: t.questionWaits.recordId, until: t.questionWaits.until })
          .from(t.questionWaits)
          .where(inArray(t.questionWaits.recordId, open))
          .all()
          .map((w) => [w.id, w.until] as const),
  );
  const now = Date.now();
  const compacted = compactionTimes(
    db,
    questions.map((q) => q.sessionId),
  );
  for (const q of questions) {
    const since = compacted.get(q.sessionId)?.filter((at) => at > q.createdAt).length ?? 0;
    if (since > 0) q.compactions = since;
    fill(q.attachments ?? [], q.sessionId);
    for (const c of q.choices ?? []) fill(c.attachments, q.sessionId);
    const until = waits.get(q.id);
    q.waitingUntil = until !== undefined && until > now ? until : null;
  }
  return records;
}

/** Checks a new record as createRecord would, before anything is stored; throws RecordError. */
export function checkNewRecord(input: unknown): void {
  const body = asObject(input);
  if (!isKind(body.kind)) throw new RecordError(`kind: one of ${RECORD_KINDS.join(', ')}`);
  check(body.kind, body, true);
}

/** A question's item attachments must be items of its own session, on its page. */
export function checkAttachedItems(db: Db, sessionId: string, data: Record<string, unknown>): void {
  const ids = attachedItemIds(data);
  if (ids.length === 0) return;
  const found = db
    .select({ id: t.items.id, sessionId: t.items.sessionId, trashedAt: t.items.trashedAt })
    .from(t.items)
    .where(inArray(t.items.id, ids))
    .all();
  for (const id of ids) {
    const item = found.find((f) => f.id === id);
    if (!item) throw new RecordError(`attachments: no item #${id}`);
    if (item.sessionId !== sessionId) {
      throw new RecordError(
        `attachments: item #${id} is another session's; attach only items of this session's page`,
      );
    }
    if (item.trashedAt !== null) throw new RecordError(`attachments: item #${id} is in the trash`);
  }
}

/** A record's data as it is stored, with what only Vitrine's own code writes there. */
export function recordData(db: Db, id: string): Record<string, unknown> {
  const row = db
    .select({ data: t.workRecords.data })
    .from(t.workRecords)
    .where(eq(t.workRecords.id, id))
    .get();
  return parseData(row?.data ?? null);
}

export function getRecord(db: Db, id: string): WorkRecord | null {
  const row = db.select().from(t.workRecords).where(eq(t.workRecords.id, id)).get();
  const record = row ? toRecord(row, evidenceOf(db, [id]).get(id) ?? []) : null;
  return record ? (withAttached(db, [record])[0] ?? null) : null;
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

/** Who writes and when: the session whose agent writes (default: the record's own), and the time. */
export interface WriteOptions {
  /** The session whose agent writes, when it is not the record's own (a key shared by a ticket). */
  writer?: string;
  /** The time of the write (tests); default now. */
  now?: number;
  /**
   * Fields of the record's data that no input sets, written as they are (an answer's
   * delivery, set by Vitrine's own code; a session's notes on its own question, checked by
   * late-answers.ts); a null value clears one.
   */
  internal?: Record<string, unknown>;
}

/** Stores the record as it is now as its next version. */
function addVersion(db: Db, row: RecordRow, by: RecordAuthor, at: number, writer?: string): void {
  const last = db
    .select({ n: max(t.workRecordVersions.n) })
    .from(t.workRecordVersions)
    .where(eq(t.workRecordVersions.recordId, row.id))
    .get();
  db.insert(t.workRecordVersions)
    .values({
      recordId: row.id,
      n: (last?.n ?? 0) + 1,
      at,
      author: by,
      sessionId: by === 'agent' ? (writer ?? row.sessionId) : null,
      state: row.state,
      text: row.text,
      data: row.data,
    })
    .run();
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
  options: WriteOptions = {},
): WorkRecord | null {
  const body = asObject(input);
  if (!isKind(body.kind)) throw new RecordError(`kind: one of ${RECORD_KINDS.join(', ')}`);
  const kind = body.kind;
  const checked = check(kind, body, true);
  checkState(checked.state, by);
  return atomic(db, () => {
    const session = db
      .select({ id: t.sessions.id })
      .from(t.sessions)
      .where(eq(t.sessions.id, sessionId))
      .get();
    if (!session) return null;
    checkRelated(db, sessionId, checked.data.relatesTo, null);
    checkMeets(db, sessionId, checked.data.meets);
    checkAttachedItems(db, sessionId, checked.data);
    const now = options.now ?? Date.now();
    const state = checked.state ?? statesOf(kind)[0] ?? 'open';
    const data = { ...checked.data, ...options.internal };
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
        data: Object.keys(data).length > 0 ? JSON.stringify(data) : null,
        position: (last?.n ?? 0) + 1,
        createdBy: by,
        updatedBy: by,
        createdAt: now,
        updatedAt: now,
        closedAt: isClosing(kind, state) ? now : null,
        closedBy: isClosing(kind, state) ? by : null,
        key: checked.key ?? null,
      })
      .returning()
      .get();
    addVersion(db, row, by, now, options.writer);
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
  options: WriteOptions = {},
): WorkRecord | null {
  const body = asObject(patch);
  return atomic(db, () => {
    const row = db.select().from(t.workRecords).where(eq(t.workRecords.id, id)).get();
    if (!row || !isKind(row.kind)) return null;
    const kind = row.kind;
    const checked = check(kind, body, false);
    if (checked.state !== row.state) checkState(checked.state, by);
    checkRelated(db, row.sessionId, checked.data.relatesTo, id);
    checkMeets(db, row.sessionId, checked.data.meets);
    checkAttachedItems(db, row.sessionId, checked.data);
    const now = options.now ?? Date.now();
    applyOwnerWord(row, checked, by, now);
    // A check that was not verified stays blocked: nothing reads it as passed.
    const notVerified = (checked.data.notVerified ?? parseData(row.data).notVerified) === true;
    if (kind === 'verification' && notVerified) {
      if (checked.state !== undefined && checked.state !== 'blocked') {
        throw new RecordError('state: a check that was not verified has no result');
      }
      checked.state = 'blocked';
    }
    const state = checked.state ?? row.state;
    const stillClosed = isClosing(kind, state) && isClosing(kind, row.state);
    const closedAt = isClosing(kind, state) ? (stillClosed ? row.closedAt : now) : null;
    const closedBy = isClosing(kind, state) ? (stillClosed ? row.closedBy : by) : null;
    const data = { ...parseData(row.data), ...checked.data, ...options.internal };
    // How it was settled belongs to one closing: a change of state forgets the last one's.
    if (state !== row.state && (kind === 'question' || kind === 'action')) {
      if (checked.data.closedWhy === undefined && options.internal?.closedWhy === undefined) {
        delete data.closedWhy;
      }
      if (options.internal?.closedVia === undefined) delete data.closedVia;
      // Closed again, it is a new answer, not a change of the one before.
      delete data.change;
      if (options.internal?.answerFrom === undefined) delete data.answerFrom;
      if (options.internal?.sentFrom === undefined) delete data.sentFrom;
    }
    for (const [key, value] of Object.entries(options.internal ?? {})) {
      if (value === null) delete data[key];
    }
    const next = {
      text: checked.text ?? row.text,
      state,
      data: Object.keys(data).length > 0 ? JSON.stringify(data) : null,
      key: checked.key === undefined ? row.key : checked.key,
    };
    const updated = db
      .update(t.workRecords)
      .set({ ...next, updatedBy: by, updatedAt: now, closedAt, closedBy })
      .where(eq(t.workRecords.id, id))
      .returning()
      .get();
    const changed = next.text !== row.text || next.state !== row.state || next.data !== row.data;
    if (changed) addVersion(db, updated, by, now, options.writer);
    if (checked.evidence) setEvidence(db, row, checked.evidence, now);
    // An item the owner put off is back once its session changes it, and off no more once closed. A
    // session's own notes (`internal` alone) change nothing for the owner.
    if (kind === 'question' || kind === 'action') {
      if (closedAt !== null) endPutOff(db, [id], 'gone', now);
      else if (by === 'agent' && Object.keys(body).length > 0 && (changed || checked.evidence)) {
        endPutOff(db, [id], 'session', now);
      }
    }
    return getRecord(db, id);
  });
}

/** Moves a record to one of its kind's closing states (a RecordClose). */
export function closeRecord(
  db: Db,
  id: string,
  input: unknown,
  by: RecordAuthor,
  options: WriteOptions = {},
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
  return updateRecord(db, id, patch, by, options);
}

/** Why Vitrine dropped a session's open questions and action items (closedWhy). */
export const SESSION_ARCHIVED = 'the session was archived';
export const SESSION_REMOVED = 'the session was removed';

/**
 * Drops the open questions and action items of these sessions, as Vitrine, with why (a session
 * archived or removed: nobody answers them there any more). A state change like any other: the
 * owner can reopen one; nothing is deleted. Returns the sessions whose records changed.
 */
export function dropOpenTodos(
  db: Db,
  sessionIds: readonly string[],
  why: string,
  now = Date.now(),
): string[] {
  if (sessionIds.length === 0) return [];
  return atomic(db, () => {
    const rows = db
      .select({ id: t.workRecords.id, sessionId: t.workRecords.sessionId })
      .from(t.workRecords)
      .where(
        and(
          inArray(t.workRecords.sessionId, [...sessionIds]),
          inArray(t.workRecords.kind, ['question', 'action']),
          isNull(t.workRecords.closedAt),
        ),
      )
      .all();
    const changed = new Set<string>();
    for (const row of rows) {
      updateRecord(db, row.id, { state: 'dropped' }, 'system', {
        now,
        internal: { closedVia: 'archived' satisfies ClosedVia, closedWhy: why },
      });
      changed.add(row.sessionId);
    }
    return [...changed];
  });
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

/**
 * What narrows a read of one kind of records to these sessions, or to every one: with the session
 * named, the index on session and kind finds them, where the kind alone reads the whole table.
 */
export const ofSessions = (db: Db, ids?: readonly string[] | null) =>
  inArray(
    t.workRecords.sessionId,
    ids ? [...ids] : db.select({ id: t.sessions.id }).from(t.sessions),
  );

/** When a question's session went on without its answer; null for one that waits. */
export const wentOnAt = sql`json_extract(${t.workRecords.data}, '$.wentOn.at')`;

/** Open records of a kind per session (of those sessions, or all), for the board: questions, action items. */
export function openCounts(
  db: Db,
  kind: RecordKind,
  ids?: readonly string[],
  only?: SQL,
): Map<string, number> {
  const rows = db
    .select({ sessionId: t.workRecords.sessionId })
    .from(t.workRecords)
    .where(
      and(ofSessions(db, ids), eq(t.workRecords.kind, kind), isNull(t.workRecords.closedAt), only),
    )
    .all();
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.sessionId, (counts.get(row.sessionId) ?? 0) + 1);
  return counts;
}

/**
 * Open questions that wait on the owner, per session, for the board. One its session went on
 * without stays open and answerable (To do keeps it apart), and holds nothing up.
 */
export const openQuestionCounts = (db: Db, ids?: readonly string[]): Map<string, number> =>
  openCounts(db, 'question', ids, isNull(wentOnAt));

/** A version row as the record it was then. */
function versionOf(row: RecordRow, v: VersionRow, evidence: number[]): RecordVersion | null {
  const record = toRecord(
    {
      ...row,
      state: v.state,
      text: v.text,
      data: v.data,
      updatedAt: v.at,
      updatedBy: v.author,
    },
    evidence,
  );
  return record
    ? { n: v.n, at: v.at, by: authorOf(v.author) ?? 'agent', sessionId: v.sessionId, record }
    : null;
}

/** Every version of a record, oldest first; null when there is no such record. */
export function listVersions(db: Db, id: string): RecordVersion[] | null {
  const row = db.select().from(t.workRecords).where(eq(t.workRecords.id, id)).get();
  if (!row) return null;
  const evidence = evidenceOf(db, [id]).get(id) ?? [];
  return db
    .select()
    .from(t.workRecordVersions)
    .where(eq(t.workRecordVersions.recordId, id))
    .orderBy(asc(t.workRecordVersions.n))
    .all()
    .flatMap((v) => versionOf(row, v, evidence) ?? []);
}

/** How many versions each record has. */
export function versionCounts(db: Db, ids: string[]): Map<string, number> {
  const out = new Map<string, number>();
  if (ids.length === 0) return out;
  const rows = db
    .select({ id: t.workRecordVersions.recordId, n: max(t.workRecordVersions.n) })
    .from(t.workRecordVersions)
    .where(inArray(t.workRecordVersions.recordId, ids))
    .groupBy(t.workRecordVersions.recordId)
    .all();
  for (const r of rows) out.set(r.id, r.n ?? 1);
  return out;
}

/** The newest record of a kind with this key among these sessions, any state. */
export function findByKey(
  db: Db,
  sessionIds: string[],
  kind: RecordKind,
  key: string,
): WorkRecord | null {
  if (sessionIds.length === 0) return null;
  const row = db
    .select({ id: t.workRecords.id })
    .from(t.workRecords)
    .where(
      and(
        inArray(t.workRecords.sessionId, sessionIds),
        eq(t.workRecords.kind, kind),
        eq(t.workRecords.key, key.toLowerCase()),
      ),
    )
    .orderBy(desc(t.workRecords.updatedAt))
    .get();
  return row ? getRecord(db, row.id) : null;
}
