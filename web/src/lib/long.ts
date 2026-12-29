// A long-living session's memory on its page, as plain data (docs/long-living.md): what a lesson's
// second line says and which acts it offers.
import { lessonMoment } from '@shared/long';
import type { LongLesson } from '@shared/types';
import { ago } from './format';
import { LONG_MEMORY } from './glossary-long';
import type { MenuEntry } from './row-menu';

export type LessonAction = 'edit' | 'pin' | 'unpin' | 'keep' | 'drop' | 'versions';

/** A lesson's menu, in its state. */
export function lessonMenu(
  lesson: Pick<LongLesson, 'state' | 'pinned'>,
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
    notLoaded(lesson),
  ]
    .filter(Boolean)
    .join(' · ');
}
