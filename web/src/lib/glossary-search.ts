// The glossary's part for what a search finds (the Search page, the palette): what each kind of
// thing is called, over a group of them and beside one. One label per concept, taken from here: a
// kind's stored word ('verification', 'workItem') is never shown.
import type { RecordKind, SearchKind } from '@shared/types';

/** What a group of hits is called. */
export const KIND_TITLE: Record<SearchKind, string> = {
  session: 'Sessions',
  prompt: 'First prompts',
  report: 'Reports',
  workItem: 'Tickets',
  item: 'Evidence',
  note: 'Notes',
  file: 'Text files',
  record: 'Work records',
};

/** What one of them is, in small beside it. */
export const KIND_NAME: Record<SearchKind, string> = {
  session: 'Session',
  prompt: 'First prompt',
  report: 'Report',
  workItem: 'Ticket',
  item: 'Evidence',
  note: 'Note',
  file: 'Text file',
  record: 'Work record',
};

/** What a work record is, as a session's page names its kinds. */
export const RECORD_NAME: Record<RecordKind, string> = {
  goal: 'Goal',
  criterion: 'Criterion',
  decision: 'Decision',
  verification: 'Check',
  untracked: 'Change outside git',
  question: 'Question',
  action: 'Action item',
  human: 'Something you did',
};
