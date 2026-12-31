// A session moved between two running Vitrines and back (docs/computers.md, "Moving a session"): two
// servers as processes, each with its own folders, session daemon and fake claude
// (tests/sessions-env.ts), linked over plain http on 127.0.0.1. The first reaches the second
// through a small proxy here, which can stop letting pieces pass, as a line that breaks does. The
// session has a conversation with a subagent, a card, an attachment, and a repository with work of
// every kind, of which nothing is pushed.
import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { knownComputerId } from '../src/core/computer.ts';
import { keyHeader, linkKey } from '../src/core/computers.ts';
import { projectFolderName } from '../src/core/move/conversation.ts';
import type {
  ComputerCodeResponse,
  ComputerLevel,
  ComputerLinkResponse,
  ComputersResponse,
  HostedSessionResponse,
  HostedSessionsResponse,
  HostedTokenResponse,
  InboxResponse,
  SessionMoveRefusal,
  SessionMoveResponse,
  SessionResponse,
} from '../src/shared/types.ts';
import {
  cleanUp,
  dirtyWork,
  git,
  moveFolder,
  statusOf,
  twoCheckouts,
} from './move-repositories.ts';
import {
  type Daemon,
  MAIN,
  type Sandbox,
  sandbox,
  startDaemon,
  vitrine,
  writeFakeClaude,
} from './sessions-env.ts';

const { testRoot } = moveFolder();

type Which = 'first' | 'second';
interface Computer {
  box: Sandbox;
  daemon: Daemon | null;
  server: ReturnType<typeof Bun.spawn> | null;
  port: number;
}

const make = (name: string): Computer => ({
  box: sandbox(`vitrine-move-${name}-`),
  daemon: null,
  server: null,
  port: 0,
});
const computers: Record<Which, Computer> = { first: make('first'), second: make('second') };
const NO_PROGRAM = join(testRoot, 'no-such-program');
const envOf = (which: Which): Record<string, string> => ({
  ...computers[which].box.env,
  VITRINE_COMPUTER_NAME: which === 'first' ? 'First' : 'Second',
  VITRINE_LINK_LOOPBACK: '1',
  VITRINE_PROVIDER_SYNC: 'off',
  VITRINE_MOVES_SWEEP_MS: '1000',
  VITRINE_TAILSCALE_BIN: NO_PROGRAM,
  VITRINE_IOREG_BIN: NO_PROGRAM,
  VITRINE_PMSET_BIN: NO_PROGRAM,
});

function freePort(): number {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
  const { port } = probe;
  probe.stop(true);
  return port;
}

async function until(
  what: string,
  is: () => boolean | Promise<boolean>,
  limitMs = 20_000,
  detail: () => unknown = () => '',
): Promise<void> {
  const from = Date.now();
  while (!(await is())) {
    if (Date.now() - from > limitMs) {
      throw new Error(`waited ${limitMs} ms: ${what} ${JSON.stringify(await detail())}`);
    }
    await Bun.sleep(60);
  }
}

const base = (which: Which) => `http://127.0.0.1:${computers[which].port}`;

async function startServer(which: Which): Promise<void> {
  const one = computers[which];
  one.server = Bun.spawn(
    [process.execPath, MAIN, 'serve', '--host', '127.0.0.1', '--port', `${one.port}`],
    {
      env: envOf(which),
      stdin: 'ignore',
      stdout: Bun.file(join(one.box.root, 'server.log')),
      stderr: Bun.file(join(one.box.root, 'server-errors.log')),
    },
  );
  await until(`${which} answers`, async () => {
    const res = await fetch(`${base(which)}/api/settings`).catch(() => null);
    await res?.body?.cancel();
    return res?.ok === true;
  });
}

// ------------------------------------------------------------------ the line between them

