// The Map's words (docs/map.md). Loaded with the page; its name is in glossary.ts, where the column
// and the palette read it.

import { BOX } from './glossary-chat';
import { TERMINAL } from './glossary-terminal';
import type { Relation } from './map/lines';
import type { Takes } from './map/several';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The first names of a list, and how many more there are. */
function names(files: readonly string[], all: number): string {
  const shown = files.slice(0, 3).map((f) => f.split('/').pop() || f);
  const more = all - shown.length;
  return more > 0 ? `${shown.join(', ')} and ${more} more` : shown.join(', ');
}

export const MAP = {
  region: { team: 'Team', project: 'Project', computer: 'Computer' },
  working: (n: number) => (n === 0 ? 'None working' : `${n} working`),
  waiting: (n: number) => TERMINAL.needCount(n),
  nextWaiting: 'Go to the next one (W)',

  search: 'Search the map',
  searchHint: 'Session, team, project',
  found: (n: number) => (n === 0 ? 'Nothing found' : count(n, 'session', 'sessions')),
  clearSearch: 'Clear the search',

  screens: 'All screens',
  screensAbout: 'Show every session’s screen at once (A)',
  screensBack: 'Back to the map (A)',
  /** Where not all of them fit: `n` stand in the window. */
  shown: (n: number, of: number) => `${n} of ${of} shown`,
  shownFirst: (n: number, of: number) =>
    `${n} of ${of} shown: the ones that need you, then the most recent`,
  /** On a tile whose screen was not looked at for a while: `3m`. */
  stillFrom: (ago: string) => `As of ${ago} ago`,

  fit: 'Fit',
  fitAbout: 'Show the whole map',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  full: 'Zoom to 100%',
  zoom: (percent: number) => `${percent}%`,
  zoomNow: (percent: number) => `Zoom: ${percent}%`,

  show: 'Show',
  showAbout: 'Lines between sessions',
  lines: {
    started: 'Started by',
    files: 'Same files',
    branch: 'Branch of',
    folder: 'Same folder',
    ticket: 'Same ticket',
  } satisfies Record<Relation, string>,
  /** On the arrow of the one chosen: the other may be out of sight. */
  startedBy: (title: string) => `Started by ${title}`,
  started: (title: string) => `Started ${title}`,
  linesAbout: {
    started: 'An arrow from the session that started it',
    files: 'Both change the same files',
  },
  ofOne: 'Branches, folders and tickets in common show for the session you choose.',
  more: (n: number) => `${count(n, 'more line', 'more lines')}: choose a session to see its own`,

  files: names,
  /** One line in words, as seen from one of its two sessions. */
  relation: (kind: Relation, from: boolean, other: string, says?: string): string => {
    switch (kind) {
      case 'started':
        return from ? `Started ${other}` : `Started by ${other}`;
      case 'files':
        return `Changes the same files as ${other}${says ? `: ${says}` : ''}`;
      case 'branch':
        return from ? `${other} is a branch of it` : `Branch of ${other}`;
      case 'folder':
        return `In the same folder as ${other}`;
      case 'ticket':
        return `Same ticket as ${other}${says ? `: ${says}` : ''}`;
    }
  },

  open: 'Open',
  /** On a phone's sheet, where no title stands beside the button. */
  openSession: 'Open session',
  /** From near: what a card shows, and the line that becomes the message box. */
  toChat: 'Show the chat',
  toTerminal: 'Show the terminal',
  writing: 'Writing',
  message: 'Message…',
  messageTo: (title: string) => `Message to ${title}`,
  notSent: 'The message was not sent',
  answer: 'Answer…',
  asks: (title: string) => `What ${title} asks`,
  closeAsk: 'Close',
  closeSheet: 'Close',
  /** From what it asks, on a phone, where one stands in the other's place. */
  backFromAsk: 'Back to what it said',
  /** No hook told of it: a dialog on the terminal's own screen. */
  asksThere: 'It asks this in its terminal.',
  lead: 'lead',
  paused: 'paused',
  blocked: 'Blocked',
  asList: 'Show as a list',
  /** The list a screen reader gets, and its headings. */
  listName: 'Sessions on the map',
  listHelp:
    'Arrow keys go to the nearest session that way, Enter goes closer and then opens it, W goes to the next one that waits for you, A shows all screens at once. X chooses several, I then writes to all of them. Alt and an arrow key moves a session in its region, with Shift its whole region.',
  heading: (kind: 'team' | 'project' | 'computer', name: string, n: number, waits: number) =>
    [
      `${name}, ${kind}`,
      count(n, 'session', 'sessions'),
      waits > 0 ? TERMINAL.needCount(waits) : null,
    ]
      .filter(Boolean)
      .join(', '),
  lastSeen: (ago: string) => `Last seen ${ago}`,

  /** In the corner of the window: how many wait beyond one of its edges. */
  beyond: (n: number, edge: 'left' | 'right' | 'top' | 'bottom') =>
    `${TERMINAL.needCount(n)} ${{ left: 'to the left', right: 'to the right', top: 'further up', bottom: 'further down' }[edge]}`,

  /** Arranging by hand: over a team, over another project, over another region. */
  joins: (team: string) => `Add to ${team}…`,
  staysWith: 'It stays with its own project',
  staysOn: 'It stays with its computer',
  noRoom: 'No room here',
  notPut: 'It could not be put there',
  /** Said to a reader after a key moved something. */
  putAt: (title: string, col: number, row: number) => `${title}: row ${row + 1}, place ${col + 1}`,
  putRegion: (name: string) => `${name} moved`,
  atEdge: 'That is the edge of its region',
  tidy: 'Tidy up',
  tidyAbout: 'Lays everything out anew, with Undo',
  tidied: 'The map is tidied up',
  notTidied: 'The map was not tidied up',
  undo: 'Undo',
  notUndone: 'The places were not put back',

  /** In a phone's sheet, until its chat or its terminal is there. */
  reading: 'Reading…',

  moved: (name: string) => `${name} moved: it needed room`,
  goThere: 'Go there',
  notOnMap: 'That session is not on the map: it has slept for more than a day, or it is archived.',

  empty: 'No session runs',
  emptyAbout: 'Each session you start gets a place here, beside those of its team or its project.',
} as const;

