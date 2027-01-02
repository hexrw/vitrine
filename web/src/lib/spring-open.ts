// What a file dragged over the window opens on its way (docs/chat.md, "A file carried to another
// session"): resting on a session's card for a moment opens the session, so that the file can be let
// go on its message box. The same for the button of the folded list, the Chat tab, and a line of To
// do or the Inbox that has a session. Resting never attaches anything. Plain data: the host
// (features/spring/spring-host.tsx) turns the browser's drag events into these steps.

/** How long a file rests on something before it opens: long enough to pass over a list. */
export const SPRING_MS = 700;
/** How far the pointer moves (px) before what came under it after an opening counts as meant. */
export const SPRING_MOVE = 6;

/**
 * What opens: a `session`'s card, in the list or its dropdown; a `row` of another list about a
 * session (its id is the Claude session's); the folded `list`'s button; the `chat` tab.
 */
const KINDS = ['session', 'row', 'list', 'chat'] as const;
export type SpringKind = (typeof KINDS)[number];

export interface SpringTarget {
  kind: SpringKind;
  id: string;
  /** It shows already, or leads nowhere: resting on it does nothing. */
  open: boolean;
}

/** The attributes that make an element open under a file. */
export const springs = (kind: SpringKind, id = '') => ({
  'data-spring': kind,
  'data-spring-id': id,
});

/** What an element's attributes say it is; null for none. */
export function springOf(
  kind: string | undefined,
  id: string | undefined,
  open: boolean,
): SpringTarget | null {
  const known = KINDS.find((k) => k === kind);
  return known ? { kind: known, id: id ?? '', open } : null;
}

/** Whether a file let go on it is taken there: a session's card alone, which attaches it. */
export const takesDrop = (on: SpringTarget | null): on is SpringTarget => on?.kind === 'session';

export interface Point {
  x: number;
  y: number;
}

export interface Spring {
  /** A drag that carries files is over the window. */
  files: boolean;
  /** What it is over, and where the pointer is. */
  on: SpringTarget | null;
  point: Point | null;
  /** When what it is over opens (ms); null: it does not, or has. */
  due: number | null;
  /** What opened last, and where the pointer was, until it moves on from there. */
  last: { on: SpringTarget; point: Point } | null;
}

/** No file is over the window. */
export const AT_REST: Spring = { files: false, on: null, point: null, due: null, last: null };

export type SpringEvent =
  /** The drag came in, moved or rests: what is under it now, null for nothing that opens. */
  | { type: 'over'; files: boolean; on: SpringTarget | null; at: number; point: Point }
  /** Time went by. */
  | { type: 'time'; at: number }
  /** Let go, called off, or gone out of the window. */
  | { type: 'end' };

const same = (a: SpringTarget | null, b: SpringTarget | null) =>
  a !== null && b !== null && a.kind === b.kind && a.id === b.id;

const near = (a: Point, b: Point) =>
  Math.abs(a.x - b.x) < SPRING_MOVE && Math.abs(a.y - b.y) < SPRING_MOVE;

/** One step: how it stands after an event, and what opens with it, if anything. */
export function springStep(
  was: Spring,
  event: SpringEvent,
): { now: Spring; opens: SpringTarget | null } {
  if (event.type === 'end') return { now: AT_REST, opens: null };
  if (event.type === 'time') {
    const { on, point, due } = was;
    if (!on || !point || due === null || event.at < due) return { now: was, opens: null };
    return { now: { ...was, due: null, last: { on, point } }, opens: on };
  }
  // A text, a link: none of this is about them.
  if (!event.files) return { now: AT_REST, opens: null };
  const { on, point, at } = event;
  // One opens once while the file stays on it. And an opening may move the list: what slides under
  // a pointer that rests was not asked for.
  const last = was.last && (same(was.last.on, on) || near(was.last.point, point)) ? was.last : null;
  const waits = on !== null && !on.open && last === null;
  const due = !waits ? null : same(was.on, on) && was.due !== null ? was.due : at + SPRING_MS;
  return { now: { files: true, on, point, due, last }, opens: null };
}
