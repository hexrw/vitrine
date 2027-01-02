import { describe, expect, test } from 'bun:test';
import type {
  ChatCallItem,
  ChatItem,
  ChatLiveMessage,
  ChatResultItem,
  ConversationResponse,
} from '@shared/types';
import {
  addOlder,
  boxState,
  canSend,
  chatRows,
  growWindow,
  hardBreaks,
  historyStep,
  holdsStart,
  isCommand,
  mergeConversation,
  needsOlder,
  promptHistory,
  restoredPrompts,
  type SentPrompt,
  WINDOW,
  WINDOW_MAX,
  WINDOW_STEP,
  waitingPrompts,
  windowStart,
} from './conversation';

const T = Date.UTC(2026, 11, 11, 10, 0);
const prompt = (id: string, pos: number, text: string, at = T): ChatItem => ({
  kind: 'prompt',
  id,
  pos,
  sub: 0,
  at,
  text,
  command: null,
  queued: false,
  images: 0,
});
const text = (id: string, pos: number, words: string, at = T): ChatItem => ({
  kind: 'text',
  id,
  pos,
  sub: 1,
  at,
  text: words,
  messageId: 'msg',
});
const call = (id: string, pos: number): ChatCallItem => ({
  kind: 'call',
  id,
  pos,
  sub: 1,
  at: T,
  name: 'Bash',
  tool: 'bash',
  state: 'running',
  endAt: null,
  target: 'make',
  note: null,
  diff: null,
  added: null,
  removed: null,
  body: null,
  lines: null,
  todos: null,
  questions: null,
  output: null,
  outputLines: 0,
  images: 0,
  resultPos: null,
  agentId: null,
  background: false,
});
const result = (callId: string, pos: number): ChatResultItem => ({
  kind: 'result',
  id: `result:${callId}`,
  pos,
  sub: 0,
  at: T + 1,
  callId,
  state: 'done',
  endAt: T + 1,
  output: 'built',
  outputLines: 1,
  images: 0,
  agentId: null,
});
const answer = (
  items: ChatItem[],
  extra: Partial<ConversationResponse> = {},
): ConversationResponse => ({
  sessionId: 's1',
  seq: 10,
  reset: true,
  items,
  from: 100,
  missing: false,
  ...extra,
});

describe('the conversation held', () => {
  test('a first answer, then what changed, by id and in order', () => {
    let held = mergeConversation(undefined, answer([prompt('p1', 100, 'hi'), call('c1', 200)]));
    expect(held.items.map((i) => i.id)).toEqual(['p1', 'c1']);
    held = mergeConversation(
      held,
      answer([{ ...call('c1', 200), state: 'done' }, text('t1', 300, 'ok')], {
        reset: false,
        seq: 11,
      }),
    );
    expect(held.seq).toBe(11);
    expect(held.items.map((i) => `${i.id}:${i.kind === 'call' ? i.state : ''}`)).toEqual([
      'p1:',
      'c1:done',
      't1:',
    ]);
  });

  test('a result for a call not held waits, and lands on it when an older page brings it', () => {
    let held = mergeConversation(undefined, answer([text('t1', 300, 'go'), result('c0', 310)]));
    expect(held.items.map((i) => i.kind)).toEqual(['text']);
    expect(Object.keys(held.results)).toEqual(['c0']);
    held = addOlder(
      held,
      answer([prompt('p0', 10, 'start'), call('c0', 20)], { from: null, reset: false }),
    );
    expect(held.from).toBeNull();
    const c0 = held.items.find((i) => i.id === 'c0');
    expect(c0).toMatchObject({ state: 'done', output: 'built' });
    expect(held.results).toEqual({});
    expect(held.items.map((i) => i.id)).toEqual(['p0', 'c0', 't1']);
  });

  test('a reset keeps older pages that lie before the answer, and starts over otherwise', () => {
    let held = mergeConversation(undefined, answer([text('t1', 300, 'a')], { from: 300 }));
    held = addOlder(held, answer([prompt('p0', 10, 'old')], { from: 5, reset: false }));
    const again = mergeConversation(
      held,
      answer([text('t1', 300, 'a'), text('t2', 400, 'b')], { from: 300 }),
    );
    expect(again.items.map((i) => i.id)).toEqual(['p0', 't1', 't2']);
    expect(again.from).toBe(5);
    const other = mergeConversation(
      held,
      answer([text('x', 1, 'new')], { sessionId: 's2', from: null }),
    );
    expect(other.items.map((i) => i.id)).toEqual(['x']);
    expect(mergeConversation(held, answer([], { missing: true })).missing).toBe(true);
  });
});

