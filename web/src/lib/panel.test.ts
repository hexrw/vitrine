import { describe, expect, test } from 'bun:test';
import type { ChatRequest, HostedSession, SessionCard, SystemAsk, TodoDialog } from '@shared/types';
import { CARD_KEY_AFTER_MS, pressesCard } from './card-key';
import { PANEL } from './glossary-panel';
import type { KeyPress } from './keys';
import {
  type Ask,
  answered,
  answeredText,
  asksNow,
  downSkips,
  firstWords,
  follow,
  goneText,
  PANEL_START,
  type PanelState,
  placeOf,
  putsAway,
  queueOf,
  SAID_MS,
  SETTLE_MS,
  skip,
  systemText,
  turnOf,
  type Waiting,
} from './panel';
import { unlistedAsks } from './todo';

const NOW = 1_000_000;

const dialog = (id: string, since: number | null, over: Partial<TodoDialog> = {}): TodoDialog =>
  ({
    session: { id, name: `Session ${id}`, hostedId: `h-${id}` },
    kind: 'permission',
    waitingFor: null,
    asking: null,
    tool: 'Bash',
    action: `run ${id}`,
    since,
    ...over,
  }) as unknown as TodoDialog;

const request = (id: string, session: string, at: number, over: Partial<ChatRequest> = {}) =>
  ({
    id,
    sessionId: session,
    kind: 'permission',
    tool: 'Bash',
    target: `run ${session}`,
    detail: null,
    suggestions: [],
    questions: null,
    plan: null,
    mode: 'default',
    at,
    until: NOW + 3_600_000,
    ...over,
  }) as ChatRequest;

const from = (over: Partial<Waiting> = {}): Waiting => ({
  dialogs: [],
  requests: [],
  sessions: [],
  ...over,
});

const card = (id: string, over: object = {}) =>
  ({
    id,
    name: `Session ${id}`,
    status: 'busy',
    project: 'shop',
    ...over,
  }) as unknown as SessionCard;

/** The three sessions a, b and c, each with its request; a has waited the longest. */
const THREE = from({
  dialogs: [dialog('c', 300), dialog('b', 200), dialog('a', 100)],
  requests: [request('ra', 'a', 100), request('rb', 'b', 200), request('rc', 'c', 300)],
});
const without = (w: Waiting, ...ids: string[]): Waiting => ({
  ...w,
  requests: w.requests.filter((r) => !ids.includes(r.id)),
});
const order = (state: PanelState, w: Waiting) => queueOf(state, w).map((a) => a.session.id);
const shownAsk = (state: PanelState, w: Waiting): Ask => {
  const ask = queueOf(state, w).find((a) => a.key === state.shown?.key);
  if (!ask) throw new Error('nothing shown');
  return ask;
};
/** An answer from the card shown, and the page drawn again. */
const answer = (state: PanelState, w: Waiting, now: number, text = 'Allowed once') => {
  const ask = shownAsk(state, w);
  const one = { key: ask.key, session: ask.session.id, request: ask.request?.id ?? null, text };
  return follow(answered(state, one, now), w, now);
};
/** Skip pressed, and the page drawn again. */
const skipped = (state: PanelState, w: Waiting) => follow(skip(state), w, NOW);

describe('what waits, for To do and the panel alike', () => {
  test('one per session, in To do’s order, each with the request its card answers', () => {
    const asks = asksNow(THREE);
    expect(asks.map((a) => a.session.id)).toEqual(['c', 'b', 'a']);
    expect(asks.map((a) => a.request?.id)).toEqual(['rc', 'rb', 'ra']);
  });

  test('a request held before To do lists its session is there at once, named by its card', () => {
    const w = from({
      dialogs: [dialog('a', 100)],
      requests: [request('rb', 'b', 200)],
      sessions: [card('b', { ticket: 'PRJ-1' })],
      hosted: [{ id: 'h-b', claudeSessionId: 'b', state: 'running' } as unknown as HostedSession],
    });
    const asks = asksNow(w);
    expect(asks.map((a) => a.session.id)).toEqual(['b', 'a']);
    expect(asks[0]?.session).toMatchObject({ project: 'shop', ticket: 'PRJ-1', hostedId: 'h-b' });
    expect(asks[0]?.dialog).toMatchObject({ kind: 'permission', tool: 'Bash', since: 200 });
  });

  test('a session nobody knows, or an archived one, is not made up', () => {
    const requests = [request('rx', 'x', 1), request('ry', 'y', 2)];
    expect(asksNow(from({ requests, sessions: [card('y', { archived: true })] }))).toEqual([]);
  });

  test('several requests of one session count once, the first of them shown', () => {
    const w = from({
      dialogs: [dialog('a', 100)],
      requests: [request('r1', 'a', 100), request('r2', 'a', 150)],
    });
    expect(asksNow(w).map((a) => a.request?.id)).toEqual(['r1']);
    expect(asksNow(w, new Set(['r1'])).map((a) => a.request?.id)).toEqual(['r2']);
  });
});

