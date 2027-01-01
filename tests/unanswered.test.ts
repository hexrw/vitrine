// What nobody answered is told again (src/core/unanswered.ts, src/server/unanswered.ts): when, how
// often, by which way, and when not. On a store of its own, with a clock and a person made up here.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NoticeFacts } from '../src/core/notices.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-unanswered-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

const { open } = await import('../src/core/db.ts');
const { desktopNow, requestOf } = await import('../src/core/desktop.ts');
const { settleInbox } = await import('../src/core/inbox.ts');
const { createRecord, updateRecord } = await import('../src/core/records.ts');
const schema = await import('../src/core/schema.ts');
const { resetSettings, setSettings } = await import('../src/core/settings.ts');
const { settingOf } = await import('../src/shared/settings-registry.ts');
const { tellings, toldLine } = await import('../src/core/unanswered.ts');
const { sessionMayChange } = await import('../src/server/mac-only.ts');
const { Unanswered } = await import('../src/server/unanswered.ts');
const { asksOf } = await import('../src/server/link/notices.ts');

const MIN = 60_000;
const HOUR = 60 * MIN;
const START = Date.UTC(2026, 5, 1, 8);

afterAll(() => rmSync(HOME, { recursive: true, force: true }));

type Said = Omit<NoticeFacts, 'id' | 'at'>;

const made = <T>(record: T | null): T => {
  if (record === null) throw new Error('no such session');
  return record;
};

let n = 0;
/** A store with a session, a clock, a person, and what the system was asked to show. */
async function setUp() {
  const db = open(join(HOME, `t${++n}.db`));
  const person = { word: 'away' as 'away' | 'here', watching: false, asked: 0 };
  const lease: { app: 'rich' | 'older' | null; elsewhere: boolean } = {
    app: null,
    elsewhere: false,
  };
  let over = () => false;
  const said: Said[] = [];
  let now = START;
  const session = (id: string, over: Partial<typeof schema.sessions.$inferInsert> = {}) => {
    db.insert(schema.sessions)
      .values({
        id,
        name: `Fix the ${id}`,
        cwd: '/Users/me/shop',
        startedAt: START,
        updatedAt: START,
        ...over,
      })
      .run();
    db.insert(schema.hostedSessions)
      .values({
        id: `h-${id}`,
        origin: 'created',
        claudeSessionId: id,
        cwd: '/Users/me/shop',
        state: 'running',
        createdAt: START,
        updatedAt: START,
      })
      .run();
  };
  const ask = (of: string, text: string) =>
    made(createRecord(db, of, { kind: 'question', text }, 'agent', { now })).id;
  const make = () =>
    new Unanswered({
      db,
      presence: async () => {
        person.asked++;
        return { word: person.word };
      },
      watched: () => person.watching,
      lease: { app: () => lease.app, toldElsewhere: () => lease.elsewhere },
      tell: (facts, options) => {
        said.push(facts);
        over = options.over;
      },
      notify: () => {},
      now: () => now,
    });
  let watch = make();
  /** Looks until `ms` have passed; oftener than a sleep is taken for. */
  const pass = async (ms: number) => {
    const end = now + ms;
    while (now < end) {
      now = Math.min(end, now + 75_000);
      await watch.look();
    }
  };
  const inbox = () =>
    db.sqlite
      .query("SELECT title, body, count, read_at FROM notifications WHERE kind = 'unanswered'")
      .all() as { title: string; body: string; count: number; read_at: number | null }[];
  // An hour in place of four for the last time, but where the four are what is tested.
  setSettings(db, { remindLastHours: 1 });
  // The first look ever, before anything is asked.
  await pass(5 * MIN);
  return {
    db,
    person,
    lease,
    said,
    over: () => over(),
    session,
    ask,
    pass,
    inbox,
    now: () => now,
    sleep: (ms: number) => {
      now += ms;
    },
    restart: () => {
      watch = make();
    },
  };
}
let s: Awaited<ReturnType<typeof setUp>>;
beforeEach(async () => {
  s = await setUp();
});

