import { describe, expect, test } from 'bun:test';
import type { HostedSession } from '@shared/types';
import {
  type ConnectionDeps,
  type ExitInfo,
  type LinkState,
  type Probe,
  probeTerminal,
  type SocketLike,
  TerminalConnection,
  type TerminalSink,
} from './terminal-connection';
import type { TerminalSize } from './terminal-protocol';

class FakeSocket implements SocketLike {
  binaryType: SocketLike['binaryType'] = 'blob';
  readyState = 0;
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  onerror: SocketLike['onerror'] = null;
  sent: (string | Uint8Array)[] = [];
  closedWith: number | null = null;

  constructor(readonly url: string) {}

  send(data: string | Uint8Array<ArrayBuffer>): void {
    this.sent.push(data);
  }

  close(code?: number): void {
    this.closedWith = code ?? 1000;
    this.readyState = 3;
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }

  message(data: unknown): void {
    this.onmessage?.(new MessageEvent('message', { data }));
  }

  json(value: unknown): void {
    this.message(JSON.stringify(value));
  }

  binary(type: number, text: string): void {
    const body = new TextEncoder().encode(text);
    const out = new Uint8Array(body.byteLength + 1);
    out[0] = type;
    out.set(body, 1);
    this.message(out.buffer);
  }

  drop(code: number): void {
    this.readyState = 3;
    this.onclose?.(new CloseEvent('close', { code, reason: '' }));
  }
}

const SESSION = { id: 'h1', state: 'running' } as HostedSession;

type Event =
  | ['link', LinkState, string | null]
  | ['attached', string]
  | ['size', TerminalSize]
  | ['output', string]
  | ['snapshot', string, TerminalSize | null]
  | ['state', string]
  | ['exit', ExitInfo];

/** A connection over fake sockets and hand-run timers; every event the page would see, in order. */
function harness(
  probe: () => Promise<Probe> = async () => 'ok',
  more: Partial<ConnectionDeps> = {},
) {
  const events: Event[] = [];
  /** What the page heard of Fit to this phone, apart from the events. */
  const fits: boolean[] = [];
  const sockets: FakeSocket[] = [];
  const timers: { fn: () => void; ms: number; id: number }[] = [];
  const tokens: boolean[] = [];
  let nextTimer = 0;
  const decode = (b: Uint8Array) => new TextDecoder().decode(b);
  const sink: TerminalSink = {
    link: (state, detail) => events.push(['link', state, detail]),
    attached: (s) => events.push(['attached', s.id]),
    size: (s) => events.push(['size', s]),
    output: (b) => events.push(['output', decode(b)]),
    snapshot: (b, size) => events.push(['snapshot', decode(b), size]),
    state: (s) => events.push(['state', s.state]),
    exit: (info) => events.push(['exit', info]),
    fitted: (f) => fits.push(f),
  };
  const deps: ConnectionDeps = {
    token: async (fresh) => {
      tokens.push(fresh);
      return 'tok';
    },
    url: (token, size) => `ws://x/t?token=${token}&cols=${size?.cols}&rows=${size?.rows}`,
    socket: (url) => {
      const s = new FakeSocket(url);
      sockets.push(s);
      return s;
    },
    size: () => ({ cols: 100, rows: 30 }),
    probe,
    setTimer: (fn, ms) => {
      const id = nextTimer++;
      timers.push({ fn, ms, id });
      return id;
    },
    clearTimer: (id) => {
      const at = timers.findIndex((t) => t.id === id);
      if (at >= 0) timers.splice(at, 1);
    },
    random: () => 0,
    ...more,
  };
  const conn = new TerminalConnection(sink, deps);
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const fire = async () => {
    const timer = timers.shift();
    if (!timer) throw new Error('no timer');
    timer.fn();
    await settle();
    return timer.ms;
  };
  const last = () => {
    const s = sockets.at(-1);
    if (!s) throw new Error('no socket');
    return s;
  };
  const links = () => events.filter((e) => e[0] === 'link').map((e) => e[1]);
  /** Opens the newest socket and attaches it, as the server does. */
  const attach = (size: TerminalSize = { cols: 100, rows: 30 }) => {
    const s = last();
    s.open();
    s.json({ t: 'attached', session: SESSION });
    s.json({ t: 'size', ...size });
    s.binary(3, 'SCREEN');
  };
  return { conn, events, fits, sockets, timers, tokens, settle, fire, last, links, attach };
}

