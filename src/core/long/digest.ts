// The daily digest of a long-living session (docs/long-living.md, "The digest"): one Inbox line a day
// that says what it got done, what it learned, where it is stuck and what it spent, built by rules
// from recorded rows; no model writes it. What one covers and which lessons it named are kept as a row
// of `long_events`, so that its page can offer Undo and "Suggest for every session" beside each.
//
// The keeper asks for it on its tick (src/server/long/keeper.ts).
import { and, eq, gte, inArray } from 'drizzle-orm';
import { dayOf } from '../../shared/long.ts';
import { lastTimeAt, minuteOf, SUGGEST_FROM } from '../../shared/long-facts.ts';
import { scoreLine } from '../../shared/long-score.ts';
import { whyWords } from '../../shared/long-words.ts';
import type { LongDigest, LongLesson } from '../../shared/types.ts';
import type { Db } from '../db.ts';
import * as t from '../schema.ts';
import { createSuggestion, IMPROVEMENTS_OFF, improvementsOn, WHAT_MAX } from '../suggestions.ts';
import { addEvent, eventData, eventsOf, wordOf } from './keep-store.ts';
import { noteSuggested, playbookOf } from './lessons.ts';
import { LongError, type MemoryRow } from './memory.ts';
import { openItems } from './queue.ts';
import { scoreOf } from './score.ts';
import { returnsOf } from './share.ts';

const MINUTE = 60_000;
/** How many are kept with the memory for its page. */
const SHOWN = 14;

const s = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const quoted = (text: string) => `“${text}”`;
const clock = (at: number) => new Date(at).toTimeString().slice(0, 5);

/** "40 min", "2 h 10 min". */
const lasted = (ms: number): string => {
  const minutes = Math.round(ms / MINUTE);
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
};

/**
 * The start of the time a digest covers when one is due now, or null: the setting's hour came since
 * the last one. A computer that was off then makes it once it is on.
 */
export function digestDue(db: Db, memory: MemoryRow, hour: string, now: number): number | null {
  const minute = minuteOf(hour);
  if (minute === null) return null;
  const [last] = eventsOf(db, memory.id, ['digest'], { last: 1 });
  const from = last?.at ?? memory.modeAt;
  return from < lastTimeAt(minute, now) ? from : null;
}

export interface Digest {
  title: string;
  body: string;
  learned: string[];
  suggest: string[];
}

/** What happened since `from`; null when the session did not work: then there is nothing to say. */
export function digestOf(
  db: Db,
  memory: MemoryRow,
  {
    title,
    from,
    spentUsd,
    now = Date.now(),
  }: { title: string; from: number; spentUsd: number; now?: number },
): Digest | null {
  const of = (...kinds: Parameters<typeof eventsOf>[2]) =>
    eventsOf(db, memory.id, kinds, { since: from, last: 5000 });
  if (of('turn-end').length === 0) return null;
  const q = t.longQueue;
  const done = db
    .select({ n: q.n, text: q.text })
    .from(q)
    .where(and(eq(q.memoryId, memory.id), eq(q.state, 'done'), gte(q.closedAt, from)))
    .all();
  const open = openItems(db, memory, now);
  const r = t.workRecords;
  const checks = db
    .select({ state: r.state })
    .from(r)
    .where(
      and(
        eq(r.sessionId, memory.sessionId ?? ''),
        eq(r.kind, 'verification'),
        inArray(r.state, ['passed', 'failed']),
        gte(r.createdAt, from),
      ),
    )
    .all();
  const [passed, failed] = ['passed', 'failed'].map(
    (state) => checks.filter((c) => c.state === state).length,
  ) as [number, number];
  const merged = of('merged').length;
  const did = [
    done.length > 0 ? s(done.length, 'step') : null,
    merged > 0 ? `${s(merged, 'pull request')} merged` : null,
    passed > 0 ? `${s(passed, 'check')} passed` : null,
    failed > 0 ? `${failed} failed` : null,
  ].filter((part) => part !== null);
  const lessons = playbookOf(db, memory.id, { now }).lessons.filter((l) => l.state === 'kept');
  const learned = lessons.filter((l) => l.by === 'session' && l.createdAt >= from);
  const again = lessons.filter((l) => l.count > 1 && l.seenAt >= from && !learned.includes(l));
  const suggest = lessons.filter((l) => offers(l) && l.seenAt >= from);
  const waits = open.filter((i) => i.held === 'owner');
  const word = wordOf(memory);
  const why = word === 'stopped' ? whyWords(word, memory.stoppedWhy) : null;
  const stuck = [
    why ? `it stopped: ${why}` : null,
    waits[0]
      ? `${waits[0].ref} ${quoted(waits[0].text)} waits for you${waits.length > 1 ? `, and ${waits.length - 1} more` : ''}`
      : null,
  ].filter((part) => part !== null);
  const idle = of('idle').reduce((sum, e) => sum + (Number(eventData(e).ms) || 0), 0);
  const left = open.length > 0 ? `${s(open.length, 'step')} left` : 'no step left';
  const back = backLine(db, lessons, from);
  return {
    title: `${title}, since ${dayOf(from)} ${clock(from)}`,
    body: [
      `Done: ${did.length > 0 ? did.join(', ') : 'nothing that was recorded'}; ${left}.`,
      ...done.slice(0, 5).map((i) => `- n${i.n} ${i.text}`),
      ...(done.length > 5 ? [`- and ${done.length - 5} more`] : []),
      learnedLine(learned, again),
      ...(back ? [back] : []),
      ...(suggest.length > 0
        ? [
            `Seen ${SUGGEST_FROM} times or more: ${suggest.map((l) => l.ref).join(', ')}. You can suggest it for every session, below or on its page.`,
          ]
        : []),
      ...(stuck.length > 0 ? [`Stuck: ${stuck.join('; ')}.`] : []),
      `Spent: $${spentUsd.toFixed(2)} in turns it started by itself${idle >= MINUTE ? `; ${lasted(idle)} idle with a step left` : ''}.`,
      `This week against last: ${scoreLine(scoreOf(db, memory, now))}`,
    ].join('\n'),
    learned: learned.map((l) => l.id),
    suggest: suggest.map((l) => l.id),
  };
}

