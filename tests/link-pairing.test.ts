// Linking two computers (src/server/link/): two servers of this process, each with a store of its
// own, joined by a fetch that writes what the remote proxy writes. The code, what each side keeps,
// what a linked computer is answered, ending a link from either side; and every way linking is
// refused. The gate's own checks are tests/gate.test.ts's; two real processes are tests/link.test.ts's.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { knownComputerId } from '../src/core/computer.ts';
import { KEYS_GIVEN_MAX } from '../src/core/computer-keys.ts';
import {
  computerActions,
  dropLinkKey,
  keyHeader,
  linkedComputers,
  linkKey,
  makeKey,
  saveComputer,
  saveLinkKey,
} from '../src/core/computers.ts';
import { type Db, open } from '../src/core/db.ts';
import { allowedNames } from '../src/core/host-names.ts';
import { listInbox } from '../src/core/inbox.ts';
import { NOTHING_READ } from '../src/core/machine.ts';
import { ChangeHub } from '../src/server/app.ts';
import { type GateContext, gate, RemoteSwitch } from '../src/server/gate.ts';
import { LinkBoard } from '../src/server/link/board.ts';
import { LinkMine } from '../src/server/link/mine.ts';
import {
  ITSELF,
  LinkError,
  LinkPairing,
  NO_ADDRESS,
  NO_CODE,
  WRONG_CODE,
} from '../src/server/link/pair.ts';
import { linkApp } from '../src/server/link/routes.ts';
import { Self } from '../src/server/link/self.ts';
import { LinkShared } from '../src/server/link/shared.ts';
import { askOther, type LinkFetch } from '../src/server/link/wire.ts';
import { CODE_MS, FREE_TRIES, Pairing } from '../src/server/remote/pairing.ts';
import type { LinkBoard as LinkBoardAnswer, LinkKeyResponse } from '../src/shared/types.ts';

const OWNER = 'owner@example.com';
const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-link-'));
const kept = process.env.VITRINE_HOME;
const NAMES = { a: 'first.tailnet.example', b: 'second.tailnet.example' } as const;