describe('the order', () => {
  test('the longest wait first; one whose start nothing says, last', () => {
    const w = from({ dialogs: [dialog('x', null), dialog('b', 200), dialog('a', 100)] });
    expect(order(PANEL_START, w)).toEqual(['a', 'b', 'x']);
  });

  test('those answered here first, however long one waits that only its terminal answers', () => {
    const asking = {
      callId: 'q1',
      questions: [{ question: 'Which one?', header: null, multiSelect: false, options: [] }],
    } as unknown as TodoDialog['asking'];
    const at = (id: string, hostedState: string | null) =>
      ({ id, name: id, hostedId: hostedState && `h-${id}`, hostedState }) as TodoDialog['session'];
    const w = from({
      dialogs: [
        dialog('terminal', 10),
        dialog('away', 20, { kind: 'question', asking, session: at('away', null) }),
        dialog('screen', 30, { kind: 'other', session: at('screen', 'running') }),
        dialog('typed', 40, { kind: 'question', asking, session: at('typed', 'running') }),
        dialog('held', 50),
      ],
      requests: [request('r', 'held', 50)],
    });
    expect(order(PANEL_START, w)).toEqual(['typed', 'held', 'screen', 'terminal', 'away']);
    expect(follow(PANEL_START, w, NOW).shown?.session).toBe('typed');
  });

  test('waits as long: a prompt, then a question, then a plan', () => {
    const w = from({
      dialogs: [dialog('p', 100), dialog('q', 100), dialog('b', 100)],
      requests: [
        request('r1', 'p', 100, { kind: 'plan' }),
        request('r2', 'q', 100, { kind: 'question' }),
        request('r3', 'b', 100),
      ],
    });
    expect(order(PANEL_START, w)).toEqual(['b', 'q', 'p']);
  });
});

describe('the one shown', () => {
  test('the longest wait, and it stays whatever comes since', () => {
    const w = from({ dialogs: [dialog('b', 200)], requests: [request('rb', 'b', 200)] });
    const state = follow(PANEL_START, w, NOW);
    expect(state.shown?.session).toBe('b');
    expect(follow(state, THREE, NOW).shown?.session).toBe('b');
  });

  test('asked again with nothing changed, the state is the same one', () => {
    const state = follow(PANEL_START, THREE, NOW);
    expect(follow(state, THREE, NOW + 1000)).toBe(state);
    expect(follow(PANEL_START, from(), NOW)).toBe(PANEL_START);
  });

  test('Skip puts it behind every other, in the order they were skipped, and says nothing', () => {
    let state = follow(PANEL_START, THREE, NOW);
    state = skipped(state, THREE);
    expect(state.shown?.session).toBe('b');
    expect(state.said).toBeNull();
    state = skipped(state, THREE);
    expect(state.shown?.session).toBe('c');
    expect(order(state, THREE)).toEqual(['c', 'a', 'b']);
    state = skipped(state, THREE);
    expect(state.shown?.session).toBe('a');
    // The next thing a skipped session asks is not skipped.
    const again = from({ ...THREE, requests: [request('r9', 'b', 50), request('ra', 'a', 100)] });
    expect(order(state, again)[0]).toBe('b');
  });

  test('the header’s place: after those skipped, of all that wait, and round again', () => {
    const turn = (s: PanelState, w: Waiting = THREE) => turnOf(s, queueOf(s, w));
    let state = follow(PANEL_START, THREE, NOW);
    const seen: { at: number; of: number }[] = [];
    for (let i = 0; i < 5; i++) {
      seen.push(turn(state));
      state = skipped(state, THREE);
    }
    expect(seen.map((t) => t.at)).toEqual([1, 2, 3, 1, 2]);
    expect(seen.every((t) => t.of === 3)).toBe(true);
    // One answered goes from the count, one skipped stays behind.
    state = answer(skipped(follow(PANEL_START, THREE, NOW), THREE), THREE, NOW);
    expect(turn(state)).toEqual({ at: 2, of: 2 });
    expect(turnOf(PANEL_START, [])).toEqual({ at: 0, of: 0 });
    expect(PANEL.waiting({ at: 2, of: 5 })).toBe('2 of 5 waiting');
    expect(PANEL.waiting({ at: 1, of: 1 })).toBe('1 waiting');
    expect(PANEL.waiting({ at: 0, of: 0 })).toBe('Nothing waits');
  });

  test('skipping the only one keeps it', () => {
    const w = from({ dialogs: [dialog('a', 100)] });
    const state = follow(PANEL_START, w, NOW);
    expect(skipped(state, w).shown?.key).toBe(state.shown?.key ?? '');
  });
});

