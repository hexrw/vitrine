import { describe, expect, test } from 'bun:test';
import {
  encodeBinaryInput,
  encodeInput,
  encodeMessage,
  parseServerFrame,
  parseServerMessage,
  reconnectDelay,
  sameSize,
  terminalUrl,
} from './terminal-protocol';

const frame = (type: number, text: string) => {
  const body = new TextEncoder().encode(text);
  const out = new Uint8Array(body.byteLength + 1);
  out[0] = type;
  out.set(body, 1);
  return out;
};
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe('parseServerFrame', () => {
  test('binary type 2 is output and type 3 a snapshot, without the type byte', () => {
    const output = parseServerFrame(frame(2, 'hello').buffer);
    expect(output.kind).toBe('output');
    if (output.kind === 'output') expect(text(output.bytes)).toBe('hello');
    const snapshot = parseServerFrame(frame(3, '\x1b[Hscreen'));
    expect(snapshot.kind).toBe('snapshot');
    if (snapshot.kind === 'snapshot') expect(text(snapshot.bytes)).toBe('\x1b[Hscreen');
  });

  test('an unknown type byte, an empty frame or something else is ignored', () => {
    expect(parseServerFrame(frame(9, 'x')).kind).toBe('ignored');
    expect(parseServerFrame(new Uint8Array(0)).kind).toBe('ignored');
    expect(parseServerFrame(42).kind).toBe('ignored');
  });

  test('a text frame is a message', () => {
    const parsed = parseServerFrame('{"t":"size","cols":80,"rows":24}');
    expect(parsed).toEqual({ kind: 'message', message: { t: 'size', cols: 80, rows: 24 } });
  });
});

describe('parseServerMessage', () => {
  const session = { id: 'h1', state: 'running', title: null };

  test('reads every message of the contract', () => {
    expect(parseServerMessage(JSON.stringify({ t: 'attached', session }))).toEqual({
      t: 'attached',
      session: session as never,
    });
    expect(parseServerMessage(JSON.stringify({ t: 'state', session }))?.t).toBe('state');
    expect(parseServerMessage('{"t":"exit","code":0,"signal":null,"stopped":true}')).toEqual({
      t: 'exit',
      code: 0,
      signal: null,
      stopped: true,
    });
    expect(parseServerMessage('{"t":"exit","code":null,"signal":"SIGHUP"}')).toEqual({
      t: 'exit',
      code: null,
      signal: 'SIGHUP',
      stopped: false,
    });
    expect(parseServerMessage('{"t":"removed"}')).toEqual({ t: 'removed' });
    expect(parseServerMessage('{"t":"error","message":"no session x"}')).toEqual({
      t: 'error',
      message: 'no session x',
    });
  });

  test('refuses what does not hold together', () => {
    expect(parseServerMessage('not json')).toBeNull();
    expect(parseServerMessage('[1,2]')).toBeNull();
    expect(parseServerMessage('{"t":"size","cols":0,"rows":24}')).toBeNull();
    expect(parseServerMessage('{"t":"size","cols":"80","rows":24}')).toBeNull();
    expect(parseServerMessage('{"t":"attached","session":{"id":1}}')).toBeNull();
    expect(parseServerMessage('{"t":"nope"}')).toBeNull();
  });
});

describe('what the browser sends', () => {
  test('keys are a type 2 frame of UTF-8', () => {
    const out = encodeInput('é\r');
    expect(out[0]).toBe(2);
    expect(text(out.subarray(1))).toBe('é\r');
  });

  test('binary input keeps each char code as one byte', () => {
    expect([...encodeBinaryInput('\x1b[M\xff')]).toEqual([2, 0x1b, 0x5b, 0x4d, 0xff]);
  });

  test('messages are JSON', () => {
    expect(JSON.parse(encodeMessage({ t: 'resize', cols: 100, rows: 30 }))).toEqual({
      t: 'resize',
      cols: 100,
      rows: 30,
    });
  });

  test('the WebSocket address follows the page, with the token and the size', () => {
    expect(
      terminalUrl({ protocol: 'http:', host: '127.0.0.1:4747' }, 'a b', 'tok', {
        cols: 80,
        rows: 24,
      }),
    ).toBe('ws://127.0.0.1:4747/api/hosted-sessions/a%20b/terminal?token=tok&cols=80&rows=24');
    expect(terminalUrl({ protocol: 'https:', host: 'box.ts.net' }, 'id', 't', null)).toBe(
      'wss://box.ts.net/api/hosted-sessions/id/terminal?token=t',
    );
  });
});

describe('reconnectDelay', () => {
  test('doubles from a quick first try up to a cap', () => {
    const none = () => 0;
    expect([0, 1, 2, 3, 4, 5, 6].map((n) => reconnectDelay(n, false, none))).toEqual([
      250, 500, 1000, 2000, 4000, 8000, 8000,
    ]);
    expect(reconnectDelay(0, true, none)).toBe(2000);
    expect(reconnectDelay(10, true, none)).toBe(15_000);
  });

  test('adds up to a fifth at random', () => {
    expect(reconnectDelay(2, false, () => 1)).toBe(1200);
  });
});

test('sameSize', () => {
  expect(sameSize({ cols: 1, rows: 2 }, { cols: 1, rows: 2 })).toBe(true);
  expect(sameSize({ cols: 1, rows: 2 }, { cols: 2, rows: 2 })).toBe(false);
  expect(sameSize(null, { cols: 1, rows: 2 })).toBe(false);
});