describe('TerminalConnection', () => {
  test('connects with the token and its own size, and hands frames on in order', async () => {
    const h = harness();
    h.conn.start();
    await h.settle();
    expect(h.last().url).toBe('ws://x/t?token=tok&cols=100&rows=30');
    expect(h.last().binaryType).toBe('arraybuffer');
    h.attach({ cols: 90, rows: 20 });
    h.last().binary(2, 'live output');
    h.last().json({ t: 'exit', code: 0, signal: null, stopped: false });
    h.last().json({ t: 'state', session: { ...SESSION, state: 'exited' } });
    expect(h.events).toEqual([
      ['link', 'connecting', null],
      ['attached', 'h1'],
      ['link', 'live', null],
      ['size', { cols: 90, rows: 20 }],
      ['snapshot', 'SCREEN', { cols: 90, rows: 20 }],
      ['output', 'live output'],
      ['exit', { code: 0, signal: null, stopped: false }],
      ['state', 'exited'],
    ]);
  });

  test("a paired device's view never sends its size: not on attaching, not as a resize", async () => {
    const h = harness(undefined, { holdSize: true });
    h.conn.start();
    await h.settle();
    expect(h.last().url).toBe('ws://x/t?token=tok&cols=undefined&rows=undefined');
    h.attach();
    expect(h.conn.resize({ cols: 40, rows: 12 })).toBe(false);
    h.conn.input('typed\r');
    expect(h.last().sent).toHaveLength(1);
  });

  test('attaches without a size when it may not say one, asked anew at each attach', async () => {
    let size: TerminalSize | null = null;
    const h = harness(undefined, { size: () => size });
    h.conn.start();
    await h.settle();
    expect(h.last().url).toBe('ws://x/t?token=tok&cols=undefined&rows=undefined');
    h.attach({ cols: 141, rows: 48 });
    expect(h.conn.size).toEqual({ cols: 141, rows: 48 });
    expect(h.conn.told).toBeNull();
    // The Terminal view shows: its size goes out, and with the next attach.
    size = { cols: 100, rows: 30 };
    expect(h.conn.resize(size)).toBe(true);
    expect(h.conn.told).toEqual(size);
    h.last().drop(1006);
    await h.fire();
    expect(h.last().url).toBe('ws://x/t?token=tok&cols=100&rows=30');
    // Hidden again: the attach after another drop has none, and nothing is told on it.
    size = null;
    h.attach();
    h.last().drop(1006);
    await h.fire();
    expect(h.last().url).toBe('ws://x/t?token=tok&cols=undefined&rows=undefined');
    expect(h.conn.told).toBeNull();
  });

  test('Fit to this phone: a paired device asks in so many words, hears the answer, and loses it with the socket', async () => {
    const h = harness(undefined, { holdSize: true });
    h.conn.start();
    await h.settle();
    // Not attached: nothing goes out.
    expect(h.conn.fit({ cols: 40, rows: 20 })).toBe(false);
    h.attach();
    expect(h.conn.fit({ cols: 40, rows: 20 })).toBe(true);
    expect(h.conn.fit(null)).toBe(true);
    const asked = h
      .last()
      .sent.filter((d): d is string => typeof d === 'string')
      .map((d) => JSON.parse(d));
    expect(asked).toEqual([
      { t: 'resize', cols: 40, rows: 20, fit: true },
      { t: 'resize', cols: 0, rows: 0, fit: false },
    ]);
    h.last().json({ t: 'fit', fitted: true });
    h.last().json({ t: 'fit', fitted: false });
    h.last().json({ t: 'fit', fitted: true });
    // The socket going: the server gave the size back as it ended.
    h.last().drop(1006);
    expect(h.fits).toEqual([true, false, true, false]);
  });

  test('a viewer on the Mac never sends a fit', async () => {
    const h = harness();
    h.conn.start();
    await h.settle();
    h.attach();
    expect(h.conn.fit({ cols: 40, rows: 20 })).toBe(false);
  });

  test('keys and sizes go out only while attached', async () => {
    const h = harness();
    h.conn.start();
    await h.settle();
    h.conn.input('lost');
    expect(h.conn.resize({ cols: 80, rows: 24 })).toBe(false);
    h.attach();
    h.conn.input('ok\r');
    expect(h.conn.resize({ cols: 80, rows: 24 })).toBe(true);
    h.conn.requestSnapshot();
    const sent = h.last().sent;
    expect(sent).toHaveLength(3);
    expect(sent[0]).toBeInstanceOf(Uint8Array);
    expect([...(sent[0] as Uint8Array)]).toEqual([2, 111, 107, 13]);
    expect(JSON.parse(sent[1] as string)).toEqual({ t: 'resize', cols: 80, rows: 24 });
    expect(JSON.parse(sent[2] as string)).toEqual({ t: 'snapshot' });
  });

  test('an unexpected drop reconnects with backoff, and the next snapshot replaces the screen', async () => {
    const h = harness();
    h.conn.start();
    await h.settle();
    h.attach();
    h.last().drop(1006);
    expect(h.links().at(-1)).toBe('reconnecting');
    expect(await h.fire()).toBe(250);
    expect(h.sockets).toHaveLength(2);
    // Refused again before opening (the server is restarting): the next wait is longer.
    h.last().drop(1006);
    await h.settle();
    expect(await h.fire()).toBe(500);
    expect(h.tokens).toEqual([false, false, true]);
    h.attach();
    expect(h.links().at(-1)).toBe('live');
    expect(h.events.filter((e) => e[0] === 'snapshot')).toHaveLength(2);
    // Attached again: the backoff starts over.
    h.last().drop(1012);
    expect(await h.fire()).toBe(250);
  });

  test('the daemon closing the terminal (1012) means connect again', async () => {
    const h = harness();
    h.conn.start();
    await h.settle();
    h.attach();
    h.last().drop(1012);
    expect(h.links().at(-1)).toBe('reconnecting');
    await h.fire();
    expect(h.sockets).toHaveLength(2);
  });

  test('no session daemon (1011): says so with the reason and tries again slowly', async () => {
    const h = harness();
    h.conn.start();
    await h.settle();
    h.last().open();
    h.last().json({ t: 'error', message: 'the session daemon is not running' });
    h.last().drop(1011);
    expect(h.events.at(-1)).toEqual(['link', 'daemon-down', 'the session daemon is not running']);
    expect(await h.fire()).toBe(2000);
    h.attach();
    expect(h.links().at(-1)).toBe('live');
  });

  test('a refused attach is not asked again until retry()', async () => {
    const h = harness();
    h.conn.start();
    await h.settle();
    h.last().open();
    h.last().json({ t: 'error', message: 'Claude session x is still running' });
    h.last().drop(1012);
    expect(h.events.at(-1)).toEqual(['link', 'failed', 'Claude session x is still running']);
    expect(h.timers).toHaveLength(0);
    h.conn.retry();
    await h.settle();
    expect(h.sockets).toHaveLength(2);
  });

  test('removed: stays removed, no reconnect', async () => {
    const h = harness();
    h.conn.start();
    await h.settle();
    h.attach();
    h.last().json({ t: 'removed' });
    h.last().drop(1012);
    expect(h.links().at(-1)).toBe('removed');
    expect(h.timers).toHaveLength(0);
  });

  test('a handshake refused for good says why, from the REST probe', async () => {
    const h = harness(async () => ({ refused: 'terminals are off' }));
    h.conn.start();
    await h.settle();
    h.last().drop(1006);
    await h.settle();
    expect(h.events.at(-1)).toEqual(['link', 'failed', 'terminals are off']);
    const gone = harness(async () => 'removed');
    gone.conn.start();
    await gone.settle();
    gone.last().drop(1006);
    await gone.settle();
    expect(gone.links().at(-1)).toBe('removed');
    const down = harness(async () => 'daemon-down');
    down.conn.start();
    await down.settle();
    down.last().drop(1006);
    await down.settle();
    expect(down.links().at(-1)).toBe('daemon-down');
    expect(down.timers[0]?.ms).toBe(2000);
  });

  test('a refused socket is asked about by its own address, whose refusal has words', async () => {
    const asked: string[] = [];
    const refusal = (status: number, message: string) =>
      Object.assign(new Error(message), { status });
    const probe = (terminal: Error | null, { daemon = true, list = null as Error | null } = {}) =>
      probeTerminal('h1', {
        list: async () => {
          asked.push('list');
          if (list) throw list;
          return { sessions: [{ id: 'h1' }], daemon };
        },
        terminal: async () => {
          asked.push('terminal');
          if (terminal) throw terminal;
        },
        refused: (error) =>
          error instanceof Error && 'status' in error && error.status === 403
            ? error.message
            : null,
      });
    // The list answers, the terminal does not: a Claude Code session's browser.
    expect(await probe(refusal(403, 'only the owner'))).toEqual({ refused: 'only the owner' });
    // The owner's page: the address says that it takes a socket, so it is tried again.
    expect(await probe(refusal(400, 'expected a WebSocket'))).toBe('ok');
    expect(asked).toEqual(['list', 'terminal', 'list', 'terminal']);
    asked.length = 0;
    expect(await probe(null, { daemon: false })).toBe('daemon-down');
    expect(await probe(null, { list: refusal(403, 'terminals are off') })).toEqual({
      refused: 'terminals are off',
    });
    expect(await probe(null, { list: new Error('no answer') })).toBe('ok');
    expect(asked).toEqual(['list', 'list', 'list']);
  });

  test('close() detaches, closes and ignores whatever comes later', async () => {
    const h = harness();
    h.conn.start();
    await h.settle();
    h.attach();
    const socket = h.last();
    h.conn.close();
    expect(JSON.parse(socket.sent.at(-1) as string)).toEqual({ t: 'detach' });
    expect(socket.closedWith).toBe(1000);
    socket.binary(2, 'late');
    socket.drop(1006);
    expect(h.events.at(-1)).toEqual(['link', 'closed', null]);
    expect(h.timers).toHaveLength(0);
  });

  test('a token that cannot be fetched (server down) is tried again', async () => {
    const h = harness();
    let fail = true;
    const conn = new TerminalConnection(
      {
        link: () => {},
        attached: () => {},
        size: () => {},
        output: () => {},
        snapshot: () => {},
        state: () => {},
        exit: () => {},
      },
      {
        token: async () => {
          if (fail) throw new Error('down');
          return 't';
        },
        url: () => 'ws://x',
        socket: (url) => new FakeSocket(url),
        size: () => null,
        probe: async () => 'ok',
        setTimer: (fn, ms) => {
          h.timers.push({ fn, ms, id: 0 });
          return 0;
        },
        clearTimer: () => {},
        random: () => 0,
      },
    );
    conn.start();
    await h.settle();
    expect(h.timers).toHaveLength(1);
    fail = false;
    await h.fire();
    expect(conn.state).toBe('connecting');
  });
});

