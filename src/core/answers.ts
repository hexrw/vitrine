// The owner's answers, given from Vitrine, to the questions a session recorded (`vitrine
// question`). An answer closes its question as answered, in the owner's words, and carries how it
// travels to the session (AnswerDelivery in src/shared/types.ts), every step a version of the
// record:
//   now   typed into the session's terminal as a prompt (src/server/answer-routes.ts, `vitrine
//         answer --now`): kept first as `sending`, then `sent`, or, when it cannot be sent, kept
//         for the next prompt with the reason (`failed`); never lost.
//   next  kept as `waiting` until the owner's next prompt to that session: Vitrine's prompt hook
//         adds it to that prompt as context, once, and marks it `delivered`.
// The prompt hook also marks a `sent` answer delivered when it sees the prompt that carries it.
// One that comes late brings, after the owner's words, what the session needs to remember
// (late-answers.ts); one in time is sent as it always was.
// An answer still waiting can be edited, sent now, or withdrawn (the question opens again; a changed
// answer, src/core/changed-answers.ts, gives way to the one before it). One
// waiting for a session that is gone (archived, or the folder it ran in removed) waits for no
// prompt: it is no open item, and To do and `vitrine action list` show it apart (goneSessions).
import { existsSync } from 'node:fs';
import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { claim } from '../hooks/state.ts';
import type {
  AnswerDelivery,
  AnswerFrom,
  AnswerGone,
  AnswerVia,
  QuestionRecord,
  SentFrom,
} from '../shared/types.ts';
import { atomic, type Db } from './db.ts';
import type { HostedRow } from './hosted.ts';
import { raiseQuietly } from './inbox.ts';
import { LATE_CONTEXT_MAX, LATE_HEAD, lateOf, lateText } from './late-answers.ts';
import { unarchive } from './lifecycle.ts';
import {
  getRecord,
  ofSessions,
  RecordError,
  recordData,
  updateRecord,
  versionCounts,
} from './records.ts';
import * as t from './schema.ts';
import { sentByCommand } from './session-sends.ts';

/** Why an answer cannot be given or changed; `status` is the HTTP status it means. */
export class AnswerError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409,
  ) {
    super(message);
  }
}

/** An answer `sending` longer than this is taken to have been cut off, and waits again. */
export const SENDING_STALE_MS = 5 * 60_000;
/** The most of a question's text a prompt quotes. */
const QUOTE_MAX = 300;
/** The most of the owner's reason for a changed answer. */
export const WHY_MAX = 500;

/** A question's short name in its session (q1), as card.ts names it; not imported, as card.ts reads the store. */
export const refOf = (q: QuestionRecord) => `q${q.position}`;

const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

export function question(db: Db, id: string): QuestionRecord {
  const record = /^[\w-]{1,64}$/.test(id) ? getRecord(db, id) : null;
  if (record?.kind !== 'question') throw new AnswerError(`no question ${id}`, 404);
  return record;
}

/** The question as it is after a write, which only fails when it vanished meanwhile. */
export function written(record: ReturnType<typeof updateRecord>, id: string): QuestionRecord {
  if (record?.kind !== 'question') throw new AnswerError(`no question ${id}`, 404);
  return record;
}

export const delivery = (
  via: AnswerVia,
  state: AnswerDelivery['state'],
  at: number,
  failed: AnswerDelivery['failed'] = null,
  wait: AnswerDelivery['wait'] = null,
): AnswerDelivery => ({ via, state, at, failed, ...(wait ? { wait } : {}) });

/** Whether a call of the session waits for this question's answer now (question_waits). */
export function isHeld(db: Db, id: string, now = Date.now()): boolean {
  const row = db
    .select({ until: t.questionWaits.until })
    .from(t.questionWaits)
    .where(eq(t.questionWaits.recordId, id))
    .get();
  return row !== undefined && row.until > now;
}

/** Bad text (empty, too long) becomes a 400. */
export function guard<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof RecordError) throw new AnswerError(error.message, 400);
    throw error;
  }
}

/** Whether an answer still waits: kept for the next prompt, or being sent now. */
export const undelivered = (r: QuestionRecord): boolean =>
  r.state === 'answered' && (r.delivery?.state === 'waiting' || r.delivery?.state === 'sending');

