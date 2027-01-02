// Another account of this computer (src/server/account.ts): whose process is behind a loopback
// connection, read from what lsof and Linux's /proc/net/tcp print, how long that is kept, and the
// real server answering each of the three with the account handed to it. That this process's own
// connection is found to be this account's is checked against the machine's real table.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { allowedNames } from '../src/core/host-names.ts';
import { createHosted } from '../src/core/hosted.ts';
import { systemCommand } from '../src/core/run.ts';
import {
  accountBehind,
  accountFromLsof,
  accountFromProc,
  type FindAccount,
  type PeerAccount,
  sessionByProcess,
  traceWay,
} from '../src/core/vault/caller.ts';
import { accountCheck, asksAccount } from '../src/server/account.ts';
import { gate, OTHER_ACCOUNT, OUTSIDE_READS, verdictOf } from '../src/server/gate.ts';
import { KNOWN_MS } from '../src/server/peers.ts';
import { type Running, serve } from '../src/server/serve.ts';

const ME = 501;

describe('the account from what lsof lists', () => {
  const server = 'p900\nu501\nf12\nn127.0.0.1:4747->127.0.0.1:50150\n';
  const client = 'p300\nu501\nf38\nn127.0.0.1:50150->127.0.0.1:4747\n';
  const read = (text: string) => accountFromLsof(text, 50150, 4747, ME);

  test('the far end listed is this account’s, in either order and in the server’s own process', () => {
    expect(read(client + server)).toBe('this');
    expect(read(server + client)).toBe('this');
    expect(read(`${server}f13\nn127.0.0.1:50150->127.0.0.1:4747\n`)).toBe('this');
    expect(read('p900\nu501\nf1\nn[::1]:4747->[::1]:50150\nf2\nn[::1]:50150->[::1]:4747\n')).toBe(
      'this',
    );
  });

  test('only the server’s end listed: the far end is another account’s', () => {
    expect(read(server)).toBe('other');
    // This account holds the same port toward another address: not this connection.
    expect(read(`${server}p300\nu501\nf9\nn127.0.0.1:50150->192.0.2.7:443\n`)).toBe('other');
  });

  test('the far end listed under another user (a server run by root sees everyone)', () => {
    expect(read(client.replace('u501', 'u502') + server)).toBe('other');
  });

  test('neither end listed: the connection is over', () => {
    expect(read('')).toBe('gone');
    expect(read('p300\nu501\nf9\nn127.0.0.1:50150->192.0.2.7:443\n')).toBe('gone');
  });
});

describe('the account from /proc/net/tcp', () => {
  const HEAD =
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n';
  // 50150 is C3E6 and 4747 is 128B.
  const row = (local: string, remote: string, state: string, uid: number) =>
    `   1: 0100007F:${local} 0100007F:${remote} ${state} 00000000:00000000 00:00000000 00000000  ${uid}        0 41234 1 0000000000000000 20 4 30 10 -1\n`;
  const server = row('128B', 'C3E6', '01', ME);
  const read = (rows: string) => accountFromProc(HEAD + rows, 50150, 4747, ME);

  test('names the user of the far end', () => {
    expect(read(server + row('C3E6', '128B', '01', ME))).toBe('this');
    expect(read(server + row('C3E6', '128B', '01', 33))).toBe('other');
  });

  test('root cannot be told; a closing connection and a missing row are a connection that is over', () => {
    expect(read(server + row('C3E6', '128B', '01', 0))).toBe('unknown');
    expect(read(server + row('C3E6', '128B', '06', 0))).toBe('gone');
    expect(read(server + row('C3E6', '128B', '06', 33))).toBe('gone');
    expect(read(server)).toBe('gone');
    expect(read('')).toBe('gone');
  });

  test('the address counts too: another at 127.0.0.2 may hold the same port', () => {
    const at2 = row('C3E6', '128B', '01', 33).replace('0100007F:C3E6', '0200007F:C3E6');
    const from = (address: string) =>
      accountFromProc(HEAD + at2 + row('C3E6', '128B', '01', ME), 50150, 4747, ME, address);
    expect(from('127.0.0.1')).toBe('this');
    expect(from('::ffff:127.0.0.1')).toBe('this');
    expect(from('127.0.0.2')).toBe('other');
    expect(from('127.0.0.3')).toBe('gone');
  });
});

test.skipIf(traceWay() === null)(
  'this process’s own connection is this account’s, by the machine’s own table',
  async () => {
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: async (req, srv) => {
        const peer = srv.requestIP(req);
        return new Response(peer ? await accountBehind(peer, srv.port ?? 0) : 'no peer');
      },
    });
    try {
      expect(await (await fetch(`http://127.0.0.1:${server.port}/`)).text()).toBe('this');
    } finally {
      server.stop(true);
    }
  },
);

