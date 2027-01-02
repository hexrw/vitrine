// A file over a slow line (src/server/slow-line.ts): one route of each way a file is sent, each
// with a reader that is quiet for longer than Bun lets a connection be, and who still gets all of
// it; a file sent up the same way; and the event streams, whose beat is slower than that. Only
// Linux cuts a slow reader off, so a pass on a Mac says nothing about the reading ones:
// docs/dev/linux.md has the run that does. The upload and a quiet stream are cut on both. Heavy:
// the real server on a store of its own.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { attachmentName, attachmentsDir } from '../src/core/attachments.ts';
import { open } from '../src/core/db.ts';
import { createDevice } from '../src/core/devices.ts';
import { createHosted } from '../src/core/hosted.ts';
import * as t from '../src/core/schema.ts';
import * as store from '../src/core/store.ts';
import { terminalToken } from '../src/daemon/paths.ts';
import { DEVICE_COOKIE } from '../src/server/gate.ts';
import { type Running, serve } from '../src/server/serve.ts';
import { UPLOAD_FROM } from '../src/server/slow-line.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-slow-reader-'));
const ENV = {
  VITRINE_HOME: join(HOME, 'data'),
  CLAUDE_CONFIG_DIR: join(HOME, 'claude'),
  VITRINE_ROOT: join(HOME, 'root'),
  VITRINE_PROVIDER_SYNC: 'off',
  VITRINE_TOKEN_HELPERS: 'off',
  VITRINE_TAILSCALE_BIN: join(HOME, 'no-such-program'),
};
const before = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
const NAME = 'computer.example.ts.net';
const LOGIN = 'ana@example.com';

/** Longer than Bun lets a connection be quiet by itself (10 s, looked at every 4). */
const QUIET_MS = 16_000;
const LIMIT = 60_000;
/** More than Linux holds between two ends of a connection (2.6 MB over loopback). */
const SIZE = 6_000_000;
/** Each place differs from the others, so a piece out of place shows. */
const numbered = (size: number) => {
  const bytes = Buffer.alloc(size);
  for (let at = 0; at + 4 <= size; at += 4) bytes.writeUInt32BE(at, at);
  return bytes;
};
const ASSET = numbered(SIZE);
const VIDEO = numbered(SIZE + 2_000_000);
const FROM = 1_000_000;
const PICTURE = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), numbered(SIZE)]);

let running: Running;
let hosted = '';
let reads: Record<string, Promise<Got>> = {};
let streams: Record<string, Promise<string>> = {};

