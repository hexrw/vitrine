// One notification with two computers that both could show it (src/server/link/held-back.ts and
// notices.ts): the one it waits on holds its session daemon's back while the person is told on the
// other, over a made-up clock. Never none; two only where one of them moved in between. Then the
// word itself, over the link's own stream.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computerId } from '../src/core/computer.ts';
import { makeKey, saveComputer, saveLinkKey } from '../src/core/computers.ts';
import { type Db, open } from '../src/core/db.ts';
import { getSettings, setSettings } from '../src/core/settings.ts';
import { ChangeHub } from '../src/server/app.ts';
import { DesktopLease, LEASE_MS } from '../src/server/desktop-lease.ts';
import { type GateContext, gate } from '../src/server/gate.ts';
import type { LinkBoard } from '../src/server/link/board.ts';
import { LinkClient } from '../src/server/link/client.ts';
import { readMine } from '../src/server/link/heard-mine.ts';
import { HeldBack } from '../src/server/link/held-back.ts';
import type { LinkMine } from '../src/server/link/mine.ts';
import { LinkNotices } from '../src/server/link/notices.ts';
import type { LinkPairing } from '../src/server/link/pair.ts';
import { linkApp } from '../src/server/link/routes.ts';
import type { LinkShared } from '../src/server/link/shared.ts';
import { HEARD_LATE_MS, stillCounts, WORD_MS, wordUntil } from '../src/server/link/told.ts';
import type { ComputerLevel, PresenceWord } from '../src/shared/types.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-link-held-'));
const kept = process.env.VITRINE_HOME;
/** Where something waits, and the other computer. */
const HOME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const stores: Db[] = [];
/** The process's own data folder, whose id both stores are kept for. */
const BASE = join(ROOT, 'base');

