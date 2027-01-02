// The palette's lines (features/palette/command-palette.tsx), as plain logic: which sessions and
// things found it lists, each once; what stands first with nothing typed; and what Enter and ⌘Enter
// do on the line highlighted, which the foot says. A line is known by its value: `action:` a page or
// an action, `page:` an action of the page behind, `keys:` a shortcut, `search:all` the search page;
// any other is a session, a ticket or a thing found, which has an address of its own.
import type { HostedSession, SearchHit } from '@shared/types';
import type { BoardEntry } from './board';
import { COLUMN, PHONE } from './glossary-shell';
import { hostedLook, hostedTitle } from './hosted';
import { isArchived } from './lifecycle';
import { activeAtOf } from './terminal-list';

export type PaletteLine = 'opens' | 'runs' | 'key' | 'search';

export function paletteLine(value: string): PaletteLine {
  if (/^(action|page):/.test(value)) return 'runs';
  if (value.startsWith('keys:')) return 'key';
  if (value === 'search:all') return 'search';
  return 'opens';
}

/** Lines shown with nothing typed, after what needs the owner: the sessions used last. */
export const RECENT = 8;

/** The pages and actions shown with nothing typed, by id: what one does most, in both modes. */
export const FIRST_ACTIONS = ['new-session', 'todo', 'inbox', 'terminals'] as const;

/** Those of the actions offered here, in that order, wherever they stand in the whole list. */
export const firstActions = <A extends { id: string }>(actions: readonly A[]): A[] =>
  FIRST_ACTIONS.flatMap((id) => actions.find((a) => a.id === id) ?? []);

// ------------------------------------------------------------------ sessions, each once

/** A session or a ticket: a session's card in the Sessions list, or the board's entry. */
export type SessionLine = {
  key: string;
  /** It waits on the owner. */
  needs: boolean;
  /** When it last did something. */
  at: number;
} & ({ from: 'list'; session: HostedSession } | { from: 'board'; entry: BoardEntry });

const wordsOf = (query: string): string[] => query.toLowerCase().split(/\s+/).filter(Boolean);

/** The words name a session Vitrine runs: its title, folder, project or tickets. */
function names(h: HostedSession, words: readonly string[]): boolean {
  const text = [hostedTitle(h), h.cwd, h.project?.name, ...(h.tickets ?? [])]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return words.every((w) => text.includes(w));
}

const listLine = (session: HostedSession): SessionLine => ({
  from: 'list',
  key: `hosted:${session.id}`,
  needs: hostedLook(session).needsYou,
  at: activeAtOf(session),
  session,
});

const boardLine = (entry: BoardEntry): SessionLine => ({
  from: 'board',
  key: entry.key,
  needs: entry.status === 'waiting',
  at: entry.lastActive,
  entry,
});

/**
 * The sessions and tickets a query finds: the board's `entries` that match it, and the sessions
 * Vitrine runs (`hosted`) it names, what needs the owner first, then the one used last. A session is
 * one line: its card in the Sessions list, which opens the session itself, stands for the board's
 * entry. One the list does not hold (archived) or that runs in another terminal keeps the board's,
 * whose page tells all of it. A ticket is a line of its own: it says how many sessions it has.
 */
export function sessionLines(
  entries: readonly BoardEntry[],
  hosted: readonly HostedSession[],
  query: string,
): SessionLine[] {
  // Of two that hold one Claude session, the one that runs, else the one used last.
  const ordered = [...hosted].sort(
    (a, b) =>
      Number(b.state === 'running') - Number(a.state === 'running') ||
      activeAtOf(b) - activeAtOf(a),
  );
  const cards = new Map<string, HostedSession>();
  for (const h of ordered) {
    const id = h.claudeSessionId;
    if (id && !cards.has(id) && !isArchived(h) && !h.liveElsewhere) cards.set(id, h);
  }
  const shown = new Set<string>();
  const lines = entries.map((entry) => {
    if (entry.kind === 'ticket') return boardLine(entry);
    shown.add(entry.session.id);
    const card = cards.get(entry.session.id);
    return card ? listLine(card) : boardLine(entry);
  });
  const words = wordsOf(query);
  for (const h of words.length > 0 ? ordered : []) {
    const id = h.claudeSessionId;
    if ((id && shown.has(id)) || !names(h, words)) continue;
    if (id) shown.add(id);
    lines.push(listLine(h));
  }
  return lines.sort((a, b) => Number(b.needs) - Number(a.needs) || b.at - a.at);
}