const learnedLine = (learned: readonly LongLesson[], again: readonly LongLesson[]): string =>
  learned.length + again.length > 0
    ? `Learned: ${[
        ...learned.map((l) => `${l.ref} ${quoted(l.rule)}`),
        ...again.map((l) => `${l.ref} seen again (×${l.count})`),
      ].join('; ')}.`
    : 'Learned: nothing new.';

/** What the sessions that got its shared lessons said of them since. */
function backLine(db: Db, lessons: readonly LongLesson[], from: number): string | null {
  const back = returnsOf(
    db,
    lessons.filter((l) => l.sharing === 'shared').map((l) => l.id),
    from,
  );
  const said = lessons.flatMap((l) =>
    (back.get(l.id) ?? []).map((r) => {
      const who = quoted(r.from ?? 'a removed session');
      return r.change === 'confirmed'
        ? `${l.ref} showed itself in ${who} too`
        : `${l.ref} does not hold in ${who}: ${r.why ?? ''}`;
    }),
  );
  return said.length > 0 ? `From the sessions you shared with: ${said.join('; ')}.` : null;
}

/**
 * The same for a routine whose runs share a memory. Each run tells its own end, so this one comes only
 * when a lesson was learned, seen again or answered: what there is to take back.
 */
export function routineDigestOf(
  db: Db,
  memory: MemoryRow,
  { title, from, now = Date.now() }: { title: string; from: number; now?: number },
): Digest | null {
  const lessons = playbookOf(db, memory.id, { now }).lessons.filter((l) => l.state === 'kept');
  const learned = lessons.filter((l) => l.by === 'session' && l.createdAt >= from);
  const again = lessons.filter((l) => l.count > 1 && l.seenAt >= from && !learned.includes(l));
  const back = backLine(db, lessons, from);
  if (learned.length + again.length === 0 && !back) return null;
  const r = t.routineRuns;
  const runs = db
    .select({ outcome: r.outcome })
    .from(r)
    .where(and(eq(r.routineId, memory.routineId ?? ''), gte(r.startedAt, from)))
    .all();
  const failed = runs.filter((run) => run.outcome === 'failed').length;
  const suggest = lessons.filter((l) => offers(l) && l.seenAt >= from);
  return {
    title: `${title}, since ${dayOf(from)} ${clock(from)}`,
    body: [
      `The routine ran ${s(runs.length, 'time')}${failed > 0 ? `, ${failed} of them failed` : ''}.`,
      learnedLine(learned, again),
      ...(back ? [back] : []),
      'Every run gets these. Take one back below, or on the routine’s page.',
    ].join('\n'),
    learned: learned.map((l) => l.id),
    suggest: suggest.map((l) => l.id),
  };
}

/** Keeps that one was made at `now`, also one with nothing to say, which the next one starts from. */
export const noteDigest = (
  db: Db,
  memoryId: string,
  { from, digest, now }: { from: number; digest: Digest | null; now: number },
): void => {
  addEvent(db, memoryId, 'digest', {
    at: now,
    data: digest
      ? { from, learned: digest.learned, suggest: digest.suggest }
      : { from, nothing: true },
  });
};

const ids = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [];

/** The last ones, newest first, for the page. */
export const digestsOf = (db: Db, memoryId: string): LongDigest[] =>
  eventsOf(db, memoryId, ['digest'], { last: SHOWN })
    .reverse()
    .flatMap((e) => {
      const data = eventData(e);
      return data.nothing === true
        ? []
        : [
            {
              at: e.at,
              from: Number(data.from) || 0,
              learned: ids(data.learned),
              suggest: ids(data.suggest),
            },
          ];
    });

// ------------------------------------------------------------------ for every session

/** Seen this often, its own rule has not been enough: worth a rule, a hook or a check for all. */
export const offers = (l: Pick<LongLesson, 'state' | 'count' | 'suggested'>): boolean =>
  l.state === 'kept' && l.count >= SUGGEST_FROM && l.suggested !== true;

/**
 * The owner's: files a lesson among the improvements, where it is reviewed and decided as any other
 * suggestion. Nothing of it reaches an instruction file before they approved it there.
 */
export function suggestLesson(db: Db, memory: MemoryRow, lessonId: string, now = Date.now()): void {
  const lesson = playbookOf(db, memory.id, { now }).lessons.find((l) => l.id === lessonId);
  if (lesson?.state !== 'kept') throw new LongError('It is not a kept lesson.', 409);
  if (lesson.suggested) throw new LongError(`${lesson.ref} was suggested already.`, 409);
  if (!improvementsOn(db)) throw new LongError(IMPROVEMENTS_OFF, 409);
  createSuggestion(
    db,
    {
      source: 'owner',
      sessionId: memory.sessionId,
      target: 'global',
      text: lesson.rule,
      what: (lesson.happened || lesson.rule).slice(0, WHAT_MAX),
      why: `A lesson of a long-living session, seen ${s(lesson.count, 'time')}`,
      from: ['repeat'],
    },
    now,
  );
  noteSuggested(db, lesson.id, now);
}
