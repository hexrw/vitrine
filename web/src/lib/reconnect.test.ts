import { describe, expect, test } from 'bun:test';
import {
  HIDDEN_MS,
  HIDDEN_TURN_MS,
  type PageSight,
  type ReconnectAction,
  reconnectStep,
  STREAM_OPEN,
  StreamKeeper,
  stayHidden,
} from './reconnect';

/** Runs a page's sights through the rule; every action, in order. */
function run(sights: readonly PageSight[], remote: boolean): ReconnectAction[] {
  let state = STREAM_OPEN;
  const actions: ReconnectAction[] = [];
  for (const sight of sights) {
    const step = reconnectStep(state, sight, remote);
    state = step.state;
    actions.push(...step.actions);
  }
  return actions;
}

describe('reconnectStep', () => {
  test('a remote page closes its streams when hidden', () => {
    expect(run(['hidden'], true)).toEqual(['close']);
  });
  test('shown again, it reopens them once and asks once for what it missed', () => {
    expect(run(['hidden', 'shown'], true)).toEqual(['close', 'reopen', 'refetch']);
  });
  test('visibilitychange and pageshow both saying it count once, either way', () => {
    expect(run(['hidden', 'hidden', 'shown', 'shown'], true)).toEqual([
      'close',
      'reopen',
      'refetch',
    ]);
  });
  test('shown without having been hidden (the first pageshow) does nothing', () => {
    expect(run(['shown'], true)).toEqual([]);
  });
  test('each time it is hidden and shown again', () => {
    expect(run(['hidden', 'shown', 'hidden', 'shown'], true)).toEqual([
      'close',
      'reopen',
      'refetch',
      'close',
      'reopen',
      'refetch',
    ]);
  });
  test('the network back while it shows: every stream anew, and what was missed', () => {
    expect(run(['online'], true)).toEqual(['close', 'reopen', 'refetch']);
  });
  test('the network back while hidden waits for the page to show', () => {
    expect(run(['hidden', 'online'], true)).toEqual(['close']);
    expect(run(['hidden', 'online', 'shown'], true)).toEqual(['close', 'reopen', 'refetch']);
  });
  test('a desk hidden for a moment closes nothing: as it shows, a waiting stream tries and what went stale is asked', () => {
    expect(run(['hidden', 'shown'], false)).toEqual(['hurry', 'look']);
    // Said twice, it is asked once; without having been hidden, not at all.
    expect(run(['hidden', 'hidden', 'shown', 'shown'], false)).toEqual(['hurry', 'look', 'hurry']);
    expect(run(['shown', 'online'], false)).toEqual(['hurry', 'hurry']);
  });
  test('a desk hidden for long closes, and takes the same way back as a remote page', () => {
    expect(run(['hidden', 'lapsed', 'shown', 'shown'], false)).toEqual([
      'close',
      'reopen',
      'refetch',
      'hurry',
    ]);
    expect(run(['hidden', 'lapsed', 'online'], false)).toEqual(['close']);
  });
});

test('stayHidden: 30 s, 5 minutes while a turn runs, for good while notifications hang on it', () => {
  expect(stayHidden()).toBe(30_000);
  expect(stayHidden({ turn: true })).toBe(300_000);
  expect(stayHidden({ notifies: true })).toBeNull();
});

/** A keeper on a fake clock. */
function page(remote = false) {
  let now = 1_000_000;
  const timers = new Set<{ at: number; run: () => void }>();
  const keeper = new StreamKeeper({
    remote: () => remote,
    now: () => now,
    after: (ms, run) => {
      const timer = { at: now + ms, run };
      timers.add(timer);
      return () => {
        timers.delete(timer);
      };
    },
  });
  /** Lets `ms` pass, each timer run at its time. */
  const pass = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const next = [...timers].filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers.delete(next);
      now = next.at;
      next.run();
    }
    now = end;
  };
  /** A held stream that notes what it is told; `stay` as its hiddenFor. */
  const stream = (stay?: () => number | null) => {
    const said: string[] = [];
    const release = keeper.hold({
      close: () => said.push('close'),
      open: () => said.push('open'),
      refetch: () => said.push('refetch'),
      look: () => said.push('look'),
      hurry: () => said.push('hurry'),
      ...(stay ? { hiddenFor: stay } : {}),
    });
    return { said, release };
  };
  return { keeper, pass, stream, timers };
}

