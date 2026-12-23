// What a page beyond the Mac is sent smaller (src/server/compress.ts), and everything that must pass
// untouched. The real server's part, through remote access, is in gate.test.ts.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { COMPRESS_FROM, compressor, takesGzip } from '../src/server/compress.ts';

const DIR = mkdtempSync(join(tmpdir(), 'vitrine-compress-'));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));

const LONG = JSON.stringify({ words: 'the cart total is recomputed '.repeat(200) });
const JSON_TYPE = { 'Content-Type': 'application/json' };

const ask = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
  new Request(`https://mac.example.ts.net${path}`, {
    method,
    headers: { 'Accept-Encoding': 'gzip, deflate, br', ...headers },
  });

const sent = async (req: Request, res: Response, pass = compressor()): Promise<Response> => {
  const out = await pass(req, Promise.resolve(res));
  if (!out) throw new Error('no answer');
  return out;
};

const unpacked = async (res: Response) =>
  gunzipSync(new Uint8Array(await res.arrayBuffer())).toString('utf8');

describe('Accept-Encoding', () => {
  test('gzip by name or by *, unless refused with q=0', () => {
    for (const yes of ['gzip', 'gzip, deflate, br', 'br;q=1.0, GZIP;q=0.5', '*']) {
      expect(takesGzip(yes)).toBe(true);
    }
    for (const no of [null, '', 'identity', 'br', 'gzip;q=0', '*, gzip;q=0', '*;q=0']) {
      expect(takesGzip(no)).toBe(false);
    }
  });
});

