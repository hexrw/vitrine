// What the owner answered a session, and changing one of those answers (docs/questions.md,
// "Changing an answer"). An answer the session has heard is changed by a new one: the question
// stays answered, the answer before it is kept in its data (`earlier`, oldest first; every step is
// a version of the record too), and the session is told that the owner changed their mind, the way
// any answer travels (src/core/answers.ts: typed in now, or with the next prompt). Nothing here
// claims the session forgets the first answer or undoes what it did with it.
//
// A question of Claude Code's own card (AskUserQuestion) has no record: the transcript holds it.
// Its first change makes one, answered as it was, and changes that.
import { existsSync } from 'node:fs';
import { and, eq, sql } from 'drizzle-orm';
import type {
  AnswerFixed,
  AnswerFrom,
  AnswerVia,
  AskedQuestion,
  GivenAnswer,
  HumanDecision,
  QuestionRecord,
  SentFrom,
  SessionStatus,
} from '../shared/types.ts';
import {
  AnswerError,
  delivery,
  goneSessions,
  guard,
  hostedFor,
  type KeptAnswer,
  question,
  refOf,
  WHY_MAX,
  written,
} from './answers.ts';
import { atomic, type Db } from './db.ts';
import { sessionDecisions } from './decisions.ts';
import { isLeftOut } from './moves.ts';
import { createRecord, getRecord, listRecords, recordData, updateRecord } from './records.ts';
import { clip } from './redact.ts';
import * as t from './schema.ts';
import { getSession } from './store.ts';

/** The most options a question's record holds, and the longest of them (records.ts). */
const OPTIONS_MAX = 10;
const OPTION_MAX = 200;
/** A question of Claude Code's own card: its decision's row and its place in the card. */
const ASK = /^ask-(\d{1,15})-(\d{1,2})$/;
const CHANGE_ID = /^[\w-]{8,64}$/;

/** What a change is refused with, in words. */
export const FIXED_WORDS: Record<AnswerFixed, string> = {
  waiting: 'the session has not heard this answer yet: edit it or withdraw it',
  'no-answer': 'this question was closed without an answer',
  acted: 'a permission cannot be changed: the command has run, or it did not',
  plan: 'a plan’s approval cannot be changed: stop the session and write what to do instead',
  moved: 'the session is on another computer now: change it there',
  folder: 'the folder the session ran in is gone, so it takes no prompt any more',
};

// ------------------------------------------------------------------ what cannot be changed

/** Why nothing reaches this session any more; null when a prompt still can. */
export function sessionFixed(db: Db, sessionId: string): 'moved' | 'folder' | null {
  if (isLeftOut(db, sessionId)) return 'moved';
  const gone = goneSessions(db, [sessionId]).get(sessionId);
  if (gone === 'folder') return 'folder';
  // An archived one can be brought back, but not into a folder that is gone.
  if (gone !== 'archived') return null;
  const cwd = getSession(db, sessionId)?.cwd ?? hostedFor(db, sessionId)?.cwd ?? null;
  return cwd !== null && !existsSync(cwd) ? 'folder' : null;
}

/** Why this question's answer cannot be changed, its session aside. */
function questionFixed(q: QuestionRecord): AnswerFixed | null {
  if (q.state !== 'answered') return 'no-answer';
  const at = q.delivery?.state;
  return at === 'waiting' || at === 'sending' ? 'waiting' : null;
}

/** Why an answered question's answer cannot be changed; null when it can. */
export function answerFixed(
  db: Db,
  q: QuestionRecord,
  sessions = new Map<string, AnswerFixed | null>(),
): AnswerFixed | null {
  const own = questionFixed(q);
  if (own) return own;
  const known = sessions.get(q.sessionId);
  if (known !== undefined) return known;
  const fixed = sessionFixed(db, q.sessionId);
  sessions.set(q.sessionId, fixed);
  return fixed;
}

// ------------------------------------------------------------------ the list

/** When the answer that stands now was given. */
const givenAt = (q: QuestionRecord): number => q.change?.at ?? q.closedAt ?? q.updatedAt;

/** The words of a decision that is no question: what was asked, and what the owner said. */
const DECIDED: Partial<Record<HumanDecision['outcome'], string>> = {
  approved: 'Allowed',
  rejected: 'Not allowed',
};
const PLANNED: Partial<Record<HumanDecision['outcome'], string>> = {
  approved: 'Approved',
  rejected: 'Sent back',
};

/** A question as its record would be, for what only the transcript holds. */
function unrecorded(
  sessionId: string,
  id: string,
  text: string,
  answer: string,
  at: number,
  asked?: AskedQuestion,
): QuestionRecord {
  const options = asked ? optionsOf(asked) : [];
  return {
    id,
    sessionId,
    kind: 'question',
    state: 'answered',
    text,
    evidence: [],
    position: 0,
    createdBy: 'agent',
    updatedBy: 'owner',
    createdAt: at,
    updatedAt: at,
    closedAt: at,
    closedBy: 'owner',
    defaultAction: null,
    answer,
    options: options.map((o) => o.label),
    choices: options.map((o) => ({ ...o, tip: null, attachments: [] })),
    multiple: asked?.multiSelect === true,
    delivery: null,
    settledBy: 'owner',
    closedWhy: null,
    answerFrom: 'claude',
  };
}

