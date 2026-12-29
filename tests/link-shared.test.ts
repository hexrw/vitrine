// The person's arrangements passed between two computers in one process (src/server/link/shared.ts):
// what is changed on one is on the other soon after, by whichever reaches the other; with a computer
// that may only look here nothing is exchanged, whatever it says; and nothing runs while no
// computer is linked. The rows themselves are tests/shared-rows.test.ts's.
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computerActions, revokeComputer, setComputerLevel } from '../src/core/computers.ts';
import { type Db, open } from '../src/core/db.ts';
import { createSavedPrompt, listSavedPrompts } from '../src/core/saved-prompts.ts';
import * as t from '../src/core/schema.ts';
import { getSettings, setSettings } from '../src/core/settings.ts';
import { ChangeHub } from '../src/server/app.ts';
import { LinkShared, readRequest } from '../src/server/link/shared.ts';
import type { ComputerLevel, LinkSharedRequest } from '../src/shared/types.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-link-shared-'));
const kept = process.env.VITRINE_HOME;
/** Both stores count as this computer's: what is linked is read by its id. */
const SELF = '99999999-9999-4999-8999-999999999999';

class One {
  readonly db: Db;
  readonly hub = new ChangeHub(1);
  readonly shared: LinkShared;
  other: One | null = null;
  /** What this one may do on the other. */
  level: ComputerLevel = 'work';
  reachable = true;
  /** What it was asked to send, and what came back in place of the other one's own answer. */
  sent: LinkSharedRequest[] = [];
  answers: unknown = null;

  constructor(readonly id: string) {
    this.db = open(join(ROOT, `${crypto.randomUUID()}.db`));
    this.shared = new LinkShared({
      db: this.db,
      hub: this.hub,
      self: () => this.id,
      everyMs: 20,
      client: {
        mayWorkOn: () => this.reachable && this.level !== 'look',
        request: async (_, __, ___, body) => {
          const asked = readRequest(JSON.parse(JSON.stringify(body)));
          if (!asked || !this.other?.other) return null;
          this.sent.push(asked);
          const said = this.answers ?? this.other.shared.answer(this.id, asked);
          return Response.json(said, { status: said === null ? 403 : 200 });
        },
      },
    });
  }

  get asked(): number {
    return this.sent.length;
  }

  /** The other one as a linked computer here, at the level it has here. */
  link(other: One): void {
    this.other = other;
    this.db
      .insert(t.computers)
      .values({ id: other.id, selfId: SELF, name: 'Other', level: other.level })
      .run();
    this.shared.follow();
  }

  /** Its open stream to the other: told of further rows there. */
  listen(): () => void {
    return this.other!.shared.listen(this.id, (to) => this.shared.heard(this.other!.id, to));
  }
}

let a: One;
let b: One;

beforeEach(() => {
  process.env.VITRINE_HOME = mkdtempSync(join(ROOT, 'home-'));
  writeFileSync(join(process.env.VITRINE_HOME, 'computer.json'), JSON.stringify({ id: SELF }));
  a = new One('11111111-1111-4111-8111-111111111111');
  b = new One('22222222-2222-4222-8222-222222222222');
});

afterEach(() => {
  for (const one of [a, b]) {
    one.shared.stop();
    one.hub.close();
    one.db.sqlite.close();
  }
});