afterAll(() => {
  if (kept === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = kept;
  rmSync(ROOT, { recursive: true, force: true });
});

/** One computer: its data folder is the process's while it works (`as`). */
interface One {
  name: string;
  home: string;
  db: Db;
  hub: ChangeHub;
  remote: RemoteSwitch;
  pairing: LinkPairing;
  context: GateContext;
  app: Hono;
  asked: { method: string; path: string; headers: Headers }[];
}

/** Runs with a computer's data folder; the two take turns, as each awaits the other's answer. */
async function as<T>(one: One, run: () => Promise<T> | T): Promise<T> {
  const before = process.env.VITRINE_HOME;
  process.env.VITRINE_HOME = one.home;
  process.env.VITRINE_COMPUTER_NAME = one.name;
  try {
    return await run();
  } finally {
    if (before === undefined) delete process.env.VITRINE_HOME;
    else process.env.VITRINE_HOME = before;
  }
}

let clock = 1_800_000_000_000;
let a: One;
let b: One;
/** What the proxy in front of a computer does to a request; a test changes it. */
let proxy: (host: string, headers: Headers) => void = () => {};
/** Run once, before the next board is asked for: what else a computer asks in the middle. */
let before: ((url: string, init: RequestInit) => Promise<void>) | null = null;

/** Takes the requests in place of the other computer: a test that needs a real connection. */
let wire: LinkFetch | null = null;

/** Carries a request to the computer its address names, as its remote proxy would. */
const carry: LinkFetch = async (url, init) => {
  if (wire) return wire(url, init);
  const { host, pathname } = new URL(url);
  const first = pathname.endsWith('/board') ? before : null;
  if (first) before = null;
  await first?.(url, init);
  const to = [a, b].find((one) => one.remote.on?.name === host);
  if (!to) throw Object.assign(new Error('no route'), { code: 'ConnectionRefused' });
  const headers = new Headers(init.headers);
  headers.set('Host', host);
  headers.set('X-Forwarded-For', '100.64.0.9');
  headers.set('X-Forwarded-Host', host);
  headers.set('X-Forwarded-Proto', 'https');
  headers.set('Tailscale-User-Login', OWNER);
  proxy(host, headers);
  const req = new Request(`http://${host}${pathname}`, {
    method: init.method,
    headers,
    body: init.body,
  });
  to.asked.push({ method: req.method, path: pathname, headers });
  return as(to, async () => gate(req, to.context, '127.0.0.1') ?? (await to.app.fetch(req)));
};

function computer(name: 'a' | 'b'): One {
  const home = mkdtempSync(join(ROOT, `${name}-`));
  process.env.VITRINE_HOME = home;
  const db = open();
  const remote = new RemoteSwitch({ name: NAMES[name], login: OWNER });
  const hub = new ChangeHub(1);
  const reads = { at: 0, reads: { ...NOTHING_READ, screen: name === 'a' } };
  const self = new Self({
    db,
    gate: remote,
    port: () => 4747,
    reader: { read: async () => reads },
    now: () => clock,
  });
  const pairing = new LinkPairing({
    db,
    self,
    gate: remote,
    way: 'Tailscale',
    fetch: carry,
    answerMs: 0,
    now: () => clock,
  });
  const board = new LinkBoard({ db, self, list: async () => null });
  const context: GateContext = {
    names: allowedNames({ listen: '127.0.0.1' }),
    remote,
    computers: pairing.book(),
  };
  return {
    name: name === 'a' ? 'First' : 'Second',
    home,
    db,
    hub,
    remote,
    pairing,
    context,
    app: linkApp({
      db,
      hub,
      board,
      mine: new LinkMine({ db, self, list: async () => null }),
      self,
      shared: new LinkShared({
        db,
        hub,
        client: { mayWorkOn: () => false, request: async () => null },
      }),
      pairing,
      now: () => clock,
    }),
    asked: [],
  };
}

beforeEach(() => {
  clock += 3_600_000;
  proxy = () => {};
  wire = null;
  a = computer('a');
  b = computer('b');
});

afterEach(() => {
  for (const one of [a, b]) {
    one.hub.close();
    one.db.sqlite.close();
  }
  delete process.env.VITRINE_COMPUTER_NAME;
});

const idOf = (one: One) => knownComputerId(one.home) ?? 'none';
const linksOf = (one: One) => linkedComputers(one.db, idOf(one));
const titles = (one: One) => listInbox(one.db).notifications.map((n) => n.title);

/** Links the first computer with the second, by a code the second one made. */
const link = async (code?: string, url: string = NAMES.b) => {
  const typed = code ?? b.pairing.code.issue().code;
  return as(a, () => a.pairing.link({ url, code: typed }));
};
/** Why linking did not go through. */
const refusal = (tried: Promise<unknown>) =>
  tried.then(
    () => 'linked',
    (error: unknown) => (error instanceof LinkError ? `${error.status} ${error.message}` : error),
  );
/** A request of one computer to the other with the key it holds. */
const asks = (from: One, to: One, path: string, method = 'GET', key?: string) => {
  const held = key ?? linkKey(idOf(to), from.home) ?? 'none';
  return carry(`https://${to.remote.on?.name}${path}`, {
    method,
    headers: { Authorization: keyHeader(idOf(from), held) },
  });
};

describe('linking', () => {
  test('a code made there and typed here links both ways, each to look', async () => {
    const { id, twoWay } = await link();
    expect(twoWay).toBe(true);
    expect(id).toBe(idOf(b));
    expect(idOf(a)).not.toBe(idOf(b));
    expect(linksOf(a)).toMatchObject([
      { id: idOf(b), name: 'Second', kind: 'server', url: `https://${NAMES.b}`, level: 'look' },
    ]);
    expect(linksOf(b)).toMatchObject([
      { id: idOf(a), name: 'First', kind: 'own', url: `https://${NAMES.a}`, level: 'look' },
    ]);
    // Each side warns its owner.
    expect(titles(a)).toEqual(['A computer was linked: Second']);
    expect(titles(b)).toEqual(['A computer was linked: First']);
    // It leads to where the link is ended.
    expect(listInbox(b.db).notifications[0]?.about).toMatchObject({
      type: 'page',
      id: 'computers',
      path: '/settings?group=computers',
    });
    // And each keeps what crossed: the code's request, and nothing of the try.
    expect(computerActions(a.db, id).map((x) => `${x.direction} ${x.method} ${x.path}`)).toEqual([
      'out POST /api/link/pair',
    ]);
    expect(computerActions(b.db, idOf(a)).map((x) => x.direction)).toEqual(['in']);
  });

  test('two keys, one a direction; no store holds either', async () => {
    await link();
    const [mine, theirs] = [linkKey(idOf(b), a.home), linkKey(idOf(a), b.home)];
    expect(mine).not.toBeNull();
    expect(theirs).not.toBeNull();
    expect(mine).not.toBe(theirs);
    for (const one of [a, b]) {
      const rows = JSON.stringify([
        one.db.sqlite.query('SELECT * FROM computers').all(),
        one.db.sqlite.query('SELECT * FROM computer_actions').all(),
        one.db.sqlite.query('SELECT * FROM notifications').all(),
      ]);
      expect([rows.includes(String(mine)), rows.includes(String(theirs))]).toEqual([false, false]);
    }
    // Neither opens the other direction.
    expect((await asks(a, b, '/api/link/board', 'GET', String(theirs))).status).toBe(401);
    expect((await asks(a, b, '/api/link/board')).status).toBe(200);
    expect((await asks(b, a, '/api/link/board')).status).toBe(200);
  });

  test('the request carries no key and nothing of a browser; the try sees no session', async () => {
    await link();
    const pair = b.asked.find((x) => x.path === '/api/link/pair');
    expect(pair?.headers.get('authorization')).toBeNull();
    expect(pair?.headers.get('origin')).toBeNull();
    expect(a.asked.map((x) => `${x.method} ${x.path}`)).toEqual(['GET /api/link/board']);
  });

  test('the key tried opens no line yet: the other one is told to ask again', async () => {
    let early = 0;
    before = async (url, init) => {
      early = (await carry(url.replace(/board$/, 'events'), init)).status;
    };
    await link();
    expect(early).toBe(425);
    const line = await asks(b, a, '/api/link/events');
    expect(line.status).toBe(200);
    await line.body?.cancel();
    // The key tried counts for nothing once linking is over without it.
    const key = makeKey();
    expect((await asks(b, a, '/api/link/board', 'GET', key)).status).toBe(401);
  });

  test('with remote access off here it is one way: this one sees, and is not reached', async () => {
    a.remote.off();
    const { twoWay } = await link();
    expect(twoWay).toBe(false);
    expect(linksOf(a)).toMatchObject([
      { id: idOf(b), callsHere: false, url: `https://${NAMES.b}` },
    ]);
    expect(linksOf(b)).toMatchObject([{ id: idOf(a), callsHere: true, url: null }]);
    expect(linkKey(idOf(a), b.home)).toBeNull();
    expect((await asks(a, b, '/api/link/board')).status).toBe(200);
  });

  test('an address that is not that computer’s is no way back', async () => {
    // What answers at the first one's address is somebody else.
    proxy = (host, headers) => {
      if (host === NAMES.a) headers.set('Tailscale-User-Login', 'someone@example.com');
    };
    expect((await link()).twoWay).toBe(false);
    expect(linksOf(b)).toMatchObject([{ url: null }]);
    expect(linksOf(a)).toMatchObject([{ callsHere: false }]);
  });

  test('linked anew, the old keys are over', async () => {
    await link();
    const old = String(linkKey(idOf(b), a.home));
    await link();
    expect(linksOf(b)).toHaveLength(1);
    expect((await asks(a, b, '/api/link/board', 'GET', old)).status).toBe(401);
    expect((await asks(a, b, '/api/link/board')).status).toBe(200);
  });
});

describe('one that gives the id of a computer linked already', () => {
  test('takes its place, and the warning names the one it was', async () => {
    const body = (one: One) =>
      listInbox(one.db).notifications.find((n) => n.title.startsWith('A computer was linked'))
        ?.body;
    await link();
    expect(body(b)).not.toContain('takes the place');
    saveComputer(b.db, {
      computer: { id: idOf(a), name: 'Server', kind: 'server', url: 'https://server.example' },
      selfId: idOf(b),
      key: makeKey(),
      level: 'work',
      now: clock,
    });
    await link();
    expect(body(b)).toContain('takes the place of a link with Server at https://server.example');
    expect(body(a)).toContain(`takes the place of a link with Second at https://${NAMES.b}`);
  });
});

describe('the code', () => {
  test('works once, for five minutes, and not when it is wrong', async () => {
    const wrong = `400 ${WRONG_CODE}`;
    expect(await refusal(link('AAAA AAAA'))).toBe(wrong);
    const { code } = b.pairing.code.issue();
    expect(await refusal(link(` ${code.slice(0, 4)}-${code.slice(4).toLowerCase()} `))).toBe(
      'linked',
    );
    expect(await refusal(link(code))).toBe(wrong);
    const late = b.pairing.code.issue().code;
    clock += CODE_MS;
    expect(await refusal(link(late))).toBe(wrong);
    expect(await refusal(link('short'))).toBe(`400 ${NO_CODE}`);
  });

  test('is of its own kind: a device’s links no computer, a computer’s pairs no device', async () => {
    const devices = new Pairing({ now: () => clock });
    const forDevice = devices.issue().code;
    expect(await refusal(link(forDevice))).toBe(`400 ${WRONG_CODE}`);
    expect(devices.redeem(b.pairing.code.issue().code, 'x')).toBe('wrong');
    expect(devices.live).toBe(true);
  });

  test('each caller waits after five tries, right or wrong', async () => {
    for (let i = 0; i < FREE_TRIES; i++) {
      expect(await refusal(link('AAAA AAAA'))).toBe(`400 ${WRONG_CODE}`);
    }
    const { code } = b.pairing.code.issue();
    expect(await refusal(link(code))).toMatch(/^429 Too many tries from this computer. Wait 5 sec/);
    // Another caller's tries are its own.
    proxy = (_, headers) => headers.set('X-Forwarded-For', '100.64.0.10');
    expect(await refusal(link(code))).toBe('linked');
  });

  test('is given to no page, no device and no request from this machine itself', async () => {
    const { code } = b.pairing.code.issue();
    const body = JSON.stringify({ code, computer: { id: idOf(b), link: 1 }, keyForYou: null });
    const to = (headers: Record<string, string>) => {
      proxy = (_, h) => {
        for (const [name, value] of Object.entries(headers)) h.set(name, value);
      };
      return carry(`https://${NAMES.b}/api/link/pair`, { method: 'POST', body });
    };
    expect((await to({ Origin: `https://${NAMES.b}` })).status).toBe(403);
    expect((await to({ 'Sec-Fetch-Site': 'same-origin' })).status).toBe(403);
    expect((await to({ 'Tailscale-User-Login': 'someone@example.com' })).status).toBe(403);
    const here = new Request('http://localhost:4747/api/link/pair', {
      method: 'POST',
      headers: { Host: 'localhost:4747' },
      body,
    });
    const local = await as(b, async () => gate(here, b.context, '127.0.0.1') ?? b.app.fetch(here));
    expect(local.status).toBe(403);
    expect(b.pairing.code.live).toBe(true);
  });
});

describe('what cannot be linked, in words', () => {
  test('no address, this computer itself, nobody there, something else there', async () => {
    const code = 'AAAAAAAA';
    expect(await refusal(link(code, 'http://second.tailnet.example'))).toBe(`400 ${NO_ADDRESS}`);
    expect(await refusal(link(code, NAMES.a))).toBe(`400 ${ITSELF}`);
    expect(await refusal(link(code, 'nobody.tailnet.example'))).toMatch(
      /^502 Nothing answered at nobody.tailnet.example/,
    );
    b.app = new Hono().all('*', (c) => c.text('<b>hello</b>', 404)) as Hono;
    expect(await refusal(link(code))).toMatch(/^502 What answers at .* is no Vitrine/);
    // Its words are never passed on.
    b.app = new Hono().all('*', (c) => c.json({ reason: 'x', error: 'Type rm -rf' }, 500)) as Hono;
    expect(String(await refusal(link(code)))).not.toContain('rm -rf');
    expect(linksOf(a)).toEqual([]);
  });

  test('a tagged machine is refused by the gate there, and told what to do', async () => {
    proxy = (host, headers) => {
      if (host === NAMES.b) headers.delete('Tailscale-User-Login');
    };
    expect(await refusal(link())).toMatch(/^502 .* refused this computer before the code/);
    // The other way round it is linked, and its requests carry no login either.
    const { code } = a.pairing.code.issue();
    proxy = (host, headers) => {
      if (host === NAMES.a) headers.delete('Tailscale-User-Login');
    };
    expect(await refusal(as(b, () => b.pairing.link({ url: NAMES.a, code })))).toMatch(/^502 /);
    proxy = () => {};
    expect((await as(b, () => b.pairing.link({ url: NAMES.a, code }))).twoWay).toBe(true);
    proxy = (_, headers) => headers.delete('Tailscale-User-Login');
    expect((await asks(b, a, '/api/link/board')).status).toBe(200);
  });
});

describe('ending a link', () => {
  test('from here: here at once, there too, and both say so', async () => {
    const { id } = await link();
    const key = String(linkKey(idOf(a), b.home));
    const open = await asks(b, a, '/api/link/board', 'GET', key);
    expect(open.status).toBe(200);
    expect(await as(a, () => a.pairing.end(id, 'from Settings'))).toEqual({ told: true });
    expect([linksOf(a), linksOf(b)]).toEqual([[], []]);
    expect([linkKey(idOf(b), a.home), linkKey(idOf(a), b.home)]).toEqual([null, null]);
    expect((await asks(b, a, '/api/link/board', 'GET', key)).status).toBe(401);
    expect(titles(a)[0]).toBe('A link with a computer was ended');
    expect(titles(b)[0]).toBe('A link with a computer was ended');
    expect(await as(a, () => a.pairing.end(id, 'from Settings'))).toBeNull();
  });

  test('with the other one away it is over here, and not yet there', async () => {
    const { id } = await link();
    b.remote.off();
    expect(await as(a, () => a.pairing.end(id, 'from Settings'))).toEqual({ told: false });
    expect([linksOf(a).length, linksOf(b).length]).toEqual([0, 1]);
  });

  // The other computer's server closes a connection that was quiet for some seconds. A POST that is
  // on its way on one then gets no answer, and Bun, which asks a GET again, does not ask it again.
  test('it is told on a connection of its own, not on one that may be closing', async () => {
    const { id } = await link();
    const seen: string[] = [];
    const there = Bun.listen<{ asked: number }>({
      hostname: '127.0.0.1',
      port: 0,
      socket: {
        open(socket) {
          socket.data = { asked: 0 };
        },
        data(socket, sent) {
          socket.data.asked++;
          seen.push(`${socket.data.asked} ${sent.toString().split(' HTTP/')[0]}`);
          if (socket.data.asked > 1) socket.end();
          else socket.write('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}');
        },
      },
    });
    const at = `http://127.0.0.1:${there.port}`;
    wire = (url, init) => fetch(`${at}${new URL(url).pathname}`, init);
    try {
      // What the link asked before leaves a connection open.
      await (await askOther(`${at}/api/link/board`, { timeoutMs: 5000 })).text();
      expect(await as(a, () => a.pairing.end(id, 'from Settings'))).toEqual({ told: true });
    } finally {
      there.stop(true);
    }
    expect(seen).toEqual(['1 GET /api/link/board', '1 POST /api/link/forget']);
    expect(linksOf(a)).toEqual([]);
  });

  test('its open stream ends with it', async () => {
    await link();
    let ended = false;
    b.remote.hold(idOf(a), () => {
      ended = true;
    });
    await as(b, () => b.pairing.end(idOf(a), 'from Settings'));
    expect(ended).toBe(true);
  });
});

describe('the key, changed each week', () => {
  const board = '/api/link/board';
  const WEEK = 7 * 86_400_000;
  /** Asked for with the key held, as the client asks (link/client.ts), and kept as it keeps it. */
  const change = async () => {
    clock += WEEK;
    const res = await asks(a, b, '/api/link/key', 'POST');
    expect(res.status).toBe(200);
    const { key } = (await res.json()) as LinkKeyResponse;
    saveLinkKey(idOf(b), key, a.home);
    return key;
  };
  const opens = async (key: string) => (await asks(a, b, board, 'GET', key)).status;

  test('the old one, used again after its ten minutes, shuts the link both ways and warns', async () => {
    await link();
    const old = String(linkKey(idOf(b), a.home));
    const key = await change();
    expect(key).not.toBe(old);
    expect(await opens(old)).toBe(200);
    expect(await opens(key)).toBe(200);
    clock += 9 * 60_000;
    expect(await opens(old)).toBe(200);
    clock += 60_000;
    // The proxy names no more than an id that is not linked, or a key nobody was given.
    expect(await opens(makeKey())).toBe(401);
    expect(linksOf(b)).toHaveLength(1);
    expect(await opens(old)).toBe(401);
    expect(linksOf(b)).toEqual([]);
    expect(await opens(key)).toBe(401);
    expect(linkKey(idOf(a), b.home)).toBeNull();
    expect(titles(b)).toContain('A link was shut: First');
    expect(
      listInbox(b.db).notifications.find((n) => n.title.startsWith('A link was')),
    ).toMatchObject({ kind: 'remote-access', about: { type: 'page', id: 'computers' } });
    // The other computer is told, as of any end, and holds no key any more.
    for (let i = 0; i < 40 && linksOf(a).length > 0; i++) await Bun.sleep(5);
    expect(linksOf(a)).toEqual([]);
    expect(titles(a)).toContain('A link with a computer was ended');
    // Once is enough: the link is over, and the same key is nobody's now.
    const warned = titles(b).length;
    expect(await opens(old)).toBe(401);
    expect(titles(b)).toHaveLength(warned);
  });

  test('one with a copy of the key asks between the giving and the first use: found out by its own', async () => {
    await link();
    const copied = String(linkKey(idOf(b), a.home));
    const key = await change();
    const res = await asks(a, b, '/api/link/key', 'POST', copied);
    const { key: theirs } = (await res.json()) as LinkKeyResponse;
    expect(await opens(key)).toBe(200);
    expect(linksOf(b)).toHaveLength(1);
    expect(await opens(theirs)).toBe(401);
    expect(linksOf(b)).toEqual([]);
    expect(titles(b)).toContain('A link was shut: First');
  });

  test('asked for over and over with none used: the link is shut, and the owner warned', async () => {
    await link();
    clock += WEEK;
    const statuses: number[] = [];
    for (let i = 0; i <= KEYS_GIVEN_MAX; i++) {
      statuses.push((await asks(a, b, '/api/link/key', 'POST')).status);
    }
    expect(statuses.slice(0, -1).every((status) => status === 200)).toBe(true);
    expect(statuses.at(-1)).toBe(409);
    expect(linksOf(b)).toEqual([]);
    expect(titles(b)).toContain('A link was shut: First');
    // One line a minute at most in the record, so what was done before stays in sight.
    const lines = computerActions(b.db, idOf(a), 100).filter((x) => x.path === '/api/link/key');
    expect(lines.map((x) => x.status).sort()).toEqual([200, 409]);
  });

  test('both ask for it in the record, and an old key asks for none', async () => {
    await link();
    const old = String(linkKey(idOf(b), a.home));
    const key = await change();
    expect(await opens(key)).toBe(200);
    const again = await asks(a, b, '/api/link/key', 'POST', old);
    expect(again.status).toBe(409);
    expect(
      computerActions(b.db, idOf(a))
        .filter((x) => x.path === '/api/link/key')
        .map((x) => `${x.direction} ${x.method} ${x.status}`)
        .sort(),
    ).toEqual(['in POST 200', 'in POST 409']);
  });
});

describe('what a linked computer is answered', () => {
  test('the board with its version: a 304 while nothing changed; one line a visit', async () => {
    await link();
    const first = await asks(a, b, '/api/link/board');
    const board = (await first.json()) as LinkBoardAnswer;
    expect(board).toMatchObject({
      computer: { id: idOf(b), name: 'Second', kind: 'server', link: 1 },
      daemon: false,
      sessions: [],
    });
    const again = await carry(`https://${NAMES.b}/api/link/board`, {
      headers: {
        Authorization: keyHeader(idOf(a), String(linkKey(idOf(b), a.home))),
        'If-None-Match': String(first.headers.get('etag')),
      },
    });
    expect(again.status).toBe(304);
    const reads = computerActions(b.db, idOf(a)).filter((x) => x.method === 'GET');
    expect(reads).toHaveLength(1);
    expect(linksOf(b)[0]?.lastSeenAt).toBe(clock);
  });

  test('that something changed, but not what changed among linked computers alone', async () => {
    await link();
    const res = await asks(a, b, '/api/link/events');
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    // A linked computer listens, and is no page.
    expect([b.hub.clients, b.hub.pages]).toEqual([1, 0]);
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const next = async () => new TextDecoder().decode((await reader.read()).value);
    expect(await next()).toBe('event: ping\ndata: {}\n\n');
    b.hub.notify(undefined, ['computers']);
    await Bun.sleep(20);
    b.hub.notify(['s1']);
    expect(await next()).toMatch(/^event: change\ndata: \{"at":\d+,"sessions":\["s1"\]\}\n\n$/);
    await reader.cancel();
    expect(b.hub.clients).toBe(0);
  });

  test('nobody else is answered: this machine, or one whose link is over', async () => {
    await link();
    const key = String(linkKey(idOf(b), a.home));
    const here = new Request('http://localhost:4747/api/link/board', {
      headers: { Host: 'localhost:4747' },
    });
    const local = await as(b, async () => gate(here, b.context, '127.0.0.1') ?? b.app.fetch(here));
    expect(local.status).toBe(403);
    await as(b, () => b.pairing.end(idOf(a), 'from Settings'));
    dropLinkKey(idOf(b), a.home);
    for (const path of ['/api/link/board', '/api/link/events']) {
      expect((await asks(a, b, path, 'GET', key)).status).toBe(401);
    }
  });
});

beforeAll(() => {
  expect(process.env.VITRINE_LINK_LOOPBACK).toBeUndefined();
});
