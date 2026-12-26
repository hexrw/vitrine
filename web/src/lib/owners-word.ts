// The owner's word on a session's work, and what is only the session's record of it. A session
// writes down what the owner told it in the chat (`vitrine human --checked`, createdBy `agent`);
// the page's own buttons write it as theirs (createdBy `owner`). The pages say which it is, until
// the owner presses Looks right. Loads with the board, so its words are in glossary.ts.
import type { CheckBrief, HumanActionRecord } from '@shared/types';
import { CHECK_RECORDED, CHECK_STATE, HUMAN_ACTION } from './glossary';

type Said = Pick<HumanActionRecord, 'category' | 'createdBy'>;

/** Whether a "checked" is only the session's word: the owner has not said it on the page. */
export const onlyRecorded = (r: Said): boolean =>
  r.category === 'checked' && r.createdBy !== 'owner';

/** What the owner did, in words: a check the session recorded is told as the session's record. */
export const humanActionWords = (r: Said): string =>
  onlyRecorded(r) ? CHECK_RECORDED : (HUMAN_ACTION[r.category] ?? r.category);

/** A card's words for the state of a session's checks. */
export const checkStateWords = (brief: Pick<CheckBrief, 'state' | 'recorded'>): string =>
  CHECK_STATE[brief.state === 'checked' && brief.recorded ? 'recorded' : brief.state];