const sessions = (n: number) => count(n, 'session', 'sessions');

/** One text to several sessions chosen on the map. What is chosen itself is LIFECYCLE's. */
export const MAP_SEVERAL = {
  write: (n: number) => `Message ${n}…`,
  most: (n: number, left: number) =>
    `At most ${n} at once: ${left === 1 ? 'one was' : `${left} were`} left out`,
  notHere: 'It runs on another computer: open it to write to it.',
  /** `of`: of so many chosen, when some of them cannot take it or were left out. */
  title: (n: number, of: number) =>
    n === 0
      ? 'Message to several sessions'
      : n < of
        ? `Message to ${n} of ${sessions(of)}`
        : `Message to ${sessions(n)}`,
  about: 'Each gets it separately, as if you wrote it in its chat.',
  text: 'Message',
  who: 'Who gets it',
  tick: (title: string) => `Send to ${title}`,
  takes: {
    ready: 'Gets it now',
    busy: 'Working: gets it when this turn ends',
    asleep: 'Sleeping: sending wakes it',
    waiting: 'Waits for you: answer it first',
    trust: 'Asks whether to trust its folder: answer it in the terminal first',
    'not-hosted': 'Runs in another terminal',
    'no-daemon': BOX.noDaemon,
    moving: 'On its way to another computer',
  } satisfies Record<Takes, string>,
  send: (n: number) => (n === 0 ? 'Send' : `Send to ${n}`),
  sending: BOX.sending,
  sent: BOX.sent,
  failed: (why: string) => `Not sent: ${why}`,
  /** Some got it and some did not: the button then reaches only these. */
  again: (n: number) => `Send again to ${n}`,
  done: (n: number) => `Sent to ${sessions(n)}`,
  notSent: (n: number) => `Not sent to ${sessions(n)}`,
  cancel: 'Cancel',
  close: 'Close',
} as const;
