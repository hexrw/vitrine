import { describe, expect, test } from 'bun:test';
import {
  ANSWER_MS,
  type Connect,
  QUIET_MS,
  ROLL_MS,
  type SharedStream,
  SharedStreams,
  type StreamHears,
  type StreamLock,
  type TabMessage,
  TURN_MS,
} from './shared-streams';
import { EVENTS, MOST_STREAMS } from './stream-plan';

const chat = (id: string) => `/api/sessions/${id}/chat/events`;

interface Connection {
  readonly tab: FakeTab;
  readonly path: string;
  readonly hears: StreamHears;
  open: boolean;
}

interface LockAsk {
  readonly tab: FakeTab;
  readonly took: () => void;
  readonly lost: (had: boolean) => void;
  over: boolean;
}

/** One tab: what it listens to, and what it heard. */
class FakeTab {
  readonly heard: string[] = [];
  readonly streams: SharedStreams;
  /** Runs nothing until it is thawed: no message, no timer. */
  frozen = false;
  closed = false;

  constructor(
    readonly browser: FakeBrowser,
    readonly name: string,
    { visible = true, shares = true }: { visible?: boolean; shares?: boolean } = {},
  ) {
    this.streams = new SharedStreams({
      tab: name,
      lock: shares ? browser.lock(this) : null,
      channel: shares ? { post: (message) => browser.post(this, message) } : null,
      visible,
      now: () => browser.clock,
      after: (ms, then) => browser.after(this, ms, then),
    });
  }

  /** Listens to a stream, open from now on. */
  listen(path: string): SharedStream {
    const stream = this.streams.stream(path, this.browser.connect(this, path), {
      onEvent: (name, data) => this.heard.push(`${name} ${data}`),
      onOpen: (again) => this.heard.push(again ? 'open again' : 'open'),
      onLost: () => this.heard.push('lost'),
    });
    stream.open();
    this.browser.settle();
    return stream;
  }

  /** What it heard since the last look. */
  news(): string[] {
    return this.heard.splice(0);
  }

  /** The person closes it. */
  close(): void {
    this.streams.leave();
    this.crash();
  }

  /** Its process ends without a word. */
  crash(): void {
    this.closed = true;
    this.browser.drop(this);
    this.browser.settle();
  }
}

/** A browser: its tabs, the lock and the channel they share, a clock, and the server's streams. */
class FakeBrowser {
  clock = 1_000_000;
  readonly tabs: FakeTab[] = [];
  readonly connections: Connection[] = [];
  readonly hurried: string[] = [];
  private mail: { tab: FakeTab; run: () => void }[] = [];
  private waits: { tab: FakeTab; at: number; run: () => void }[] = [];
  private holder: LockAsk | null = null;
  private queue: LockAsk[] = [];

  tab(options?: { visible?: boolean; shares?: boolean }): FakeTab {
    const tab = new FakeTab(this, 'abcdefgh'[this.tabs.length] ?? '?', options);
    this.tabs.push(tab);
    return tab;
  }

  /** The connections open now: the tab and the path of each. */
  open(): string[] {
    return this.connections
      .filter((c) => c.open)
      .map((c) => `${c.tab.name} ${c.path}`)
      .sort();
  }

  /** The server sends a change on every open connection for the live updates. */
  change(data: string): void {
    for (const c of this.connections) {
      if (c.open && c.path === EVENTS) c.hears.event('change', data);
    }
    this.settle();
  }

  settle(): void {
    for (;;) {
      const next = this.mail.findIndex(({ tab }) => !tab.frozen && !tab.closed);
      if (next < 0) return;
      this.mail.splice(next, 1)[0]?.run();
    }
  }

  pass(ms: number): void {
    const until = this.clock + ms;
    for (;;) {
      this.settle();
      const due = this.waits
        .filter((w) => w.at <= until && !w.tab.frozen && !w.tab.closed)
        .sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      this.waits = this.waits.filter((w) => w !== due);
      this.clock = Math.max(this.clock, due.at);
      due.run();
    }
    this.clock = until;
  }