/** Sends a request and closes the connection at once, as a caller that wants no answer. */
const sendAndHangUp = (port: number, text: string) =>
  new Promise<void>((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port }, () => {
      socket.write(text, () => socket.destroy());
    });
    socket.on('close', () => resolve());
    socket.on('error', reject);
  });

/** A request the gate let in as this machine's; `signal` aborts when its caller hangs up. */
function admitted(
  method: string,
  path: string,
  headers: Record<string, string> = {},
  signal?: AbortSignal,
): Request {
  const req = new Request(`http://localhost:4747${path}`, {
    method,
    headers: { Host: 'localhost:4747', ...headers },
    signal,
  });
  expect(gate(req, { names: allowedNames({ listen: '127.0.0.1' }) }, '127.0.0.1')).toBeNull();
  return req;
}

describe('which requests are looked at, and for how long an answer is kept', () => {
  const bridge = (path: string) => path.startsWith('/api/hosted-sessions');

  test('writes, the bridge and the reads kept to this machine; no hook, no page', () => {
    const asked = (method: string, path: string) => asksAccount(admitted(method, path), bridge);
    for (const [method, path] of [
      ['GET', '/api/hosted-sessions/token'],
      ['GET', '/api/hosted-sessions'],
      ['GET', '/api/data/tables'],
      ['GET', '/api/backup'],
      ['GET', '/api/vault'],
      ['GET', '/api/mail/agent'],
      // Kept for the owner, and read by a paired device.
      ['GET', '/api/sessions/s1/review'],
      ['GET', '/api/sessions/s1/long'],
      ['GET', '/api/sessions/s1/long/export'],
      ['PATCH', '/api/settings'],
      ['POST', '/api/todo/close'],
    ] as const)
      expect([path, asked(method, path)]).toEqual([path, true]);
    for (const [method, path] of [
      ['GET', '/'],
      ['GET', '/api/sessions'],
      ['GET', '/api/events'],
      ['POST', '/api/hooks/chat'],
    ] as const)
      expect([path, asked(method, path)]).toEqual([path, false]);
    // Through a proxy it is no owner's request to begin with.
    const proxied = admitted('POST', '/api/todo/close', { 'X-Forwarded-For': '192.0.2.7' });
    expect(asksAccount(proxied, bridge)).toBe(false);
  });

  test('an answer is kept by connection, but never another account’s', async () => {
    let now = 1_000_000;
    let who: PeerAccount | Error = 'this';
    let asked = 0;
    const lines: string[] = [];
    const check = accountCheck({
      find: async (_peer, serverPort) => {
        asked++;
        expect(serverPort).toBe(4747);
        if (who instanceof Error) throw who;
        return who;
      },
      serverPort: () => 4747,
      now: () => now,
      log: (line) => lines.push(line),
    });
    const kind = async (port: number) => {
      const req = admitted('POST', '/api/todo/close');
      await check(req, { address: '127.0.0.1', port });
      return verdictOf(req, () => null);
    };
    expect(await kind(50001)).toEqual({ kind: 'local' });
    who = 'other';
    expect(await kind(50001)).toEqual({ kind: 'local' });
    expect(asked).toBe(1);
    expect(await kind(50002)).toEqual({ kind: 'outside', otherAccount: true });
    expect(await kind(50002)).toEqual({ kind: 'outside', otherAccount: true });
    expect(asked).toBe(3);
    // One line a minute, however often it asks.
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('POST /api/todo/close');
    // The port is the owner's next: let in at once.
    who = 'this';
    expect(await kind(50002)).toEqual({ kind: 'local' });
    // What cannot be told is the owner's, and kept too: a slow lsof is waited for once.
    who = new Error('no answer');
    expect(await kind(50003)).toEqual({ kind: 'local' });
    expect(await kind(50003)).toEqual({ kind: 'local' });
    expect(asked).toBe(5);
    now += KNOWN_MS;
    who = 'other';
    expect(await kind(50003)).toEqual({ kind: 'outside', otherAccount: true });
  });
});