describe('a session that asks before Claude has started', () => {
  const hosted = (id: string, over: Partial<HostedSession>) =>
    ({
      id: `h-${id}`,
      claudeSessionId: id,
      title: `Session ${id}`,
      state: 'running',
      status: null,
      dialog: null,
      archivedAt: null,
      startedAt: 50,
      ...over,
    }) as unknown as HostedSession;
  const w = from({
    ...THREE,
    hosted: [
      hosted('t', {
        dialog: 'trust',
        project: { id: 'p1', name: 'shop', forge: null, forgeHost: null, repoPath: null },
      }),
      hosted('a', { dialog: 'trust' }),
      hosted('works', { status: 'busy' }),
      hosted('gone', { dialog: 'trust', archivedAt: NOW }),
    ],
  });

  test('is in the queue as in To do’s list, once, behind those answered here', () => {
    expect(order(PANEL_START, w)).toEqual(['a', 'b', 'c', 't']);
    const dialogs = asksNow(w).map((a) => a.dialog);
    expect(queueOf(PANEL_START, w)).toHaveLength(
      dialogs.length + unlistedAsks(w.hosted ?? [], dialogs).length,
    );
    expect(queueOf(PANEL_START, w).at(-1)).toMatchObject({
      session: { name: 'Session t', project: 'shop', hostedId: 'h-t' },
      dialog: { action: 'Asks to trust this folder' },
      request: null,
      since: 50,
      onScreen: true,
    });
  });

  test('alone it is shown, and leaves once it is answered in its terminal', () => {
    const only = from({ hosted: [hosted('t', { dialog: 'trust' })] });
    const state = follow(PANEL_START, only, NOW);
    const ask = shownAsk(state, only);
    expect(ask.onScreen).toBe(true);
    expect(placeOf(ask.session)).toEqual({ hosted: 'h-t' });
    const after = follow(state, from({ hosted: [hosted('t', { status: 'busy' })] }), NOW);
    expect(after.shown).toBeNull();
    expect(after.said?.text).toBe('Answered elsewhere: Asks to trust this folder');
  });
});

