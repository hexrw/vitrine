// The person's arrangements passed between two computers in one process (src/server/link/shared.ts):
// what is changed on one is on the other soon after, by whichever may work on the other; what a
// computer that may only look here sends is taken but for words for Claude; and nothing runs while
// no computer is linked. The rows themselves are tests/shared-rows.test.ts's.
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
import type { ComputerLevel } from '../src/shared/types.ts';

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
  asked = 0;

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
          this.asked++;
          const asked = readRequest(JSON.parse(JSON.stringify(body)));
          if (!asked || !this.other?.other) return null;
          return Response.json(this.other.shared.answer(this.id, this.level, asked));
        },
      },
    });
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
    return this.other!.shared.listen((to) => this.shared.heard(this.other!.id, to));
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

  test('a change on either is on the other, though one of them alone may ask', async () => {
    b.level = 'look';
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

describe('from a computer that may only look here', () => {
  test('its look is taken, its words for Claude are not, until it may do more', async () => {
    b.level = 'look';
    a.link(b);
    b.link(a);
    setSettings(b.db, { theme: 'dark' });
    createSavedPrompt(b.db, { name: 'Tests', text: 'Run them', scope: 'global' });
    b.shared.find();
    void a.shared.exchange(b.id);
    await until('its look', () => theme(a) === 'dark');
    await quiet();
    expect(listSavedPrompts(a.db)).toEqual([]);
    setComputerLevel(a.db, b.id, 'work');
    a.shared.follow();
    await until('taken', () => listSavedPrompts(a.db).length === 1);
  });

  test('a hole is told: rows that begin past what is had are sent again', () => {
    b.link(a);
    const row = { kind: 'setting', key: 'theme', value: 'dark', at: 5, n: 0, by: a.id };
    const said = b.shared.answer(a.id, 'work', { have: 0, from: 900, to: 1000, rows: [row] });
    expect(said).toMatchObject({ have: 0, took: 1, more: false, rows: [] });
    const again = b.shared.answer(a.id, 'work', { have: said.to, from: 0, to: 1000, rows: [row] });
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