afterAll(() => {
  if (kept === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = kept;
  rmSync(ROOT, { recursive: true, force: true });
});

const until = async (what: string, is: () => boolean) => {
  const end = Date.now() + 3000;
  while (!is()) {
    if (Date.now() > end) throw new Error(`waited too long: ${what}`);
    await Bun.sleep(2);
  }
};
const theme = (one: One) => getSettings(one.db).theme;
const quiet = () => Bun.sleep(60);

describe('passed on', () => {
  test('nothing runs while no computer is linked, nor after the last link is over', async () => {
    a.shared.follow();
    expect(a.shared.idle).toBe(true);
    a.link(b);
    expect(a.shared.idle).toBe(false);
    await quiet();
    revokeComputer(a.db, b.id);
    a.shared.follow();
    await until('at rest', () => a.shared.idle);
  });

  test('a change on either is on the other, though one of them alone can ask', async () => {
    b.reachable = false;
    a.link(b);
    b.link(a);
    const leave = a.listen();
    setSettings(a.db, { theme: 'dark' });
    await until('there', () => theme(b) === 'dark');
    setSettings(b.db, { theme: 'light' });
    await until('here', () => theme(a) === 'light');
    expect(b.asked).toBe(0);
    // Then both are at rest: nothing is asked for again and again.
    await quiet();
    const asked = a.asked;
    await quiet();
    expect(a.asked).toBe(asked);
    // Recorded where something was taken, by the way it went.
    const lines = (one: One, of: One) =>
      computerActions(one.db, of.id).map((x) => `${x.direction} ${x.method} ${x.path}`);
    expect(new Set(lines(a, b))).toEqual(new Set(['out POST /api/link/shared']));
    expect(lines(b, a)).toEqual(['in POST /api/link/shared']);
    leave();
  });

  test('both asking, they come to rest as well', async () => {
    a.link(b);
    b.link(a);
    const leave = [a.listen(), b.listen()];
    setSettings(a.db, { theme: 'dark', accent: 'teal' });
    setSettings(b.db, { theme: 'light', textSize: 'large' });
    await until('the same', () => theme(a) === theme(b) && getSettings(a.db).textSize === 'large');
    await until('the accent', () => getSettings(b.db).accent === 'teal');
    await quiet();
    const asked = a.asked + b.asked;
    await quiet();
    expect(a.asked + b.asked).toBe(asked);
    for (const stop of leave) stop();
  });

  test('changed while it was away: there once it is back', async () => {
    a.link(b);
    b.link(a);
    b.reachable = false;
    a.reachable = false;
    setSettings(a.db, { theme: 'dark' });
    createSavedPrompt(a.db, { name: 'Tests', text: 'Run them', scope: 'global' });
    await quiet();
    expect(theme(b)).toBe('system');
    a.reachable = true;
    await a.shared.exchange(b.id);
    expect(theme(b)).toBe('dark');
    expect(listSavedPrompts(b.db).map((p) => p.text)).toEqual(['Run them']);
  });

  test('the pages are told when something was taken, and only then', async () => {
    a.link(b);
    await quiet();
    let told = 0;
    const leave = b.hub.subscribe(() => told++);
    b.link(a);
    setSettings(a.db, { theme: 'dark' });
    await until('told', () => told === 1);
    await quiet();
    expect(told).toBe(1);
    leave();
  });
});

describe('with a computer that may only look here', () => {
  /** A row the other one wrote, later than any here. */
  const row = (kind: string, key: string, value: unknown) => {
    return { kind, key, value, at: Date.now() + 1000, n: 0, by: b.id };
  };

  test('nothing leaves this computer and nothing here changes, whatever it says it gives', async () => {
    // It lets this one work there, or says so: that is its own word, and gives it nothing here.
    b.level = 'look';
    a.answers = {
      have: 0,
      took: 0,
      to: 9,
      more: false,
      rows: [
        row('setting', 'sidebarHidden', ['inbox', 'todo']),
        row('setting', 'theme', 'dark'),
        row('group', 'g1', { name: 'x', project: 'f:shop' }),
        row('prompt', 'p1', { name: 'x', text: 'x', scope: 'global' }),
      ],
    };
    createSavedPrompt(a.db, { name: 'Tests', text: 'Run them', scope: 'global' });
    const before = getSettings(a.db);
    b.link(a);
    a.link(b);
    let told = 0;
    const leave = a.shared.listen(b.id, () => told++);
    a.shared.heard(b.id, 9_000_000);
    await a.shared.exchange(b.id);
    setSettings(a.db, { accent: 'teal' });
    a.shared.find();
    await quiet();
    expect(a.sent).toEqual([]);
    expect(told).toBe(0);
    expect(getSettings(a.db)).toEqual({ ...before, accent: 'teal' });
    expect(listSavedPrompts(a.db).map((p) => p.text)).toEqual(['Run them']);
    // Nor when it asks: the gate refuses it before, and this does so by itself.
    const asked = { have: 0, from: 0, to: 9, rows: [row('setting', 'theme', 'dark')] };
    expect(a.shared.answer(b.id, asked)).toBeNull();
    expect(a.shared.answer('33333333-3333-4333-8333-333333333333', asked)).toBeNull();
    expect(getSettings(a.db).theme).toBe(before.theme);
    leave();
  });

  test('allowed to work here, all of it goes both ways; lowered again, nothing more', async () => {
    b.level = 'look';
    b.link(a);
    a.link(b);
    setSettings(b.db, { theme: 'dark' });
    createSavedPrompt(b.db, { name: 'Tests', text: 'Run them', scope: 'global' });
    await quiet();
    expect(theme(a)).toBe('system');
    setComputerLevel(a.db, b.id, 'work');
    a.shared.follow();
    await until('taken', () => theme(a) === 'dark' && listSavedPrompts(a.db).length === 1);
    await quiet();
    setComputerLevel(a.db, b.id, 'look');
    a.shared.follow();
    const { asked } = a;
    setSettings(a.db, { theme: 'light' });
    await quiet();
    expect([a.asked, theme(b)]).toEqual([asked, 'dark']);
  });
});

describe('one request', () => {
  test('however often another computer says it has more, it is asked at a pace', async () => {
    a.link(b);
    b.link(a);
    await quiet();
    a.answers = { have: 0, took: 0, to: 1, more: false, rows: [] };
    const { asked } = a;
    const from = performance.now();
    for (let i = 0; i < 100; i++) {
      a.shared.heard(b.id, 9_000_000_000_000 + i);
      await Bun.sleep(1);
    }
    // A test's pace is 20 ms: one exchange each time, of two requests at most.
    expect(a.asked - asked).toBeLessThan(2 * ((performance.now() - from) / 20 + 2));
  });

  test('with more rows than one ever sends is none, asked or answered', async () => {
    const rows = Array.from({ length: 201 }, () => ({}));
    expect(readRequest({ have: 0, from: 0, to: 9, rows })).toBeNull();
    a.link(b);
    b.link(a);
    await quiet();
    const row = { kind: 'setting', key: 'theme', value: 'dark', at: Date.now(), n: 0, by: b.id };
    a.answers = { have: 0, took: 0, to: 9, more: false, rows: rows.map(() => row) };
    await a.shared.exchange(b.id);
    expect(theme(a)).toBe('system');
  });

  test('a hole is told: rows that begin past what is had are sent again', () => {
    b.link(a);
    const row = { kind: 'setting', key: 'theme', value: 'dark', at: 5, n: 0, by: a.id };
    const said = b.shared.answer(a.id, { have: 0, from: 900, to: 1000, rows: [row] });
    expect(said).toMatchObject({ have: 0, took: 1, more: false, rows: [] });
    const again = b.shared.answer(a.id, { have: said?.to ?? 0, from: 0, to: 1000, rows: [row] });
    expect(again).toMatchObject({ have: 1000, took: 0, rows: [] });
  });

  test('what is no request is none', () => {
    for (const wrong of [null, 7, {}, { rows: 'x' }]) expect(readRequest(wrong)).toBeNull();
    expect(readRequest({ have: -1, from: 'x', rows: [] })).toEqual({
      have: 0,
      from: 0,
      to: 0,
      rows: [],
    });
  });
});
