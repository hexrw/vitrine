// What waits on the owner in a session's chat, on a phone (docs/web.md, "On a phone";
// features/chat/card-sheet.tsx draws it): a bottom sheet over the conversation holding whatever
// card waits, which can be put away to one line above the message box and brought back. Here is
// what does not need a browser: what the sheet and the line do as requests come and go, the line's
// words, how tall the sheet may be, and a drag that puts it away. Nothing here answers a request.
import { NO_EXPIRY } from '@shared/elicitation';
import type { ChatRequest, QuestionRecord } from '@shared/types';
import { cardHeading } from './chat-cards';
import { CARD, CARD_SHEET } from './glossary-chat';
import { QUESTION_CARD } from './glossary-todo';
import { LONG_PRESS_SLOP } from './menu-keys';
import { clock, secondsLeft } from './question-card';
import type { SwipePoint } from './swipe';

// ------------------------------------------------------------ what waits

/** One thing that waits, as the line and the sheet's head tell of it; the card itself is drawn elsewhere. */
export interface Waits {
  /** The same for one request as long as it waits; another request has another. */
  id: string;
  /** What waits, in a few words. */
  what: string;
  /** Since when; null when not known. */
  at: number | null;
  /**
   * What happens by itself, and when: the prompt is accepted (the setting), the session's call
   * stops waiting for the answer, or an MCP server's question is declined (its card says so).
   */
  ends?: { at: number; how: 'accepted' | 'waiting' } | null;
}

function requestEnds(r: ChatRequest): Waits['ends'] {
  if (r.auto && !r.autoNever) return { at: r.auto.at, how: 'accepted' };
  // One the session daemon does not hold for its card.
  const timed = r.kind === 'elicitation' || r.kind === 'refusal';
  return timed && r.until !== NO_EXPIRY ? { at: r.until, how: 'waiting' } : null;
}

/** A request of Claude Code's own (a permission, questions, a plan; any other kind by its heading). */
export function requestWaits(r: ChatRequest): Waits {
  return {
    id: `request:${r.id}`,
    what:
      r.kind === 'question'
        ? CARD_SHEET.questions(r.questions?.length ?? 1)
        : r.kind === 'plan'
          ? CARD_SHEET.plan
          : cardHeading(r),
    at: r.at,
    ends: requestEnds(r),
  };
}

/** A question the session recorded (vitrine question, ask_owner). */
export function questionWaits(q: Pick<QuestionRecord, 'id' | 'createdAt' | 'waitingUntil'>): Waits {
  return {
    id: `question:${q.id}`,
    what: CARD_SHEET.questions(1),
    at: q.createdAt,
    ends: q.waitingUntil ? { at: q.waitingUntil, how: 'waiting' } : null,
  };
}

// ------------------------------------------------------------ the words

/** How long it has waited ("2 min"); null in the first minute and a half, and when not known. */
export function waitedWords(at: number | null, now: number): string | null {
  if (at === null) return null;
  const s = Math.max(0, now - at) / 1000;
  if (s < 90) return null;
  const minutes = Math.round(s / 60);
  if (minutes < 60) return CARD_SHEET.minutes(minutes);
  const hours = Math.round(s / 3600);
  return hours < 24 ? CARD_SHEET.hours(hours) : CARD_SHEET.days(Math.round(s / 86_400));
}

/** The countdown of a card that ends by itself; null for one that does not, or once it has. */
export function endsWords(w: Pick<Waits, 'ends'>, now: number): string | null {
  if (!w.ends) return null;
  if (w.ends.how === 'accepted') {
    return CARD.auto.in(Math.max(0, Math.ceil((w.ends.at - now) / 1000)));
  }
  const left = secondsLeft(w.ends.at, now);
  return left === null ? null : QUESTION_CARD.left(clock(left));
}

/** The second half of the line, and the sheet's head: the countdown while there is one, else the age. */
export const whenWords = (w: Waits, now: number): string | null =>
  endsWords(w, now) ?? waitedWords(w.at, now);