describe('compressed', () => {
  test('a long JSON answer, with Vary, its length and its version marked weak', async () => {
    const res = await sent(
      ask('/api/sessions'),
      new Response(LONG, { headers: { ...JSON_TYPE, ETag: '"abc"', 'Cache-Control': 'no-store' } }),
    );
    expect(res.headers.get('Content-Encoding')).toBe('gzip');
    expect(res.headers.get('Vary')).toBe('Accept-Encoding');
    expect(res.headers.get('ETag')).toBe('W/"abc"');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const length = Number(res.headers.get('Content-Length'));
    expect(length).toBeLessThan(LONG.length / 2);
    const body = new Uint8Array(await res.arrayBuffer());
    expect(body.byteLength).toBe(length);
    expect(gunzipSync(body).toString('utf8')).toBe(LONG);
  });

  test('a built file once: asked again, it comes from memory', async () => {
    const file = join(DIR, 'index-abc123.js');
    const code = 'export const total = 1;\n'.repeat(200);
    writeFileSync(file, code);
    const pass = compressor();
    const answer = () =>
      new Response(Bun.file(file), {
        headers: {
          'Content-Type': 'text/javascript; charset=utf-8',
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      });
    const first = await sent(ask('/assets/index-abc123.js'), answer(), pass);
    expect(first.headers.get('Content-Encoding')).toBe('gzip');
    expect(await unpacked(first)).toBe(code);
    // The file changed on the disk, which a hashed name never does: what is kept answers.
    writeFileSync(file, 'changed');
    const again = await sent(ask('/assets/index-abc123.js'), answer(), pass);
    expect(await unpacked(again)).toBe(code);
  });
});

describe('never compressed', () => {
  /** The very answer handed in comes out: its body was not read. */
  const untouched = async (req: Request, res: Response) => {
    const out = await sent(req, res);
    expect(out).toBe(res);
    expect(out.bodyUsed).toBe(false);
    expect(out.headers.get('Content-Encoding')).not.toBe('gzip');
  };

  test('an event stream, nor the agents’ line-by-line answers: each piece comes as it is sent', async () => {
    for (const type of ['text/event-stream; charset=utf-8', 'application/x-ndjson']) {
      let push: (text: string) => void = () => {};
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          push = (text) => controller.enqueue(new TextEncoder().encode(text));
        },
      });
      const res = new Response(body, { headers: { 'Content-Type': type } });
      const out = await sent(ask('/api/events'), res);
      expect(out).toBe(res);
      expect(out.headers.get('Vary')).toBeNull();
      const reader = (out.body as ReadableStream<Uint8Array>).getReader();
      for (const piece of ['event: change\n\n', ': ping\n\n']) {
        push(piece);
        const next = await reader.read();
        expect(new TextDecoder().decode(next.value)).toBe(piece);
      }
      await reader.cancel();
    }
  });

  test('a WebSocket’s upgrade, which has no answer', async () => {
    expect(await compressor()(ask('/api/hosted-sessions/h1/ws'), undefined)).toBeUndefined();
    await untouched(
      ask('/api/hosted-sessions/h1/ws', { Upgrade: 'websocket' }),
      new Response(LONG, { headers: JSON_TYPE }),
    );
  });

  test('stored files, media and downloads', async () => {
    await untouched(
      ask('/files/s1/report.json'),
      new Response(LONG, { headers: { ...JSON_TYPE, 'Accept-Ranges': 'bytes' } }),
    );
    await untouched(
      ask('/files/s1/clip.mp4'),
      new Response(LONG, { headers: { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' } }),
    );
    await untouched(
      ask('/api/data/export'),
      new Response(LONG, {
        headers: { ...JSON_TYPE, 'Content-Disposition': 'attachment; filename="data.json"' },
      }),
    );
    await untouched(
      ask('/api/sessions/s1/conversation/image'),
      new Response(LONG, { headers: { 'Content-Type': 'image/png' } }),
    );
  });

  test('a range request, a part of a file, and a HEAD', async () => {
    const json = () => new Response(LONG, { headers: JSON_TYPE });
    await untouched(ask('/api/sessions', { Range: 'bytes=0-9' }), json());
    await untouched(
      ask('/api/sessions'),
      new Response(LONG, {
        status: 206,
        headers: { ...JSON_TYPE, 'Content-Range': 'bytes 0-9/99' },
      }),
    );
    await untouched(ask('/api/sessions', {}, 'HEAD'), json());
  });

  test('an answer that carries an encoding already', async () => {
    const out = await sent(
      ask('/api/sessions'),
      new Response(LONG, { headers: { ...JSON_TYPE, 'Content-Encoding': 'br' } }),
    );
    expect(out.headers.get('Content-Encoding')).toBe('br');
  });

  test('a built font, and the page itself', async () => {
    const immutable = 'public, max-age=31536000, immutable';
    await untouched(
      ask('/assets/inter-abc123.woff2'),
      new Response(LONG, { headers: { 'Content-Type': 'font/woff2', 'Cache-Control': immutable } }),
    );
    await untouched(ask('/'), new Response(LONG, { headers: { 'Content-Type': 'text/html' } }));
  });

  test('a short answer, a client that does not take gzip, "nothing new": whole, with Vary', async () => {
    const short = JSON.stringify({ ok: true });
    expect(short.length).toBeLessThan(COMPRESS_FROM);
    const small = await sent(ask('/api/x'), new Response(short, { headers: JSON_TYPE }));
    expect(small.headers.get('Content-Encoding')).toBeNull();
    expect(await small.text()).toBe(short);
    const plain = await sent(
      ask('/api/x', { 'Accept-Encoding': 'identity' }),
      new Response(LONG, { headers: { ...JSON_TYPE, ETag: '"abc"' } }),
    );
    expect(plain.headers.get('Content-Encoding')).toBeNull();
    expect(plain.headers.get('ETag')).toBe('"abc"');
    expect(await plain.text()).toBe(LONG);
    const same = await sent(
      ask('/api/x', { 'If-None-Match': 'W/"abc"' }),
      new Response(null, { status: 304, headers: { ...JSON_TYPE, ETag: '"abc"' } }),
    );
    expect(same.status).toBe(304);
    for (const res of [small, plain, same]) expect(res.headers.get('Vary')).toBe('Accept-Encoding');
  });
});