beforeAll(async () => {
  Object.assign(process.env, ENV);
  const assets = join(HOME, 'root', 'web', 'dist', 'assets');
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, '..', 'index.html'), '<div id="root"></div>');
  writeFileSync(join(assets, 'large-1a2b3c.js'), ASSET);
  const clip = join(HOME, 'clip.mp4');
  writeFileSync(clip, VIDEO);

  const db = open();
  store.ensureSession(db, 'slow', { name: 'Slow' });
  const id = await store.addItem(db, 'slow', {
    kind: 'video',
    title: 'clip',
    src: clip,
    poster: null,
    meta: { duration: 3 },
  });
  const item = db.select({ key: t.items.objectKey }).from(t.items).where(eq(t.items.id, id)).get();
  hosted = createHosted(db, { cwd: HOME, state: 'exited', origin: 'new' }).id;
  const phone = createDevice(db, { name: 'Phone', login: LOGIN });
  db.sqlite.close();
  const picture = attachmentName('png');
  mkdirSync(attachmentsDir(hosted), { recursive: true });
  writeFileSync(join(attachmentsDir(hosted), picture), PICTURE);

  const none = {
    sdk: async () => {
      throw new Error('no agent runs in this test');
    },
    claude: async () => ({ ok: false as const, why: 'no claude in this test' }),
  };
  running = serve({
    host: '127.0.0.1',
    port: 0,
    helper: none,
    master: none,
    improve: none,
    remote: { name: NAME, login: LOGIN },
    findSession: async () => null,
    findAccount: async () => 'this',
  });

  const here = [`Host: 127.0.0.1:${running.server.port}`];
  const away = [
    `Host: ${NAME}`,
    'X-Forwarded-For: 100.64.0.9',
    `X-Forwarded-Host: ${NAME}`,
    'X-Forwarded-Proto: https',
    `Tailscale-User-Login: ${LOGIN}`,
    `Cookie: ${DEVICE_COOKIE}=${phone.token}`,
  ];
  const range = `Range: bytes=${FROM}-${FROM + SIZE - 1}`;
  const file = `/files/${item?.key}`;
  // All at once: each is quiet for as long as the others.
  reads = {
    page: readSlowly('/assets/large-1a2b3c.js', here),
    file: readSlowly(file, here),
    range: readSlowly(file, [...here, range]),
    'range, phone': readSlowly(file, [...away, range]),
    picture: readSlowly(`/api/chat/attachments/${hosted}/${picture}`, here),
    'picture, phone': readSlowly(`/api/chat/attachments/${hosted}/${picture}`, away),
    backup: readSlowly('/api/backup', here),
  };
  streams = {
    board: staysOpen('/api/events', here),
    'board, phone': staysOpen('/api/events', away),
    chat: staysOpen('/api/sessions/slow/chat/events', here),
    'chat, phone': staysOpen('/api/sessions/slow/chat/events', away),
  };
}, LIMIT);

