import { describe, expect, test } from 'bun:test';
import { NO_EXPIRY } from '@shared/elicitation';
import type { ChatRequest } from '@shared/types';
import {
  DRAG_AWAY,
  dragEnd,
  dragMove,
  dragStart,
  endsWords,
  fieldShift,
  lineWhat,
  NO_SHEET,
  questionWaits,
  requestWaits,
  type SheetEvent,
  type SheetState,
  sheetAfter,
  sheetMax,
  sheetOpen,
  sheetRoom,
  type Waits,
  waitedWords,
  whenWords,
} from './card-sheet';
import { CARD, CARD_SHEET } from './glossary-chat';

const NOW = Date.UTC(2026, 11, 23, 12);
const MIN = 60_000;

const request = (more: Partial<ChatRequest> = {}): ChatRequest => ({
  id: 'r1',
  sessionId: 's1',
  kind: 'permission',
  tool: 'Bash',
  target: 'npm test',
  detail: null,
  suggestions: [],
  questions: null,
  plan: null,
  mode: 'default',
  at: NOW - 2 * MIN,
  until: NOW + 5 * MIN,
  ...more,
});

const after = (...events: SheetEvent[]): SheetState => events.reduce(sheetAfter, NO_SHEET);
const cards = (ids: string[], busy = false): SheetEvent => ({ t: 'cards', ids, busy });

describe('open or put away', () => {
  test('nothing waits: no sheet; a request opens it once', () => {
    expect(sheetOpen(NO_SHEET)).toBe(false);
    const s = after(cards(['a']));
    expect(sheetOpen(s)).toBe(true);
    expect(s.shown).toBe('a');
    expect(s.told).toBe(0);
  });

  test('a redraw with the same requests changes nothing', () => {
    const s = after(cards(['a']), { t: 'away' });
    expect(sheetAfter(s, cards(['a']))).toBe(s);
  });

  test('put away it stays the line, and the request still waits; a tap opens it again', () => {
    const s = after(cards(['a']), { t: 'away' });
    expect(sheetOpen(s)).toBe(false);
    expect(s.ids).toEqual(['a']);
    expect(s.shown).toBe('a');
    expect(sheetOpen(sheetAfter(s, { t: 'open' }))).toBe(true);
  });

  test('a reconnect does not open what was put away, and keeps open what was open', () => {
    expect(sheetOpen(after(cards(['a']), { t: 'away' }, cards([]), cards(['a'])))).toBe(false);
    expect(sheetOpen(after(cards(['a']), cards([]), cards(['a'])))).toBe(true);
  });

  test('while the owner writes only the line tells of it, once; later requests open the sheet', () => {
    const s = after(cards(['a'], true));
    expect(sheetOpen(s)).toBe(false);
    expect(s.shown).toBe('a');
    expect(s.told).toBe(1);
    expect(sheetAfter(s, cards(['a'], true)).told).toBe(1);
    // Done writing: what the line told of does not rise by itself, a new one does.
    expect(sheetOpen(sheetAfter(s, cards(['a'])))).toBe(false);
    const next = sheetAfter(s, cards(['a', 'b']));
    expect(sheetOpen(next)).toBe(true);
    expect(next.shown).toBe('b');
  });

  test('a second request beside an open one leaves the one being read', () => {
    const s = after(cards(['a']), cards(['a', 'b']));
    expect(s.shown).toBe('a');
    expect(sheetOpen(s)).toBe(true);
  });

  test('answered: the next one shows; the last one answered closes the sheet', () => {
    const two = after(cards(['a', 'b']));
    const one = sheetAfter(two, cards(['b']));
    expect(one.shown).toBe('b');
    expect(sheetOpen(one)).toBe(true);
    const none = sheetAfter(one, cards([]));
    expect(none.shown).toBeNull();
    expect(sheetOpen(none)).toBe(false);
  });

  test('answered: one put away before stays the line', () => {
    const s = after(cards(['a']), { t: 'away' }, cards(['a', 'b']), cards(['a']));
    expect(s.shown).toBe('a');
    expect(sheetOpen(s)).toBe(false);
  });

  test('previous and next; one that no longer waits is not gone to', () => {
    const s = after(cards(['a', 'b', 'c']), { t: 'go', id: 'c' });
    expect(s.shown).toBe('c');
    expect(sheetOpen(s)).toBe(true);
    expect(sheetAfter(s, { t: 'go', id: 'x' })).toBe(s);
    // Later puts all of them away, not only the one in view.
    const away = sheetAfter(s, { t: 'away' });
    expect(sheetOpen(sheetAfter(away, cards(['a', 'b'])))).toBe(false);
  });

  test('open with nothing waiting does nothing', () => {
    expect(sheetAfter(NO_SHEET, { t: 'open' })).toBe(NO_SHEET);
  });
});