/** A computer's store, with the other one linked at a level. */
const store = (other: string, level: ComputerLevel): Db => {
  process.env.VITRINE_HOME = mkdtempSync(join(ROOT, 'home-'));
  const db = open();
  stores.push(db);
  process.env.VITRINE_HOME = BASE;
  const computer = {
    id: other,
    name: 'Second',
    kind: 'own',
    url: 'https://x.example.net',
  } as const;
  saveComputer(db, { computer, selfId: computerId(), key: null, level });
  return db;
};
afterAll(() => {
  for (const db of stores) db.sqlite.close();
  if (kept === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = kept;
  rmSync(ROOT, { recursive: true, force: true });
});

/** What waits there: as many dialogs. */
const waits = (dialogs: number) => {
  const mine = readMine({
    computer: { id: HOME, name: 'First' },
    counts: { asking: dialogs },
    todo: {
      items: [],
      dialogs: Array.from({ length: dialogs }, (_, n) => ({
        session: { id: `c${n}`, name: `Bake ${n}`, status: 'waiting' },
        kind: 'permission',
        waitingFor: 'permission prompt',
      })),
    },
  });
  if (!mine) throw new Error('not read');
  return mine;
};

test('a word holds a while, longer when said again, and no more once taken back', () => {
  const T = 1_000_000;
  const at = [
    wordUntil(0, true, T),
    wordUntil(T + WORD_MS, true, T + 30_000),
    wordUntil(T + WORD_MS, false, T + 10_000),
    // Taken back long after it lapsed: it held until then and not until now.
    wordUntil(T + WORD_MS, false, T + 100_000),
    wordUntil(0, false, T),
  ];
  expect(at).toEqual([T + WORD_MS, T + 30_000 + WORD_MS, T + 10_000, T + WORD_MS, 0]);
  const until = T + WORD_MS;
  expect(
    [until - 1, until, until + HEARD_LATE_MS - 1, until + HEARD_LATE_MS].map((now) =>
      stillCounts(until, now),
    ),
  ).toEqual([true, true, true, false]);
  // Two of the quiet line's signs of life, 30 seconds apart, fit in one word; what waits is looked
  // at every ten seconds, and asked for and its notice settled within a few more.
  expect(WORD_MS).toBeGreaterThan(60_000);
  expect(HEARD_LATE_MS).toBeGreaterThan(20_000);
});

describe('two computers', () => {
  let home: Db;
  let other: Db;
  let now = 1_000_000_000;
  /** How near the person is to each. */
  let atHome: PresenceWord = 'away';
  let atOther: PresenceWord = 'here';
  let level: ComputerLevel = 'work';
  /** The other computer hears of what waits at home. */
  let line = true;
  /** Home answers how near the person is. */
  let answers = true;
  let shows = true;
  let sent = 0;
  let lease: DesktopLease;
  let held: HeldBack;
  let notices: LinkNotices;

  /** Every server's lease so far: one that was cut off took its timer with it, here it is stopped. */
  const leases: DesktopLease[] = [];
  const stopAll = () => {
    for (const one of leases.splice(0)) one.stop();
  };

  const begin = () => {
    lease = new DesktopLease(home, () => now);
    leases.push(lease);
    lease.settle();
    const self = { presence: async () => ({ word: atHome, kind: 'own' as const }) };
    held = new HeldBack({ db: home, self, lease, now: () => now });
    notices = new LinkNotices({
      db: other,
      self: { presence: async () => ({ word: atOther, kind: 'own' }) },
      client: {
        mayWorkOn: () => line && level !== 'look',
        mine: () => ({ said: waits(0) }) as unknown as ReturnType<LinkClient['mine']>,
        request: async () => {
          if (!answers) return null;
          return Response.json({ word: atHome, ...(held.heldFor(OTHER) ? { quiet: true } : {}) });
        },
      },
      tell: () => ++sent,
      shows: () => shows,
      now: () => now,
    });
  };
  beforeAll(() => {
    home = store(OTHER, 'work');
    other = store(HOME, 'work');
  });
  beforeEach(() => {
    stopAll();
    now += 86_400_000;
    [atHome, atOther, level, line, answers, shows] = ['away', 'here', 'work', true, true, true];
    setSettings(home, { systemNotifications: true });
    setSettings(other, { systemNotifications: true });
    begin();
  });
  afterAll(stopAll);

  /** As the daemon asks the store at each notice. */
  const daemonSpeaks = () => getSettings(home).sessionNotifications !== false;
  /** The other computer's sign of life. */
  const beat = async () => held.said(OTHER, await notices.tells(HOME));
  const pass = (ms: number) => {
    now += ms;
    lease.settle();
  };
  /** Something begins to wait at home, and is heard of on the other one so much later. */
  const asks = async (lateMs = 1000, between = () => {}) => {
    sent = 0;
    const own = daemonSpeaks();
    pass(lateMs);
    between();
    if (line) await notices.heard(HOME, waits(0), waits(1));
    return [own ? 'home' : '', sent > 0 ? 'other' : ''].filter(Boolean).join(' and ') || 'nobody';
  };

  test('told on the one the person is at, and on that one alone', async () => {
    expect(await asks()).toBe('home and other');
    await beat();
    expect(await asks()).toBe('other');
    atOther = 'near';
    await beat();
    atHome = 'here';
    pass(HEARD_LATE_MS);
    expect(await asks()).toBe('home');
  });

  test('home speaks again once the word lapses, a line ends, or its server stops or starts', async () => {
    await beat();
    pass(WORD_MS - 1);
    expect(daemonSpeaks()).toBe(false);
    pass(1);
    expect(daemonSpeaks()).toBe(true);
    await beat();
    await held.said(OTHER, false);
    expect(daemonSpeaks()).toBe(true);
    await beat();
    lease.stop();
    expect(daemonSpeaks()).toBe(true);
    // A word that comes in while it stops changes nothing more.
    await beat();
    expect(daemonSpeaks()).toBe(true);
    // Cut off while it held back: the next server puts it right.
    begin();
    await beat();
    expect(daemonSpeaks()).toBe(false);
    begin();
    expect(daemonSpeaks()).toBe(true);
  });

  test('beside the desktop app: silent while either holds, and heard when neither does', async () => {
    const both = async (app: boolean, there: boolean) => {
      lease.take(app);
      await held.said(OTHER, there);
      return daemonSpeaks();
    };
    expect([
      await both(false, false),
      await both(true, false),
      await both(true, true),
      await both(false, true),
      await both(false, false),
    ]).toEqual([true, false, false, false, true]);
    // The word lapses first, then the lease; and the other way round.
    await both(true, true);
    pass(WORD_MS);
    expect(daemonSpeaks()).toBe(false);
    pass(LEASE_MS - WORD_MS);
    expect(daemonSpeaks()).toBe(true);
    lease.take(true);
    pass(LEASE_MS - 1);
    await held.said(OTHER, true);
    pass(1);
    expect(daemonSpeaks()).toBe(false);
    pass(WORD_MS);
    expect(daemonSpeaks()).toBe(true);
  });

  test('the owner’s switch off stays off, whoever holds and lets go', async () => {
    setSettings(home, { systemNotifications: false });
    await beat();
    expect(daemonSpeaks()).toBe(false);
    await held.said(OTHER, false);
    lease.stop();
    expect(daemonSpeaks()).toBe(false);
  });

  test('said by the other one only while it would tell them', async () => {
    const says = () => notices.tells(HOME);
    expect(await says()).toBe(true);
    for (const word of ['near', 'away', 'unknown', 'nobody'] as const) {
      atOther = word;
      expect(await says()).toBe(false);
    }
    atOther = 'here';
    line = false;
    expect(await says()).toBe(false);
    line = true;
    // The numbers alone: one thing that went as another came is no news there.
    level = 'look';
    expect(await says()).toBe(false);
    level = 'work';
    shows = false;
    expect(await says()).toBe(false);
    shows = true;
    setSettings(other, { systemNotifications: false });
    expect(await says()).toBe(false);
  });

  test('one that may only look here silences nothing here, whatever it says', async () => {
    const db = store(OTHER, 'look');
    let until = 0;
    const back = new HeldBack({
      db,
      self: { presence: async () => ({ word: 'away', kind: 'own' }) },
      lease: {
        elsewhere: (at) => {
          until = at;
        },
      },
      now: () => now,
    });
    await back.said(OTHER, true);
    await back.said('unknown', true);
    expect([until, back.heldFor(OTHER)]).toEqual([0, false]);
  });

  test('a word taken back while how near the person is was read stays so', async () => {
    const reads: ((word: PresenceWord) => void)[] = [];
    const back = new HeldBack({
      db: home,
      self: {
        presence: () =>
          new Promise((done) => reads.push((word) => done({ word, kind: 'own' as const }))),
      },
      lease,
      now: () => now,
    });
    const first = back.said(OTHER, true);
    await back.said(OTHER, false);
    reads[0]?.('away');
    await first;
    expect(daemonSpeaks()).toBe(true);
  });

  test('told at least once wherever the person goes, and once while they stay', async () => {
    const near: PresenceWord[] = ['here', 'near'];
    const far: PresenceWord[] = ['here', 'away'];
    const wrong: string[] = [];
    // As the word was given, as something began to wait, and as the other computer heard of it.
    for (const home0 of near) {
      for (const other0 of far) {
        for (const home1 of near) {
          for (const other1 of far) {
            for (const age of [2_000, WORD_MS - 1000, WORD_MS + 1000]) {
              for (const late of [1_000, 17_000]) {
                now += 86_400_000;
                [atHome, atOther] = [home0, other0];
                await beat();
                pass(age);
                const told = await asks(late, () => {
                  [atHome, atOther] = [home1, other1];
                });
                const stayed = home0 === home1 && other0 === other1;
                const both = told === 'home and other';
                // Left to itself, home always speaks: only a word that holds makes it one.
                if (told === 'nobody' || (both && stayed && other0 === 'here' && age < WORD_MS)) {
                  wrong.push(`${home0}/${other0} to ${home1}/${other1}, ${age}, ${late}: ${told}`);
                }
              }
            }
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  }, 30_000);

  test('told there too when home does not say how near the person is', async () => {
    await beat();
    answers = false;
    expect(await asks()).toBe('other');
    pass(WORD_MS + HEARD_LATE_MS);
    expect(await asks()).toBe('home');
  });
});

describe('the word on the stream', () => {
  test('comes with each sign of life while it is so, once when it is not, and ends with the line', async () => {
    const key = makeKey();
    const there = store(HOME, 'work');
    const here = store(OTHER, 'work');
    saveLinkKey(OTHER, key);
    let tells = false;
    let heldFor = false;
    const hub = new ChangeHub(1);
    const says = (more: object) =>
      Response.json({ computer: { id: OTHER, name: 'Second', kind: 'own' }, now: 1, ...more });
    const app = linkApp({
      db: there,
      hub,
      board: { respond: async () => says({ sessions: [] }) } as unknown as LinkBoard,
      mine: {
        key: async () => 'the same',
        respond: async () => says({ counts: {}, todo: null, inbox: null }),
      } as unknown as LinkMine,
      shared: { listen: () => () => {} } as unknown as LinkShared,
      pairing: {} as LinkPairing,
      self: { presence: async () => ({ word: 'near', kind: 'own' }) },
      tells: async (id) => id === HOME && tells,
      heldFor: (id) => id === HOME && heldFor,
      pingMs: 10,
    });
    const context: GateContext = {
      names: new Set(['x.example.net']),
      computers: {
        find: (_, given) => (given === key ? { id: HOME, level: 'work' } : null),
        seen: () => {},
      },
    };
    const cut = new AbortController();
    const client = new LinkClient({
      db: here,
      hub: new ChangeHub(1),
      lookMs: 60_000,
      againMs: [60_000],
      fetch: async (url, init) => {
        const signal = AbortSignal.any([cut.signal, ...(init.signal ? [init.signal] : [])]);
        const req = new Request(url.replace('https:', 'http:'), { ...init, signal });
        req.headers.set('Host', 'x.example.net');
        return gate(req, context, '127.0.0.1') ?? app.fetch(req);
      },
    });
    const heard: [string, boolean][] = [];
    client.hears({ tells: (id, on) => heard.push([id, on]) });
    const until = async (what: string, is: () => boolean) => {
      const end = Date.now() + 3000;
      while (!is()) {
        if (Date.now() > end) throw new Error(`waited too long: ${what}`);
        await Bun.sleep(2);
      }
    };
    client.start();
    try {
      await until('live', () => client.mine(OTHER).state === 'live');
      await Bun.sleep(40);
      // Nothing is said of it while it is not so: an older one says nothing either.
      expect(heard).toEqual([]);
      tells = true;
      await until('said again', () => heard.length >= 3);
      expect(heard.every(([id, on]) => id === OTHER && on)).toBe(true);
      tells = false;
      await until('taken back', () => heard.at(-1)?.[1] === false);
      const n = heard.length;
      await Bun.sleep(40);
      expect(heard).toHaveLength(n);
      tells = true;
      await until('said', () => heard.at(-1)?.[1] === true);
      cut.abort();
      await until('over with the line', () => heard.at(-1)?.[1] === false);
      const ask = async () => {
        const headers = { Authorization: `Vitrine-Computer ${HOME}.${key}`, Host: 'x.example.net' };
        const req = new Request('http://x.example.net/api/link/presence', { headers });
        return (gate(req, context, '127.0.0.1') ?? (await app.fetch(req))).json();
      };
      expect(await ask()).toEqual({ word: 'near' });
      heldFor = true;
      expect(await ask()).toEqual({ word: 'near', quiet: true });
    } finally {
      client.stop();
      hub.close();
    }
  });
});
