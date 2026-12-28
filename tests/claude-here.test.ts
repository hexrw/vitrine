// Whether a session would find Claude Code on this computer (src/server/claude-here.ts): the usual
// places first, then what the login shell says, and nothing claimed when that gave no answer.
import { afterAll, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { FrameReader, jsonFrame, parseMessage } from '../src/daemon/protocol.ts';
import type { ShellEnv } from '../src/daemon/shell-env.ts';
import { claudeHere } from '../src/server/claude-here.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import type { HostedSessionsResponse } from '../src/shared/types.ts';

const given = process.env.VITRINE_SESSION_CLAUDE;
delete process.env.VITRINE_SESSION_CLAUDE;

const dir = mkdtempSync(join(tmpdir(), 'vitrine-claude-here-'));
const empty = mkdtempSync(join(tmpdir(), 'vitrine-claude-none-'));
writeFileSync(join(dir, 'claude'), '#!/bin/sh\n');
chmodSync(join(dir, 'claude'), 0o755);
afterAll(() => {
  for (const d of [dir, empty]) rmSync(d, { recursive: true, force: true });
  if (given !== undefined) process.env.VITRINE_SESSION_CLAUDE = given;
});

const none = () => null;
const shell =
  (answer: ShellEnv): (() => Promise<ShellEnv>) =>
  async () =>
    answer;

describe('claudeHere', () => {
  test('found in the usual places: the shell is not asked', async () => {
    let asked = 0;
    const here = await claudeHere(
      () => '/Users/me/.local/bin/claude',
      async () => {
        asked += 1;
        return { ok: false, reason: 'not asked' };
      },
    );
    expect(here).toBe(true);
    expect(asked).toBe(0);
  });

  test('found by the login shell: on its PATH, or as its alias or function', async () => {
    expect(await claudeHere(none, shell({ ok: true, env: { PATH: dir }, claudeIs: null }))).toBe(
      true,
    );
    expect(
      await claudeHere(none, shell({ ok: true, env: { PATH: empty }, claudeIs: 'alias' })),
    ).toBe(true);
  });

  test('missing only when the shell answered and has none', async () => {
    expect(await claudeHere(none, shell({ ok: true, env: { PATH: empty }, claudeIs: null }))).toBe(
      false,
    );
    expect(await claudeHere(none, shell({ ok: false, reason: 'took too long' }))).toBeNull();
  });
});

describe('GET /api/hosted-sessions with no session', () => {
  test('says whether Claude Code was found, and anew once it is there', async () => {
    const socket = join(empty, 'daemon.sock');
    const daemon = Bun.listen<{ reader: FrameReader }>({
      unix: socket,
      socket: {
        open: (conn) => {
          conn.data = { reader: new FrameReader() };
        },
        data: (conn, chunk) => {
          for (const frame of conn.data.reader.push(new Uint8Array(chunk))) {
            const message = parseMessage(frame.payload);
            if (message?.t !== 'call') continue;
            conn.write(jsonFrame({ t: 'result', id: Number(message.id), ok: true, value: [] }));
          }
        },
      },
    });
    const db = open(join(empty, 'vitrine.db'));
    let found: boolean | null = false;
    const bridge = new TerminalBridge({
      db,
      host: '127.0.0.1',
      socket,
      token: () => 'terminal-token',
      boardToken: () => undefined,
      claudeHere: async () => found,
    });
    const server = Bun.serve<BridgeSocket>({
      hostname: '127.0.0.1',
      port: 0,
      websocket: bridge.websocket,
      fetch: (req, srv) => bridge.fetch(req, srv) ?? new Response(null, { status: 404 }),
    });
    const list = async () =>
      (await (
        await fetch(`http://127.0.0.1:${server.port}/api/hosted-sessions`, {
          headers: { 'X-Vitrine-Token': 'terminal-token' },
        })
      ).json()) as HostedSessionsResponse;
    try {
      expect(await list()).toMatchObject({ sessions: [], daemon: true, claudeFound: false });
      found = true;
      expect((await list()).claudeFound).toBe(true);
    } finally {
      bridge.close();
      server.stop(true);
      daemon.stop(true);
      db.sqlite.close();
    }
  });
});
