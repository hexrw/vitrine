// The master's earlier conversations (docs/master.md, "Earlier conversations"): what a line says,
// when each is deleted, and its menu, as plain data.
import type { MasterEarlier, MasterEarlierConversation } from '@shared/types';
import { EARLIER_TEXT } from './glossary-master';
import type { MenuEntry } from './row-menu';

const DAY = 86_400_000;
/** The page's clock ticks seldom, and a phone's own may be a little off the server's. */
const BEHIND = 5 * 60_000;

/** Whole days until it is deleted, a day begun counting as one; 0 once it is due. */
export const daysLeft = (deleteAt: number, now: number): number =>
  Math.max(0, Math.ceil((deleteAt - now - BEHIND) / DAY));

/** "Deleted in 3 days". */
export const deletedIn = (deleteAt: number, now: number): string =>
  EARLIER_TEXT.deletedIn(daysLeft(deleteAt, now));

/** What it is called: the owner's first words, or that they wrote none. */
export const earlierTitle = (c: Pick<MasterEarlier, 'title'>): string =>
  c.title || EARLIER_TEXT.untitled;

/** Under its name: how long it is, and when it goes. */
export const earlierLine = (c: MasterEarlier, now: number): string =>
  `${EARLIER_TEXT.messages(c.messages)} · ${deletedIn(c.deleteAt, now)}`;

/** What pressing Continue does, over its button: where the master's own side of it stands. */
export const continueNote = (c: Pick<MasterEarlierConversation, 'resumes'>): string =>
  c.resumes ? EARLIER_TEXT.continues : EARLIER_TEXT.startsFresh;

export type EarlierAction = 'open' | 'continue' | 'delete';

export function earlierMenu(): MenuEntry<EarlierAction>[] {
  return [
    { id: 'open', label: EARLIER_TEXT.open, group: 'open' },
    { id: 'continue', label: EARLIER_TEXT.continue, group: 'open' },
    { id: 'delete', label: EARLIER_TEXT.delete, group: 'danger' },
  ];
}
