// The owner's word on a session's work, and what is only the session's report of it. A session
// writes down what the owner told it in the chat (`vitrine human --checked`, createdBy `agent`);
// the page's own buttons write it as theirs (createdBy `owner`, or `ownerWord` on the report they
// confirmed). The pages say which it is (the rule: src/shared/owners-check.ts). Loads with the
// board, so its words are in glossary.ts.
import { reportedCheck } from '@shared/owners-check';
import type { CheckBrief, HumanActionRecord } from '@shared/types';
import { CHECK_RECORDED, CHECK_STATE, HUMAN_ACTION } from './glossary';

type Said = Pick<HumanActionRecord, 'category' | 'createdBy' | 'ownerWord'>;

/** Whether a "checked" is only the session's word: the owner has not said or confirmed it here. */
export const onlyRecorded = (r: Said): boolean => reportedCheck(r);

/** What the owner did, in words: a check only the session tells of is told as its report. */
export const humanActionWords = (r: Said): string =>
  onlyRecorded(r) ? CHECK_RECORDED : (HUMAN_ACTION[r.category] ?? r.category);

/** A card's words for the state of a session's checks. */
export const checkStateWords = (brief: Pick<CheckBrief, 'state' | 'recorded'>): string =>
  CHECK_STATE[brief.state === 'checked' && brief.recorded ? 'recorded' : brief.state];