describe('TerminalConnection, paused while the page is hidden', () => {
  test('pause detaches and lets the socket go without trying again', async () => {
    const h = harness();
    h.conn.start();
    await h.settle();
    h.attach();
    const first = h.last();
    h.conn.pause();
    expect(first.sent.some((d) => typeof d === 'string' && d.includes('detach'))).toBe(true);
    expect(first.closedWith).toBe(1000);
    expect(h.timers).toHaveLength(0);
    expect(h.sockets).toHaveLength(1);
  });
  test('resume attaches anew at once and asks for a fresh snapshot', async () => {
    const h = harness();
    h.conn.start();
    await h.settle();
    h.attach();
    h.conn.pause();
    h.conn.resume();
    await h.settle();
    expect(h.sockets).toHaveLength(2);
    h.attach();
    expect(h.last().sent.some((d) => typeof d === 'string' && d.includes('snapshot'))).toBe(true);
    expect(h.links().at(-1)).toBe('live');
  });
  test('resume without a pause, or after close, does nothing', async () => {
    const h = harness();
    h.conn.start();
    await h.settle();
    h.attach();
    h.conn.resume();
    await h.settle();
    expect(h.sockets).toHaveLength(1);
    h.conn.close();
    h.conn.pause();
    h.conn.resume();
    await h.settle();
    expect(h.sockets).toHaveLength(1);
  });
});
