// Who is asking the vault, by this machine's own way (src/core/vault/caller.ts: lsof on a Mac,
// /proc on Linux): a child process opens
// a loopback connection to a server in this process, and the server finds the child's pid from
// the peer address Bun hands it, as the vault's agent routes do. The parse is checked against
// what this machine says, over IPv4, IPv6 and a server bound to every address. Linux's way is
// checked everywhere too, on a /proc of files a test writes. Then what
// is said of a caller that is no longer there, which is not "no session" (src/server/peers.ts).
import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { systemCommand } from '../src/core/run.ts';
import {
  CLASSIFIER_FOLDER,
  HELPER_FOLDER,
  IMPROVE_FOLDER,
  isServersFolder,
  liveProcesses,
  MASTER_FOLDER,
  readLive,
} from '../src/core/sessions.ts';
import {
  type ProcessSession,
  peerPid,
  pidFromLsof,
  pidFromProc,
  sessionAbove,
  sessionByProcess,
  sessionOfCaller,
  socketFromProc,
  socketHolder,
  traceWay,
} from '../src/core/vault/caller.ts';

const CURL = Bun.which(systemCommand('curl'));

describe.skipIf(traceWay() === null || !CURL)('the caller, by this machine’s own way', () => {
  for (const [bind, connect] of [
    ['127.0.0.1', '127.0.0.1'],
    ['::1', '[::1]'],
    ['0.0.0.0', '127.0.0.1'],
  ] as const) {
    test(`a command's connection to ${connect} (server on ${bind}) names its process`, async () => {
      const server = Bun.serve({
        hostname: bind,
        port: 0,
        fetch: async (req, srv) => {
          const peer = srv.requestIP(req);
          return Response.json({ pid: peer ? await peerPid(peer) : null });
        },
      });
      try {
        const proc = Bun.spawn(
          [CURL ?? 'curl', '-s', '--max-time', '10', `http://${connect}:${server.port}/`],
          { stdout: 'pipe', stderr: 'ignore' },
        );
        const out = await new Response(proc.stdout).text();
        await proc.exited;
        expect(JSON.parse(out)).toEqual({ pid: proc.pid });
      } finally {
        server.stop(true);
      }
    });
  }
});

describe('the caller in what lsof lists', () => {
  const peer = { address: '127.0.0.1', port: 50150, serverPort: 4747 };
  const server = 'p900\nu501\nf12\nn127.0.0.1:4747->127.0.0.1:50150\n';
  const client = 'p300\nu501\nf38\nn127.0.0.1:50150->127.0.0.1:4747\n';
  /** Another program with the same port toward another address, listed first. */
  const beside = 'p200\nu501\nf9\nn192.0.2.5:50150->192.0.2.7:443\n';
  const read = (text: string, from = peer) => pidFromLsof(text, from, 900);

  test('is the far end of this connection, not whoever else holds its port', () => {
    expect(read(client + server)).toBe(300);
    expect(read(beside + client + server)).toBe(300);
    // Through a port that is forwarded here, the far end names another one than the server's.
    expect(read(client.replace('4747', '80') + server)).toBe(300);
  });

  test('is gone when the connection is over, though its port is held toward elsewhere', () => {
    expect(read('')).toBe('gone');
    expect(read(beside)).toBe('gone');
  });

  test('is not known while the connection is open and its far end not listed', () => {
    expect(read(server)).toBeNull();
    // Without the server's port nothing tells whether the connection is over.
    const { serverPort: _, ...noPort } = peer;
    expect(pidFromLsof('', noPort, 900)).toBeNull();
    expect(pidFromLsof(client + server, noPort, 900)).toBe(300);
  });
});

describe('a caller that ends before its parents are read', () => {
  const SESSION: ProcessSession = {
    sessionId: 'c0ffee00-0000-4000-8000-000000000003',
    cwd: null,
    pid: 300,
  };

  test('is gone, not outside any session', async () => {
    const none = async () => null;
    expect(await sessionOfCaller(500, none, () => false)).toBe('gone');
    expect(await sessionOfCaller(500, none, () => true)).toBeNull();
    expect(
      await sessionOfCaller(
        500,
        async () => SESSION,
        () => false,
      ),
    ).toEqual(SESSION);
  });

  test('is found so by the machine: a process that ran and one that runs', async () => {
    const none = async () => null;
    const ran = Bun.spawn(['true'], { stdout: 'ignore', stderr: 'ignore' });
    await ran.exited;
    expect(await sessionOfCaller(ran.pid, none)).toBe('gone');
    expect(await sessionOfCaller(process.pid, none)).toBeNull();
  });
});