describe('an answer from the card', () => {
  test('the next one comes, the line says what was answered for a few seconds', () => {
    let state = follow(PANEL_START, THREE, NOW);
    state = answer(state, THREE, NOW);
    expect(state.shown?.session).toBe('b');
    expect(state.said?.text).toBe('Allowed once');
    // The answers read before still hold it: it does not come back, and is not counted.
    expect(order(state, THREE)).toEqual(['b', 'c']);
    // To do's list still names its session once the request is gone.
    expect(order(state, without(THREE, 'ra'))).toEqual(['b', 'c']);
    expect(follow(state, THREE, NOW + SAID_MS - 1).said).not.toBeNull();
    expect(follow(state, THREE, NOW + SAID_MS).said).toBeNull();
  });

  test('a session listed long after its answer waits still, and is shown again', () => {
    const w = from({ dialogs: [dialog('a', 100)], requests: [request('ra', 'a', 100)] });
    const state = answer(follow(PANEL_START, w, NOW), w, NOW);
    const after = without(w, 'ra');
    expect(follow(state, after, NOW + SETTLE_MS - 1).shown).toBeNull();
    expect(follow(state, after, NOW + SETTLE_MS).shown?.session).toBe('a');
  });

  test('what the same session asks next is shown at once', () => {
    const w = from({
      dialogs: [dialog('a', 100)],
      requests: [request('r1', 'a', 100), request('r2', 'a', 150)],
    });
    const state = answer(follow(PANEL_START, w, NOW), w, NOW);
    expect(state.shown?.request).toBe('r2');
    // Its next dialog too, with no request held for it: it began after the answer.
    const next = from({ dialogs: [dialog('a', NOW + 500, { action: 'run more' })] });
    expect(order(state, next)).toEqual(['a']);
  });

  test('heard as gone before its own reply came: the line is put right', () => {
    const first = follow(PANEL_START, THREE, NOW);
    const ask = shownAsk(first, THREE);
    const heard = follow(first, without(THREE, 'ra'), NOW + 10);
    expect(heard.said?.text).toBe('Answered elsewhere: run a');
    const reply = { key: ask.key, session: 'a', request: 'ra', text: 'Allowed once: run a' };
    const right = answered(heard, reply, NOW + 20);
    expect(right.said?.text).toBe('Allowed once: run a');
    expect(right.shown).toEqual(heard.shown);
  });

  test('the line in the chat’s words, with the start of what was asked', () => {
    const ask = shownAsk(follow(PANEL_START, THREE, NOW), THREE);
    expect(answeredText(ask, { kind: 'allow' })).toBe('Allowed once: run a');
    expect(answeredText(ask, { kind: 'deny', message: null })).toBe('Denied: run a');
    expect(answeredText({ ...ask, request: null }, null)).toBe('Answered: run a');
    expect(goneText(ask)).toBe('Answered elsewhere: run a');
    expect(firstWords('one\n  two')).toBe('one two');
    expect(firstWords('word '.repeat(40)).length).toBeLessThanOrEqual(60);
  });
});

describe('the one shown ends without an answer from here', () => {
  const first = follow(PANEL_START, THREE, NOW);

  test('answered elsewhere: said in a line, and the next one stands in its place', () => {
    const state = follow(first, without(THREE, 'ra'), NOW + 5000);
    expect(state.said?.text).toBe('Answered elsewhere: run a');
    expect(state.shown?.session).toBe('b');
    expect(order(state, without(THREE, 'ra'))).toEqual(['b', 'c']);
  });

  test('another one that leaves says nothing', () => {
    const state = follow(first, without(THREE, 'rb'), NOW + 5000);
    expect(state.shown?.session).toBe('a');
    expect(state.said).toBeNull();
  });

  test('the last one: nothing is shown', () => {
    const w = from({ dialogs: [dialog('a', 100)] });
    const state = follow(follow(PANEL_START, w, NOW), from(), NOW + 1);
    expect(state.shown).toBeNull();
    expect(state.said?.text).toBe('Answered elsewhere: run a');
  });

  test('accepted by itself, unless that was called off on its card', () => {
    const auto = { at: NOW + 20_000, rule: 'commands' } as ChatRequest['auto'];
    const w = from({
      dialogs: [dialog('a', 100)],
      requests: [request('ra', 'a', 100, { auto })],
    });
    const state = follow(PANEL_START, w, NOW);
    expect(follow(state, from(), NOW + 20_000).said?.text).toBe('Accepted by itself: run a');
    const kept = follow(
      state,
      from({ ...w, requests: [request('ra', 'a', 100, { auto: null })] }),
      NOW + 1000,
    );
    expect(kept.shown?.autoAt).toBeNull();
    expect(follow(kept, from(), NOW + 20_000).said?.text).toBe('Answered elsewhere: run a');
  });

  test('its hook gave up: the session waits still, in its terminal', () => {
    const w = from({
      dialogs: [dialog('a', 100)],
      requests: [request('ra', 'a', 100, { until: NOW + 1000 })],
    });
    const state = follow(follow(PANEL_START, w, NOW), without(w, 'ra'), NOW + 1000);
    expect(state.said?.text).toStartWith('Its time to answer here ran out');
    expect(state.shown).toMatchObject({ session: 'a', request: null });
  });

  test('a dialog whose card comes a moment later is the same wait', () => {
    const w = from({ dialogs: [dialog('a', 100)] });
    const state = follow(PANEL_START, w, NOW);
    const come = follow(state, from({ ...w, requests: [request('ra', 'a', 110)] }), NOW + 300);
    expect(come.shown).toMatchObject({ session: 'a', request: 'ra' });
    expect(come.said).toBeNull();
  });
});