/** The options of a card's question as a record takes them: each once, none too long. */
function optionsOf(q: AskedQuestion): { label: string; detail: string | null }[] {
  const out = new Map<string, string | null>();
  for (const o of q.options) {
    const label = o.label.trim().slice(0, OPTION_MAX).trim();
    if (label && !out.has(label) && out.size < OPTIONS_MAX) {
      out.set(label, o.description?.trim() || null);
    }
  }
  return [...out].map(([label, detail]) => ({ label, detail }));
}

/** The call and question a record was made from (Claude Code's own card); null for any other. */
function askOf(db: Db, id: string): { id: string; n: number } | null {
  const ask = recordData(db, id).ask as { call?: unknown; n?: unknown } | undefined;
  return typeof ask?.call === 'string' && typeof ask.n === 'number'
    ? { id: ask.call, n: ask.n }
    : null;
}

/** The call ids of the decisions listed: HumanDecision does not say them. */
function callIds(db: Db, sessionId: string): Map<number, string> {
  return new Map(
    db
      .select({ id: t.activityDecisions.id, key: t.activityDecisions.key })
      .from(t.activityDecisions)
      .where(eq(t.activityDecisions.sessionId, sessionId))
      .all()
      .map((r) => [r.id, r.key]),
  );
}

/**
 * What the owner answered this session, newest first: its questions on record that closed, the
 * questions of Claude Code's own cards, and the permissions and plans they decided there.
 */
export function givenAnswers(db: Db, sessionId: string): GivenAnswer[] {
  const session = sessionFixed(db, sessionId);
  const known = new Map<string, AnswerFixed | null>([[sessionId, session]]);
  const out: GivenAnswer[] = [];
  const recorded = new Set<string>();
  for (const q of listRecords(db, sessionId)) {
    if (q.kind !== 'question' || q.closedAt === null) continue;
    const call = askOf(db, q.id);
    if (call) recorded.add(`${call.id}\n${call.n}`);
    out.push({
      id: q.id,
      kind: call ? 'dialog' : 'question',
      ref: refOf(q),
      question: q,
      at: givenAt(q),
      fixed: answerFixed(db, q, known),
      call,
    });
  }
  const status = (getSession(db, sessionId)?.status ?? null) as SessionStatus | null;
  const calls = callIds(db, sessionId);
  for (const d of sessionDecisions(db, { id: sessionId, status, waitingFor: null })) {
    const at = d.at ?? d.askedAt;
    const call = calls.get(d.id);
    if (at === null || !call) continue;
    if (d.kind === 'question') {
      d.questions.forEach((asked, n) => {
        if (!asked.answer || recorded.has(`${call}\n${n}`)) return;
        const id = `ask-${d.id}-${n}`;
        out.push({
          id,
          kind: 'dialog',
          ref: null,
          question: unrecorded(sessionId, id, asked.question, asked.answer, at, asked),
          at,
          fixed: session,
          call: { id: call, n },
        });
      });
      continue;
    }
    if (d.kind !== 'permission' && d.kind !== 'plan') continue;
    const said = (d.kind === 'plan' ? PLANNED : DECIDED)[d.outcome];
    if (!said) continue;
    const id = `${d.kind}-${d.id}`;
    const asks = [d.kind === 'permission' ? d.tool : null, d.action ?? d.text]
      .filter(Boolean)
      .join(': ');
    out.push({
      id,
      kind: d.kind,
      ref: null,
      question: unrecorded(
        sessionId,
        id,
        asks || d.kind,
        d.feedback ? `${said}: ${d.feedback}` : said,
        at,
      ),
      at,
      fixed: d.kind === 'plan' ? 'plan' : 'acted',
      call: { id: call, n: 0 },
    });
  }
  return out.sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));
}

/** One given answer by its id (GivenAnswer.id); null when there is none. */
export function givenAnswer(db: Db, ref: string): GivenAnswer | null {
  const ask = ASK.exec(ref);
  const row = ask
    ? db
        .select({ sessionId: t.activityDecisions.sessionId })
        .from(t.activityDecisions)
        .where(eq(t.activityDecisions.id, Number(ask[1])))
        .get()
    : /^[\w-]{1,64}$/.test(ref)
      ? getRecord(db, ref)
      : null;
  if (!row) return null;
  return givenAnswers(db, row.sessionId).find((g) => g.id === ref) ?? null;
}

// ------------------------------------------------------------------ changing

