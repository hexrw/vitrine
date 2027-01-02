// A page's file over a slow line (src/server/serve.ts, route): its reader may be quiet longer than
// Bun lets a connection be, and still gets all of it. Only Linux cuts such a reader off, so a pass
// on a Mac says nothing about the limit. Heavy: the real server on a store of its own.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Running, serve } from '../src/server/serve.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-slow-reader-'));
const SIZE = 6_000_000;
const before = { ...process.env };
let running: Running;

beforeAll(() => {
  const assets = join(HOME, 'root', 'web', 'dist', 'assets');
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, '..', 'index.html'), '<div id="root"></div>');
  writeFileSync(join(assets, 'large-1a2b3c.js'), 'x'.repeat(SIZE));
  process.env.VITRINE_HOME = join(HOME, 'data');
  process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
  process.env.VITRINE_ROOT = join(HOME, 'root');
  const none = {
    sdk: async () => {
      throw new Error('no agent runs in this test');
    },
    claude: async () => ({ ok: false as const, why: 'no claude in this test' }),
  };
  running = serve({ host: '127.0.0.1', port: 0, helper: none, master: none, improve: none });
});

afterAll(async () => {
  await running.stop();
  for (const name of ['VITRINE_HOME', 'CLAUDE_CONFIG_DIR', 'VITRINE_ROOT']) {
    if (before[name] === undefined) delete process.env[name];
    else process.env[name] = before[name];
  }
  rmSync(HOME, { recursive: true, force: true });
});

test('a file of the page is not cut off while its reader takes its time', async () => {
  const port = running.server.port ?? 0;
  let bytes = 0;
  const got = await new Promise<number>((done) => {
    void Bun.connect({
      hostname: '127.0.0.1',
      port,
      socket: {
        open(socket) {
          socket.write(
            `GET /assets/large-1a2b3c.js HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`,
          );
        },
        data(socket, piece) {
          if (bytes === 0) {
            // Longer than Bun lets a connection be quiet by itself (10 s, looked at every 4).
            socket.pause();
            setTimeout(() => socket.resume(), 16_000);
          }
          bytes += piece.length;
        },
        error: () => done(bytes),
        close: () => done(bytes),
      },
    });
  });
  expect(got).toBeGreaterThan(SIZE);
}, 40_000);