describe('the keys', () => {
  const press = (key: string, over: Partial<KeyPress> = {}): KeyPress => ({
    key,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...over,
  });

  test('the guard starts again with each item drawn', () => {
    const enter = press('Enter', { metaKey: true });
    const at = { focus: 'page', written: false, covered: false } as const;
    const second = NOW + 2000;
    const now = second + CARD_KEY_AFTER_MS;
    expect(pressesCard(enter, { ...at, since: second, now: now - 1 })).toBe(false);
    expect(pressesCard(enter, { ...at, since: second, now })).toBe(true);
  });

  test('Escape puts it away, but not over a dialog nor from a field with words in it', () => {
    const at = { written: false, covered: false };
    expect(putsAway(press('Escape'), at)).toBe(true);
    expect(putsAway(press('Escape'), { ...at, written: true })).toBe(false);
    expect(putsAway(press('Escape'), { ...at, covered: true })).toBe(false);
    expect(putsAway(press('Escape', { metaKey: true }), at)).toBe(false);
    expect(putsAway(press('Enter'), at)).toBe(false);
  });

  test('the down arrow scrolls what goes on below before it skips, and never skips held down', () => {
    expect(downSkips({ below: 0, repeat: false })).toBe(true);
    expect(downSkips({ below: 40, repeat: false })).toBe(false);
    expect(downSkips({ below: 0, repeat: true })).toBe(false);
  });
});

test('Open goes to the chat of a session Vitrine runs, else to its page', () => {
  const asks = asksNow(from({ dialogs: [dialog('a', 1)] }));
  const session = asks[0]?.session;
  if (!session) throw new Error('no session');
  expect(placeOf(session)).toEqual({ hosted: 'h-a' });
  expect(placeOf({ ...session, hostedId: null })).toEqual({ page: 'a' });
});

describe('what a session asks the desktop app to do', () => {
  const system = (id: string, session: string, at: number): SystemAsk =>
    ({
      id,
      sessionId: session,
      projectId: null,
      action: 'open-url',
      place: null,
      target: `http://localhost:5173/${id}`,
      folder: '',
      fixed: 'localhost:5173',
      why: 'the page',
      state: 'waiting',
      ready: false,
      createdAt: at,
      session: { id: session, hostedId: `h-${session}`, project: 'Shop', title: session },
    }) as unknown as SystemAsk;
  const w = from({
    dialogs: [dialog('a', 10)],
    requests: [request('r1', 'a', 10)],
    system: [system('s1', 'a', 5), system('s2', 'a', 7), system('s3', 'b', 8)],
  });

  test('waits beside the session’s own dialog, each by itself, the longest wait first', () => {
    expect(asksNow(w).map((a) => a.system?.id ?? a.request?.id)).toEqual(['r1', 's1', 's2', 's3']);
    const queue = queueOf(PANEL_START, w);
    expect(queue.map((a) => a.system?.id ?? a.request?.id)).toEqual(['s1', 's2', 's3', 'r1']);
  });

  test('hides no session that asks on its own screen, as To do hides none', () => {
    const b = { id: 'h-b', claudeSessionId: 'b', title: 'b', state: 'running', status: null };
    const on = {
      ...b,
      dialog: 'trust',
      archivedAt: null,
      startedAt: 9,
    } as unknown as HostedSession;
    const queue = queueOf(PANEL_START, { ...w, hosted: [on] });
    expect(queue.filter((a) => a.session.id === 'b').map((a) => a.onScreen ?? false)).toEqual([
      false,
      true,
    ]);
  });

  test('answered, the session’s other asks stay, and the header says what became of it', () => {
    const first = follow(PANEL_START, w, NOW);
    const [ask] = queueOf(first, w);
    if (!ask) throw new Error('nothing waits');
    const one = { key: ask.key, session: 'a', request: 's1', text: systemText(ask, true) };
    const after = follow(answered(first, one, NOW), w, NOW);
    expect(after.said?.text).toBe('Allowed: http://localhost:5173/s1');
    // The last answer read still holds it: it is not drawn again.
    expect(queueOf(after, w).map((a) => a.system?.id ?? a.request?.id)).toEqual(['s2', 's3', 'r1']);
    expect(after.shown?.request).toBe('s2');
    // Decided on another page: said so, and the next comes.
    const less = { ...w, system: w.system?.slice(2) ?? [] };
    const gone = follow(after, less, NOW + 1);
    expect(gone.said?.text).toContain(PANEL.said.elsewhere);
    expect(gone.shown?.request).toBe('s3');
  });
});
