// A project's tickets board as plain data (docs/tickets-board.md, "The page"): the columns of one
// source with their tickets, which of them are open, whether they fit side by side, what the filter
// leaves, where an arrow leads, and the lines that say how the reading went. The page is
// features/tickets/.
import type {
  BoardTicket,
  TicketBoardColumn,
  TicketBoardCounts,
  TicketBoardResponse,
  TicketBoardSource,
  TicketSourceName,
} from '@shared/types';
import { type ColumnMode, modesFit, modesWidth } from './columns';
import { ago } from './format';
import { TICKET_BOARD } from './glossary-ticket-board';
import { sessionName } from './names';
import { needsLine } from './needs';
import type { TicketView } from './route-search';
import { type Direction, type GridSection, gridLocate, gridStep } from './spatial';
import { isDraft, PULL_REQUEST } from './ticket-menu';

/** A column as it is drawn: its name in words, and its tickets in their order. */
export interface TicketColumn extends TicketBoardColumn {
  label: string;
  tickets: BoardTicket[];
}

/** The source the page shows: the address's while it is read for the project, else the first. */
export const sourceShown = (
  sources: readonly TicketBoardSource[],
  wanted: TicketSourceName | undefined,
): TicketBoardSource | null => sources.find((s) => s.source === wanted) ?? sources[0] ?? null;