/**
 * Answers an open question as the owner: it closes as answered with the text, `sending` when it
 * goes now (deliverNow sends it), `waiting` for the next prompt. While a call of the session
 * waits for it (ask_owner, `vitrine question --wait`), it is `waiting` and held for that call,
 * which takes it (takeHeld); deliverNow leaves it alone, and the next prompt carries it only when
 * the call never took it.
 */
export function giveAnswer(
  db: Db,
  id: string,
  text: string,
  via: AnswerVia,
  now = Date.now(),
  from: AnswerFrom | null = null,
  sentFrom: SentFrom | null = null,
): QuestionRecord {
  return atomic(db, () => {
    const q = question(db, id);
    if (q.state !== 'open') throw new AnswerError(`${refOf(q)} is ${q.state} already`, 409);
    return written(
      guard(() =>
        updateRecord(db, id, { state: 'answered', answer: text }, 'owner', {
          now,
          internal: {
            delivery: isHeld(db, id, now)
              ? delivery(via, 'waiting', now, null, 'held')
              : delivery(via, via === 'now' ? 'sending' : 'waiting', now),
            answerFrom: from,
            sentFrom,
          },
        }),
      ),
      id,
    );
  });
}

function waitingOne(db: Db, id: string): QuestionRecord {
  const q = question(db, id);
  if (q.state !== 'answered' || q.delivery?.state !== 'waiting') {
    throw new AnswerError(`the answer to ${refOf(q)} does not wait any more`, 409);
  }
  return q;
}

/** Changes the text of an answer that still waits for the next prompt. */
export function editAnswer(db: Db, id: string, text: string, now = Date.now()): QuestionRecord {
  return atomic(db, () => {
    waitingOne(db, id);
    return written(
      guard(() => updateRecord(db, id, { answer: text }, 'owner', { now })),
      id,
    );
  });
}

/** An answer the owner has changed since, as the question's data keeps it (`earlier`). */
export interface KeptAnswer {
  answer: string | null;
  at: number;
  from: AnswerFrom | null;
  /** How it had gone to the session, and the change it was itself: back with it when it stands again. */
  delivery: AnswerDelivery | null;
  change: { id: string; at: number; why: string | null } | null;
}

/**
 * Withdraws an answer that still waits: the question is open again, as before the answer; a
 * changed answer gives way to the one before it, which the session knows, and the question stays
 * answered. The session never heard of it, so the prompt hook is told not to report the change.
 */
export function withdrawAnswer(db: Db, id: string, now = Date.now()): QuestionRecord {
  return atomic(db, () => {
    const waits = waitingOne(db, id);
    const earlier = waits.change ? ((recordData(db, id).earlier ?? []) as KeptAnswer[]) : [];
    const before = earlier.at(-1);
    const q = written(
      before
        ? updateRecord(db, id, { answer: before.answer }, 'owner', {
            now,
            internal: {
              delivery: before.delivery,
              answerFrom: before.from,
              sentFrom: null,
              change: before.change,
              earlier: earlier.length > 1 ? earlier.slice(0, -1) : null,
            },
          })
        : updateRecord(db, id, { state: 'open', answer: null }, 'owner', {
            now,
            internal: { delivery: null },
          }),
      id,
    );
    const n = versionCounts(db, [id]).get(id) ?? 1;
    claim(q.sessionId, `o-${id}-${n}`);
    return q;
  });
}

/** Moves an answer that waits to `sending`, as the owner asked it sent now. */
export function startSending(db: Db, id: string, now = Date.now()): QuestionRecord {
  return atomic(db, () => {
    const q = waitingOne(db, id);
    return written(
      updateRecord(db, id, {}, 'owner', {
        now,
        internal: { delivery: delivery('now', 'sending', now, q.delivery?.failed ?? null) },
      }),
      id,
    );
  });
}

/** It was typed into the session and submitted. */
export function markSent(db: Db, id: string, now = Date.now()): QuestionRecord | null {
  return atomic(db, () => {
    const q = question(db, id);
    if (q.delivery?.state !== 'sending') return null;
    return written(
      updateRecord(db, id, {}, 'system', {
        now,
        internal: { delivery: delivery('now', 'sent', now, q.delivery.failed) },
      }),
      id,
    );
  });
}