describe('rows', () => {
  const live = (
    id: string,
    words: string,
    extra: Partial<ChatLiveMessage> = {},
  ): ChatLiveMessage => ({
    id,
    turnId: 't',
    text: words,
    final: false,
    at: T,
    ...extra,
  });

  test('the transcript, then prompts sent and not in it, then lines drawn and not in it', () => {
    const held = mergeConversation(
      undefined,
      answer([prompt('p1', 100, 'Write about bread', T - 500)]),
    );
    const sent: SentPrompt[] = [{ id: 1, text: 'And rye?', at: T, queued: true, state: 'sent' }];
    const rows = chatRows(held, [live('m1', 'Bread is old.\n\n')], sent, { now: T, busy: true });
    expect(rows.map((r) => r.kind)).toEqual(['item', 'sent', 'live']);
    // The transcript catches up: the same rows go, no doubles.
    const later = mergeConversation(
      held,
      answer(
        [
          text('t1', 200, 'Bread is old.\n\nIt rises.', T + 100),
          prompt('p2', 300, 'And rye?', T + 200),
        ],
        {
          reset: false,
        },
      ),
    );
    expect(
      chatRows(later, [live('m1', 'Bread is old.\n\n')], sent, { now: T, busy: true }).map(
        (r) => r.key,
      ),
    ).toEqual(['p1', 't1', 'p2']);
  });
});

describe('the window', () => {
  test('starts near the end, grows at the top, holds still as rows come, trims when following', () => {
    expect(windowStart(null, 30, { atEnd: true })).toBe(0);
    expect(windowStart(null, 500, { atEnd: true })).toBe(500 - WINDOW);
    expect(windowStart(420, 520, { atEnd: false, grow: true })).toBe(420 - WINDOW_STEP);
    expect(windowStart(40, 520, { atEnd: false, grow: true })).toBe(0);
    expect(windowStart(100, 300, { atEnd: true })).toBe(100);
    expect(windowStart(0, WINDOW_MAX + 1, { atEnd: true })).toBe(WINDOW_MAX + 1 - WINDOW);
    expect(windowStart(0, WINDOW_MAX + 1, { atEnd: false })).toBe(0);
  });

  test('a grow that reaches the top draws the page it reads as soon as it comes', () => {
    // 40 rows held and drawn; the top is reached, an older page of 60 comes in front.
    expect(windowStart(60, 100, { atEnd: false, owed: growWindow(0).owed })).toBe(0);
    expect(growWindow(0)).toEqual({ start: 0, owed: WINDOW_STEP });
    // Part of the step drawn from what was held, the rest from the page.
    expect(growWindow(25)).toEqual({ start: 0, owed: WINDOW_STEP - 25 });
    expect(windowStart(60, 100, { atEnd: false, owed: WINDOW_STEP - 25 })).toBe(25);
    // A short page: all of it, and the rest stays owed for the next one.
    expect(windowStart(10, 50, { atEnd: false, owed: WINDOW_STEP })).toBe(0);
    expect(growWindow(200)).toEqual({ start: 200 - WINDOW_STEP, owed: 0 });
    // Nothing owed (read ahead of the top): rows in front wait for the next grow.
    expect(windowStart(60, 100, { atEnd: false })).toBe(60);
    // Back at the end, nothing owed is drawn.
    expect(windowStart(60, 100, { atEnd: true, owed: 30 })).toBe(60);
  });

  test('its first row is held only once the transcript is read, not what is drawn before it', () => {
    expect(holdsStart(undefined)).toBe(false);
    expect(holdsStart(mergeConversation(undefined, answer([])))).toBe(false);
    expect(holdsStart(mergeConversation(undefined, answer([prompt('p', 1, 'x')])))).toBe(true);
  });

  test('older items are read once the window reaches the top of what is held', () => {
    const held = mergeConversation(undefined, answer([text('t', 1, 'x')], { from: 100 }));
    expect(needsOlder(10, held)).toBe(true);
    expect(needsOlder(WINDOW_STEP + 1, held)).toBe(false);
    expect(needsOlder(0, { ...held, from: null })).toBe(false);
    expect(needsOlder(0, undefined)).toBe(false);
  });
});