describe('the words', () => {
  test('each kind in a few words; a kind of its own by its card’s heading', () => {
    expect(requestWaits(request()).what).toBe(CARD.asks('Bash'));
    expect(requestWaits(request({ title: 'Write: notes.txt' })).what).toBe('Write: notes.txt');
    expect(requestWaits(request({ kind: 'plan' })).what).toBe(CARD_SHEET.plan);
    expect(requestWaits(request({ kind: 'question', questions: [] })).what).toBe(
      '0 questions wait',
    );
    expect(requestWaits(request({ kind: 'question' })).what).toBe('A question waits');
    expect(questionWaits({ id: 'q', createdAt: NOW, waitingUntil: null })).toEqual({
      id: 'question:q',
      what: 'A question waits',
      at: NOW,
      ends: null,
    });
  });

  test('an MCP server’s question goes by its heading; its time shows only while it has one', () => {
    const asked = { kind: 'elicitation' as const, tool: 'shop', at: NOW };
    const held = requestWaits(request({ ...asked, until: NO_EXPIRY }));
    expect(held.what).toBe(CARD.elicit.asks('shop'));
    expect(held.ends).toBeNull();
    const timed = requestWaits(request({ ...asked, until: NOW + 30_000 }));
    expect(whenWords(timed, NOW + 10_000)).toBe('0:20 left');
  });

  test('how long it has waited, from a minute and a half on', () => {
    expect(waitedWords(null, NOW)).toBeNull();
    expect(waitedWords(NOW - 80_000, NOW)).toBeNull();
    expect(waitedWords(NOW + 5_000, NOW)).toBeNull();
    expect(waitedWords(NOW - 2 * MIN, NOW)).toBe('2 min');
    expect(waitedWords(NOW - 3 * 60 * MIN, NOW)).toBe('3 h');
    expect(waitedWords(NOW - 49 * 60 * MIN, NOW)).toBe('2 d');
  });

  test('a countdown takes the age’s place', () => {
    const auto = { at: NOW + 7_500, rule: 'commands' as const };
    const counting = requestWaits(request({ auto }));
    expect(endsWords(counting, NOW)).toBe(CARD.auto.in(8));
    expect(whenWords(counting, NOW)).toBe(CARD.auto.in(8));
    expect(endsWords(counting, NOW + 60_000)).toBe(CARD.auto.in(0));
    // Kept for a person: no countdown.
    const never = requestWaits(request({ auto, autoNever: 'deletes files' }));
    expect(whenWords(never, NOW)).toBe('2 min');
    const asked = questionWaits({ id: 'q', createdAt: NOW - 3 * MIN, waitingUntil: NOW + 90_000 });
    expect(whenWords(asked, NOW)).toBe('1:30 left');
    expect(whenWords(asked, NOW + 2 * MIN)).toBe('5 min');
  });

  test('the line says what waits, and how many more', () => {
    const list: Waits[] = [
      { id: 'a', what: 'A question waits', at: null },
      { id: 'b', what: CARD_SHEET.plan, at: null },
    ];
    expect(lineWhat(list, 'b')).toBe(`${CARD_SHEET.plan}, and 1 more`);
    expect(lineWhat(list, null)).toBe('A question waits, and 1 more');
    expect(lineWhat(list.slice(0, 1), 'a')).toBe('A question waits');
    expect(lineWhat([], 'a')).toBe('');
  });
});