/** The Claude sessions the lines stand for, for what is found in everything to leave out. */
export const sessionsOf = (lines: readonly SessionLine[]): Set<string> =>
  new Set(
    lines.flatMap((l) => {
      if (l.from === 'list') return l.session.claudeSessionId ?? [];
      return l.entry.kind === 'session' ? l.entry.session.id : [];
    }),
  );

// ------------------------------------------------------------------ found in everything

/** Things found shown while typing; the Search page has the rest. */
export const FOUND = 6;
/** How many are asked for, since a session's own title, prompt and report are one line. */
export const FOUND_ASKED = 24;

/** Hits that carry their session's title: each would read as the session once more. */
export const TITLED_BY_SESSION: ReadonlySet<SearchHit['kind']> = new Set([
  'session',
  'prompt',
  'report',
]);

/**
 * What is listed of the hits, best first: a session at most once, by its best hit, and not when a
 * line above is that session (`listed`). What a session holds (a note, a record, a file) has a
 * title of its own and stays.
 */
export function foundLines(hits: readonly SearchHit[], listed: ReadonlySet<string>): SearchHit[] {
  const seen = new Set(listed);
  const lines = hits.filter((hit) => {
    if (!hit.sessionId || !TITLED_BY_SESSION.has(hit.kind)) return true;
    if (seen.has(hit.sessionId)) return false;
    seen.add(hit.sessionId);
    return true;
  });
  return lines.slice(0, FOUND);
}

// ------------------------------------------------------------------ on a phone

/** Where the box starts on a phone: the top of the page, clear of what the phone keeps there. */
export const PHONE_TOP = 'max(0.5rem, env(safe-area-inset-top))';

/**
 * The results' largest height on a phone: what the page shows (px, less the on-screen keyboard),
 * less the box's top, its field (3rem) and edges, and a gap under it, which while no keyboard is up
 * keeps clear of the home indicator.
 */
export const phoneResults = (visible: number, keyboard: boolean): string =>
  `calc(${visible}px - ${PHONE_TOP} - 3rem - 2px - ${
    keyboard ? '0.5rem' : 'max(0.5rem, env(safe-area-inset-bottom))'
  })`;

// ------------------------------------------------------------------ words

export const PALETTE = {
  /** The field: its name, and what it says while empty; on a phone, where it is short, as More names it. */
  field: 'Session, page, action or words to find',
  ask: 'Go to a session or a page, or search everything',
  askPhone: PHONE.palette,
  recent: 'Recently active',
  /** The sessions the words typed find. */
  sessions: (tickets: boolean) => (tickets ? 'Sessions and tickets' : 'Sessions'),
  /** What the page in view offers, by its name. */
  onPage: (page: string) => `On this page: ${page}`,
  pages: 'Pages and actions',
  /** The owner's saved actions, in the desktop app. */
  saved: 'Actions',
  found: 'Found in everything',
  /** The line that opens the Search page with the words typed. */
  search: (query: string) => `Search everything for “${query}”`,
  /** The same after "Nothing matches …", which names the words. */
  searchAll: COLUMN.search,
  /** Nothing listed yet, while the answer is on its way. */
  looking: 'Searching everything',
  loading: 'Loading the board',
  keys: 'Keyboard shortcuts',
  /** The foot, by what the highlighted line is. */
  enter: {
    opens: 'opens it',
    runs: 'does it',
    key: 'lists every key',
    search: 'opens the search',
  } satisfies Record<PaletteLine, string>,
  /** What ⌘Enter does, where a line has an address. */
  newTab: 'opens it in a new tab',
  /** At the foot's right end, after the key ?. */
  allKeys: 'every key',
} as const;
