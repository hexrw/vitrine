// A terminal on a linked computer in a page here (src/server/link/far-terminal.ts): the frames both
// ways, a page that falls behind, and how either end closes the other. The other computer is a
// WebSocket server of the test's own; two real servers, with a session: tests/link.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { FarTerminal } from '../src/server/link/far-terminal.ts';

type There = Bun.ServerWebSocket<undefined>;
let server: Bun.Server<undefined>;
let there: There | null = null;
let heard: (string | number[])[] = [];
let authorization: string | null = null;
let lets = true;
/** How long the other computer takes to let the socket in. */
let slow = 0;

beforeAll(() => {
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (req, srv) => {
      authorization = req.headers.get('authorization');
      await Bun.sleep(slow);
      if (lets && srv.upgrade(req, { data: undefined })) return undefined;
      return new Response('Forbidden.\n', { status: 403 });
    },
    websocket: {
      open: (ws) => {
        there = ws;
      },
      message: (_, data) => void heard.push(typeof data === 'string' ? data : [...data]),
      close: () => {
        there = null;
      },
    },
  });
});
// Not waited for: Bun 1.3.14 goes on counting a WebSocket the server closed itself (serve.ts).
afterAll(() => void server.stop(true));
beforeEach(() => {
  there = null;
  heard = [];
  lets = true;
  slow = 0;
});

const until = async (what: string, is: () => boolean) => {
  const end = Date.now() + 3000;
  while (!is()) {
    if (Date.now() > end) throw new Error(`waited too long: ${what}`);
    await Bun.sleep(2);
  }
};

/** The page's socket here, as the bridge holds it: what it was sent, and how much it has not taken. */
const page = () => {
  const got = { frames: [] as (string | number[])[], closed: null as [number, string] | null };
  const socket = {
    readyState: 1 as const,
    buffered: 0,
    send(data: unknown) {
      got.frames.push(typeof data === 'string' ? data : [...(data as Uint8Array)]);
      return 1;
    },
    close(code: number, reason: string) {
      got.closed ??= [code, reason];
    },
    getBufferedAmount() {
      return this.buffered;
    },
  };
  return { socket, got };
};
/** One open to the other computer, or on its way there. */
const open = () => {
  const { socket, got } = page();
  const held = { end: (_: string) => {}, released: 0, opened: 0 };
  const far = new FarTerminal({
    url: `ws://127.0.0.1:${server.port}/`,
    headers: { Authorization: 'the key' },
    why: async () => 'Second does not let this computer do that.',
    opened: () => void held.opened++,
    hold: (end) => {
      held.end = end;
      return () => void held.released++;
    },
  });
  far.open(socket as never);
  return { far, socket, got, held };
};

describe('the frames', () => {
  test('pass both ways as they are, also those typed before the way there stood', async () => {
    slow = 30;
    const { far, got, held } = open();
    far.message(new Uint8Array([2, 104, 105]));
    far.message('{"t":"resize","cols":90,"rows":30}');
    await until('they arrive', () => heard.length === 2);
    expect(heard).toEqual([[2, 104, 105], '{"t":"resize","cols":90,"rows":30}']);
    expect([authorization, held.opened]).toEqual(['the key', 1]);
    there?.send('{"t":"attached"}');
    there?.send(new Uint8Array([3, 65]));
    await until('they come back', () => got.frames.length === 2);
    expect(got.frames).toEqual(['{"t":"attached"}', [3, 65]]);
    far.close();
  });

  test('a page that falls behind gets no output, then a snapshot in its place', async () => {
    const { far, socket, got } = open();
    await until('open', () => there !== null);
    socket.buffered = 2 << 20;
    there?.send(new Uint8Array([2, 1]));
    there?.send('{"t":"size"}');
    await until('the word passes', () => got.frames.length === 1);
    expect(got.frames).toEqual(['{"t":"size"}']);
    // It took what waited: one snapshot is asked for, however often it says so.
    socket.buffered = 0;
    far.drain(socket as never);
    far.drain(socket as never);
    await until('asked', () => heard.length > 0);
    there?.send(new Uint8Array([2, 2]));
    there?.send(new Uint8Array([3, 9]));
    there?.send(new Uint8Array([2, 3]));
    await until('the screen and what follows it', () => got.frames.length === 3);
    expect(got.frames.slice(1)).toEqual([
      [3, 9],
      [2, 3],
    ]);
    expect(heard).toEqual(['{"t":"snapshot"}']);
    far.close();
  });
});

describe('either end closes the other', () => {
  test('the page closes: the one there does', async () => {
    const { far, held } = open();
    await until('open', () => there !== null);
    far.close();
    await until('closed there', () => there === null);
    expect(held.released).toBeGreaterThan(0);
  });

  test('closed there with a reason, or by a line that broke', async () => {
    const one = open();
    await until('open', () => there !== null);
    there?.close(1008, 'the link was ended');
    await until('closed here', () => one.got.closed !== null);
    expect(one.got.closed).toEqual([1008, 'the link was ended']);
    there = null;
    const two = open();
    await until('open', () => there !== null);
    (there as There | null)?.terminate();
    await until('closed here', () => two.got.closed !== null);
    expect(two.got.closed?.[0]).toBe(1012);
  });

  test('the link ends here: both', async () => {
    const { got, held } = open();
    await until('open', () => there !== null);
    held.end('the link was ended');
    expect(got.closed).toEqual([1008, 'the link was ended']);
    await until('closed there', () => there === null);
  });

  test('not let in there: the page is told why, in words', async () => {
    lets = false;
    const { got, held } = open();
    await until('closed here', () => got.closed !== null);
    expect(got.frames).toEqual([
      '{"t":"error","message":"Second does not let this computer do that."}',
    ]);
    expect([got.closed?.[0], held.opened]).toEqual([1011, 0]);
  });
});
