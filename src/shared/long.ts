// Long-living sessions (docs/long-living.md): the limits, words and order of a session's lasting
// memory, as one rule for the store (src/core/long/), the hooks, the command and the page.
import type { LongCharterPart, LongLesson, LongSharedLesson } from './types.ts';

/** The charter as the session gets it, in characters. A longer one is refused, never cut. */
export const CHARTER_MAX = 4000;
/** The lessons that are loaded, in characters; the rest are listed on request. */
export const PLAYBOOK_MAX = 5000;
/** Kept lessons at once: one more needs a merge or a drop first. */
export const LESSONS_MAX = 60;
/** A lesson's rule, and what happened: one line each. */
export const LESSON_LINE_MAX = 240;
/** Proposals for the charter waiting at once. */
export const PROPOSALS_MAX = 10;
/** Of what the project's other long-living sessions shared, this much comes back at a start. */
export const SHARED_MAX = 8;
export const SHARED_CHARS = 1200;
/** Lessons one session proposes to share at once. */
export const SHARE_PROPOSALS_MAX = 5;
/** Seen this often, a lesson is a hard rule: loaded before the others. */
export const HARD_FROM = 2;
/** A lesson whose moment did not come for this long is no longer loaded. */
export const FADE_AFTER_MS = 21 * 86_400_000;
/** Nor one whose moment came this often without the problem, over this long. */
export const FADE_CAME = 20;
export const FADE_CAME_MS = 30 * 86_400_000;

export const CHARTER_PARTS: readonly LongCharterPart[] = ['purpose', 'words', 'bounds', 'idle'];

/** The moments with nothing after them, each as a lesson says it: "[before starting helpers]". */
const MOMENTS: Readonly<Record<string, string>> = {
  start: 'when a piece of work starts',
  helpers: 'before starting helpers',
  'pull-request': 'before a pull request',
  deploy: 'before a deploy',
  waiting: 'while waiting',
  owner: 'when the owner writes',
};
/** Those that name something: `command:git`, `files:*.sql`. */
const NAMED: Readonly<Record<string, (what: string) => string>> = {
  command: (what) => `before running ${what}`,
  files: (what) => `when changing ${what}`,
};

/** Every moment, as the command's help and refusals list them. */
export const MOMENT_FORMS =
  'start, helpers, command:<name>, files:<glob>, pull-request, deploy, waiting or owner';

/** A moment in words, or null when it is none Vitrine knows. */
export function lessonMoment(when: string): string | null {
  if (Object.hasOwn(MOMENTS, when)) return MOMENTS[when] ?? null;
  const at = when.indexOf(':');
  const [kind, what] = [when.slice(0, at), when.slice(at + 1)];
  if (at < 1 || !Object.hasOwn(NAMED, kind) || !/^[^\s[\]]{1,60}$/.test(what)) return null;
  return NAMED[kind]?.(what) ?? null;
}

/** The moments that name nothing, for a menu: value and words. */
export const MOMENT_CHOICES: readonly (readonly [value: string, words: string])[] =
  Object.entries(MOMENTS);

/** What the order and the fading of a lesson are decided from. */
export interface LessonFacts {
  n: number;
  count: number;
  pinned: boolean;
  createdAt: number;
  seenAt: number;
  /** How often its moment came since it was last seen, and when last; null: not counted. */
  came: number;
  cameAt: number | null;
}

/**
 * Whether a lesson is no longer loaded: its moment did not come for FADE_AFTER_MS, or came
 * FADE_CAME times over FADE_CAME_MS without what it is about being seen. A pinned one never, nor
 * one whose moment nobody counts.
 */
export function faded(lesson: LessonFacts, now: number): boolean {
  if (lesson.pinned || lesson.cameAt === null) return false;
  if (now - Math.max(lesson.cameAt, lesson.seenAt) >= FADE_AFTER_MS) return true;
  return lesson.came >= FADE_CAME && now - lesson.seenAt >= FADE_CAME_MS;
}

export const isHard = (lesson: Pick<LessonFacts, 'count'>): boolean => lesson.count >= HARD_FROM;

/** Pinned ones first, then hard rules, then the most often seen, then the newest. */
export function byUse(a: LessonFacts, b: LessonFacts): number {
  return (
    Number(b.pinned) - Number(a.pinned) ||
    Number(isHard(b)) - Number(isHard(a)) ||
    b.count - a.count ||
    b.createdAt - a.createdAt ||
    b.n - a.n
  );
}

/** A shared lesson's short name, where `l4` would be one of the reader's own. */
export const sharedRef = (id: string): string => `p${id.slice(-6)}`;
export const SHARED_REF = /^p[0-9a-f]{6}$/i;

/** "28 Dec", in the time of the computer that says it. */
export const dayOf = (at: number): string =>
  new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** A lesson as the session gets it: `- l4 ×3 [before starting helpers] Rule. (28 Dec: what happened)`. */
export function lessonLine(
  lesson: Pick<LongLesson, 'ref' | 'rule' | 'happened' | 'when' | 'count' | 'createdAt'>,
): string {
  const moment = lesson.when ? lessonMoment(lesson.when) : null;
  return [
    `- ${lesson.ref}`,
    lesson.count > 1 ? `×${lesson.count}` : null,
    moment ? `[${moment}]` : null,
    lesson.rule,
    lesson.happened ? `(${dayOf(lesson.createdAt)}: ${lesson.happened})` : null,
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Another session's lesson as one that gets it reads it, with what shows it and how it fared:
 * `- p1a2b3c ×3 [before a deploy] Rule. (28 Dec: what happened) {from “Shop tests”; shown by 1a2b3c4d; confirmed 2×}`.
 * What a session said against it is the owner's to read: here it is a number.
 */
export function sharedLine(
  lesson: Pick<
    LongSharedLesson,
    'ref' | 'rule' | 'happened' | 'when' | 'count' | 'createdAt' | 'proof' | 'from'
  > &
    Pick<LongSharedLesson, 'confirmed' | 'contradicted'>,
): string {
  const marks = [
    `from “${lesson.from}”`,
    lesson.proof[0] ? `shown by ${lesson.proof[0]}` : 'the owner’s own',
    lesson.confirmed > 0 ? `confirmed ${lesson.confirmed}×` : null,
    lesson.contradicted > 0 ? `did not hold ${lesson.contradicted}×` : null,
  ];
  return `${lessonLine(lesson)} {${marks.filter(Boolean).join('; ')}}`;
}