describe('the caller from Linux’s /proc', () => {
  const HEAD =
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n';
  // 50150 is C3E6 and 4747 is 128B.
  const row = (local: string, remote: string, state: string, inode: number) =>
    `   1: ${local} ${remote} ${state} 00000000:00000000 00:00000000 00000000  1000        0 ${inode} 1 0000000000000000 20 4 30 10 -1\n`;
  const SERVER = row('0100007F:128B', '0100007F:C3E6', '01', 900);
  const CLIENT = row('0100007F:C3E6', '0100007F:128B', '01', 41234);
  const peer = { address: '127.0.0.1', port: 50150, serverPort: 4747 };

  /** A /proc whose processes hold these links as their open files. */
  const procOf = (held: Record<number, string[]>) => {
    const proc = mkdtempSync(join(tmpdir(), 'vitrine-proc-'));
    mkdirSync(join(proc, 'net'));
    writeFileSync(join(proc, 'uptime'), '1 1\n');
    for (const [pid, links] of Object.entries(held)) {
      mkdirSync(join(proc, pid, 'fd'), { recursive: true });
      links.forEach((link, fd) => {
        symlinkSync(link, join(proc, pid, 'fd', String(fd)));
      });
    }
    return proc;
  };

  test('the socket: the client’s end, open, over IPv4 and IPv6; else the connection is over', () => {
    expect(socketFromProc(HEAD + SERVER + CLIENT, peer)).toBe(41234);
    const six = row(
      '00000000000000000000000001000000:C3E6',
      '00000000000000000000000001000000:128B',
      '01',
      77,
    );
    expect(socketFromProc(HEAD + six, { ...peer, address: '::1' })).toBe(77);
    // The server bound to every address sees an IPv4 caller as an IPv6 one; its row is in tcp.
    expect(socketFromProc(HEAD + CLIENT, { ...peer, address: '::ffff:127.0.0.1' })).toBe(41234);
    expect(socketFromProc(HEAD + SERVER, peer)).toBe('gone');
    // Closing: no process holds it any more.
    expect(socketFromProc(HEAD + row('0100007F:C3E6', '0100007F:128B', '06', 0), peer)).toBe(
      'gone',
    );
    // Another caller at the same port of another loopback address, or toward another server.
    const other = row('0200007F:C3E6', '0100007F:128B', '01', 5);
    expect(socketFromProc(HEAD + other + CLIENT, peer)).toBe(41234);
    expect(socketFromProc(HEAD + other, peer)).toBe('gone');
    expect(socketFromProc(HEAD + row('0100007F:C3E6', '0100007F:01BB', '01', 6), peer)).toBe(
      'gone',
    );
    // Without the server's port a missing row says nothing.
    expect(socketFromProc(HEAD, { address: '127.0.0.1', port: 50150 })).toBeNull();
  });

  test('its process: the one that holds it, never the server, and none it cannot read', async () => {
    const proc = procOf({
      200: ['/dev/null', 'socket:[4123]'],
      900: ['socket:[41234]'],
      1300: ['pipe:[41234]', '/tmp/x', 'socket:[41234]'],
      1400: ['socket:[41234]'],
    });
    // One that ended, or another account's: no list of open files.
    mkdirSync(join(proc, '1200'));
    try {
      expect(await socketHolder(41234, undefined, proc, 900)).toBe(1300);
      expect(await socketHolder(41235, undefined, proc, 900)).toBeNull();
      expect(await socketHolder(41234, AbortSignal.abort(), proc, 900)).toBeNull();
    } finally {
      rmSync(proc, { recursive: true, force: true });
    }
  });

  test('no process has it: gone when the connection closed meanwhile, else not told', async () => {
    const none = async () => null;
    const open = HEAD + SERVER + CLIENT;
    expect(await pidFromProc(open, peer, undefined, async () => 1300)).toBe(1300);
    expect(await pidFromProc(open, peer, undefined, none, async () => open)).toBeNull();
    expect(await pidFromProc(open, peer, undefined, none, async () => HEAD)).toBe('gone');
    // Its port is another connection's by now.
    const next = HEAD + row('0100007F:C3E6', '0100007F:128B', '01', 41299);
    expect(await pidFromProc(open, peer, undefined, none, async () => next)).toBe('gone');
  });

  test('the way: /proc while it answers, else lsof, else none', () => {
    const proc = procOf({});
    try {
      expect(traceWay(proc, () => true)).toBe('lsof');
      expect(traceWay(proc, () => false)).toBeNull();
      writeFileSync(join(proc, 'net', 'tcp'), HEAD);
      expect(traceWay(proc, () => true)).toBe('proc');
      expect(traceWay(null, () => true)).toBe('lsof');
    } finally {
      rmSync(proc, { recursive: true, force: true });
    }
  });
});

test.skipIf(traceWay() === null)('a connection that is over is gone, by that way', async () => {
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') });
  try {
    // Nothing connects from the server's own port toward it.
    const peer = { address: '127.0.0.1', port: Number(server.port), serverPort: server.port };
    expect(await sessionByProcess(peer)).toBe('gone');
  } finally {
    server.stop(true);
  }
});

