// What the desktop app asks before it opens its window (src/server/desktop-routes.ts): the version,
// and whether the session daemon answers, against a daemon that is not there, one that answers and
// one that says nothing.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import packageJson from '../package.json' with { type: 'json' };
import { FrameReader, jsonFrame, parseMessage } from '../src/daemon/protocol.ts';
import { desktopRoutes } from '../src/server/desktop-routes.ts';
import type { DesktopStatusResponse } from '../src/shared/types.ts';

const dir = mkdtempSync(join(tmpdir(), 'vd-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const ask = async (socket: string) => {
  const app = new Hono();
  desktopRoutes(app, { socket });
  const res = await app.request('/api/desktop/status');
  expect(res.status).toBe(200);
  return (await res.json()) as DesktopStatusResponse;
};

/** A daemon on a socket of its own; `speaks`: whether it answers what it is asked. */
const daemon = (name: string, speaks: boolean) => {
  const socket = join(dir, name);
  const asked: string[] = [];
  const listener = Bun.listen<{ reader: FrameReader }>({
    unix: socket,
    socket: {
      open: (conn) => {
        conn.data = { reader: new FrameReader() };
      },
      data: (conn, chunk) => {
        for (const frame of conn.data.reader.push(new Uint8Array(chunk))) {
          const message = parseMessage(frame.payload);
          if (message?.t !== 'call') continue;
          asked.push(String(message.method));
          if (speaks)
            conn.write(jsonFrame({ t: 'result', id: Number(message.id), ok: true, value: {} }));
        }
      },
    },
  });
  return { socket, asked, stop: () => listener.stop(true) };
};

describe('GET /api/desktop/status', () => {
  test('no daemon: the version, and that it is down', async () => {
    expect(await ask(join(dir, 'none.sock'))).toEqual({
      version: packageJson.version,
      daemon: false,
    });
  });

  test('a daemon that answers is asked for a hello and nothing else', async () => {
    const d = daemon('up.sock', true);
    try {
      expect(await ask(d.socket)).toEqual({ version: packageJson.version, daemon: true });
      expect(d.asked).toEqual(['hello']);
    } finally {
      d.stop();
    }
  });

  test('a daemon that says nothing counts as down, within the two seconds the app waits', async () => {
    const d = daemon('mute.sock', false);
    try {
      const from = performance.now();
      expect((await ask(d.socket)).daemon).toBe(false);
      expect(performance.now() - from).toBeLessThan(1800);
    } finally {
      d.stop();
    }
  });
});
