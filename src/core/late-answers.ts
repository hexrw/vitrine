// What a session keeps for an answer that comes late, and what it is sent with one
// (docs/questions.md, "A late answer"). A session that asked hours ago may have been compacted,
// may have slept, or went on with its default. So it can note, on its own question, what it will
// need to remember, and say that it went on without the answer; and a late answer carries the whole
// question, those notes and what the session recorded since. The answer itself travels as any other
// (answers.ts): this is the text that comes after it, said to be Vitrine's, never the owner's.
import { desc, eq } from 'drizzle-orm';
import { type Late, lateness, spanWords, timesWords } from '../shared/late-answer.ts';
import { typedWords } from '../shared/typed-words.ts';
import type { QuestionRecord, SessionNote, WorkRecord } from '../shared/types.ts';
import type { Db } from './db.ts';
import { RICH_LIMITS } from './question-rich.ts';
import { getRecord, listRecords, RecordError, updateRecord } from './records.ts';
import * as t from './schema.ts';
import { getSettings } from './settings.ts';
import { NOTHING_UNTRACKED } from './task-types.ts';

/** The most a late answer adds to a prompt typed into the session. */
export const LATE_PROMPT_MAX = 12_000;
/** The same for the answers that go with one prompt together, as a hook's words, which Claude Code cuts at 10,000. */
export const LATE_CONTEXT_MAX = 7000;
/** The decisions and checks since the question that are named. */
export const SINCE_SHOWN = 5;
/** The most of one of them. */
const SINCE_LINE = 200;

// ------------------------------------------------------------------- the notes

/** What a session may say of its own question. */
export type NoteKind = 'remember' | 'wentOn';

/** The note as it is stored; refused when it is empty or over its limit, never cut. */
export function sessionNote(kind: NoteKind, text: string, now = Date.now()): SessionNote {
  const name = kind === 'remember' ? 'remember' : 'went-on';
  const trimmed = typedWords(text).trim();
  if (!trimmed) throw new RecordError(`${name}: expected some text`);
  const most = RICH_LIMITS[kind];
  if (trimmed.length > most) {
    throw new RecordError(`${name}: at most ${most} characters (this is ${trimmed.length})`);
  }
  return { text: trimmed, at: now };
}

/**
 * A session's note on its own question, in place of the one before. Another session's question is
 * refused, whoever's words they are; so is one that closed without an answer, and going on without
 * an answer that has come. The question stays as it is: open, answerable, put off if it was.
 */
export function noteQuestion(
  db: Db,
  sessionId: string,
  id: string,
  kind: NoteKind,
  text: string,
  now = Date.now(),
): QuestionRecord {
  const q = getRecord(db, id);
  if (q?.kind !== 'question' || q.sessionId !== sessionId) {
    throw new RecordError('only a session’s own question takes its notes');
  }
  const ref = `q${q.position}`;
  if (kind === 'wentOn' && q.state !== 'open')
    throw new RecordError(`${ref} is ${q.state} already`);
  if (q.state !== 'open' && q.state !== 'answered') {
    throw new RecordError(`${ref} is ${q.state}: no answer comes any more`);
  }
  const note = sessionNote(kind, text, now);
  const done = updateRecord(db, id, {}, 'agent', { now, internal: { [kind]: note } });
  if (done?.kind !== 'question') throw new RecordError(`no question ${ref}`);
  return done;
}

// ------------------------------------------------------------------- lateness

/** Whether the session was put to sleep after this time. */
function sleptSince(db: Db, sessionId: string, at: number): boolean {
  const row = db
    .select({ sleptAt: t.hostedSessions.sleptAt })
    .from(t.hostedSessions)
    .where(eq(t.hostedSessions.claudeSessionId, sessionId))
    .orderBy(desc(t.hostedSessions.updatedAt))
    .get();
  return (row?.sleptAt ?? 0) > at;
}

/** Why an answer that reaches its session now comes late (lateness); null when it does not. */
export const lateOf = (db: Db, q: QuestionRecord, now = Date.now()): Late | null =>
  lateness(q, now, {
    afterMinutes: getSettings(db).answerLateAfterMinutes,
    slept: sleptSince(db, q.sessionId, q.createdAt),
  });

// ------------------------------------------------------------------- the words

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();
const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

/**
 * Text that is not Vitrine's own, each line marked as quoted: whatever it says, no line of it can
 * pass for one of Vitrine's, such as the first line of another answer.
 */
const quoted = (text: string) =>
  text
    .split('\n')
    .map((line) => `> ${line}`.trimEnd())
    .join('\n');

/** How much of the question's supporting text is kept, the whole first; the session's notes always are. */
const CUTS = [
  { text: Infinity, detail: Infinity, tip: Infinity, explain: Infinity, fallback: Infinity },
  { text: Infinity, detail: 1200, tip: Infinity, explain: 250, fallback: 600 },
  { text: 600, detail: 300, tip: 0, explain: 0, fallback: 200 },
] as const;