/** The line's first half: what waits, and how many more. */
export function lineWhat(cards: readonly Waits[], shown: string | null): string {
  const card = cards.find((c) => c.id === shown) ?? cards[0];
  if (!card) return '';
  return cards.length > 1 ? CARD_SHEET.andMore(card.what, cards.length - 1) : card.what;
}

// ------------------------------------------------------------ open or put away

export interface SheetState {
  /** What waits now, in order. */
  ids: readonly string[];
  /** Per request, for as long as the page lives: how the owner left it. Absent: never seen. */
  kept: Readonly<Record<string, 'open' | 'away'>>;
  /** The one the sheet shows, or the line tells of. */
  shown: string | null;
  /** How often something came that only the line told of: each time it pulses once. */
  told: number;
}

export const NO_SHEET: SheetState = { ids: [], kept: {}, shown: null, told: 0 };

export type SheetEvent =
  /**
   * What waits now. `busy`: the owner writes in a field, or has a menu, a sheet or a dialog open,
   * which a sheet rising by itself would cover.
   */
  | { t: 'cards'; ids: readonly string[]; busy: boolean }
  /** Later, a swipe down, Escape, or a tap on the conversation. */
  | { t: 'away' }
  /** A tap on the line. */
  | { t: 'open' }
  /** Previous or next. */
  | { t: 'go'; id: string };

/** Whether the sheet is up. */
export const sheetOpen = (s: SheetState): boolean => s.shown !== null && s.kept[s.shown] === 'open';

function whatWaits(s: SheetState, ids: readonly string[], busy: boolean): SheetState {
  if (ids.length === s.ids.length && ids.every((id, i) => id === s.ids[i])) return s;
  const fresh = ids.filter((id) => s.kept[id] === undefined);
  const kept = { ...s.kept };
  for (const id of fresh) kept[id] = busy ? 'away' : 'open';
  const told = busy && fresh.length > 0 ? s.told + 1 : s.told;
  const still = s.shown !== null && ids.includes(s.shown);
  let shown: string | null;
  // The card being read stays, whatever comes beside it.
  if (still && sheetOpen(s)) shown = s.shown;
  else if (!busy && fresh[0] !== undefined) shown = fresh[0];
  else if (still) shown = s.shown;
  // Settled: the next one not put away; else the line tells of the first.
  else shown = ids.find((id) => kept[id] === 'open') ?? ids[0] ?? null;
  return { ids, kept, shown, told };
}

/**
 * The sheet after something happened. A request seen for the first time opens it once, unless the
 * owner is busy (then the line alone tells of it). Put away, everything that waits stays put away:
 * a redraw, a reconnect or another request's end opens none of it.
 */
export function sheetAfter(s: SheetState, event: SheetEvent): SheetState {
  switch (event.t) {
    case 'cards':
      return whatWaits(s, event.ids, event.busy);
    case 'away': {
      const kept = { ...s.kept };
      for (const id of s.ids) kept[id] = 'away';
      return { ...s, kept };
    }
    case 'open':
      return s.shown === null ? s : { ...s, kept: { ...s.kept, [s.shown]: 'open' } };
    case 'go':
      return s.ids.includes(event.id)
        ? { ...s, shown: event.id, kept: { ...s.kept, [event.id]: 'open' } }
        : s;
  }
}

/**
 * How long (ms) a card just shown takes no press: a tap meant for what the sheet rises over, or the
 * second of two on a card that gave way to the next, must not answer. The sheet slides for as long.
 */
export const SETTLE_MS = 500;

// ------------------------------------------------------------ the sheet's size

/** The most of the visible page the sheet takes, so the conversation shows above it. */
export const SHEET_SHARE = 0.85;
/** Visible heights (px) under this (a phone on its side with its keyboard up) are too low to share. */
export const SHEET_LOW = 360;
/** Under this (px) the sheet's buttons stand side by side: the keyboard is up, or the phone on its side. */
export const SHEET_TIGHT = 560;

