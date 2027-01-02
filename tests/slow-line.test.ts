// Who gets longer than Bun's 10 s on a quiet connection (src/server/slow-line.ts): the reader of a
// file and the sender of one, and nobody else. That a slow reader then gets all of it is
// tests/slow-reader.test.ts, through the real server.
import { describe, expect, test } from 'bun:test';
import {
  bringsMuch,
  FILE_QUIET_S,
  forSlowReader,
  QUIET_S,
  sendsFile,
  UPLOAD_FROM,
  UPLOAD_QUIET_S,
} from '../src/server/slow-line.ts';

const answer = (headers: Record<string, string>, status = 200) =>
  new Response('x', { status, headers });

const FILES: [string, Response][] = [
  ['a stored file', answer({ 'Content-Type': 'text/plain', 'Accept-Ranges': 'bytes' })],
  ["a video's range", answer({ 'Content-Type': 'video/mp4', 'Content-Range': 'bytes 0-0/9' }, 206)],
  [
    'the backup',
    answer({
      'Content-Type': 'application/x-tar',
      'Content-Disposition': 'attachment; filename="a.tar"',
    }),
  ],
  [
    'an export',
    answer({
      'Content-Type': 'text/markdown',
      'Content-Disposition': 'attachment; filename="a.md"',
    }),
  ],
  ['a picture of the chat', answer({ 'Content-Type': 'image/png', 'Content-Length': '1' })],
];

const OTHERS: [string, Response][] = [
  ['the API', answer({ 'Content-Type': 'application/json' })],
  ['an event stream', answer({ 'Content-Type': 'text/event-stream; charset=utf-8' })],
  ["an agent's lines", answer({ 'Content-Type': 'application/x-ndjson; charset=utf-8' })],
  ['the page', answer({ 'Content-Type': 'text/html; charset=utf-8' })],
  ['no body at all', new Response(null, { status: 204 })],
];

describe('the reader of a file', () => {
  test.each(FILES)('%s is a file', (_, res) => {
    expect(sendsFile(res)).toBe(true);
  });

  test.each(OTHERS)('%s is none', (_, res) => {
    expect(sendsFile(res)).toBe(false);
  });

  const asked = new Request('http://localhost/files/a.mp4');
  const server = () => {
    const set: [Request, number][] = [];
    return { set, timeout: (req: Request, seconds: number) => void set.push([req, seconds]) };
  };
  const file = () => answer({ 'Content-Type': 'video/mp4' });

  test('gets the longer time, the answer there at once or later', async () => {
    const srv = server();
    const now = file();
    expect(forSlowReader(srv, asked, now)).toBe(now);
    const later = file();
    expect(await forSlowReader(srv, asked, Promise.resolve(later))).toBe(later);
    expect(srv.set).toEqual([
      [asked, FILE_QUIET_S],
      [asked, FILE_QUIET_S],
    ]);
  });

  test('any other answer keeps the time its route set', async () => {
    const srv = server();
    for (const [, res] of OTHERS) await forSlowReader(srv, asked, res);
    expect(forSlowReader(srv, asked, undefined)).toBeUndefined();
    expect(await forSlowReader(srv, asked, Promise.resolve(undefined))).toBeUndefined();
    expect(srv.set).toEqual([]);
  });

  test('the body is not looked at, which would make a stream of a file', () => {
    const res = file();
    let looked = false;
    Object.defineProperty(res, 'body', {
      get: () => {
        looked = true;
        return null;
      },
    });
    const srv = server();
    forSlowReader(srv, asked, res);
    expect(srv.set).toHaveLength(1);
    expect(looked).toBe(false);
  });
});

describe('the sender of a file', () => {
  const sending = (headers: Record<string, string>) =>
    new Request('http://localhost/api/x', { method: 'POST', headers });

  test('one that declares much, or does not say how much, gets longer', () => {
    expect(bringsMuch(sending({ 'Content-Length': String(UPLOAD_FROM + 1) }))).toBe(true);
    expect(bringsMuch(sending({ 'Transfer-Encoding': 'chunked' }))).toBe(true);
  });

  test('a read does not, whatever it declares', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      const headers = { 'Content-Length': '9000000', 'Transfer-Encoding': 'chunked' };
      expect(bringsMuch(new Request('http://localhost/api/x', { method, headers }))).toBe(false);
    }
  });

  test('a form, no length and one that is no number do not', () => {
    expect(bringsMuch(sending({ 'Content-Length': String(UPLOAD_FROM) }))).toBe(false);
    expect(bringsMuch(sending({}))).toBe(false);
    expect(bringsMuch(sending({ 'Content-Length': 'much' }))).toBe(false);
  });
});

test('the times are ones Bun keeps: looked at every 4 s, and none over 255', () => {
  for (const seconds of [FILE_QUIET_S, UPLOAD_QUIET_S]) {
    expect(seconds % 4).toBe(0);
    expect(seconds).toBeGreaterThan(QUIET_S);
    expect(seconds).toBeLessThanOrEqual(255);
  }
});