/** It could not be sent now: it waits for the next prompt, with the reason. */
export function sendFailed(
  db: Db,
  id: string,
  reason: string,
  now = Date.now(),
): QuestionRecord | null {
  const failed = atomic(db, () => {
    const q = question(db, id);
    if (q.delivery?.state !== 'sending') return null;
    return written(
      updateRecord(db, id, {}, 'system', {
        now,
        internal: {
          delivery: delivery('next', 'waiting', now, { at: now, reason: clip(reason, 300) }),
        },
      }),
      id,
    );
  });
  // The owner thinks it answered: the Inbox says it did not reach the session yet.
  if (failed) {
    raiseQuietly(
      db,
      {
        kind: 'answer',
        title: `Could not send the answer to “${failed.text}”`,
        body: `${clip(reason, 300)}. It waits for the session’s next prompt.`,
        about: { type: 'todo', id },
        key: `answer:${id}`,
      },
      { now },
    );
  }
  return failed;
}

// ------------------------------------------------------------------- reading

/** Answered questions whose answer has not reached the session yet, oldest first. */
export function undeliveredAnswers(db: Db, sessionId?: string): QuestionRecord[] {
  const state = sql`json_extract(${t.workRecords.data}, '$.delivery.state')`;
  return db
    .select({ id: t.workRecords.id })
    .from(t.workRecords)
    .where(
      and(
        eq(t.workRecords.kind, 'question'),
        eq(t.workRecords.state, 'answered'),
        isNotNull(t.workRecords.data),
        sql`${state} in ('waiting', 'sending')`,
        sessionId === undefined ? undefined : eq(t.workRecords.sessionId, sessionId),
      ),
    )
    .orderBy(asc(t.workRecords.updatedAt))
    .all()
    .map((r) => getRecord(db, r.id))
    .filter((r): r is QuestionRecord => r?.kind === 'question' && undelivered(r));
}

/**
 * The sessions among these that answers can no longer reach: archived (the session or the hosted
 * session that runs it last), or the folder it ran in is gone (a worktree removed, a temporary
 * folder cleared). A session whose folder is not known is not gone.
 */
export function goneSessions(db: Db, sessionIds: readonly string[]): Map<string, AnswerGone> {
  const out = new Map<string, AnswerGone>();
  const ids = [...new Set(sessionIds)];
  if (ids.length === 0) return out;
  const hosted = new Map<string, { archivedAt: number | null; cwd: string }>();
  for (const h of db
    .select({
      claude: t.hostedSessions.claudeSessionId,
      archivedAt: t.hostedSessions.archivedAt,
      cwd: t.hostedSessions.cwd,
    })
    .from(t.hostedSessions)
    .where(inArray(t.hostedSessions.claudeSessionId, ids))
    .orderBy(asc(t.hostedSessions.updatedAt))
    .all()) {
    if (h.claude) hosted.set(h.claude, { archivedAt: h.archivedAt, cwd: h.cwd });
  }
  for (const r of db
    .select({ id: t.sessions.id, archived: t.sessions.archived, cwd: t.sessions.cwd })
    .from(t.sessions)
    .where(inArray(t.sessions.id, ids))
    .all()) {
    const h = hosted.get(r.id);
    const cwd = r.cwd ?? h?.cwd ?? null;
    if (r.archived !== 0 || (h?.archivedAt ?? null) !== null) out.set(r.id, 'archived');
    else if (cwd && !existsSync(cwd)) out.set(r.id, 'folder');
  }
  return out;
}

/** How many answers wait for each session's next prompt (or are being sent). */
export function waitingCounts(db: Db, sessionIds?: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  if (sessionIds && sessionIds.length === 0) return out;
  const state = sql`json_extract(${t.workRecords.data}, '$.delivery.state')`;
  const rows = db
    .select({ sessionId: t.workRecords.sessionId, n: sql<number>`count(*)` })
    .from(t.workRecords)
    .where(
      and(
        ofSessions(db, sessionIds),
        eq(t.workRecords.kind, 'question'),
        eq(t.workRecords.state, 'answered'),
        isNotNull(t.workRecords.data),
        sql`${state} in ('waiting', 'sending')`,
      ),
    )
    .groupBy(t.workRecords.sessionId)
    .all();
  for (const row of rows) out.set(row.sessionId, row.n);
  return out;
}

// ------------------------------------------------------------------ the words

