// The glossary's part for a session's checks: the Verified block on its page, how each check
// was confirmed, and the owner's two answers. Kept apart from glossary.ts because only the
// session page shows them, so the board's first load does not carry them. The same rule holds:
// one label per concept, taken from here. The board's words for the same states are
// CHECK_STATE and WAITING_FOR_CHECK in glossary.ts.
import type { DecisionGroup } from '@shared/record-view';
import type { CheckLabel } from '@shared/types';
import { CHECK_RECORDED } from './glossary';

/** The block on top of a session's page: how its work was confirmed. */
export const VERIFIED = 'Verified';
/** How one check was confirmed, in one word. */
export const CHECK_LABEL: Record<CheckLabel, string> = {
  ran: 'Ran',
  seen: 'Seen',
  read: 'Read only',
  'not-checked': 'Not checked',
};
/** What each word means, for its tooltip. */
export const CHECK_LABEL_HELP: Record<CheckLabel, string> = {
  ran: 'A test or a command ran',
  seen: 'Looked at in a browser or on a screen',
  read: 'Reasoned from the code; nothing ran',
  'not-checked': 'Not verified, and why',
};
/** The result of a check that is not a pass. */
export const CHECK_RESULT: Record<string, string> = {
  passed: 'Passed',
  failed: 'Failed',
  partial: 'Partly',
  blocked: 'Blocked',
};
/** A criterion's line: what will show it is met, and what did. */
export const DONE_WHEN = 'Done when';
export const MET_BY = 'Met by';
/** A criterion marked met that no check and no word of the owner's stands behind. */
export const MET_WITHOUT_CHECK = 'Met, without a check';
/** The groups of a session's decisions, each under its small heading (record-list.tsx). */
export const DECISION_GROUP: Record<DecisionGroup, string> = {
  findings: 'Findings',
  decisions: 'Decisions',
  leftOut: 'Left out',
};
/** A shot taken at several widths: the heading over each width. */
export const AT_WIDTH = (px: number) => `${px} px wide`;
export const STEPS = 'Steps to reproduce';
export const EXPECTED = 'Expected';
export const CHECK_YOURSELF = 'Check it yourself';
export const COPY_CHECK_YOURSELF = 'Copy how to check it';
/** A check's command that the transcript also shows running. */
export const SEEN_IN_SESSION = 'Seen in this session';
/** The check was seen failing before it passed: an earlier run failed, or the session says how. */
export const WATCHED_FAILING = 'Watched failing first';
/** Why a usual field (steps, a capture, a command) does not apply. */
export const DOES_NOT_APPLY = 'Does not apply';
export const NOT_CHECKED = CHECK_LABEL['not-checked'];
export const DID_NOT_PASS = 'Did not pass';
/** The owner's two answers on the session's checks, saved as what they did. */
export const LOOKS_RIGHT = 'Looks right';
export const NOT_RIGHT = 'Not right';
export const NOT_RIGHT_NOTE = 'What is not right (optional)';
export const SEND = 'Send';
export const CANCEL = 'Cancel';
/** The owner's word, as the block shows it. */
export const YOU_SAID = {
  checked: 'You checked it: looks right',
  /** The session wrote it down from the chat; Confirm beside it makes it the owner's word. */
  recorded: `${CHECK_RECORDED}: looks right`,
  wrong: 'You said it is not right',
  /** The owner's answer to a report that was not what they said. */
  disputed: 'The session said you checked it, and you said that is not what you said',
};
/** The owner's two answers to a check the session reports they did. */
export const CONFIRM = 'Confirm';
export const NOT_WHAT_I_SAID = 'That is not what I said';
/** A report the owner confirmed: who wrote it down and when, and when it became their word. */
export const REPORTED_THEN_CONFIRMED = (reported: string, confirmed: string) =>
  `Reported by the session ${reported}, confirmed by you ${confirmed}`;
export const NOTHING_CHECKED = 'No checks recorded';