describe('a caller that hangs up before it is looked at', () => {
  test('is from outside, and nothing is kept for the next one on its port', async () => {
    let who: PeerAccount = 'gone';
    const lines: string[] = [];
    const check = accountCheck({
      find: async () => who,
      serverPort: () => 4747,
      log: (line) => lines.push(line),
    });
    const kind = async (signal?: AbortSignal) => {
      const req = admitted('PATCH', '/api/settings', {}, signal);
      await check(req, { address: '127.0.0.1', port: 50009 });
      return verdictOf(req, () => null);
    };
    expect(await kind(AbortSignal.abort())).toEqual({ kind: 'outside' });
    // It may have been the owner's: nobody is named in the log.
    expect(lines).toEqual([]);
    // Still there though lsof lists nothing: it cannot be told, so it is let in.
    expect(await kind()).toEqual({ kind: 'local' });
    who = 'other';
    expect(await kind()).toEqual({ kind: 'outside', otherAccount: true });
  });

  test('is found so by the machine’s own table', async () => {
    let looked: (who: PeerAccount) => void = () => {};
    const found = new Promise<PeerAccount>((resolve) => {
      looked = resolve;
    });
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: async (req, srv) => {
        const peer = srv.requestIP(req);
        while (!req.signal.aborted) await Bun.sleep(5);
        looked(peer ? await accountBehind(peer, srv.port ?? 0) : 'unknown');
        return new Response('nobody reads this');
      },
    });
    try {
      await sendAndHangUp(server.port ?? 0, 'GET / HTTP/1.1\r\nHost: localhost\r\n\r\n');
      expect(await found).toBe(traceWay() === null ? 'unknown' : 'gone');
    } finally {
      server.stop(true);
    }
  });
});