/** The start of a prompt that carries an answer sent now; the hook knows it by this. */
const PROMPT_HEAD = 'Vitrine: the owner answers your question';
/** The same for one the owner changed, after the session had heard the answer before it. */
const CHANGED_HEAD = 'Vitrine: the owner changed their answer to your question';
const PROMPT_MARK = new RegExp(
  `^(?:${PROMPT_HEAD}|${CHANGED_HEAD}) \\S+ \\(record ([\\w-]{8,64})\\)`,
  'gm',
);

/** Text on one line, cut. */
const oneLine = (text: string, n: number) => clip(text.replace(/\s+/g, ' ').trim(), n);

/** What the session is told of the answer a changed one replaces, and of why. */
function changedFrom(q: QuestionRecord): string {
  const before = q.earlier?.at(-1)?.answer;
  const was = before
    ? `Their answer before: "${oneLine(before, QUOTE_MAX)}".`
    : 'Before, they had marked it answered, without words.';
  return q.change?.why ? `${was} Why they changed it: "${oneLine(q.change.why, WHY_MAX)}".` : was;
}

/** What to do about an answer that changed; the session cannot un-know the one before. */
const GO_BY_NEW =
  'Go by the new answer. Work done on the one before may need redoing: check it, and say what you redo and what cannot be undone.';

/**
 * The prompt typed into the session for an answer sent now: which question (its short name, id
 * and text), the answer, and that it comes from the owner through Vitrine. One line when the
 * answer is one line. `late`: what follows the answer when it comes late (lateText).
 */
export function answerPrompt(q: QuestionRecord, late: string | null = null): string {
  return late ? `${promptWords(q)}\n\n${late}` : promptWords(q);
}

function promptWords(q: QuestionRecord): string {
  if (q.change) {
    const told = `${CHANGED_HEAD} ${refOf(q)} (record ${q.id}), "${oneLine(q.text, QUOTE_MAX)}". ${GO_BY_NEW} ${changedFrom(q)}`;
    const now = q.answer ?? '';
    return now.includes('\n')
      ? `${told} Their new answer, in their own words:\n\n${now}`
      : `${told} Their new answer: ${now}`;
  }
  const head = `${PROMPT_HEAD} ${refOf(q)} (record ${q.id}), "${oneLine(q.text, QUOTE_MAX)}"`;
  const answer = q.answer ?? '';
  return answer.includes('\n')
    ? `${head}. Their answer, in their own words:\n\n${answer}`
    : `${head}. Their answer: ${answer}`;
}

/** The record ids of the answers a prompt carries (answerPrompt). */
export function promptAnswers(prompt: string): string[] {
  return [...prompt.matchAll(PROMPT_MARK)].flatMap((m) => (m[1] ? [m[1]] : []));
}

/**
 * The owner's words alone of a prompt that answerPrompt made: without the question, which the session
 * wrote, and what follows a late answer. Another prompt as it is; '' when the question itself holds
 * what an answer begins with, so that the two cannot be told apart.
 */
export function answerAlone(prompt: string): string {
  if (!prompt.startsWith(PROMPT_HEAD) && !prompt.startsWith(CHANGED_HEAD)) return prompt;
  const [start, other] = prompt.matchAll(/Their (?:new )?answer(?:, in their own words)?:/g);
  if (!start || other) return '';
  const answer = prompt.slice(start.index + start[0].length);
  const late = answer.indexOf(`\n\n${LATE_HEAD}`);
  return late < 0 ? answer : answer.slice(0, late);
}

/** What the prompt hook adds to the owner's prompt for the answers that waited for it. */
export function answersContext(answers: readonly QuestionRecord[]): string | null {
  if (answers.length === 0) return null;
  const lines = answers.map((q) => {
    const head = `- ${refOf(q)} (record ${q.id}), "${oneLine(q.text, QUOTE_MAX)}"`;
    return q.change
      ? `${head}: the owner changed their answer. ${changedFrom(q)}\n  Their new answer: ${q.answer ?? ''}`
      : `${head}: ${q.answer ?? ''}`;
  });
  return [
    `Vitrine, from the owner: ${answers.length === 1 ? 'an answer' : 'answers'} to your ` +
      `${answers.length === 1 ? 'question' : 'questions'}, sent with this prompt.`,
    ...lines,
    ...(answers.some((q) => q.change) ? [`Where an answer changed: ${GO_BY_NEW}`] : []),
    'These are the owner’s own words: act on them, and do not ask again.',
  ].join('\n');
}

