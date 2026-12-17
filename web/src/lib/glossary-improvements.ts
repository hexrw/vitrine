// The words of improvements (docs/improvements.md): the Improvements page, a session page's
// Suggestions block and their rows' menus. Loaded with those pages only; the column's entry and
// the palette take the page's name from glossary.ts.
import type {
  SuggestionOrigin,
  SuggestionSource,
  SuggestionState,
  SuggestionTarget,
} from '@shared/types';
import { IMPROVEMENTS_PAGE } from './glossary';

export const IMPROVE = {
  page: IMPROVEMENTS_PAGE,
  /** A session page's block: that session's own suggestions. */
  block: 'Suggestions',
  one: 'suggestion',
  many: 'suggestions',
  /** Each state, by the word its tab, its chip and the block use. */
  state: {
    new: 'New',
    'in review': 'In review',
    proposed: 'Proposed',
    approved: 'Approved',
    applied: 'Applied',
    rejected: 'Rejected',
    parked: 'Parked',
    expired: 'Expired',
    merged: 'Merged',
    withdrawn: 'Withdrawn',
  } satisfies Record<SuggestionState, string>,
  all: 'All',
  tabs: 'Suggestions by state',
  /** What a suggestion would change, without its scope. */
  target: {
    global: 'Global instructions',
    project: 'Project instructions',
    rules: 'Rules',
    skill: 'Skill',
    section: 'Project section',
    setting: 'Setting',
    hook: 'Hook',
    permission: 'Permission',
    memory: 'Memory',
    vitrine: 'Vitrine',
  } satisfies Record<SuggestionTarget, string>,
  /** Who filed it. */
  source: {
    session: 'A session',
    owner: 'You',
    vitrine: 'Vitrine',
  } satisfies Record<SuggestionSource, string>,
  /** What it came from (`--from`). */
  origin: {
    owner: 'your correction',
    failure: 'a failure',
    denial: 'a denied permission',
    repeat: 'a repeat',
    cost: 'the cost',
  } satisfies Record<SuggestionOrigin, string>,
  /** Who moved it to its state last. */
  by: {
    session: 'its session',
    owner: 'you',
    reviewer: 'the reviewer',
    vitrine: 'Vitrine',
  } as Record<string, string>,
  stateBy: (state: string, by: string | null) => (by ? `${state} by ${by}` : state),
  /** A session not on the board: its id's start. */
  sessionShort: (id: string) => `Session ${id.slice(0, 8)}`,
  // filters and search
  filters: 'Filters',
  filterBy: {
    target: 'Target',
    project: 'Project',
    session: 'Session',
    source: 'Source',
  },
  any: {
    target: 'Any target',
    project: 'Any project',
    session: 'Any session',
    source: 'Any source',
  },
  search: 'Search suggestions',
  clear: 'Clear filters',
  noMatch: 'No suggestion matches these filters.',
  noneIn: (state: string) => `None ${state.toLowerCase()}.`,
  shown: (n: number, of: number) => `${n} of ${of}`,
  // a row and its details
  sameAs: 'Same as an earlier suggestion',
  showFirst: 'Show the first',
  suspicious: 'Looks suspicious',
  field: {
    change: 'The change',
    what: 'What happened',
    why: 'Why it would happen again',
    from: 'Came from',
    cmd: 'The command',
    replaces: 'Replaces',
    session: 'Session',
    project: 'Project',
    branch: 'Branch',
    folder: 'Folder',
    model: 'Model',
    id: 'Id',
  },
  // actions
  showDetails: 'Show details',
  hideDetails: 'Hide details',
  openSession: 'Open its session',
  copyChange: 'Copy the change',
  copied: 'the change',
  withdraw: 'Withdraw',
  withdrawn: 'Withdrawn',
  cannotWithdraw: 'Only a new or parked suggestion can be withdrawn',
  withdrawFailed: 'Could not withdraw the suggestion',
  // the page with nothing to show, and with the setting off
  empty: 'Nothing suggested yet',
  emptyAbout:
    'An improvement is a change a session suggests for the sessions after it: a line in the instructions, a skill or a setting, drawn from something that went wrong. A session files one with vitrine suggest, and it waits here until it is reviewed.',
  exampleLabel: 'For example',
  example:
    'vitrine suggest "Run one test file per command." --what "Ran the whole folder and the machine stalled" --target project',
  off: 'Improvements are off: sessions are not asked to suggest any, and nothing new is filed.',
  turnOn: 'Turn them on in Settings',
  loadFailed: 'The suggestions could not be loaded.',
} as const;

/** The block's line when closed: how many in each state, the waiting ones first. */
export const countsLine = (counts: readonly (readonly [string, number])[]): string =>
  counts.map(([state, n]) => `${n} ${state.toLowerCase()}`).join(', ');
