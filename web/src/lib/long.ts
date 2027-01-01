// A long-living session's memory on its page, as plain data (docs/long-living.md): what a lesson's
// second line says and which acts it offers.
import { lessonMoment } from '@shared/long';
import type { LongItem, LongKeeping, LongLesson, LongMemory } from '@shared/types';
import { ago, stamp } from './format';
import { LONG_MEMORY, LONG_NEXT, longLine } from './glossary-long';
import { helpedWords } from './long-score';
import type { MenuEntry } from './row-menu';

export type LessonAction = 'edit' | 'pin' | 'unpin' | 'keep' | 'drop' | 'suggest' | 'versions';

/** A lesson's menu, in its state. */
export function lessonMenu(
  lesson: Pick<LongLesson, 'state' | 'pinned' | 'suggested'>,
): MenuEntry<LessonAction>[] {
  const words = LONG_MEMORY.menu;
  const entry = (id: LessonAction, group: MenuEntry['group'] = 'organise') => ({
    id,
    label: words[id],
    group,
  });
  const kept = lesson.state === 'kept';
  return [
    ...(kept || lesson.state === 'merged' ? [] : [entry('keep')]),
    // Edit keeps it too: the words are the owner's then.
    ...(lesson.state === 'merged' ? [] : [entry('edit')]),
    ...(kept ? [entry(lesson.pinned ? 'unpin' : 'pin')] : []),
    // Not known to an older server, which would refuse it.
    ...(kept && lesson.suggested === false ? [entry('suggest')] : []),
    entry('versions'),
    ...(kept || lesson.state === 'candidate' ? [entry('drop', 'danger')] : []),
  ];
}

/** Why a lesson does not come back to the session, or null when it does. */
function notLoaded(lesson: LongLesson): string | null {
  switch (lesson.state) {
    case 'candidate':
      return LONG_MEMORY.waits;
    case 'dropped':
      return LONG_MEMORY.droppedWhy(lesson.why);
    case 'merged':
      return LONG_MEMORY.mergedInto(lesson.why);
    case 'kept':
      return lesson.faded ? LONG_MEMORY.faded : lesson.loaded ? null : LONG_MEMORY.noRoom;
  }
}

/** A lesson's second line: its moment, its marks, when it was last seen, and why it is not loaded. */
export function lessonFacts(lesson: LongLesson, now: number): string {
  const moment = lesson.when ? lessonMoment(lesson.when) : null;
  return [
    lesson.ref,
    moment,
    lesson.pinned ? LONG_MEMORY.pinned : lesson.hard ? LONG_MEMORY.hard : null,
    lesson.by === 'owner' ? LONG_MEMORY.yours : null,
    LONG_MEMORY.lastSeen(ago(lesson.seenAt, now)),
    lesson.state === 'kept' ? helpedWords(lesson.helped) : null,
    lesson.suggested ? LONG_MEMORY.suggested : null,
    notLoaded(lesson),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** A notice and its digest are written together; the clocks of two writes may differ by this. */
const TOGETHER_MS = 60_000;

/** The lessons a daily digest named, as they are now: which it learned, which it offers for all. */
export function digestLessons(
  { digests, lessons }: Pick<LongMemory, 'digests' | 'lessons'>,
  at: number,
): { lesson: LongLesson; learned: boolean; suggest: boolean }[] {
  const digest = digests?.find((d) => Math.abs(d.at - at) < TOGETHER_MS);
  if (!digest) return [];
  return lessons
    .map((lesson) => ({
      lesson,
      learned: digest.learned.includes(lesson.id),
      suggest: digest.suggest.includes(lesson.id),
    }))
    .filter((x) => x.learned || x.suggest);
}

// ------------------------------------------------------------------ what is left to do

export type StepAction = 'first' | 'later' | 'edit' | 'done' | 'drop';

/** A step's menu, by its place among those left. */
export function stepMenu(place: number, count: number): MenuEntry<StepAction>[] {
  const entry = (id: StepAction, group: MenuEntry['group'] = 'organise') => ({
    id,
    label: LONG_NEXT.menu[id],
    group,
  });
  return [
    entry('done', 'state'),
    entry('edit'),
    ...(place > 1 ? [entry('first')] : []),
    ...(place < count ? [entry('later')] : []),
    entry('drop', 'danger'),
  ];
}

/** A step's second line: its number, whose it is, and what holds it. */
export function stepFacts(item: LongItem, now: number): string {
  return [
    item.ref,
    item.by === 'owner' ? LONG_NEXT.yours : null,
    item.state === 'doing' ? LONG_NEXT.started : null,
    item.held === 'owner' && item.waits ? LONG_NEXT.waitsFor(item.waits) : null,
    item.held === 'team' ? LONG_NEXT.waitsForTeammate : null,
    item.held === 'time' && item.until !== null
      ? LONG_NEXT.notBefore(stamp(item.until, now))
      : null,
    item.state === 'done' ? [LONG_NEXT.done, item.proof].filter(Boolean).join(' · ') : null,
    item.state === 'dropped' ? [LONG_NEXT.dropped, item.why].filter(Boolean).join(': ') : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

const usd = (n: number): string => `$${n.toFixed(2)}`;

/** How it stands, with why; while all are paused, that. */
export const keepingLine = (k: LongKeeping): string =>
  k.pausedAll && k.state !== 'paused' && k.state !== 'stopped'
    ? LONG_NEXT.pausedAll
    : longLine(k.state, k.why);

/** What it used today: how often it went on, and what that cost. */
export const todayLine = ({ today }: LongKeeping): string =>
  [
    LONG_NEXT.today(today.nudges, today.nudgesMax),
    LONG_NEXT.spent(usd(today.spentUsd), usd(today.dayUsd)),
  ].join(' · ');
