// The words of every place Vitrine says something failed: the full page, a panel that could not
// be shown, a failed action's toast, "not found", the server away and a page left behind by an
// update. Loads with the board (the full page must show when nothing else could load): keep it
// short. One word per concept: "the server" is Vitrine's own, "reload" loads the page again,
// "try again" repeats only what failed.

import { HELPER_PART, PLAIN_ERROR } from './glossary';

/** What a 404 is about on a page: what was not found. */
export type Thing = 'page' | 'session' | 'ticket' | 'work' | 'project' | 'team';

export const ERRORS = {
  app: 'Vitrine',
  /** The ways out, as buttons. */
  tryAgain: 'Try again',
  tryingAgain: 'Trying again',
  reload: PLAIN_ERROR.reload,
  /** `/`: the owner's start page, Sessions unless they chose another. */
  start: 'Go to the start page',
  back: 'Back',
  search: 'Search Vitrine',
  /** The crumb of a page that is not there. */
  notFound: 'Not found',
  details: 'Details',
  copy: 'Copy details',
  copied: 'Copied',
  copyRefused: 'The browser refused the clipboard: the details are selected, press ⌘C or Ctrl+C.',
  /** The rows of the details, in the order they show and are copied. */
  rows: {
    error: 'Error',
    where: 'Where',
    request: 'Request',
    errorId: 'Server error id',
    when: 'When',
    app: 'App',
    browser: 'Browser',
    stack: 'Stack trace',
    componentStack: 'Component stack',
  },
  /** The first line of what Copy details puts on the clipboard. */
  report: 'Vitrine error report',
  said: (text: string) => `the server said: ${text}`,
  build: (version: string, commit: string | null) =>
    commit ? `Vitrine ${version}, build ${commit}` : `Vitrine ${version}`,
  nothingThrown: 'nothing was thrown, only an empty value',

  /** The full page, by what failed. */
  page: {
    broken: {
      title: PLAIN_ERROR.title,
      hint: 'Something in its code failed. Try again; if it fails again, copy the details below for the developer.',
    },
    offline: {
      title: 'Vitrine’s server is not answering',
      hint: 'This page tries again by itself once the server is back. If it stopped, start it with vitrine serve.',
      /** The same on a paired device, whose reader has no terminal on the Mac at hand. */
      hintOnDevice:
        'This page tries again by itself once the server is back. The Mac may be asleep, or Vitrine stopped.',
    },
    stale: {
      title: 'This page was updated',
      hint: 'Vitrine has a new version since this page opened. Reload to get it.',
    },
    server: {
      title: 'Vitrine’s server ran into a problem',
      hint: (id: string | null) =>
        id
          ? `Its log has it under error ${id}. Try again; if it fails again, copy the details for the developer.`
          : 'Try again; if it fails again, copy the details for the developer.',
    },
    refused: {
      title: 'The server turned this page down',
      hint: (said: string) => `It said: ${said}.`,
    },
  },

  /** A panel or a part of a page, in its own space: `name` is the part, "The Activity panel". */
  part: {
    broken: (name: string) => `${name} could not be shown`,
    failed: (name: string) => `${name} could not be loaded`,
    stale: (name: string) => `${name} was updated`,
    brokenHint:
      'The rest of the page still works. Try again, or copy the details for the developer.',
  },

  /** What an action's toast or a part says after its title, by what failed. */
  hint: {
    offline: 'Vitrine’s server is not answering. Try again once it is back.',
    stale: 'Vitrine has a new version since this page opened. Reload to get it.',
    server: (id: string | null) =>
      id
        ? `The server ran into a problem (error ${id} in its log).`
        : 'The server ran into a problem.',
    refused: (said: string) => `The server said: ${said.replace(/[.\s]+$/, '')}.`,
    gone: 'It no longer exists.',
  },

  /** "Not found": what was not found and where to go. */
  gone: {
    page: {
      title: 'There is no page at this address',
      hint: 'The link may be cut short or out of date. Search finds any session, ticket or file.',
    },
    session: {
      title: 'This session no longer exists',
      hint: 'It was removed, or the link is cut short or out of date. Search finds a session by its name.',
    },
    ticket: {
      title: 'No session is working on this ticket',
      hint: 'A session gets its ticket from its name or its worktree folder. Check the spelling in the address, or search for the ticket.',
    },
    work: {
      title: 'This work item no longer exists',
      hint: 'It was removed, or the link is cut short or out of date. Search finds a ticket by its key or its title.',
    },
    project: {
      title: 'This project no longer exists',
      hint: 'Its sessions may have been removed, or the link is out of date. Projects lists every one.',
    },
    team: {
      title: 'There is no team at this address',
      hint: 'The link is cut short or out of date. The teams there are stand first in the Sessions list.',
    },
  } satisfies Record<Thing, { title: string; hint: string }>,

  /** The server away, as a calm note that goes by itself. */
  away: {
    title: 'Reconnecting to Vitrine’s server',
    hint: 'What is on this page stays; it catches up once the server is back.',
    long: 'Still not answering. If the server stopped, start it with vitrine serve.',
    /** The same on a paired device, whose reader has no terminal on the Mac at hand. */
    longOnDevice: 'Still not answering. The Mac may be asleep, or Vitrine stopped.',
    back: 'Back in touch with the server',
    updated: 'Vitrine was updated',
    updatedHint: 'Reload to get the new version.',
    dismiss: 'Close the note',
  },

  /** The names of the parts that get their own error box. */
  parts: {
    activity: 'The Activity panel',
    chat: 'The chat',
    helper: HELPER_PART,
    terminal: 'The terminal',
    section: 'This section',
  },

  /** What a read that failed could not read, as the title of its box. */
  reads: {
    dataTables: 'The database could not be read',
    dataRows: 'The rows could not be read',
  },
} as const;