describe('the size', () => {
  test('at most 85% of what is visible; nearly all of a very low page', () => {
    expect(sheetMax(852)).toBe(724);
    // The keyboard up.
    expect(sheetMax(516)).toBe(439);
    // On its side, then with the keyboard up too.
    expect(sheetMax(390)).toBe(332);
    expect(sheetMax(190)).toBe(182);
  });

  test('the conversation gets the room the sheet covers of it', () => {
    expect(sheetRoom(400, 700)).toBe(300);
    expect(sheetRoom(720, 700)).toBe(0);
  });

  test('a field is scrolled into its box, no further than needed', () => {
    const box = { top: 100, bottom: 400 };
    expect(fieldShift({ top: 200, bottom: 240 }, box)).toBe(0);
    expect(fieldShift({ top: 420, bottom: 460 }, box)).toBe(72);
    expect(fieldShift({ top: 60, bottom: 100 }, box)).toBe(-52);
    // Taller than the box: from its top.
    expect(fieldShift({ top: 150, bottom: 700 }, box)).toBe(38);
  });
});

describe('the drag', () => {
  const at = (x: number, y: number, ms: number) => ({ x, y, at: ms });

  test('far enough down puts it away; less springs back', () => {
    const start = dragStart(at(200, 300, 0), true);
    const far = dragMove(start, at(204, 300 + DRAG_AWAY, 900));
    expect(far.shift).toBe(DRAG_AWAY);
    expect(dragEnd(far, 900, 600)).toBe('away');
    expect(dragEnd(dragMove(start, at(204, 360, 900)), 900, 600)).toBe('back');
    // A low sheet needs a third of its height.
    expect(dragEnd(dragMove(start, at(204, 370, 900)), 900, 200)).toBe('away');
  });

  test('a flick puts it away sooner; a tap does nothing', () => {
    const start = dragStart(at(200, 300, 0), true);
    expect(dragEnd(dragMove(start, at(200, 350, 80)), 80, 600)).toBe('away');
    expect(dragEnd(dragMove(start, at(200, 306, 5)), 5, 600)).toBe('back');
  });

  test('how fast it is counts at its end: a rest before it or after it does not', () => {
    const start = dragStart(at(200, 300, 0), true);
    // A finger that lay there for a while and then flicks.
    const late = [420, 440, 460, 480].reduce(
      (drag, ms) => dragMove(drag, at(200, 300 + (ms - 400), ms)),
      dragMove(start, at(200, 300, 20)),
    );
    expect(dragEnd(late, 480, 600)).toBe('away');
    // One that came down fast and then stood still has thought better of it.
    const fast = [20, 40, 60, 80].reduce(
      (drag, ms) => dragMove(drag, at(200, 300 + ms, ms)),
      start,
    );
    expect(dragEnd(fast, 80, 600)).toBe('away');
    expect(dragEnd(fast, 500, 600)).toBe('back');
  });

  test('up, sideways, or over something scrolled is a scroll, and stays one', () => {
    const start = dragStart(at(200, 300, 0), true);
    const up = dragMove(start, at(200, 270, 50));
    expect(up.step).toBe('off');
    expect(dragMove(up, at(200, 500, 90)).step).toBe('off');
    expect(dragMove(start, at(240, 310, 50)).step).toBe('off');
    expect(dragMove(dragStart(at(200, 300, 0), false), at(200, 500, 90)).step).toBe('off');
  });

  test('moved back above its place the sheet stands still', () => {
    const moving = dragMove(dragStart(at(200, 300, 0), true), at(200, 340, 50));
    expect(dragMove(moving, at(200, 280, 90)).shift).toBe(0);
  });
});