  after(tab: FakeTab, ms: number, run: () => void): () => void {
    const wait = { tab, at: this.clock + ms, run };
    this.waits.push(wait);
    return () => {
      this.waits = this.waits.filter((w) => w !== wait);
    };
  }

  post(from: FakeTab, message: TabMessage): void {
    const sent = JSON.stringify(message);
    for (const tab of this.tabs) {
      if (tab === from || tab.closed) continue;
      this.mail.push({ tab, run: () => tab.streams.hear(JSON.parse(sent) as TabMessage) });
    }
  }

  lock(tab: FakeTab): StreamLock {
    return {
      take: (how, took, lost) => {
        const ask: LockAsk = { tab, took, lost, over: false };
        const from = this.holder;
        if (how === 'steal') {
          this.grant(ask);
          if (from) this.mail.push({ tab: from.tab, run: () => from.over || from.lost(true) });
        } else {
          this.queue.push(ask);
          this.next();
        }
        return () => {
          ask.over = true;
          this.letGo(ask);
        };
      },
    };
  }

  /** The tab is no more: its connections and its lock go with it. */
  drop(tab: FakeTab): void {
    for (const c of this.connections) if (c.tab === tab) c.open = false;
    for (const ask of [this.holder, ...this.queue]) if (ask?.tab === tab) this.letGo(ask);
  }

  /** A connection that opens at once; every stream but the live updates begins with its state. */
  connect(tab: FakeTab, path: string): Connect {
    return (hears) => {
      let mine: Connection | null = null;
      return {
        open: () => {
          const connection: Connection = { tab, path, hears, open: true };
          mine = connection;
          this.connections.push(connection);
          this.mail.push({
            tab,
            run: () => {
              if (!connection.open) return;
              hears.opened();
              if (path !== EVENTS) hears.event('state', path);
            },
          });
        },
        close: () => {
          if (mine) mine.open = false;
        },
        hurry: () => this.hurried.push(`${tab.name} ${path}`),
      };
    };
  }

  private letGo(ask: LockAsk): void {
    this.queue = this.queue.filter((a) => a !== ask);
    if (this.holder !== ask) return;
    this.holder = null;
    this.next();
  }

  private next(): void {
    if (this.holder) return;
    const ask = this.queue.shift();
    if (ask) this.grant(ask);
  }

  private grant(ask: LockAsk): void {
    this.holder = ask;
    this.mail.push({ tab: ask.tab, run: () => ask.over || ask.took() });
  }
}

/** Tabs on the lists: each listens to the live updates. */
function lists(count: number) {
  const browser = new FakeBrowser();
  const tabs = Array.from({ length: count }, () => {
    const tab = browser.tab();
    return { tab, events: tab.listen(EVENTS) };
  });
  return { browser, tabs };
}