/** The record of a question of Claude Code's own card, made now unless a change made it before. */
function recordOfAsk(db: Db, decision: number, n: number): QuestionRecord {
  const none = () => new AnswerError(`no question ask-${decision}-${n}`, 404);
  const row = db
    .select({ sessionId: t.activityDecisions.sessionId, key: t.activityDecisions.key })
    .from(t.activityDecisions)
    .where(eq(t.activityDecisions.id, decision))
    .get();
  if (!row) throw none();
  const made = db
    .select({ id: t.workRecords.id })
    .from(t.workRecords)
    .where(
      and(
        eq(t.workRecords.sessionId, row.sessionId),
        eq(t.workRecords.kind, 'question'),
        sql`json_extract(${t.workRecords.data}, '$.ask.call') = ${row.key}`,
        sql`json_extract(${t.workRecords.data}, '$.ask.n') = ${n}`,
      ),
    )
    .get();
  if (made) return question(db, made.id);
  const given = givenAnswers(db, row.sessionId).find((g) => g.id === `ask-${decision}-${n}`);
  if (!given) throw none();
  const q = given.question;
  const record = guard(() =>
    createRecord(
      db,
      row.sessionId,
      {
        kind: 'question',
        text: q.text,
        ...((q.choices ?? []).length > 0
          ? { choices: (q.choices ?? []).map(({ label, detail }) => ({ label, detail })) }
          : {}),
        multiple: q.multiple,
        state: 'answered',
        answer: q.answer,
      },
      'owner',
      { now: given.at },
    ),
  );
  if (!record) throw none();
  return written(
    updateRecord(db, record.id, {}, 'owner', {
      now: given.at,
      internal: { ask: { call: row.key, n }, answerFrom: 'claude' satisfies AnswerFrom },
    }),
    record.id,
  );
}

export interface ChangeInput {
  text: string;
  why?: string | null;
  via: AnswerVia;
  /** One per press: the same again changes nothing. */
  id: string;
  from?: AnswerFrom | null;
  sentFrom?: SentFrom | null;
}

export interface Changed {
  record: QuestionRecord;
  /** False when this very change was taken before: nothing is sent again. */
  first: boolean;
}

/**
 * Changes an answer the session has heard, as the owner: the new one stands, `sending` when it
 * goes now (deliverNow sends it) or `waiting` for the next prompt, and the one before is kept. `ref`
 * is a record's id, or a question of Claude Code's own card (GivenAnswer.id). Refused for what
 * cannot be changed (AnswerFixed) and for the words that stand already.
 */
export function changeAnswer(db: Db, ref: string, input: ChangeInput, now = Date.now()): Changed {
  if (!CHANGE_ID.test(input.id)) throw new AnswerError('a change needs its id', 400);
  const why = input.why?.trim() || null;
  if (why && why.length > WHY_MAX) {
    throw new AnswerError(`why: at most ${WHY_MAX} characters`, 400);
  }
  const text = input.text.trim();
  if (!text) throw new AnswerError('answer: expected some text', 400);
  return atomic(db, () => {
    const ask = ASK.exec(ref);
    const q = ask ? recordOfAsk(db, Number(ask[1]), Number(ask[2])) : question(db, ref);
    const data = recordData(db, q.id);
    const earlier = (data.earlier ?? []) as KeptAnswer[];
    const change = (data.change ?? null) as KeptAnswer['change'];
    if ([change, ...earlier.map((e) => e.change)].some((c) => c?.id === input.id)) {
      return { record: q, first: false };
    }
    const fixed = answerFixed(db, q);
    if (fixed) throw new AnswerError(FIXED_WORDS[fixed], 409);
    if (text === q.answer) throw new AnswerError('that is the answer already', 400);
    const before: KeptAnswer = {
      answer: q.answer,
      at: givenAt(q),
      from: q.answerFrom ?? null,
      delivery: q.delivery ?? null,
      change,
    };
    const record = written(
      guard(() =>
        updateRecord(db, q.id, { answer: text }, 'owner', {
          now,
          internal: {
            earlier: [...earlier, before],
            change: { id: input.id, at: now, why },
            answerFrom: input.from ?? null,
            sentFrom: input.sentFrom ?? null,
            delivery: delivery(input.via, input.via === 'now' ? 'sending' : 'waiting', now),
          },
        }),
      ),
      q.id,
    );
    return { record, first: true };
  });
}

// ------------------------------------------------------------------ in words

/** One given answer on a line, for `vitrine answers` and the master's list. */
export function givenLine(g: GivenAnswer, max = 200): string {
  const q = g.question;
  const head = `${g.ref ?? g.kind}  ${clip(q.text, max)}`;
  if (g.fixed === 'no-answer') {
    return `${head}: ${q.state}${q.closedWhy ? `, ${clip(q.closedWhy, max)}` : ''}`;
  }
  const before = q.earlier?.at(-1);
  const said = q.answer ? `"${clip(q.answer, max)}"` : 'marked answered, without words';
  const was = before
    ? ` (changed; before: ${before.answer ? `"${clip(before.answer, max)}"` : 'no words'})`
    : '';
  return `${head}: ${said}${was}`;
}