type Cut = (typeof CUTS)[number];

/** The question as it was asked, every option with its tip and explanation. */
function asked(q: QuestionRecord, cut: Cut): string[] {
  const some = (text: string | null | undefined, n: number) =>
    text?.trim() && n > 0 ? clip(text.trim(), n) : null;
  const options = (q.options ?? []).map((label, i) => {
    const choice = q.choices?.find((c) => c.label === label);
    const tip = some(choice?.tip, cut.tip);
    const explain = some(choice?.detail, cut.explain);
    return [`${i + 1}. ${label}${tip ? `: ${tip}` : ''}`, ...(explain ? [explain] : [])].join('\n');
  });
  const detail = some(q.detail, cut.detail);
  const fallback = some(q.defaultAction, cut.fallback);
  return [
    `The question as you asked it:\n${quoted([some(q.text, cut.text), detail].filter(Boolean).join('\n\n'))}`,
    ...(options.length > 0
      ? [
          `The options you gave${q.multiple ? ' (several may be picked)' : ''}:\n${quoted(options.join('\n'))}`,
        ]
      : []),
    ...(fallback ? [`What you said you would do without an answer:\n${quoted(fallback)}`] : []),
  ];
}

/** A decision or a check on one line, as the card names it. */
function sinceLine(r: WorkRecord): string | null {
  if (r.kind === 'decision' && r.state !== 'reversed' && r.text !== NOTHING_UNTRACKED) {
    const why = r.why ? ` (${flat(r.why)})` : '';
    return clip(`d${r.position} decided: ${flat(r.text)}${why}`, SINCE_LINE);
  }
  if (r.kind === 'verification') {
    return clip(
      `v${r.position} check, ${r.notVerified ? 'not run' : r.state}: ${flat(r.text)}`,
      SINCE_LINE,
    );
  }
  return null;
}

/** The decisions and checks the session recorded since it asked, the newest SINCE_SHOWN in order. */
function recordedSince(db: Db, q: QuestionRecord): string[] {
  const lines = listRecords(db, q.sessionId)
    .filter((r) => r.createdAt > q.createdAt)
    .sort((a, b) => a.createdAt - b.createdAt)
    .flatMap((r) => sinceLine(r) ?? []);
  if (lines.length === 0) return [];
  const more = lines.length - SINCE_SHOWN;
  return [
    `What you recorded on your card since${more > 0 ? ` (${more} before these: vitrine card)` : ''}:\n` +
      quoted(lines.slice(-SINCE_SHOWN).join('\n')),
  ];
}

/** "asked 6 h 12 min ago, you were compacted twice since and put to sleep". */
export function lateWords(late: Late): string {
  const since = [
    late.compactions > 0 ? `compacted ${timesWords(late.compactions)}` : null,
    late.slept ? 'put to sleep' : null,
  ].filter(Boolean);
  return (
    `asked ${spanWords(late.askedMs)} ago` +
    (since.length > 0 ? `, you were ${since.join(' and ')} since` : '')
  );
}

/** What to do with a late answer: the owner's word stands, and what it now costs is said. */
export const LATE_RULE =
  'Before acting, compare the answer with what you did since. If you already went another way, ' +
  'say in one or two lines what changing costs, then follow the owner’s answer unless it is ' +
  'impossible, and say so.';

/** How what follows a late answer begins. */
export const LATE_HEAD = 'Vitrine: this answer comes late (';

/**
 * What a late answer brings after the owner's words: when it was asked and what became of the
 * session since, the whole question, the session's own notes, what it recorded meanwhile, and what
 * to do. Under `max` characters the question's supporting text is cut, and the text says where all
 * of it is; the session's notes never are.
 */
export function lateText(
  db: Db,
  q: QuestionRecord,
  late: Late,
  max = LATE_PROMPT_MAX,
  now = Date.now(),
): string {
  const ref = `q${q.position}`;
  const note = (n: SessionNote) => `, ${spanWords(Math.max(0, now - n.at))} ago`;
  const since = recordedSince(db, q);
  const build = (cut: Cut, whole: boolean) =>
    [
      `${LATE_HEAD}${ref}): ${lateWords(late)}. What follows is from Vitrine and ` +
        'from your own notes, not the owner’s words.',
      ...asked(q, cut),
      ...(whole ? [] : [`The question is cut here; all of it: vitrine action ${ref}`]),
      ...(q.remember
        ? [`Your own note to yourself${note(q.remember)}:\n${quoted(q.remember.text)}`]
        : []),
      ...(q.wentOn ? [`You went on with${note(q.wentOn)}:\n${quoted(q.wentOn.text)}`] : []),
      ...since,
      LATE_RULE,
    ].join('\n');
  let text = '';
  for (const [n, cut] of CUTS.entries()) {
    text = build(cut, n === 0);
    if (text.length <= max) break;
  }
  return text;
}