describe('the server, asked by each', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-account-')));
  const BOARD = 'board-token-marker';
  const ENV: Record<string, string> = {
    VITRINE_HOME: join(root, 'data'),
    CLAUDE_CONFIG_DIR: join(root, 'claude'),
    VITRINE_PROVIDER_SYNC: 'off',
    VITRINE_TOKEN_HELPERS: 'off',
    VITRINE_BOARD_TOKEN: BOARD,
    VITRINE_TAILSCALE_BIN: join(root, 'no-such-program'),
  };
  const before = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
  let running: Running;
  let who: PeerAccount = 'this';
  /** The machine's own table instead of `who`, while a test sets it. */
  let lookUp: FindAccount | null = null;
  /** How long the look for a session waits first, as when lsof is slow. */
  let lagMs = 0;
  let base = '';
  let token = '';
  let session = '';

  /** Each request over a connection of its own: an answer is kept by connection. */
  const ask = async (method: string, path: string, headers: Record<string, string> = {}) => {
    const res = await fetch(`${base}${path}`, {
      method,
      keepalive: false,
      headers: { Connection: 'close', 'X-Vitrine-Token': token, ...headers },
      ...(method === 'GET' ? {} : { body: '{}' }),
    });
    const text = await res.text();
    const theirs = text.includes(OTHER_ACCOUNT) || text.includes(OUTSIDE_READS);
    return { status: res.status, theirs, text };
  };

  beforeAll(async () => {
    Object.assign(process.env, ENV);
    const db = open();
    session = createHosted(db, { cwd: root, state: 'running', origin: 'new' }).id;
    db.sqlite.close();
    running = serve({
      host: '127.0.0.1',
      port: 0,
      findAccount: async (peer, port) => (lookUp ? lookUp(peer, port) : who),
      findSession: async (peer) => {
        await Bun.sleep(lagMs);
        return sessionByProcess(peer);
      },
    });
    base = `http://127.0.0.1:${running.server.port}`;
    const said = JSON.parse((await ask('GET', '/api/hosted-sessions/token')).text) as {
      token: string;
    };
    token = said.token;
  });
  beforeEach(() => {
    who = 'this';
  });
  afterAll(async () => {
    // Also once a terminal's WebSocket was closed by the server; and nobody answers there any more.
    await running.stop();
    expect(await fetch(`${base}/api/sessions`).catch(() => null)).toBeNull();
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(root, { recursive: true, force: true });
  });

  const KEPT = [
    ['GET', '/api/hosted-sessions/token'],
    ['GET', '/api/hosted-sessions'],
    ['GET', '/api/data/tables'],
    ['POST', '/api/data/query'],
    ['GET', '/api/backup'],
    ['GET', '/api/vault'],
    ['GET', '/api/mail/agent/boxes'],
    ['GET', '/api/sessions/s1/review'],
    ['GET', '/api/sessions/s1/long'],
    ['PATCH', '/api/settings'],
  ] as const;

  test('another account gets no token, store, vault, mailbox or setting, and is told why', async () => {
    who = 'other';
    for (const [method, path] of KEPT) {
      const { status, theirs } = await ask(method, path);
      expect({ path, status, theirs }).toEqual({ path, status: 403, theirs: true });
    }
  });

  test('a setting is not changed for a caller that hung up before it was looked at', async () => {
    const keepDays = async () =>
      (
        JSON.parse((await ask('GET', '/api/settings')).text) as {
          settings: { helperKeepDays: number };
        }
      ).settings.helperKeepDays;
    const was = await keepDays();
    const looked = Promise.withResolvers<void>();
    lookUp = async (peer, port) => {
      // Not looked at before the caller is gone, as when lsof is slow.
      await Bun.sleep(100);
      const found = await accountBehind(peer, port);
      setTimeout(looked.resolve, 100);
      return found;
    };
    const body = JSON.stringify({ helperKeepDays: was + 1 });
    await sendAndHangUp(
      Number(running.server.port),
      `PATCH /api/settings HTTP/1.1\r\nHost: 127.0.0.1:${running.server.port}\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body}`,
    );
    await looked.promise;
    lookUp = null;
    expect(await keepDays()).toBe(was);
    // The same change by one that waits for its answer goes through.
    const res = await fetch(`${base}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    expect(res.status).toBe(200);
    expect(await keepDays()).toBe(was + 1);
  });

  test.skipIf(traceWay() === null)(
    'nor one only the owner changes, for this account’s caller that hung up before that',
    async () => {
      const spend = async () =>
        (
          JSON.parse((await ask('GET', '/api/settings')).text) as {
            settings: { askSpendUsd: number };
          }
        ).settings.askSpendUsd;
      const was = await spend();
      const body = JSON.stringify({ askSpendUsd: was + 1 });
      lagMs = 100;
      await sendAndHangUp(
        Number(running.server.port),
        `PATCH /api/settings HTTP/1.1\r\nHost: 127.0.0.1:${running.server.port}\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body}`,
      );
      // The wait, the trace's time and the write there would be.
      await Bun.sleep(1000);
      lagMs = 0;
      expect(await spend()).toBe(was);
      const res = await fetch(`${base}/api/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      expect(res.status).toBe(200);
      expect(await spend()).toBe(was + 1);
    },
  );

  test('this account does, and so does one that cannot be told', async () => {
    for (const each of ['this', 'unknown'] as const) {
      who = each;
      for (const [method, path] of KEPT)
        expect([each, path, (await ask(method, path)).theirs]).toEqual([each, path, false]);
      expect((await ask('GET', '/api/hosted-sessions/token')).status).toBe(200);
    }
  });

  test('a proxy that runs as another account still brings the board to read, and its writes and the bridge with the board token', async () => {
    who = 'other';
    expect((await ask('GET', '/api/sessions')).status).toBe(200);
    const write = await ask('POST', '/api/todo/close');
    expect({ status: write.status, theirs: write.theirs }).toEqual({ status: 403, theirs: true });
    const sent = await ask('POST', '/api/todo/close', { 'X-Vitrine-Board-Token': BOARD });
    expect(sent.theirs).toBe(false);
    const held = await ask('GET', '/api/hosted-sessions', { 'X-Vitrine-Board-Token': BOARD });
    expect(held.status).toBe(200);
  });

  /** Whether a terminal's WebSocket opens, over a connection of its own. */
  const opens = () =>
    new Promise<boolean>((resolve) => {
      const ws = new WebSocket(
        `${base.replace('http', 'ws')}/api/hosted-sessions/${session}/terminal?token=${token}`,
        { headers: { Origin: base } } as unknown as string[],
      );
      ws.onopen = () => {
        resolve(true);
        ws.close();
      };
      ws.onerror = () => resolve(false);
      ws.onclose = () => resolve(false);
    });

  test('a terminal’s WebSocket opens for this account and for no other', async () => {
    expect(await opens()).toBe(true);
    who = 'other';
    expect(await opens()).toBe(false);
  });

  test.skipIf(traceWay() !== 'lsof')(
    'a write and a terminal’s opening start lsof once, for both guards',
    async () => {
      // A stand-in on PATH that notes each start and hands over to the real one.
      const bin = join(root, 'bin');
      const starts = join(root, 'lsof-starts');
      const real = Bun.which(systemCommand('lsof'));
      mkdirSync(bin);
      writeFileSync(starts, '');
      writeFileSync(join(bin, 'lsof'), `#!/bin/sh\necho x >> '${starts}'\nexec '${real}' "$@"\n`, {
        mode: 0o755,
      });
      const path = process.env.PATH;
      process.env.PATH = `${bin}:${path}`;
      lookUp = accountBehind;
      const started = async (what: () => Promise<unknown>) => {
        writeFileSync(starts, '');
        await what();
        return readFileSync(starts, 'utf8').split('\n').length - 1;
      };
      try {
        expect(await started(() => ask('POST', '/api/todo/close'))).toBe(1);
        expect(await started(async () => expect(await opens()).toBe(true))).toBe(1);
      } finally {
        process.env.PATH = path;
        lookUp = null;
      }
    },
  );
});