describe('the session above a process, by Claude Code’s live files', () => {
  test('two processes with one session open: what the one without news runs is its too', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vitrine-live-'));
    const before = process.env.CLAUDE_CONFIG_DIR;
    const claudes = [0, 1].map(() => Bun.spawn(['sleep', '30'], { stdio: ['ignore', null, null] }));
    try {
      process.env.CLAUDE_CONFIG_DIR = dir;
      mkdirSync(join(dir, 'sessions'));
      const now = Date.now();
      for (const [i, { pid }] of claudes.entries()) {
        const record = {
          pid,
          sessionId: 'open-twice',
          startedAt: now,
          updatedAt: now + i * 60_000,
        };
        writeFileSync(join(dir, 'sessions', `${pid}.json`), JSON.stringify(record));
      }
      for (const { pid } of claudes)
        expect(await sessionAbove(pid)).toEqual({ sessionId: 'open-twice', cwd: null, pid });
      expect(await sessionAbove(process.pid, async () => null)).toBeNull();
    } finally {
      if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = before;
      for (const claude of claudes) claude.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  describe('a claude in a folder of Vitrine’s own', () => {
    const SERVER = 500;
    const CLAUDE = 600;
    const COMMAND = 700;
    const parents = (of: number) => (pid: number) =>
      pid === COMMAND ? CLAUDE : pid === CLAUDE ? of : null;
    const record = (cwd: string) => ({
      sessionId: 'in-the-folder',
      pid: CLAUDE,
      name: null,
      cwd,
      status: null,
      waitingFor: null,
      startedAt: null,
      updatedAt: null,
      statusAt: null,
    });
    const above = (cwd: string, startedBy: number) =>
      sessionAbove(COMMAND, parents(startedBy), [record(cwd)], async () => false, SERVER);

    /** With a data folder that has the three folders, and a link to it. */
    const withData = async (run: (data: string, root: string) => Promise<void>) => {
      const root = mkdtempSync(join(tmpdir(), 'vitrine-own-folder-'));
      const before = process.env.VITRINE_HOME;
      try {
        const data = join(root, 'data');
        for (const name of [HELPER_FOLDER, MASTER_FOLDER, IMPROVE_FOLDER])
          mkdirSync(join(data, name), { recursive: true });
        symlinkSync(data, join(root, 'link'));
        process.env.VITRINE_HOME = data;
        await run(data, root);
      } finally {
        if (before === undefined) delete process.env.VITRINE_HOME;
        else process.env.VITRINE_HOME = before;
        rmSync(root, { recursive: true, force: true });
      }
    };

    test('is the server’s own only in the data folder, not by its name', () =>
      withData(async (data, root) => {
        for (const name of [HELPER_FOLDER, MASTER_FOLDER, IMPROVE_FOLDER]) {
          expect(isServersFolder(join(data, name))).toBe(true);
          expect(isServersFolder(`${join(data, name)}/`)).toBe(true);
          expect(isServersFolder(join(root, 'link', name))).toBe(true);
          expect(isServersFolder(join(root, name))).toBe(false);
          expect(isServersFolder(join(data, 'x', name))).toBe(false);
        }
        expect(isServersFolder(join(data, CLASSIFIER_FOLDER))).toBe(false);
        expect(isServersFolder(data)).toBe(false);
        expect(isServersFolder(null)).toBe(false);
      }));

    test('one the server started there is no session', () =>
      withData(async (data) => {
        expect(await above(join(data, HELPER_FOLDER), SERVER)).toBeNull();
      }));

    test('one somebody else started there, or in a folder only named so, is a session', () =>
      withData(async (data, root) => {
        const found = (cwd: string) => ({ sessionId: 'in-the-folder', cwd, pid: CLAUDE });
        const real = join(data, HELPER_FOLDER);
        expect(await above(real, 501)).toEqual(found(real));
        const named = join(root, HELPER_FOLDER);
        expect(await above(named, 501)).toEqual(found(named));
        expect(await above(named, SERVER)).toEqual(found(named));
      }));

    test('its live file is read for the trace, and the board’s lists leave it out', () =>
      withData(async (_data, root) => {
        const before = process.env.CLAUDE_CONFIG_DIR;
        const cwd = join(root, HELPER_FOLDER);
        try {
          process.env.CLAUDE_CONFIG_DIR = root;
          mkdirSync(join(root, 'sessions'));
          writeFileSync(
            join(root, 'sessions', `${process.pid}.json`),
            JSON.stringify({ pid: process.pid, sessionId: 'named-so', cwd }),
          );
          expect(liveProcesses().map((rec) => rec.sessionId)).toEqual(['named-so']);
          expect(readLive().size).toBe(0);
        } finally {
          if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
          else process.env.CLAUDE_CONFIG_DIR = before;
        }
      }));
  });
});