describe('a question a session asked', () => {
  test('is told again after 15 minutes, a last time after 4 hours, and never then', async () => {
    resetSettings(s.db, ['remindLastHours']);
    s.session('cart');
    s.ask('cart', 'Red or blue?');
    await s.pass(14 * MIN);
    expect(s.said).toEqual([]);
    await s.pass(2 * MIN);
    expect(s.said).toHaveLength(1);
    expect(s.said[0]).toMatchObject({
      kind: 'again',
      session: { id: 'cart', hostedId: 'h-cart', title: 'Fix the cart' },
      what: 'Still waits, asked 15 min ago',
      text: 'Red or blue?',
    });
    expect(s.over()).toBe(false);
    await s.pass(3 * HOUR);
    expect(s.said).toHaveLength(1);
    await s.pass(HOUR);
    expect(s.said).toHaveLength(2);
    expect(s.inbox()).toHaveLength(1);
    expect(s.inbox()[0]).toMatchObject({ count: 2 });
    expect(s.inbox()[0]?.body).toBe('Red or blue?\nAsked 4 h ago, told three times.');
    await s.pass(HOUR);
    expect(s.said).toHaveLength(2);
  });

  test('is told no more once it is answered, and its notice is read', async () => {
    s.session('cart');
    const id = s.ask('cart', 'Red or blue?');
    const other = s.ask('cart', 'Now or later?');
    await s.pass(14 * MIN);
    updateRecord(s.db, other, { state: 'answered', answer: 'now' }, 'owner', { now: s.now() });
    await s.pass(2 * MIN);
    expect(s.said).toHaveLength(1);
    expect(s.said[0]?.session?.title).toBe('Fix the cart');
    settleInbox(s.db, s.now());
    expect(s.inbox()[0]?.read_at).toBeNull();
    updateRecord(s.db, id, { state: 'answered', answer: 'red' }, 'owner', { now: s.now() });
    settleInbox(s.db, s.now());
    expect(s.inbox()[0]?.read_at).not.toBeNull();
    expect(s.over()).toBe(true);
    await s.pass(HOUR);
    expect(s.said).toHaveLength(1);
  });

  test('due with another at one look, both are one notification', async () => {
    s.session('cart');
    s.session('docs');
    s.ask('cart', 'Red or blue?');
    s.ask('docs', 'Which licence?');
    await s.pass(16 * MIN);
    expect(s.said).toHaveLength(1);
    expect(s.said[0]).toMatchObject({
      title: '2 questions still wait for you',
      text: 'Fix the cart, Fix the docs',
      to: '/todo',
    });
    expect(s.inbox()).toHaveLength(2);
  });

  test('on the screen of a person who is here, the step passes in silence', async () => {
    s.session('cart');
    s.ask('cart', 'Red or blue?');
    s.person.word = 'here';
    s.person.watching = true;
    await s.pass(16 * MIN);
    expect([s.said, s.inbox()]).toEqual([[], []]);
    // Here, but on something else.
    s.person.watching = false;
    await s.pass(HOUR);
    expect(s.said).toHaveLength(1);
    expect(s.said[0]?.what).toBe('Still waits, asked 1 h ago');
    expect(s.inbox()[0]?.body).toContain('told twice');
    // Nobody was asked where the person is while nothing was due.
    expect(s.person.asked).toBe(2);
  });

  test('asleep over both steps it is told once, two minutes after', async () => {
    s.session('cart');
    s.ask('cart', 'Red or blue?');
    await s.pass(MIN);
    s.sleep(9 * HOUR);
    await s.pass(MIN);
    expect(s.said).toEqual([]);
    await s.pass(2 * MIN);
    expect(s.said).toHaveLength(1);
    await s.pass(HOUR);
    expect(s.said).toHaveLength(1);
  });

  test('a server that starts again goes on where it was', async () => {
    s.session('cart');
    s.ask('cart', 'Red or blue?');
    await s.pass(16 * MIN);
    s.restart();
    await s.pass(40 * MIN);
    expect(s.said).toHaveLength(1);
    await s.pass(10 * MIN);
    expect(s.said).toHaveLength(2);
    expect(s.said[1]?.what).toBe('Still waits, asked 1 h ago');
    expect(s.inbox()[0]?.body).toContain('told three times');
  });

  test('one its session went on without is told once more and no last time', async () => {
    s.session('cart');
    const id = s.ask('cart', 'Red or blue?');
    s.db.sqlite.run('UPDATE work_records SET data = ? WHERE id = ?', [
      JSON.stringify({ wentOn: { text: 'red', at: 1 } }),
      id,
    ]);
    await s.pass(2 * HOUR);
    expect(s.said).toHaveLength(1);
  });

  test('open again after an answer, its time begins anew', async () => {
    s.session('cart');
    const id = s.ask('cart', 'Red or blue?');
    await s.pass(5 * MIN);
    updateRecord(s.db, id, { state: 'answered', answer: 'red' }, 'owner', { now: s.now() });
    await s.pass(HOUR);
    updateRecord(s.db, id, { state: 'open' }, 'owner', { now: s.now() });
    await s.pass(14 * MIN);
    expect(s.said).toEqual([]);
    await s.pass(3 * MIN);
    expect(s.said).toHaveLength(1);
  });

  test('the settings hold: both at 0 tell nothing, and the times are the owner’s', async () => {
    s.session('cart');
    setSettings(s.db, { remindAfterMinutes: 0, remindLastHours: 0 });
    s.ask('cart', 'Red or blue?');
    await s.pass(HOUR);
    expect(s.said).toEqual([]);
    setSettings(s.db, { remindAfterMinutes: 0, remindLastHours: 1 });
    s.ask('cart', 'Now or later?');
    await s.pass(59 * MIN);
    const before = s.said.length;
    await s.pass(3 * MIN);
    expect(s.said.length).toBeGreaterThan(before);
    for (const key of ['remindAfterMinutes', 'remindLastHours']) {
      const def = settingOf(key);
      expect([key, def && sessionMayChange(def)]).toEqual([key, false]);
    }
  });
});