afterAll(async () => {
  await running?.stop();
  for (const [name, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(HOME, { recursive: true, force: true });
});

interface Got {
  status: number;
  /** All of it came, and not only what came before the connection closed. */
  complete: boolean;
  body: Buffer;
}

/** The chunks of a body sent in pieces, put together; the last may be cut. */
function joined(raw: Buffer): Buffer {
  const parts: Buffer[] = [];
  for (let at = 0; at < raw.length; ) {
    const end = raw.indexOf('\r\n', at);
    const size = end < 0 ? 0 : Number.parseInt(raw.subarray(at, end).toString('latin1'), 16);
    if (!size) break;
    parts.push(raw.subarray(end + 2, end + 2 + size));
    at = end + 2 + size + 2;
  }
  return Buffer.concat(parts);
}

/**
 * An answer whose reader takes one piece, then nothing for QUIET_MS, then the rest. Over when all of
 * it is here, or when the connection closes: the server may leave it open after a file.
 */
function readSlowly(path: string, headers: string[]): Promise<Got> {
  return new Promise((done) => {
    const pieces: Buffer[] = [];
    let size = 0;
    let bodyAt = 0;
    let head = '';
    let tail = Buffer.alloc(0);
    const declared = () =>
      Number(/^content-length: *(\d+)/im.exec(head)?.[1] ?? Number.POSITIVE_INFINITY);
    const chunked = () => /^transfer-encoding: *chunked/im.test(head);
    const complete = () =>
      chunked() ? tail.toString('latin1') === '\r\n0\r\n\r\n' : size - bodyAt >= declared();
    const over = () => {
      const raw = Buffer.concat(pieces).subarray(bodyAt);
      done({
        status: Number(/^HTTP\/1\.1 (\d+)/.exec(head)?.[1]),
        complete: complete(),
        body: chunked() ? joined(raw) : raw,
      });
    };
    void Bun.connect({
      hostname: '127.0.0.1',
      port: running.server.port ?? 0,
      socket: {
        open(socket) {
          socket.write(`GET ${path} HTTP/1.1\r\n${headers.join('\r\n')}\r\n\r\n`);
        },
        data(socket, piece) {
          pieces.push(Buffer.from(piece));
          size += piece.length;
          tail = Buffer.concat([tail, piece.subarray(-7)]).subarray(-7);
          if (!head) {
            const first = Buffer.concat(pieces);
            const end = first.indexOf('\r\n\r\n');
            if (end < 0) return;
            head = first.subarray(0, end).toString('latin1');
            bodyAt = end + 4;
            socket.pause();
            setTimeout(() => socket.resume(), QUIET_MS);
          }
          if (complete()) {
            over();
            socket.end();
          }
        },
        error: over,
        close: over,
      },
    });
  });
}

/** What a stream's connection is after QUIET_MS: its answer's first line, or that it closed. */
function staysOpen(path: string, headers: string[]): Promise<string> {
  return new Promise((done) => {
    let said = '';
    void Bun.connect({
      hostname: '127.0.0.1',
      port: running.server.port ?? 0,
      socket: {
        open(socket) {
          socket.write(`GET ${path} HTTP/1.1\r\n${headers.join('\r\n')}\r\n\r\n`);
          setTimeout(() => {
            done(said.split('\r\n')[0] ?? '');
            socket.end();
          }, QUIET_MS);
        },
        data(_, piece) {
          said += piece.toString();
        },
        error: () => done('closed'),
        close: () => done('closed'),
      },
    });
  });
}

const same = (got: Buffer, sent: Buffer) => Bun.hash(got) === Bun.hash(sent);

test.each([
  ['a file of the page', 'page', 200, ASSET],
  ['a stored file', 'file', 200, VIDEO],
  ["a video's range", 'range', 206, VIDEO.subarray(FROM, FROM + SIZE)],
  ["a video's range on a phone", 'range, phone', 206, VIDEO.subarray(FROM, FROM + SIZE)],
  ['a picture of the chat', 'picture', 200, PICTURE],
  ['a picture of the chat on a phone', 'picture, phone', 200, PICTURE],
])(
  '%s comes whole when its reader takes its time',
  async (_, read, status, sent) => {
    const got = await reads[read];
    expect(got).toMatchObject({ status, complete: true });
    expect(got?.body.length).toBe(sent.length);
    expect(same(got?.body ?? Buffer.alloc(0), sent)).toBe(true);
  },
  LIMIT,
);

test(
  'a backup comes whole when its reader takes its time',
  async () => {
    const got = await reads.backup;
    expect(got).toMatchObject({ status: 200, complete: true });
    expect(got?.body.length).toBeGreaterThan(VIDEO.length);
  },
  LIMIT,
);

test(
  'a file sent up over a line slower than Bun asks for arrives',
  async () => {
    const text = Buffer.alloc(UPLOAD_FROM + 4096, 'a');
    const port = running.server.port ?? 0;
    const said = await new Promise<string>((done) => {
      let answer = '';
      void Bun.connect({
        hostname: '127.0.0.1',
        port,
        socket: {
          open(socket) {
            socket.write(
              `POST /api/hosted-sessions/${hosted}/chat/attachments HTTP/1.1\r\n` +
                `Host: 127.0.0.1:${port}\r\nX-Vitrine-Token: ${terminalToken()}\r\n` +
                `X-Vitrine-Name: notes.txt\r\nContent-Length: ${text.length}\r\n\r\n`,
            );
            socket.write(text.subarray(0, 4096));
            setTimeout(() => socket.write(text.subarray(4096)), QUIET_MS);
          },
          data(socket, piece) {
            answer += piece.toString();
            if (!/\r\n\r\n.*\}$/s.test(answer)) return;
            done(answer);
            socket.end();
          },
          error: () => done(answer),
          close: () => done(answer),
        },
      });
    });
    expect(said.split('\r\n')[0]).toBe('HTTP/1.1 201 Created');
    expect(said).toContain(`"bytes":${text.length}`);
  },
  LIMIT,
);

test.each(['board', 'board, phone', 'chat', 'chat, phone'])(
  'an event stream stays open between two beats: %s',
  async (stream) => {
    expect(await streams[stream]).toBe('HTTP/1.1 200 OK');
  },
  LIMIT,
);