describe('the live updates', () => {
  test('one connection for every tab, and each hears it open once and every change', () => {
    const { browser, tabs } = lists(4);
    expect(browser.open()).toEqual([`a ${EVENTS}`]);
    browser.change('1');
    for (const { tab } of tabs) expect(tab.news()).toEqual(['open', 'change 1']);
  });

  test('the tab that holds it closes: another takes over at once, and each asks for what it missed', () => {
    const { browser, tabs } = lists(3);
    const [a, b, c] = tabs;
    for (const { tab } of tabs) tab.news();
    a?.tab.close();
    expect(browser.open()).toEqual([`b ${EVENTS}`]);
    browser.change('2');
    expect(b?.tab.news()).toEqual(['open again', 'change 2']);
    expect(c?.tab.news()).toEqual(['open again', 'change 2']);
  });

  test('the same when its process ends without a word', () => {
    const { browser, tabs } = lists(2);
    tabs[1]?.tab.news();
    tabs[0]?.tab.crash();
    browser.change('2');
    expect(browser.open()).toEqual([`b ${EVENTS}`]);
    expect(tabs[1]?.tab.news()).toEqual(['open again', 'change 2']);
  });

  test('a dropped connection is lost and open again in every tab', () => {
    const { browser, tabs } = lists(2);
    for (const { tab } of tabs) tab.news();
    browser.connections[0]?.hears.lost();
    browser.settle();
    // A tab opened meanwhile hears how it is.
    const late = browser.tab();
    late.listen(EVENTS);
    browser.connections[0]?.hears.opened();
    browser.settle();
    for (const { tab } of tabs) expect(tab.news()).toEqual(['lost', 'open again']);
    expect(late.news()).toEqual(['lost', 'open']);
    tabs[1]?.events.hurry();
    browser.settle();
    expect(browser.hurried).toEqual([`a ${EVENTS}`]);
  });

  test('a hidden tab that leads keeps it while another listens, and lets go once none does', () => {
    const { browser, tabs } = lists(2);
    const [a, b] = tabs;
    // Both rules of a hidden page: its place in the plan, and its own streams let go after 30 s.
    a?.tab.streams.sight(false);
    a?.events.close();
    browser.settle();
    expect(browser.open()).toEqual([`a ${EVENTS}`]);
    b?.tab.news();
    browser.change('3');
    expect(b?.tab.news()).toEqual(['change 3']);

    b?.tab.streams.sight(false);
    b?.events.close();
    browser.settle();
    expect(browser.open()).toEqual([]);

    b?.tab.streams.sight(true);
    b?.events.open();
    browser.settle();
    expect(browser.open()).toEqual([`a ${EVENTS}`]);
    expect(b?.tab.news()).toEqual(['open']);
  });

  test('a tab that leads and is frozen loses the lead to a visible one, and follows it once thawed', () => {
    const { browser, tabs } = lists(2);
    const [a, b] = tabs;
    if (!a || !b) throw new Error('no tabs');
    a.tab.streams.sight(false);
    browser.settle();
    for (const { tab } of tabs) tab.news();
    a.tab.frozen = true;
    browser.pass(2 * QUIET_MS + ANSWER_MS);
    expect(b.tab.news()).toEqual(['open again']);
    a.tab.frozen = false;
    browser.settle();
    expect(browser.open()).toEqual([`b ${EVENTS}`]);
    browser.change('4');
    expect(a.tab.news()).toEqual(['open again', 'change 4']);
    expect(b.tab.news()).toEqual(['change 4']);
  });

  test('a quiet hour changes nothing: the leader answers, and keeps the lead', () => {
    const { browser, tabs } = lists(3);
    for (const { tab } of tabs) tab.news();
    browser.pass(60 * 60_000);
    expect(browser.connections).toHaveLength(1);
    for (const { tab } of tabs) expect(tab.news()).toEqual([]);
  });

  test('a page left and shown again as it was asks for what it missed', () => {
    const { browser, tabs } = lists(2);
    const [a, b] = tabs;
    for (const { tab } of tabs) tab.news();
    a?.tab.streams.leave();
    browser.settle();
    expect(browser.open()).toEqual([`b ${EVENTS}`]);
    a?.tab.streams.comeBack();
    browser.settle();
    expect(browser.open()).toEqual([`b ${EVENTS}`]);
    expect(a?.tab.news()).toEqual(['open again']);
    expect(b?.tab.news()).toEqual(['open again']);
  });
});