test('what was open before the first look ever is not told', async () => {
  const db = open(join(HOME, 'old.db'));
  const said: Said[] = [];
  let now = START;
  db.insert(schema.sessions).values({ id: 'old', startedAt: 0, updatedAt: 0 }).run();
  createRecord(db, 'old', { kind: 'question', text: 'Still?' }, 'agent', { now: START - HOUR });
  const watch = new Unanswered({
    db,
    presence: async () => ({ word: 'away' }),
    watched: () => false,
    lease: { app: () => null, toldElsewhere: () => false },
    tell: (facts) => said.push(facts),
    notify: () => {},
    now: () => now,
  });
  for (; now < START + 5 * HOUR; now += 75_000) await watch.look();
  expect(said).toEqual([]);
});

describe('a permission prompt that waits', () => {
  const waits = (at: number) =>
    s.session('cart', { status: 'waiting', waitingFor: 'permission prompt', statusAt: at });

  test('is told the same way; the next one is another', async () => {
    waits(s.now());
    await s.pass(16 * MIN);
    expect(s.said).toHaveLength(1);
    const again = s.now();
    s.db.sqlite.run('UPDATE sessions SET status_at = ? WHERE id = ?', [again, 'cart']);
    settleInbox(s.db, s.now());
    expect(s.inbox()[0]?.read_at).not.toBeNull();
    await s.pass(14 * MIN);
    expect(s.said).toHaveLength(1);
    await s.pass(2 * MIN);
    expect(s.said).toHaveLength(2);
  });

  test('by a desktop app that makes its own notifications: a request it has not seen', async () => {
    const at = s.now();
    waits(at);
    s.lease.app = 'older';
    const held = {
      id: 'r1',
      sessionId: 'cart',
      kind: 'permission' as const,
      tool: 'Bash',
      target: 'npm publish',
      detail: null,
      cut: false,
      questions: null,
      plan: null,
      suggestions: [],
      mode: 'default',
      at,
      until: at + HOUR,
    };
    const asking = () => desktopNow(s.db, [], [held as never]).asking[0];
    const first = asking();
    expect(first?.request?.id).toBe('r1');
    await s.pass(16 * MIN);
    expect(s.said).toEqual([]);
    expect(s.inbox()).toHaveLength(1);
    const again = asking();
    expect(again?.request?.id).toBe('r1~2');
    expect(requestOf('r1~2')).toBe('r1');
    expect((again?.since ?? 0) - (first?.since ?? 0)).toBe(1);
  });

  test('by the linked computer the person is told on, as news there', async () => {
    waits(s.now());
    s.lease.elsewhere = true;
    const id = s.ask('cart', 'Red or blue?');
    await s.pass(16 * MIN);
    expect(s.said).toEqual([]);
    const told = tellings(s.db);
    expect(told.get(`q:${id}`)).toBe(2);
    const item = { record: { id, kind: 'question', text: 'x' }, session: { id: 'cart' } };
    const todo = { items: [item], dialogs: [], told: { [`q:${id}`]: 2 } } as never;
    expect(asksOf({ todo }).map((a) => a.key)).toEqual([`q:${id}~2`]);
  });

  test('off with the system’s notifications: the Inbox alone', async () => {
    setSettings(s.db, { systemNotifications: false });
    waits(s.now());
    await s.pass(16 * MIN);
    expect(s.said).toEqual([]);
    expect(s.inbox()).toHaveLength(1);
  });
});

test('the line says how long ago and how often', () => {
  expect(toldLine(4 * HOUR, 3)).toBe('Asked 4 h ago, told three times.');
  expect(toldLine(15 * MIN, 2)).toBe('Asked 15 min ago, told twice.');
  expect(toldLine(72 * HOUR, 5)).toBe('Asked 3 d ago, told 5 times.');
});