/**
 * For the prompt hook, in one transaction: the answers sent now that this prompt carries are
 * delivered, and the answers waiting for this session's next prompt (and those cut off while
 * being sent) are delivered with it, as the context to add. Each that comes late has a note of
 * its own after the owner's words. Null when none waits.
 */
export function takeForPrompt(
  db: Db,
  sessionId: string,
  prompt: string,
  now = Date.now(),
): string | null {
  // Another session may send words that look like an answer: they deliver none.
  const named = promptAnswers(prompt);
  const carried = new Set(named.length > 0 && sentByCommand(db, sessionId, prompt) ? [] : named);
  return atomic(db, () => {
    const taken: QuestionRecord[] = [];
    for (const q of undeliveredAnswers(db, sessionId)) {
      if (carried.has(q.id)) continue;
      const d = q.delivery;
      if (!d) continue;
      if (d.state === 'sending' && now - d.at < SENDING_STALE_MS) continue;
      // Held for a call that still waits for it: that call takes it (src/core/questions.ts).
      if (d.wait === 'held' && isHeld(db, q.id, now)) continue;
      const done = updateRecord(db, q.id, {}, 'system', {
        now,
        internal: { delivery: delivery('next', 'delivered', now, d.failed) },
      });
      if (done?.kind === 'question') taken.push(done);
    }
    for (const id of carried) {
      const q = getRecord(db, id);
      if (q?.kind !== 'question' || q.sessionId !== sessionId) continue;
      const d = q.delivery;
      if (!d || d.state === 'delivered') continue;
      updateRecord(db, id, {}, 'system', {
        now,
        internal: { delivery: delivery('now', 'delivered', now, d.failed) },
      });
    }
    const late = taken.flatMap((q) => {
      const why = lateOf(db, q, now);
      return why ? [{ q, why }] : [];
    });
    const each = Math.floor(LATE_CONTEXT_MAX / Math.max(1, late.length));
    const notes = late.map(({ q, why }) => lateText(db, q, why, each, now));
    return [answersContext(taken), ...notes].filter(Boolean).join('\n') || null;
  });
}

// ------------------------------------------------------------------- sending

/** The hosted session that runs a Claude session: the newest record naming it. */
export function hostedFor(db: Db, sessionId: string): HostedRow | null {
  return (
    db
      .select()
      .from(t.hostedSessions)
      .where(eq(t.hostedSessions.claudeSessionId, sessionId))
      .orderBy(desc(t.hostedSessions.updatedAt))
      .get() ?? null
  );
}

/** How a prompt reaches a hosted session: wakes it when asleep, waits until Claude takes input. */
export interface PromptSender {
  prompt(hostedId: string, text: string): Promise<void>;
}

/** Why a session takes no answer now, or null when one may be typed into it. */
export function cannotSendNow(
  hosted: Pick<HostedRow, 'state'> | null,
  liveElsewhere: boolean,
): string | null {
  if (!hosted) return 'the session is not hosted by Vitrine';
  if (liveElsewhere && hosted.state !== 'running') {
    return 'the session runs in another terminal';
  }
  return null;
}

/**
 * Sends an answer that is `sending`: typed into its hosted session as a prompt (answerPrompt),
 * then `sent`; when that fails, it waits for the next prompt with the reason. An archived session
 * is brought back first, since it runs again. Answers the record as it ends up.
 */
export async function deliverNow(
  db: Db,
  id: string,
  sender: PromptSender,
  options: { liveElsewhere?: (sessionId: string) => boolean } = {},
): Promise<QuestionRecord> {
  const q = question(db, id);
  if (q.delivery?.state !== 'sending') return q;
  const hosted = hostedFor(db, q.sessionId);
  const why = cannotSendNow(hosted, options.liveElsewhere?.(q.sessionId) ?? false);
  if (why || !hosted) return sendFailed(db, id, why ?? 'not hosted') ?? question(db, id);
  // Typed into, it runs: an archived session comes back to the lists first.
  unarchive(db, [hosted.id]);
  try {
    // A sleeping session is woken through the daemon's wake queue, in its turn.
    const late = lateOf(db, q);
    await sender.prompt(hosted.id, answerPrompt(q, late && lateText(db, q, late)));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return sendFailed(db, id, reason) ?? question(db, id);
  }
  return markSent(db, id) ?? question(db, id);
}