describe('the chats', () => {
  test('a chat’s stream is held by the tab that shows it, and stays there when another tab leads', () => {
    const { browser, tabs } = lists(3);
    tabs[1]?.tab.listen(chat('x'));
    tabs[2]?.tab.listen(chat('y'));
    const open = [`b ${chat('x')}`, `c ${chat('y')}`];
    expect(browser.open()).toEqual([`a ${EVENTS}`, ...open]);
    tabs[0]?.tab.close();
    expect(browser.open()).toEqual([`b ${EVENTS}`, ...open].sort());
    expect(browser.connections.filter((c) => c.path !== EVENTS)).toHaveLength(2);
  });

  test('two tabs on one chat hold it once; the second begins with the state, and takes over', () => {
    const { browser, tabs } = lists(3);
    const [, b, c] = tabs;
    const first = b?.tab.listen(chat('x'));
    c?.tab.news();
    c?.tab.listen(chat('x'));
    expect(browser.open()).toEqual([`a ${EVENTS}`, `b ${chat('x')}`]);
    expect(c?.tab.news()).toEqual(['open', `state ${chat('x')}`]);
    first?.close();
    browser.settle();
    expect(browser.open()).toEqual([`a ${EVENTS}`, `c ${chat('x')}`]);
    expect(c?.tab.news()).toEqual(['open again', `state ${chat('x')}`]);
  });

  test('five chats in sight never hold more than the bound, and each is heard in its turn', () => {
    const { browser, tabs } = lists(5);
    for (const { tab } of tabs) tab.listen(chat(tab.name));
    expect(browser.open()).toHaveLength(MOST_STREAMS);
    browser.pass(TURN_MS);
    for (let i = 0; i < 6; i++) {
      for (const { tab } of tabs) tab.news();
      for (let turn = 0; turn < 3; turn++) {
        browser.pass(TURN_MS);
        expect(browser.open()).toHaveLength(MOST_STREAMS);
      }
      for (const { tab } of tabs) expect(tab.news()).toContain(`state ${chat(tab.name)}`);
    }
  });

  test('a tab whose process ended is struck off, and its chat goes to the one that waits for it', () => {
    const { browser, tabs } = lists(3);
    const [, b, c] = tabs;
    b?.tab.listen(chat('x'));
    b?.tab.crash();
    c?.tab.listen(chat('x'));
    browser.pass(2 * ROLL_MS);
    expect(browser.open()).toEqual([`a ${EVENTS}`, `c ${chat('x')}`]);
    expect(c?.tab.news()).toContain(`state ${chat('x')}`);
  });
});

describe('a page that shares with none', () => {
  test('holds its own streams, closed and opened at once', () => {
    const browser = new FakeBrowser();
    const [a, b] = [browser.tab({ shares: false }), browser.tab({ shares: false })];
    const events = a.listen(EVENTS);
    b.listen(EVENTS);
    b.listen(chat('x'));
    expect(browser.open()).toEqual([`a ${EVENTS}`, `b ${EVENTS}`, `b ${chat('x')}`]);
    events.close();
    expect(browser.open()).toEqual([`b ${EVENTS}`, `b ${chat('x')}`]);
    events.open();
    expect(browser.open()).toEqual([`a ${EVENTS}`, `b ${EVENTS}`, `b ${chat('x')}`]);
    browser.settle();
    expect(a.news()).toEqual(['open', 'open']);
  });

  test('so does one the browser gives no lock', () => {
    const heard: string[] = [];
    let opens = 0;
    const streams = new SharedStreams({
      tab: 'a',
      lock: {
        take: (_how, _took, lost) => {
          queueMicrotask(() => lost(false));
          return () => {};
        },
      },
      channel: { post: () => {} },
      visible: true,
      now: () => 1,
      after: () => () => {},
    });
    const connect: Connect = (hears) => ({
      open: () => {
        opens++;
        queueMicrotask(() => hears.opened());
      },
      close: () => {},
      hurry: () => {},
    });
    streams.stream(EVENTS, connect, { onEvent: () => {}, onOpen: () => heard.push('open') }).open();
    return new Promise<void>((resolve) => setTimeout(resolve, 0)).then(() => {
      expect([opens, heard]).toEqual([1, ['open']]);
      expect(streams.holding()).toEqual([EVENTS]);
    });
  });
});