/** The sheet's largest height for the visible height (px): the page less the on-screen keyboard. */
export const sheetMax = (visible: number): number =>
  Math.round(visible < SHEET_LOW ? visible - 8 : visible * SHEET_SHARE);

/**
 * How much room (px) the conversation needs at its end so its last lines can be read above the
 * sheet: what the sheet covers of the box they scroll in.
 */
export const sheetRoom = (sheetTop: number, conversationBottom: number): number =>
  Math.max(0, Math.round(conversationBottom - sheetTop));

/**
 * How far to scroll the box a field is in, so the field stands inside it with a gap: 0 when it
 * does. A field taller than its box starts at the box's top.
 */
export function fieldShift(
  field: { top: number; bottom: number },
  box: { top: number; bottom: number },
  gap = 12,
): number {
  const toTop = field.top - gap - box.top;
  const toBottom = field.bottom + gap - box.bottom;
  if (toBottom > 0) return Math.min(toBottom, toTop);
  return Math.min(0, toTop);
}

// ------------------------------------------------------------ the drag

/** Let go this far down (px), or a third of a low sheet, it goes away. */
export const DRAG_AWAY = 120;
/** A flick goes away sooner: this fast (px per ms) in its last FLICK_MS, once past FLICK_MIN. */
export const FLICK = 0.5;
export const FLICK_MIN = 32;
const FLICK_MS = 100;

export interface SheetDrag {
  /** waiting: too close to the start to tell; moving: the sheet follows; off: a scroll, not a drag. */
  step: 'waiting' | 'moving' | 'off';
  start: SwipePoint;
  /** How far down the sheet stands, in px. */
  shift: number;
  /** Where the finger was in the last FLICK_MS, and the last place before that. */
  trail: readonly SwipePoint[];
}

/** A finger came down on the sheet. `atTop`: nothing under it is scrolled, so down is not a scroll. */
export const dragStart = (start: SwipePoint, atTop: boolean): SheetDrag => ({
  step: atTop ? 'waiting' : 'off',
  start,
  shift: 0,
  trail: [start],
});

/** How far down the finger was at `at`: between two places it is known at, by the time between. */
function downAt(trail: readonly SwipePoint[], at: number): number {
  const i = trail.findLastIndex((p) => p.at <= at);
  const from = trail[Math.max(0, i)];
  const to = trail[i + 1];
  if (!from) return 0;
  if (i < 0 || !to) return from.y;
  return from.y + ((to.y - from.y) * (at - from.at)) / (to.at - from.at);
}

/** The finger moved: more down than sideways moves the sheet; decided once. */
export function dragMove(d: SheetDrag, point: SwipePoint): SheetDrag {
  if (d.step === 'off') return d;
  const dx = point.x - d.start.x;
  const dy = point.y - d.start.y;
  const all = [...d.trail, point];
  const trail = all.slice(
    Math.max(
      0,
      all.findLastIndex((p) => p.at <= point.at - FLICK_MS),
    ),
  );
  if (d.step === 'waiting') {
    if (Math.hypot(dx, dy) <= LONG_PRESS_SLOP) return { ...d, trail };
    if (dy <= Math.abs(dx)) return { ...d, step: 'off' };
  }
  return { ...d, step: 'moving', shift: Math.max(0, dy), trail };
}

/** The finger let go at `at` (ms), of a sheet `height` px tall. */
export function dragEnd(d: SheetDrag, at: number, height: number): 'away' | 'back' {
  if (d.step !== 'moving') return 'back';
  if (d.shift >= Math.min(DRAG_AWAY, height / 3)) return 'away';
  const down = downAt(d.trail, at) - downAt(d.trail, at - FLICK_MS);
  const fast = down / Math.min(FLICK_MS, Math.max(1, at - d.start.at)) >= FLICK;
  return fast && d.shift >= FLICK_MIN ? 'away' : 'back';
}
