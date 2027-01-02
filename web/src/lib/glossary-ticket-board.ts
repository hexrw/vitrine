// The words of a project's tickets board (docs/tickets-board.md): its page, the line on the project's
// page, the row's menu. Loaded with those, never with the first page. The names of the sources and
// Ticket sources itself are in glossary-tickets.ts.
import type { TicketMark, TicketStage } from '@shared/types';
import { TICKETS } from './glossary';

const count = (n: number) => n.toLocaleString('en-US');

export const TICKET_BOARD = {
  title: TICKETS,
  /** The palette's entry for a project's board. */
  of: (project: string) => `Tickets of ${project}`,
  /** The columns Vitrine works out, and the group of what a full answer came without. */
  stage: {
    todo: 'To do',
    work: 'In work',
    review: 'In review',
    done: 'Done',
    gone: 'Not on the board any more',
  } satisfies Record<TicketStage, string>,
  /** The first column of a GitHub Project, for the tickets without one. */
  noStatus: 'No status',
  /** Under the controls, where the tracker has only open and closed. */
  workedOut: 'Columns worked out from sessions and pull requests',
  /** Under the controls, before the name of the GitHub Project whose Status the columns are. */
  fromProject: 'Columns from the GitHub Project',
  /** What that Project holds and the board does not, and the other way round. */
  elsewhere: (n: number) =>
    n === 1
      ? '1 item of another repository is not shown'
      : `${count(n)} items of other repositories are not shown`,
  outsideProject: (n: number) =>
    n === 1
      ? '1 open issue is not in the Project'
      : `${count(n)} open issues are not in the Project`,
  /** What is missing for a GitHub Project's columns; the link to Ticket sources ends each. */
  needRight: {
    before: 'The GitHub login cannot read Projects yet. For their columns here, run',
    after: 'in a terminal, then Refresh. Or set GitHub Project to “Issues only” in',
  },
  needToken:
    'The GitHub token cannot read Projects. For their columns here, give it that right (read:project), then Refresh. Or set GitHub Project to “Issues only” in',
  needChoice: (n: number) =>
    `${count(n)} GitHub Projects are linked to the repository. To see the columns of one, set it as GitHub Project in`,
  /** What the button beside that command copies. */
  theCommand: 'the command',

  // The line on the project's page.
  all: 'All tickets',
  counted: {
    todo: (n: number) => `${count(n)} to do`,
    work: (n: number) => `${count(n)} in work`,
    review: (n: number) => `${count(n)} in review`,
  },
  nothingOpen: 'No open ticket',
  waits: (n: number) => (n === 1 ? '1 waits for you' : `${count(n)} wait for you`),

  // The controls.
  source: 'Source',
  view: 'View',
  filter: 'Filter the tickets',
  clearFilter: 'Clear the filter',
  refresh: 'Refresh',
  reading: 'Reading',
  read: (ago: string) => `Read ${ago}`,
  neverRead: 'Not read yet',

  // A card.
  waitsForYou: 'Waits for you',
  /** What a session that asks nothing now has left open for the owner. */
  leftOpen: {
    questions: (n: number) => `${count(n)} open ${n === 1 ? 'question' : 'questions'}`,
    actions: (n: number) => `${count(n)} open ${n === 1 ? 'action item' : 'action items'}`,
    asks: (n: number) => `${count(n)} ${n === 1 ? 'request' : 'requests'} to allow`,
  },
  moreSessions: (n: number) => `${count(n)} more`,
  moreSessionsLong: (n: number) => `${count(n)} more ${n === 1 ? 'session' : 'sessions'}`,
  /** Said after a title that leads to the tracker. */
  outside: (tracker: string) => `opens ${tracker} in a new tab`,
  changed: (ago: string) => `Changed ${ago}`,
  /** Of a draft of a GitHub Project, in the place of its kind. */
  draft: 'Not an issue yet',
  mark: {
    'closed-pull-open': 'Closed, pull request open',
    'merged-ticket-open': 'Merged, ticket open',
    quiet: 'Quiet for 3 days',
    'closed-not-done': 'Closed, status not done',
    archived: 'Archived in the Project',
  } satisfies Record<TicketMark, string>,

  // What a ticket offers (lib/ticket-menu.ts).
  start: 'Start',
  openSession: 'Open session',
  openIn: (tracker: string) => `Open in ${tracker}`,

  // A long column.
  showAll: (n: number) => `Show all ${count(n)}`,
  showFewer: 'Show fewer',
  show: (column: string) => `Show ${column}`,
  fold: (column: string) => `Fold ${column}`,

  // How the reading went.
  failed: (why: string) => `The last reading failed: ${why}`,
  from: (ago: string) => `These tickets are from ${ago}.`,
  notAsked: (why: string | null) =>
    why ? `The tickets could not be read now: ${why}` : 'The tickets could not be read now.',
  cut: (limit: number, total: number | null) =>
    total === null
      ? `The newest ${count(limit)}.`
      : `The newest ${count(limit)} of ${count(total)}.`,
  /** Of a GitHub Project, which has an order of its own. */
  cutFirst: (limit: number, total: number | null) =>
    total === null ? `The first ${count(limit)}.` : `The first ${count(limit)} of ${count(total)}.`,
  /** Before the link to Ticket sources. */
  narrowIn: 'Narrow it in',

  // Nothing to show.
  noSource: 'No tickets are read for this project',
  none: (where: string) => `No ticket in ${where}.`,
  noneInProject: (title: string) => `No ticket of this repository in ${title}.`,
  noMatch: (words: string) => `No ticket has “${words}”.`,
  loading: 'Loading the tickets',
  /** In the page's place on a paired device, which the server refuses the board. */
  onMac: 'A project’s tickets open only on the Mac that runs Vitrine.',
} as const;