/** What went from the first to the second as a piece of a part: its name and where it began. */
const pieces: string[] = [];
/** How many more pieces pass. */
let pass = Number.POSITIVE_INFINITY;
/** Nothing passes any more once the second was asked to start the session. */
let deafAfterStart = false;
let deaf = false;
const line = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  idleTimeout: 0,
  async fetch(req) {
    const url = new URL(req.url);
    if (deaf) return new Response('gone', { status: 502 });
    if (req.method === 'PUT') {
      if (pass <= 0) return new Response('gone', { status: 502 });
      pass--;
      pieces.push(`${url.pathname.split('/').at(-1)} ${url.searchParams.get('at')}`);
    }
    const headers = new Headers(req.headers);
    headers.set('host', `127.0.0.1:${computers.second.port}`);
    const body = req.method === 'GET' ? undefined : await req.arrayBuffer();
    const to = `${base('second')}${url.pathname}${url.search}`;
    const res = await fetch(to, { method: req.method, headers, body, signal: req.signal }).catch(
      () => null,
    );
    if (deafAfterStart && url.pathname.endsWith('/start')) deaf = true;
    return deaf || !res ? new Response('gone', { status: 502 }) : res;
  },
});

// ------------------------------------------------------------------ asked as a page asks

async function asked(which: Which, method: string, path: string, body?: unknown) {
  const at = base(which);
  const { token } = (await (
    await fetch(`${at}/api/hosted-sessions/token`)
  ).json()) as HostedTokenResponse;
  return fetch(`${at}${path}`, {
    method,
    headers: {
      Origin: at,
      'Sec-Fetch-Site': 'same-origin',
      'Content-Type': 'application/json',
      'X-Vitrine-Token': token,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function page<T>(which: Which, method: string, path: string, body?: unknown): Promise<T> {
  const res = await asked(which, method, path, body);
  const text = await res.text();
  if (!res.ok) {
    const log = readFileSync(join(computers[which].box.root, 'server-errors.log'), 'utf8');
    throw new Error(`${which} ${method} ${path}: ${res.status} ${text}\n${log.slice(-1500)}`);
  }
  return JSON.parse(text) as T;
}

const homeOf = (which: Which) => computers[which].box.data;
const idOf = (which: Which) => String(knownComputerId(homeOf(which)));
const other = (which: Which): Which => (which === 'first' ? 'second' : 'first');

const give = (which: Which, level: ComputerLevel) =>
  page(which, 'POST', `/api/computers/${idOf(other(which))}/level`, { level });

const hosted = async (which: Which) =>
  (await page<HostedSessionsResponse>(which, 'GET', '/api/hosted-sessions')).sessions;
const board = async (which: Which) =>
  (await page<{ sessions: { id: string }[] }>(which, 'GET', '/api/sessions')).sessions.map(
    (s) => s.id,
  );

let sid = '';
const move = (which: Which) =>
  page<SessionMoveResponse>(which, 'GET', `/api/sessions/${sid}/move`).then((r) => r.move);
const plan = async (which: Which, folder?: string) => {
  const query = new URLSearchParams({ to: idOf(other(which)), ...(folder ? { folder } : {}) });
  const said = await page<SessionMoveResponse>(which, 'GET', `/api/sessions/${sid}/move?${query}`);
  if (!said.plan) throw new Error('no plan');
  return said.plan;
};
const begin = (which: Which, body: object = {}) =>
  asked(which, 'POST', `/api/sessions/${sid}/move`, { computer: idOf(other(which)), ...body });

const over = (which: Which) =>
  until(
    'the move is over',
    async () => {
      const now = await move(which);
      if (now?.state === 'undone') throw new Error(`taken back: ${now.why}`);
      return now?.state === 'over';
    },
    40_000,
    () => move(which),
  );

/** Its transcripts on a computer, by project folder. */
function transcripts(which: Which): string[] {
  const projects = join(computers[which].box.claudeDir, 'projects');
  return readdirSync(projects).flatMap((name) => {
    const path = join(projects, name, `${sid}.jsonl`);
    return existsSync(path) ? [path] : [];
  });
}

/** What a store holds, read beside its server. */
function rows<T>(which: Which, sql: string): T[] {
  const db = new Database(join(homeOf(which), 'vitrine.db'), { readonly: true });
  try {
    return db.query(sql).all() as T[];
  } finally {
    db.close();
  }
}

let repos: Awaited<ReturnType<typeof twoCheckouts>>;
/** Where it goes on the second. */
let there = '';
let status = '';
const PICTURE = randomBytes(3000);

const prompt = async (which: Which, text: string) => {
  const [one] = (await hosted(which)).filter((s) => s.claudeSessionId === sid);
  await page(which, 'POST', `/api/hosted-sessions/${one?.id}/chat/prompt`, { text });
  await until(`${text} is answered`, async () => {
    const [now] = (await hosted(which)).filter((s) => s.claudeSessionId === sid);
    const said = transcripts(which).some((path) => readFileSync(path, 'utf8').includes(text));
    return said && now?.status === 'idle';
  });
};

beforeAll(async () => {
  repos = await twoCheckouts();
  // The fake claude and its shell leave files of their own where they start.
  for (const folder of [repos.here, repos.there]) {
    writeFileSync(
      join(folder, '.git', 'info', 'exclude'),
      'claude.args\nclaude.env\nshell.log\n.transcript\n',
    );
    writeFileSync(join(folder, '.transcript'), '');
  }
  await dirtyWork(repos.here);
  // More than two pieces of it.
  writeFileSync(join(repos.here, 'drafts', 'large.bin'), randomBytes(13_000_000));
  there = join(realpathSync(repos.base), 'there', 'code', 'shop-footer');
  for (const which of ['first', 'second'] as const) {
    computers[which].port = freePort();
    computers[which].daemon = await startDaemon(computers[which].box);
    await startServer(which);
  }
}, 90_000);

afterAll(async () => {
  for (const { server, daemon } of Object.values(computers)) {
    server?.kill('SIGKILL');
    await server?.exited;
    await daemon?.stop();
  }
  line.stop(true);
  for (const { box } of Object.values(computers)) box.cleanup();
  cleanUp();
});

describe('a session moved to a linked computer', () => {
  test('linked, and a session with a conversation, a card and a file', async () => {
    const made = await page<ComputerCodeResponse>('second', 'POST', '/api/computers/code');
    const linked = await page<ComputerLinkResponse>('first', 'POST', '/api/computers', {
      url: `http://127.0.0.1:${line.port}`,
      code: made.code,
    });
    expect(linked).toMatchObject({ twoWay: true, id: idOf('second') });
    const began = await page<HostedSessionResponse>('first', 'POST', '/api/hosted-sessions', {
      cwd: repos.here,
      title: 'The footer',
    });
    await until('it is ready', async () => {
      const it = (await hosted('first')).find((s) => s.id === began.session.id);
      sid = it?.claudeSessionId ?? '';
      return it?.status === 'idle' && sid !== '';
    });
    await prompt('first', 'remember 4117');
    const [transcript = ''] = transcripts('first');
    const agents = join(transcript.replace(/\.jsonl$/, ''), 'subagents');
    mkdirSync(agents, { recursive: true });
    writeFileSync(join(agents, 'agent-a1.jsonl'), '{"type":"user"}\n');
    const picture = join(testRoot, 'proof.bin');
    writeFileSync(picture, PICTURE);
    const env = { ...envOf('first'), VITRINE_SESSION: sid };
    for (const args of [
      ['goal', 'The footer is there after a move'],
      ['add', picture, '--title', 'Proof', '--caption', 'What it looks like'],
    ]) {
      const ran = await vitrine(computers.first.box, args, { env });
      expect([args[0], ran.code, ran.err]).toEqual([args[0] ?? '', 0, '']);
    }
    status = await statusOf(repos.here);
    expect(status).toContain('large.bin');
  }, 60_000);

  test('at Look and at Work it is not taken, and nothing is sent', async () => {
    for (const level of ['look', 'work'] as const) {
      await give('second', level);
      const { inTheWay, computer } = await plan('first');
      expect(computer.name).toBe('Second');
      expect(inTheWay.map((l) => l.what)).toEqual(['level']);
      const res = await begin('first');
      expect(res.status).toBe(409);
      const refusal = (await res.json()) as SessionMoveRefusal;
      expect(refusal.error).toContain('raise its level to Host there');
      // Nor when the first one asks without looking first.
      const key = String(linkKey(idOf('second'), homeOf('first')));
      const open = await fetch(`${base('second')}/api/link/moves`, {
        method: 'POST',
        headers: { Authorization: keyHeader(idOf('first'), key) },
        body: '{}',
      });
      expect(`${level} ${open.status}`).toBe(`${level} 403`);
    }
    expect((await move('first')) ?? null).toBeNull();
    expect(rows('second', 'SELECT * FROM moves')).toEqual([]);
  }, 40_000);

  test('at Host the plan says what goes, what stays and where to', async () => {
    await give('second', 'host');
    // Nobody ever worked in its clone there: it is found beside a folder that is named.
    expect((await plan('first')).inTheWay.map((l) => l.what)).toEqual(['repository']);
    expect((await plan('first', there)).inTheWay).toEqual([]);
    const db = new Database(join(homeOf('second'), 'vitrine.db'));
    db.query('INSERT INTO sessions (id, cwd, status) VALUES (?, ?, ?)').run(
      'worked-there',
      repos.there,
      'ended',
    );
    db.close();
    const usual = await plan('first');
    expect(usual.inTheWay).toEqual([]);
    expect(usual.folder).toBe(join(realpathSync(repos.base), 'there', 'code', 'shop-2'));
    expect(usual.goes.map((l) => l.what)).toEqual(['conversation', 'commits', 'files', 'records']);
    // The fake claude's own claude.env is such a file, too.
    expect(usual.offered.map((f) => f.path)).toContain('.env');
    expect((await plan('first', repos.there)).inTheWay.map((l) => l.what)).toEqual(['folder']);
    expect((await plan('first', there)).folder).toBe(there);
    expect(existsSync(there)).toBe(false);
  }, 40_000);

  test('a session cannot: neither by the route nor by the command', async () => {
    const live = join(computers.first.box.claudeDir, 'sessions', `${process.pid}.json`);
    const now = Date.now();
    writeFileSync(
      live,
      JSON.stringify({
        pid: process.pid,
        sessionId: 'asks-from-below',
        cwd: testRoot,
        status: 'busy',
        updatedAt: now,
        statusUpdatedAt: now,
      }),
    );
    try {
      const res = await begin('first', { folder: there });
      expect(res.status).toBe(403);
      expect(await res.text()).toContain('Only the owner moves a session to another computer');
    } finally {
      rmSync(live);
    }
    const ran = await vitrine(
      computers.first.box,
      ['session', 'move', sid, '--to', 'Second', '--plan'],
      { env: { ...envOf('first'), VITRINE_URL: base('first'), CLAUDE_CODE_SESSION_ID: sid } },
    );
    expect(ran.code).toBe(2);
    expect(ran.err).toContain('only the owner moves a session');
    expect(await move('first')).toBeNull();
  }, 40_000);

  test('the command prints the plan in the person’s own shell', async () => {
    const ran = await vitrine(
      computers.first.box,
      ['session', 'move', sid, '--to', 'second', '--folder', there, '--plan'],
      { env: { ...envOf('first'), VITRINE_URL: base('first') } },
    );
    expect(ran.err).toBe('');
    expect(ran.out).toContain(`To Second, in ${there}`);
    expect(ran.out).toContain('1 commit that is on no remote. Nothing is pushed');
    expect(ran.code).toBe(0);
  }, 40_000);

  /** Begun, its line cut after two pieces, and seen to wait. */
  const cutAfterTwo = async () => {
    pieces.length = 0;
    pass = 2;
    const res = await begin('first', { folder: there });
    expect(`${res.status} ${res.ok ? '' : await res.text()}`).toBe('200 ');
    await until(
      'it waits for the other computer',
      async () => {
        const now = await move('first');
        return now?.step === 5 && now.why !== null && pieces.length === 2;
      },
      30_000,
      () => move('first'),
    );
  };

  test('cancelled while it is sent: nothing is left there, and it runs here again', async () => {
    await cutAfterTwo();
    const now = await move('first');
    expect(now?.words).toMatch(/^Moving to Second: sending /);
    expect(now?.canCancel).toBe(true);
    const [row] = (await hosted('first')).filter((s) => s.claudeSessionId === sid);
    expect([row?.state, row?.moving?.computer.name]).toEqual(['sleeping', 'Second']);
    const wake = await asked('first', 'POST', `/api/hosted-sessions/${row?.id}/wake`);
    expect(`${wake.status} ${await wake.text()}`).toContain('409 {"error":"Moving to Second"');
    expect(readdirSync(join(homeOf('second'), 'moves'))).toEqual([String(now?.id)]);

    await page('first', 'POST', `/api/sessions/${sid}/move/cancel`);
    await until('it is taken back', async () => (await move('first'))?.state === 'undone');
    await until('it runs here', async () =>
      (await hosted('first')).some((s) => s.claudeSessionId === sid && s.status === 'idle'),
    );
    expect(readdirSync(join(homeOf('second'), 'moves'))).toEqual([]);
    expect(readdirSync(join(homeOf('first'), 'moves'))).toEqual([]);
    expect([existsSync(there), transcripts('second')]).toEqual([false, []]);
    expect(await board('second')).not.toContain(sid);
    expect(rows('second', 'SELECT state, there, step FROM moves')).toMatchObject([
      { state: 'undone', there: 'refused' },
    ]);
    expect(await statusOf(repos.here)).toBe(status);
    expect(await git(repos.here, 'for-each-ref', 'refs/vitrine')).toBe('');
  }, 60_000);

  test('a start that fails there takes everything back, says why, and it runs here', async () => {
    pass = Number.POSITIVE_INFINITY;
    const { fakeClaude } = computers.second.box;
    writeFileSync(
      fakeClaude,
      '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "99.0.0 (Claude Code)"; exit 0; fi\necho "No conversation found"\nexit 1\n',
    );
    try {
      expect((await begin('first', { folder: there })).status).toBe(200);
      await until(
        'it is taken back',
        async () => (await move('first'))?.state === 'undone',
        40_000,
        () => move('first'),
      );
    } finally {
      writeFakeClaude(fakeClaude);
    }
    const now = await move('first');
    expect(now?.why).toContain('Claude Code ended there with 1');
    await until('it runs here', async () =>
      (await hosted('first')).some((s) => s.claudeSessionId === sid && s.status === 'idle'),
    );
    expect([existsSync(there), transcripts('second')]).toEqual([false, []]);
    expect((await hosted('second')).filter((s) => s.claudeSessionId === sid)).toEqual([]);
    expect(rows('second', 'SELECT * FROM work_records')).toEqual([]);
    expect(readdirSync(join(homeOf('second'), 'moves'))).toEqual([]);
    expect(await git(repos.there, 'worktree', 'list')).not.toContain('shop-footer');
    expect(await git(repos.there, 'branch', '--list', 'feature/*')).toBe('');
    const { notifications } = await page<InboxResponse>('first', 'GET', '/api/inbox');
    expect(notifications.map((n) => n.title)).toContain('Not moved to Second: The footer');
  }, 60_000);

  test('kept here though nobody knows whether it arrived: the copy there is put aside', async () => {
    deafAfterStart = true;
    expect((await begin('first', { folder: there })).status).toBe(200);
    await until(
      'its word does not come',
      async () => (await move('first'))?.canKeepHere === true && deaf,
      30_000,
      () => move('first'),
    );
    await until('it runs there', async () => (await board('second')).includes(sid));
    // The board has it before its start is noted, and only of one that ran is anything kept.
    await until('its start is noted there', async () =>
      rows<{ there: string | null }>(
        'second',
        'SELECT there FROM moves ORDER BY started_at DESC LIMIT 1',
      ).some((r) => r.there === 'arrived'),
    );
    // It may run there: until the person says otherwise it does not wake here.
    const [row] = (await hosted('first')).filter((s) => s.claudeSessionId === sid);
    const wake = await asked('first', 'POST', `/api/hosted-sessions/${row?.id}/wake`);
    expect(wake.status).toBe(409);
    await page('first', 'POST', `/api/sessions/${sid}/move/keep`);
    expect((await move('first'))?.state).toBe('kept');
    await until('it runs here', async () =>
      (await hosted('first')).some((s) => s.claudeSessionId === sid && s.status === 'idle'),
    );
    deafAfterStart = false;
    deaf = false;
    await until('the second has heard of it', async () =>
      rows<{ state: string }>('second', 'SELECT state FROM moves ORDER BY started_at DESC').every(
        (r) => r.state === 'undone',
      ),
    );
    expect(await board('second')).not.toContain(sid);
    expect(transcripts('second')).toEqual([]);
    expect(existsSync(there)).toBe(false);
    expect(rows('first', 'SELECT * FROM moves WHERE owed = 1')).toEqual([]);
    // The parts are gone; what the copy's page held there is kept in one file, and the row names it.
    expect(readdirSync(join(homeOf('first'), 'moves'))).toEqual([]);
    const [folder = '', ...more] = readdirSync(join(homeOf('second'), 'moves'));
    expect([more, readdirSync(join(homeOf('second'), 'moves', folder))]).toEqual([[], ['before']]);
    const [last] = rows<{ kept: string }>(
      'second',
      'SELECT kept FROM moves ORDER BY started_at DESC LIMIT 1',
    );
    const files = JSON.parse(last?.kept ?? '[]') as string[];
    expect(files.length > 0 && files.every((path) => existsSync(path))).toBe(true);
    rmSync(join(homeOf('second'), 'moves', folder), { recursive: true });
  }, 90_000);

  test('cut after the second piece it goes on where it was, and arrives whole', async () => {
    await cutAfterTwo();
    const before = readFileSync(transcripts('first')[0] ?? '');
    pass = Number.POSITIVE_INFINITY;
    await over('first');
    // Each piece went once.
    expect(new Set(pieces).size).toBe(pieces.length);
    expect(pieces.length).toBeGreaterThan(4);

    const [one, ...more] = (await hosted('second')).filter((s) => s.claudeSessionId === sid);
    expect(more).toEqual([]);
    expect(one).toMatchObject({ title: 'The footer', cwd: there, state: 'running' });
    expect(one?.moving).toBeUndefined();
    expect(readFileSync(join(there, 'claude.args'), 'utf8')).toContain(`--resume\n${sid}`);
    const [transcript = '', ...others] = transcripts('second');
    expect(others).toEqual([]);
    expect(transcript).toContain(projectFolderName(there));
    expect(readFileSync(transcript).equals(before)).toBe(true);
    expect(
      existsSync(join(transcript.replace(/\.jsonl$/, ''), 'subagents', 'agent-a1.jsonl')),
    ).toBe(true);
    expect(await statusOf(there)).toBe(status);
    expect(await git(there, 'rev-parse', 'HEAD', '--abbrev-ref', 'HEAD')).toBe(
      await git(repos.here, 'rev-parse', 'HEAD', '--abbrev-ref', 'HEAD'),
    );
    expect(existsSync(join(there, '.env'))).toBe(false);

    const card = await page<SessionResponse>('second', 'GET', `/api/sessions/${sid}`);
    expect(card.items.map((i) => i.title)).toEqual(['Proof']);
    const [item] = rows<{ object_key: string }>('second', 'SELECT object_key FROM items');
    const file = await fetch(`${base('second')}/files/${item?.object_key}`);
    expect(Buffer.from(await file.arrayBuffer()).equals(PICTURE)).toBe(true);
    expect(rows('second', "SELECT data FROM work_records WHERE kind = 'goal'")).toEqual(
      rows('first', "SELECT data FROM work_records WHERE kind = 'goal'"),
    );
    for (const which of ['first', 'second'] as const) {
      expect(readdirSync(join(homeOf(which), 'moves'))).toEqual([]);
    }
  }, 90_000);

  test('here a signpost says where it is; it is on no list and does not start', async () => {
    expect(await board('first')).not.toContain(sid);
    expect((await hosted('first')).filter((s) => s.claudeSessionId === sid)).toEqual([]);
    const said = await page<SessionMoveResponse>('first', 'GET', `/api/sessions/${sid}/move`);
    expect(said.moved).toMatchObject({
      computer: { id: idOf('second'), name: 'Second' },
      url: `http://127.0.0.1:${line.port}/s/${sid}`,
    });
    for (const path of ['', '/conversation', '/usage']) {
      const res = await asked('first', 'GET', `/api/sessions/${sid}${path}`);
      expect(`${path} ${res.status}`).toBe(`${path} 410`);
      expect(((await res.json()) as { moved: unknown }).moved).toEqual(said.moved);
    }
    const [row] = rows<{ id: string }>('first', 'SELECT id FROM hosted_sessions');
    const wake = await asked('first', 'POST', `/api/hosted-sessions/${row?.id}/wake`);
    expect(`${wake.status} ${await wake.text()}`).toMatch(/^409 .*Moved to Second on /);
    // Its transcript stayed, and is counted there alone.
    expect(transcripts('first')).toHaveLength(1);
    expect(rows('first', 'SELECT * FROM transcripts')).toEqual([]);
    const linked = await page<ComputersResponse>('second', 'GET', '/api/computers');
    expect(linked.computers[0]?.sessions.map((s) => s.sessionId)).not.toContain(sid);
  }, 40_000);

  test('resumed here by hand, it is told so, and the Inbox says it', async () => {
    const ran = await vitrine(computers.first.box, ['hook', 'session-start'], {
      env: envOf('first'),
      stdin: JSON.stringify({ session_id: sid, source: 'resume', cwd: repos.here }),
    });
    expect(ran.out).toContain('Moved to Second on ');
    const { notifications } = await page<InboxResponse>('first', 'GET', '/api/inbox');
    expect(notifications.map((n) => n.title)).toContain(
      'Resumed here, though it has moved to Second',
    );
  }, 20_000);

  test('moved back, into the folder it left: one session again, with what it did there', async () => {
    writeFileSync(join(there, '.transcript'), '');
    await prompt('second', 'and 5228');
    writeFileSync(join(there, 'src', 'footer.ts'), 'export const footer = 3;\n');
    const after = await statusOf(there);
    await give('first', 'host');
    const back = await plan('second');
    expect([back.inTheWay, back.folder]).toEqual([[], realpathSync(repos.here)]);
    // Asked to finish what it is at first: a prompt of its own, and then it goes.
    const res = await begin('second', { when: 'wrap-up' });
    expect(`${res.status} ${res.ok ? '' : await res.text()}`).toBe('200 ');
    await over('second');
    const gone = readFileSync(transcripts('second')[0] ?? '');
    expect(gone.toString()).toContain('this session is about to move to another computer');

    expect(transcripts('first')).toHaveLength(1);
    expect(readFileSync(transcripts('first')[0] ?? '').equals(gone)).toBe(true);
    expect(gone.toString()).toContain('4117');
    expect(gone.toString()).toContain('and 5228');
    expect(await statusOf(repos.here)).toBe(after);
    expect(readFileSync(join(repos.here, 'src', 'footer.ts'), 'utf8')).toContain('footer = 3');
    // What had stayed here is still there.
    expect(existsSync(join(repos.here, '.env'))).toBe(true);

    const own = (await hosted('first')).filter((s) => s.claudeSessionId === sid);
    expect(own.map((s) => [s.title, s.state])).toEqual([['The footer', 'running']]);
    expect(await board('first')).toContain(sid);
    const card = await page<SessionResponse>('first', 'GET', `/api/sessions/${sid}`);
    expect(card.items.map((i) => i.title)).toEqual(['Proof']);
    expect(await board('second')).not.toContain(sid);
    const { moved } = await page<SessionMoveResponse>('second', 'GET', `/api/sessions/${sid}/move`);
    expect(moved?.computer.name).toBe('First');
  }, 90_000);
});