describe('the prompt box', () => {
  test('prompts sent wait until the transcript shows them; a failed one stays', () => {
    const sent: SentPrompt[] = [
      { id: 1, text: 'one', at: T, queued: false, state: 'sent' },
      { id: 2, text: 'one', at: T + 10, queued: true, state: 'sent' },
      { id: 3, text: 'two', at: T, queued: false, state: 'failed', error: 'no' },
    ];
    expect(waitingPrompts(sent, [prompt('p', 1, ' one ', T + 1000)]).map((s) => s.id)).toEqual([
      2, 3,
    ]);
    // A prompt with the same words long before does not count.
    expect(
      waitingPrompts(sent.slice(0, 1), [prompt('p', 1, 'one', T - 60_000)]).map((s) => s.id),
    ).toEqual([1]);
  });

  test('with images sent as images: matched by the words that went with them, or by its id', () => {
    const base = { at: T, queued: false, state: 'sent' as const, text: 'Look @/x/shot.png' };
    const sent: SentPrompt[] = [{ ...base, id: 1, says: 'Look' }];
    expect(waitingPrompts(sent, [prompt('p', 1, 'Look', T + 1000)])).toEqual([]);
    expect(waitingPrompts(sent, [prompt('p', 1, base.text, T + 1000)])).toHaveLength(1);
    // Whatever Claude Code made of the words, the id the server gave is the transcript's.
    const named: SentPrompt[] = [{ ...base, id: 1, says: '', uuid: 'u-1' }];
    expect(waitingPrompts(named, [prompt('u-1:0', 1, '[Image #1]', T + 1000)])).toEqual([]);
    expect(waitingPrompts(named, [prompt('u-10:0', 1, '[Image #1]', T + 1000)])).toHaveLength(1);
  });

  test('a multi-line prompt comes back between Claude Code’s paste markers: matched, one bubble', () => {
    const words = 'Sort the notes into groups\n\n1. Shared\n2. Per project';
    const sent: SentPrompt[] = [{ id: 1, text: words, at: T, queued: false, state: 'sent' }];
    const marked = `\n\n<pasted_content id="a1b2">\n${words}\n</pasted_content id="a1b2">`;
    expect(waitingPrompts(sent, [prompt('p', 1, marked, T + 1000)])).toEqual([]);
    // Other words between the markers are another prompt: the page's still waits.
    const other = `<pasted_content id="c3d4">\nSomething else\n</pasted_content id="c3d4">`;
    expect(waitingPrompts(sent, [prompt('p', 1, other, T + 1000)]).map((s) => s.id)).toEqual([1]);
  });

  test('history: sent first, then the transcript’s, newest first, no doubles; the arrows step', () => {
    const items = [prompt('a', 1, 'first'), prompt('b', 2, 'second'), text('t', 3, 'x')];
    const history = promptHistory(items, [
      { id: 1, text: 'third', at: T, queued: false, state: 'sent' },
    ]);
    expect(history).toEqual(['third', 'second', 'first']);
    expect(historyStep(null, -1, 3)).toBe(0);
    expect(historyStep(0, -1, 3)).toBe(1);
    expect(historyStep(2, -1, 3)).toBe(2);
    expect(historyStep(1, 1, 3)).toBe(0);
    expect(historyStep(0, 1, 3)).toBeNull();
    expect(historyStep(null, 1, 3)).toBeNull();
    expect(historyStep(null, -1, 0)).toBeNull();
  });

  test('an interrupt put the prompts sent back in Claude Code’s input: they come back here', () => {
    const sent: SentPrompt[] = [
      { id: 1, text: 'Write the numbers\nas words.', at: T, queued: false, state: 'sent' },
      { id: 2, text: 'and then stop', at: T + 10, queued: true, state: 'sent' },
      { id: 3, text: 'not yet', at: T + 20, queued: true, state: 'sending' },
    ];
    const ids = (draft: string, list = sent) => restoredPrompts(draft, list).map((s) => s.id);
    expect(ids('and then stop')).toEqual([2]);
    // Claude Code joins what it puts back: the newest ones, white space aside.
    expect(ids('Write the numbers as words.\nand then stop')).toEqual([1, 2]);
    expect(ids('Write the numbers as words.', sent.slice(0, 1))).toEqual([1]);
    // What the owner typed in the terminal, or only a part: it stays where it is.
    expect(ids('and then')).toEqual([]);
    expect(ids('my own words')).toEqual([]);
    expect(ids('   ')).toEqual([]);
    expect(ids('and then stop', [])).toEqual([]);
  });

  test('its states: where it can send, and why not', () => {
    expect(boxState(null, true)).toBe('not-hosted');
    expect(boxState({ state: 'running', status: 'idle' }, false)).toBe('no-daemon');
    // Asleep here, its Claude session running elsewhere: a message would be refused.
    const away = { status: null, liveElsewhere: true };
    expect(boxState({ state: 'sleeping', ...away }, true)).toBe('not-hosted');
    expect(boxState({ state: 'sleeping', ...away }, false)).toBe('not-hosted');
    expect(boxState({ state: 'running', status: 'idle', liveElsewhere: true }, true)).toBe('ready');
    expect(boxState({ state: 'asleep', status: null }, true)).toBe('asleep');
    expect(boxState({ state: 'running', status: 'busy' }, true)).toBe('busy');
    expect(boxState({ state: 'running', status: 'waiting' }, true)).toBe('waiting');
    expect(boxState({ state: 'running', status: 'idle' }, true)).toBe('ready');
    // The folder trust dialog, before Claude has a status: only the terminal answers it.
    expect(boxState({ state: 'running', status: null, dialog: 'trust' }, true)).toBe('trust');
    expect(boxState({ state: 'running', status: null, dialog: 'shell' }, true)).toBe('ready');
    expect(boxState({ state: 'sleeping', status: null, dialog: 'trust' }, true)).toBe('asleep');
    expect(boxState({ state: 'running', status: null, dialog: 'trust' }, false)).toBe('no-daemon');
    expect(canSend('trust')).toBe(false);
    expect(
      ['ready', 'busy', 'asleep', 'waiting', 'not-hosted', 'no-daemon'].map((s) =>
        canSend(s as never),
      ),
    ).toEqual([true, true, true, false, false, false]);
    expect(isCommand('/compact keep the plan')).toBe(true);
    expect(isCommand('a/b')).toBe(false);
  });
});

describe('text', () => {
  test('a single line break stays a break; fences, lists, tables and paragraphs are kept', () => {
    expect(hardBreaks('Quokka is small.\nNarwhal has a tusk.')).toBe(
      'Quokka is small.  \nNarwhal has a tusk.',
    );
    expect(hardBreaks('One.\n\nTwo.')).toBe('One.\n\nTwo.');
    expect(hardBreaks('Steps:\n- a\n- b')).toBe('Steps:\n- a\n- b');
    expect(hardBreaks('```sh\nls\npwd\n```\nDone.')).toBe('```sh\nls\npwd\n```\nDone.');
    expect(hardBreaks('| a | b |\n|---|---|\n| 1 | 2 |')).toBe('| a | b |\n|---|---|\n| 1 | 2 |');
    expect(hardBreaks('# Title\nText')).toBe('# Title  \nText');
  });

  test('a reply still streaming in: a fence not yet closed keeps its lines as written', () => {
    expect(hardBreaks('Run:\n```sh\nls\npwd')).toBe('Run:\n```sh\nls\npwd');
    expect(hardBreaks('## Plan\n- one\n- tw')).toBe('## Plan\n- one\n- tw');
  });
});