/** The tickets that hold every word typed: in the key, the title, a label, the kind, the session's name. */
export function filterTickets(tickets: readonly BoardTicket[], typed: string): BoardTicket[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...tickets];
  return tickets.filter((t) => {
    const text = [t.key, t.title, t.kind, ...t.labels, t.session && sessionName(t.session)]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/**
 * The columns of one source in its own order, each with what the filter leaves of its tickets. A
 * ticket in a column the source did not name gets that column, last: nothing is dropped. The group
 * of those that are gone from the tracker is there only while it holds one.
 */
export function columnsOf(
  board: Pick<TicketBoardResponse, 'tickets'>,
  source: TicketBoardSource,
  typed: string,
): TicketColumn[] {
  const own = board.tickets.filter((t) => t.source === source.source);
  const known = new Set(source.columns.map((c) => c.id));
  const unknown = [...new Set(own.map((t) => t.column))]
    .filter((id) => !known.has(id))
    .map((id): TicketBoardColumn => ({ id, name: id.replace(/^own:/, ''), stage: 'todo' }));
  const kept = filterTickets(own, typed);
  return [...source.columns, ...unknown]
    .map((c) => ({
      ...c,
      label: c.name ?? (source.project ? TICKET_BOARD.noStatus : TICKET_BOARD.stage[c.stage]),
      tickets: kept.filter((t) => t.column === c.id),
    }))
    .filter((c) => c.stage !== 'gone' || c.tickets.length > 0);
}

/** A column that starts folded: what is over, and what is not there any more. */
export const startsFolded = (c: Pick<TicketColumn, 'stage'>): boolean =>
  c.stage === 'done' || c.stage === 'gone';

/**
 * Which columns show their tickets, in the columns' order. An empty one folds to its heading; Done
 * and the gone start folded, until opened; when nothing would be open the first with tickets is.
 */
export function ticketModes(
  columns: readonly TicketColumn[],
  opened: readonly string[],
): ColumnMode[] {
  const modes = columns.map(
    (c): ColumnMode =>
      c.tickets.length === 0
        ? 'empty'
        : startsFolded(c) && !opened.includes(c.id)
          ? 'rail'
          : 'open',
  );
  if (!modes.includes('open')) {
    const first = modes.indexOf('rail');
    if (first >= 0) modes[first] = 'open';
  }
  return modes;
}

/** An empty column side by side is as narrow as a folded one (Everything leaves its empty ones out). */
export const narrowed = (modes: readonly ColumnMode[]): ColumnMode[] =>
  modes.map((m) => (m === 'empty' ? 'rail' : m));

/** From this width of the window on, in px, a few statuses are a board by themselves. */
export const BOARD_FROM = 1280;
/** How many open columns are a few. */
export const BOARD_MOST = 6;
/** The least width of a column there, in px at the usual text size: a title's two lines say enough. */
export const COLUMN_LEAST = 176;

/** The columns beside each other: all within the board, or the board scrolling sideways in itself. */
export type Beside = 'fit' | 'scroll';

/**
 * Whether the columns stand beside each other, and how; null: they do not. In any window while every
 * open one is a whole card (`card` px) wide. From BOARD_FROM on, up to BOARD_MOST open ones get
 * narrower first, down to `least` px, and then scroll.
 */
export function besideIn(
  modes: readonly ColumnMode[],
  room: { box: number; window: number; card: number; least: number },
): Beside | null {
  const drawn = narrowed(modes);
  if (modesFit(drawn, room.box, room.card)) return 'fit';
  const open = drawn.filter((mode) => mode === 'open').length;
  if (room.window < BOARD_FROM || open > BOARD_MOST) return null;
  return modesFit(drawn, room.box, room.least) ? 'fit' : 'scroll';
}

/** The least width, in rem, of a board that scrolls sideways in itself. */
export const boardLeast = (modes: readonly ColumnMode[]): number =>
  modesWidth(narrowed(modes), COLUMN_LEAST) / 16;

/**
 * What the page shows: the choice in the address, else columns while they stand beside each other and
 * the list while they do not. Columns that were chosen and do not stand so go one under another.
 */
export function viewShown(
  wanted: TicketView | undefined,
  beside: Beside | null,
): { view: TicketView; beside: Beside | null } {
  const view = wanted ?? (beside ? 'board' : 'list');
  return { view, beside: view === 'board' ? beside : null };
}

/** How many cards of a stacked column stand beside each other. */
export const cardColumns = (width: number, min: number, gap: number): number =>
  Math.max(1, Math.floor((width + gap) / (min + gap)));

/** How many tickets a column shows before "Show all". */
export const SHOWN = 30;
export const shownOf = (tickets: readonly BoardTicket[], all: boolean): readonly BoardTicket[] =>
  all ? tickets : tickets.slice(0, SHOWN);

/** How many of the columns' tickets are neither done nor gone. */
export const openTickets = (columns: readonly TicketColumn[]): number =>
  columns.reduce((n, c) => n + (startsFolded(c) ? 0 : c.tickets.length), 0);

/** The project page's line: what is open by stage, and what waits for the owner. */
export function countParts(counts: TicketBoardCounts): { stages: string; waits: string | null } {
  const stages = (['todo', 'work', 'review'] as const)
    .filter((stage) => counts[stage] > 0)
    .map((stage) => TICKET_BOARD.counted[stage](counts[stage]));
  return {
    stages: stages.join(', ') || TICKET_BOARD.nothingOpen,
    waits: counts.waits > 0 ? TICKET_BOARD.waits(counts.waits) : null,
  };
}

/** How many of a column's tickets wait for the owner. */
export const waitingIn = (tickets: readonly BoardTicket[]): number =>
  tickets.filter((t) => t.waits).length;

/** What waits for the owner at a ticket: what its session asks now, else what it left open. */
export function waitsWords({
  waits,
  session,
}: Pick<BoardTicket, 'waits' | 'session'>): string | null {
  if (!waits) return null;
  if (session?.status === 'waiting') return needsLine(session.needs, session.waitingFor);
  const { questions, actions, asks } = TICKET_BOARD.leftOpen;
  const open = [
    session?.openQuestions && questions(session.openQuestions),
    session?.openActions && actions(session.openActions),
    session?.systemAsks && asks(session.systemAsks),
  ].filter(Boolean);
  return open.join(', ') || TICKET_BOARD.waitsForYou;
}

/** A ticket's marks, in words; one that only a newer server knows says nothing. */
export const markWords = (marks: BoardTicket['marks']): string =>
  marks
    .map((mark) => (TICKET_BOARD.mark as Partial<Record<string, string>>)[mark])
    .filter(Boolean)
    .join('. ');

/**
 * One more fact of a card: that it is a pull request or no issue yet, else its first label, else its
 * kind, where that says something.
 */
export const factOf = (t: Pick<BoardTicket, 'kind' | 'labels'>): string | null =>
  isDraft(t)
    ? TICKET_BOARD.draft
    : t.kind === PULL_REQUEST
      ? t.kind
      : (t.labels[0] ?? (t.kind === 'Issue' ? null : t.kind));

/** That fact says what the ticket is, and nothing else beside it does: a narrow row has it too. */
export const factNeeded = (t: Pick<BoardTicket, 'kind' | 'pullRequest'>): boolean =>
  isDraft(t) || (t.kind === PULL_REQUEST && !t.pullRequest);

/** "The newest 300 of 812.", of a GitHub Project "The first 1,000 of 1,400."; null: nothing was cut. */
export function cutWords({ cut, project }: Pick<TicketBoardSource, 'cut' | 'project'>) {
  if (!cut) return null;
  return (project ? TICKET_BOARD.cutFirst : TICKET_BOARD.cut)(cut.limit, cut.total);
}

/** What the GitHub Project shown and its repository do not share, which is not on the board. */
export const projectFacts = ({
  project,
  elsewhere = 0,
  outside = 0,
}: Pick<TicketBoardSource, 'project' | 'elsewhere' | 'outside'>): string[] =>
  project
    ? [
        ...(elsewhere > 0 ? [TICKET_BOARD.elsewhere(elsewhere)] : []),
        ...(outside > 0 ? [TICKET_BOARD.outsideProject(outside)] : []),
      ]
    : [];

/** What is missing for a GitHub Project's columns: the words up to the way to Ticket sources. */
export interface NeedLine {
  before: string;
  /** To run in a terminal; stands between the two. */
  command: string | null;
  after: string;
}

/** Null when nothing is missing, or something only a newer server knows. */
export function needLine({ need }: Pick<TicketBoardSource, 'need'>): NeedLine | null {
  switch (need?.kind) {
    case 'right':
      return { ...TICKET_BOARD.needRight, command: need.command };
    case 'token':
      return { before: TICKET_BOARD.needToken, command: null, after: '' };
    case 'choose':
      return { before: TICKET_BOARD.needChoice(need.count), command: null, after: '' };
    default:
      return null;
  }
}

/** Why a source's last reading failed and from when the tickets shown are; null when it worked. */
export function problemWords(
  source: Pick<TicketBoardSource, 'problem' | 'readAt'>,
  now: number,
): string | null {
  const why = source.problem?.trim();
  if (!why) return null;
  const failed = TICKET_BOARD.failed(/[.!?]$/.test(why) ? why : `${why}.`);
  return source.readAt ? `${failed} ${TICKET_BOARD.from(ago(source.readAt, now))}` : failed;
}

// ------------------------------------------------------------------ the arrows

const WAYS: Record<string, Direction> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};
export const arrowWay = (key: string): Direction | null => WAYS[key] ?? null;

/** What the arrows walk: the tickets on screen by column, folded and empty ones with none. */
export interface TicketLane {
  id: string;
  keys: readonly string[];
}

/**
 * Where an arrow leads from a ticket; from none, the first. Side by side: up and down its column,
 * across to the nearest column that shows some, at the same height. One under another (`cols` cards
 * to a row, one in the list): on into the group above or below. Null where there is nowhere to go.
 */
export function stepTicket(
  lanes: readonly TicketLane[],
  from: string | null,
  way: Direction,
  { side, cols }: { side: boolean; cols: number },
): string | null {
  const filled = lanes.filter((l) => l.keys.length > 0);
  const at = from === null ? -1 : filled.findIndex((l) => l.keys.includes(from));
  const here = filled[at];
  if (!here || from === null) return filled[0]?.keys[0] ?? null;
  if (side) {
    const index = here.keys.indexOf(from);
    if (way === 'up') return here.keys[index - 1] ?? null;
    if (way === 'down') return here.keys[index + 1] ?? null;
    const beside = filled[at + (way === 'left' ? -1 : 1)];
    return beside ? (beside.keys[Math.min(index, beside.keys.length - 1)] ?? null) : null;
  }
  const grid: GridSection[] = filled.map((l) => ({ ...l, cols, open: true }));
  const place = gridLocate(grid, from);
  const to = place && gridStep(grid, place, way);
  return to ? (grid[to.section]?.keys[to.index] ?? null) : null;
}

// ------------------------------------------------------------------ when to read

/** How often the trackers are asked while the page is open and on screen. */
export const READ_EVERY_MS = 120_000;

/**
 * How long until they are asked again, after the last time this page did (null: it has not); null
 * for never, once the server refused it to this page.
 */
export function nextReadIn(last: number | null, now: number, refused = false): number | null {
  if (refused) return null;
  return last === null ? 0 : Math.max(0, last + READ_EVERY_MS - now);
}

// ------------------------------------------------------------------ where it does not open

/**
 * Whether a failed request says that the board does not open here: the server refuses it to a paired
 * device and a linked computer (src/server/mac-only.ts). Any other failure may pass.
 */
export const opensElsewhere = (status: number | undefined): boolean => status === 403;

/**
 * What the Tickets heading on the project's page is: the way to the board; with no tracker read, the
 * heading and the way to Ticket sources; alone while the board is not known or does not open here.
 */
export function headingShown(
  board: Pick<TicketBoardResponse, 'sources'> | undefined,
  failed: number | undefined,
): 'board' | 'sources' | 'plain' {
  if (!board || opensElsewhere(failed)) return 'plain';
  return board.sources.length > 0 ? 'board' : 'sources';
}