describe('StreamKeeper', () => {
  test('in the iPhone app the live updates its notifications hang on stay while hidden, and come anew as the page shows', () => {
    const { keeper, stream } = page(true);
    const live = stream(() => stayHidden({ notifies: true }));
    const chat = stream(() => stayHidden());
    const terminal = stream();
    keeper.sight('hidden');
    keeper.sight('hidden');
    expect([live.said, chat.said, terminal.said]).toEqual([[], ['close'], ['close']]);
    // The phone may have cut it with no word.
    keeper.sight('shown');
    keeper.sight('shown');
    expect(live.said).toEqual(['close', 'open', 'refetch']);
    expect(chat.said).toEqual(['close', 'open', 'refetch']);
    // Another network while hidden: the next notification comes over that one.
    keeper.sight('hidden');
    keeper.sight('online');
    expect(live.said.slice(3)).toEqual(['close', 'open', 'refetch']);
    expect(chat.said.slice(3)).toEqual(['close']);
  });

  test('a desk’s stream closes after 30 s hidden, once, and comes back once as the page shows', () => {
    const { keeper, pass, stream } = page();
    const live = stream(() => stayHidden());
    keeper.sight('hidden');
    pass(HIDDEN_MS - 1);
    keeper.sight('hidden');
    expect(live.said).toEqual([]);
    pass(1);
    expect(live.said).toEqual(['close']);
    pass(60 * 60_000);
    keeper.sight('shown');
    keeper.sight('shown');
    expect(live.said).toEqual(['close', 'open', 'refetch', 'hurry']);
  });

  test('shown before that, it stays; the next time hidden counts from its own start', () => {
    const { keeper, pass, stream } = page();
    const live = stream(() => stayHidden());
    keeper.sight('hidden');
    pass(20_000);
    keeper.sight('shown');
    pass(20_000);
    expect(live.said).toEqual(['hurry', 'look']);
    keeper.sight('hidden');
    pass(20_000);
    expect(live.said).toEqual(['hurry', 'look']);
    pass(10_000);
    expect(live.said).toEqual(['hurry', 'look', 'close']);
  });

  test('the chat of a session whose turn runs stays 5 minutes; the live updates do not wait for it', () => {
    const { keeper, pass, stream } = page();
    const live = stream(() => stayHidden());
    const chat = stream(() => stayHidden({ turn: true }));
    keeper.sight('hidden');
    pass(HIDDEN_TURN_MS - 1);
    expect(live.said).toEqual(['close']);
    expect(chat.said).toEqual([]);
    pass(1);
    expect(chat.said).toEqual(['close']);
    keeper.sight('shown');
    expect(chat.said).toEqual(['close', 'open', 'refetch']);
  });

  test('a turn that began after the page was hidden counts: 5 minutes from the hiding', () => {
    const { keeper, pass, stream } = page();
    let turn = false;
    const chat = stream(() => stayHidden({ turn }));
    keeper.sight('hidden');
    pass(10_000);
    turn = true;
    pass(HIDDEN_TURN_MS - 10_001);
    expect(chat.said).toEqual([]);
    pass(1);
    expect(chat.said).toEqual(['close']);
  });

  test('a stream that notifications hang on, and a terminal, stay open in a hidden desk’s page', () => {
    const { keeper, pass, stream, timers } = page();
    const live = stream(() => stayHidden({ notifies: true }));
    const terminal = stream();
    keeper.sight('hidden');
    pass(60 * 60_000);
    expect(timers.size).toBe(0);
    keeper.sight('shown');
    expect(live.said).toEqual(['hurry', 'look']);
    expect(terminal.said).toEqual(['hurry', 'look']);
  });

  test('opened in a page hidden already (a tab opened in the background): 30 s from then', () => {
    const { keeper, pass, stream } = page();
    keeper.sight('hidden');
    pass(60_000);
    const live = stream(() => stayHidden());
    pass(HIDDEN_MS - 1);
    expect(live.said).toEqual([]);
    pass(1);
    expect(live.said).toEqual(['close']);
  });

  test('a remote client’s streams, terminals too, close as the page is hidden', () => {
    const { keeper, stream, timers } = page(true);
    const live = stream(() => stayHidden());
    const terminal = stream();
    keeper.sight('hidden');
    expect(timers.size).toBe(0);
    keeper.sight('shown');
    expect(live.said).toEqual(['close', 'open', 'refetch']);
    expect(terminal.said).toEqual(['close', 'open', 'refetch']);
  });

  test('let go by its owner while hidden: told nothing more, and no timer left', () => {
    const { keeper, pass, stream, timers } = page();
    const live = stream(() => stayHidden());
    keeper.sight('hidden');
    live.release();
    expect(timers.size).toBe(0);
    pass(HIDDEN_MS);
    keeper.sight('shown');
    expect(live.said).toEqual([]);
  });
});
