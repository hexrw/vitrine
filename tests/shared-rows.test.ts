// The person's arrangements on two computers (src/core/shared-rows.ts): two stores changed apart
// and joined in both orders come out the same; the later change wins, also when one computer's clock
// is an hour wrong, and not for ever; what is gone stays gone; and what is never copied is neither
// sent nor taken.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { keepReadMarks } from '../src/core/read-marks.ts';
import {
  changeSavedPrompt,
  createSavedPrompt,
  deleteSavedPrompt,
  listSavedPrompts,
} from '../src/core/saved-prompts.ts';
import * as t from '../src/core/schema.ts';
import {
  createGroup,
  GROUPS_MAX,
  listGroups,
  removeGroup,
  renameGroup,
} from '../src/core/session-groups.ts';
import { getSettings, resetSettings, setSettings } from '../src/core/settings.ts';
import {
  type Clock,
  compare,
  forgetPlace,
  GONE_MAX,
  isShared,
  placeOf,
  readSharedRow,
  reconcile,
  rowsAfter,
  setPlace,
  takeRows,
  tick,
  topSeq,
  WAITING_MAX,
} from '../src/core/shared-rows.ts';
import { MAC_ONLY_SETTINGS } from '../src/server/mac-only.ts';
import { SETTINGS } from '../src/shared/settings-registry.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-shared-'));
const kept = process.env.VITRINE_HOME;
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const T = 1_800_000_000_000;
const HOUR = 3_600_000;

interface One {
  id: string;
  db: Db;
  /** Its own clock less the true one. */
  ahead: number;
}
let a: One;
let b: One;
let now = T;
let stores = 0;

const computer = (id: string, project: string): One => {
  process.env.VITRINE_HOME = mkdtempSync(join(ROOT, 'home-'));
  const db = open(join(ROOT, `${stores++}.db`));
  db.insert(t.projects)
    .values({
      id: project,
      name: 'shop',
      forge: 'github',
      forgeHost: 'github.com',
      repoPath: 'acme/shop',
      createdAt: 1,
      updatedAt: 1,
    } as typeof t.projects.$inferInsert)
    .run();
  return { id, db, ahead: 0 };
};

beforeEach(() => {
  a?.db.sqlite.close();
  b?.db.sqlite.close();
  now = T;
  a = computer(A, 'project-of-a');
  b = computer(B, 'project-of-b');
});

afterAll(() => {
  a.db.sqlite.close();
  b.db.sqlite.close();
  if (kept === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = kept;
  rmSync(ROOT, { recursive: true, force: true });
});

const clock = (one: One) => now + one.ahead;
/** A change made on one computer, as its own clock has it, noted there. */
const on = (one: One, change: (db: Db) => void) => {
  now += 1000;
  // The writers take the time from Date.now: the row says when.
  const real = Date.now;
  Date.now = () => clock(one);
  try {
    change(one.db);
  } finally {
    Date.now = real;
  }
  reconcile(one.db, one.id, clock(one));
};
/** Everything one has, sent to the other: how many it took. */
const send = (from: One, to: One): number => {
  reconcile(from.db, from.id, clock(from));
  reconcile(to.db, to.id, clock(to));
  return takeRows(to.db, JSON.parse(JSON.stringify(rowsAfter(from.db, 0).rows)), {
    now: clock(to),
  });
};
const meet = (first: One, second: One) => {
  send(first, second);
  send(second, first);
};
/** What the person sees of it on one computer, by names that mean the same on both. */
const seen = ({ db }: One) => ({
  theme: getSettings(db).theme,
  accent: getSettings(db).accent,
  order: getSettings(db).sidebarOrder?.slice(0, 3),
  prompts: listSavedPrompts(db).map((p) => `${p.name}: ${p.text} (${p.projectName ?? 'all'})`),
  groups: listGroups(db).map((g) => `${g.name} ${g.projectKey.replace(/-of-[ab]$/, '')}`),
});
const theme = (value: 'dark' | 'light') => (db: Db) => void setSettings(db, { theme: value });

describe('the clock', () => {
  test('time, then a counter, then the computer', () => {
    const at = (time: number, n: number, by = A): Clock => ({ at: time, n, by });
    for (const [later, earlier] of [
      [at(2, 0), at(1, 9)],
      [at(1, 2), at(1, 1, B)],
      [at(1, 1, B), at(1, 1, A)],
    ] as const) {
      expect(compare(later, earlier)).toBeGreaterThan(0);
      expect(compare(earlier, later)).toBeLessThan(0);
    }
    expect(compare(at(1, 1), at(1, 1))).toBe(0);
  });

  test('a change is later than every clock seen, whatever the wall clock says', () => {
    expect(tick(null, 5, A)).toEqual({ at: 5, n: 0, by: A });
    expect(tick({ at: 9, n: 3 }, 5, A)).toEqual({ at: 9, n: 4, by: A });
    expect(tick({ at: 9, n: 3 }, 10, A)).toEqual({ at: 10, n: 0, by: A });
    expect(tick({ at: 9, n: 1_000_000 }, 5, A)).toEqual({ at: 10, n: 0, by: A });
  });
});

describe('two computers', () => {
  test('changed apart and joined in either order, they come out the same', () => {
    const outcomes = [true, false].map((aFirst) => {
      on(a, theme('dark'));
      on(
        a,
        (db) =>
          void createSavedPrompt(db, { name: 'Tests', text: 'Run them', scope: 'project-of-a' }),
      );
      on(a, (db) => void createGroup(db, { projectKey: 'p:project-of-a', name: 'Cart' }));
      on(b, theme('light'));
      on(b, (db) => void setSettings(db, { accent: 'teal', sidebarOrder: ['todo', 'inbox'] }));
      on(
        b,
        (db) => void createSavedPrompt(db, { name: 'Review', text: 'Read it', scope: 'global' }),
      );
      on(a, (db) => void setSettings(db, { sidebarOrder: ['inbox', 'todo'] }));
      if (aFirst) meet(a, b);
      else meet(b, a);
      expect(seen(a)).toEqual(seen(b));
      const outcome = seen(a);
      a.db.sqlite.close();
      b.db.sqlite.close();
      a = computer(A, 'project-of-a');
      b = computer(B, 'project-of-b');
      return outcome;
    });
    expect(outcomes[0]).toEqual(outcomes[1] as (typeof outcomes)[0]);
    expect(outcomes[0]).toEqual({
      theme: 'light',
      accent: 'teal',
      order: ['inbox', 'todo'],
      prompts: ['Review: Read it (all)', 'Tests: Run them (shop)'],
      groups: ['Cart p:project'],
    });
  });

  test('a row is applied once: sent again it changes nothing, and nothing goes back and forth', () => {
    on(a, theme('dark'));
    expect(send(a, b)).toBe(1);
    const top = topSeq(b.db);
    expect(send(a, b)).toBe(0);
    expect(send(b, a)).toBe(0);
    expect([topSeq(b.db), reconcile(b.db, B, clock(b)), reconcile(a.db, A, clock(a))]).toEqual([
      top,
      0,
      0,
    ]);
    // Written there as it is here, it is that computer's change no more than before.
    expect(rowsAfter(b.db, 0).rows[0]).toMatchObject({ key: 'theme', by: A, value: 'dark' });
  });

  test('a clock an hour ahead wins until its row is seen, and not after', () => {
    a.ahead = HOUR;
    on(a, theme('dark'));
    on(b, theme('light'));
    meet(a, b);
    // Made before it by the true time, but nothing on either says so.
    expect([seen(a).theme, seen(b).theme]).toEqual(['dark', 'dark']);
    on(b, theme('light'));
    meet(b, a);
    expect([seen(a).theme, seen(b).theme]).toEqual(['light', 'light']);
    on(a, theme('dark'));
    meet(a, b);
    on(b, theme('light'));
    meet(a, b);
    expect([seen(a).theme, seen(b).theme]).toEqual(['light', 'light']);
  });

  test('a change noted late has the time it was made', () => {
    now += 1000;
    const real = Date.now;
    Date.now = () => clock(a);
    try {
      theme('dark')(a.db);
    } finally {
      Date.now = real;
    }
    on(b, theme('light'));
    now += HOUR;
    meet(a, b);
    expect([seen(a).theme, seen(b).theme]).toEqual(['light', 'light']);
  });

  test('what is gone stays gone, and a change made later brings it back', () => {
    on(a, theme('dark'));
    on(a, (db) => void createSavedPrompt(db, { name: 'Old', text: 'x', scope: 'global' }));
    on(a, (db) => void createGroup(db, { projectKey: 'f:notes', name: 'Drafts' }));
    meet(a, b);
    expect(seen(b)).toMatchObject({
      theme: 'dark',
      prompts: ['Old: x (all)'],
      groups: ['Drafts f:notes'],
    });
    on(b, (db) => void resetSettings(db, ['theme']));
    on(b, (db) => deleteSavedPrompt(db, String(listSavedPrompts(db)[0]?.id)));
    on(b, (db) => void removeGroup(db, String(listGroups(db)[0]?.id)));
    // The other one sends what it still has: older than the tombstones.
    meet(a, b);
    for (const one of [a, b]) {
      expect(seen(one)).toMatchObject({ theme: 'system', prompts: [], groups: [] });
    }
    on(a, theme('light'));
    meet(a, b);
    expect(seen(b).theme).toBe('light');
  });

  test('changed there and removed here, apart: the later one stands', () => {
    on(a, (db) => void createSavedPrompt(db, { name: 'Tests', text: 'x', scope: 'global' }));
    on(a, (db) => void createGroup(db, { projectKey: 'f:notes', name: 'Drafts' }));
    meet(a, b);
    on(a, (db) => deleteSavedPrompt(db, String(listSavedPrompts(db)[0]?.id)));
    on(b, (db) => void changeSavedPrompt(db, String(listSavedPrompts(db)[0]?.id), { text: 'y' }));
    on(b, (db) => void renameGroup(db, String(listGroups(db)[0]?.id), 'Notes'));
    on(a, (db) => void removeGroup(db, String(listGroups(db)[0]?.id)));
    meet(b, a);
    for (const one of [a, b]) {
      expect(seen(one)).toMatchObject({ prompts: ['Tests: y (all)'], groups: [] });
    }
  });

  test('of a project the other one does not have: kept, and there once it has it', () => {
    b.db.delete(t.projects).run();
    on(a, (db) => void createGroup(db, { projectKey: 'p:project-of-a', name: 'Cart' }));
    expect(send(a, b)).toBe(1);
    expect(seen(b).groups).toEqual([]);
    // Not taken for one removed there.
    expect([send(b, a), seen(a).groups]).toEqual([0, ['Cart p:project']]);
    b.db
      .insert(t.projects)
      .values({
        id: 'project-of-b',
        name: 'shop',
        forge: 'github',
        forgeHost: 'github.com',
        repoPath: 'acme/shop',
        createdAt: 1,
        updatedAt: 1,
      } as typeof t.projects.$inferInsert)
      .run();
    expect(reconcile(b.db, B, clock(b))).toBe(1);
    expect(seen(b).groups).toEqual(['Cart p:project']);
    expect(send(b, a)).toBe(0);
  });

  test('of a project without a repository: it stays where it is', () => {
    a.db.update(t.projects).set({ forgeHost: null, repoPath: null }).run();
    on(a, (db) => void createGroup(db, { projectKey: 'p:project-of-a', name: 'Cart' }));
    expect(send(a, b)).toBe(0);
    expect(seen(a).groups).toEqual(['Cart p:project']);
  });

  test('when home was last read follows, and never ahead of the clock here', () => {
    a.ahead = HOUR;
    on(a, (db) => void keepReadMarks(db, { now: clock(a), home: clock(a) }, clock(a)));
    send(a, b);
    const home = () =>
      b.db
        .select()
        .from(t.ownerMarks)
        .all()
        .find((m) => m.name === 'home')?.at;
    expect(home()).toBe(clock(b));
    expect(reconcile(b.db, B, clock(b))).toBe(0);
  });
});

describe('what is never copied', () => {
  test('is not sent: a computer’s setting, a key, a login, a mark of another kind', () => {
    on(a, (db) => {
      setSettings(db, {
        theme: 'dark',
        autoAccept: 'everything',
        vault: true,
        planLimitsAccountsFile: '/x',
      });
      db.insert(t.settings)
        .values({ key: 'terminalToken', value: '"secret-token"', updatedAt: 1 })
        .run();
      keepReadMarks(db, { now: clock(a), since: 1, sessions: { h1: 1 } }, clock(a));
    });
    // Even one that found its way among the rows.
    a.db
      .insert(t.sharedRows)
      .values([
        { kind: 'setting', key: 'autoAccept', value: '"all"', at: 1, by: A, seq: 1 },
        { kind: 'secret', key: 'vault', value: '"secret-token"', at: 1, by: A, seq: 2 },
      ])
      .run();
    const { rows, more } = rowsAfter(a.db, 0);
    expect(rows.map((r) => `${r.kind} ${r.key}`)).toEqual(['setting theme']);
    expect(more).toBe(false);
    expect(JSON.stringify(rows)).not.toContain('secret-token');
  });

  test('is not taken', () => {
    const row = (kind: string, key: string, value: unknown = 'x') => ({
      kind,
      key,
      value,
      at: now + 1,
      n: 0,
      by: A,
    });
    const before = getSettings(b.db);
    const refused = [
      ...SETTINGS.filter((s) => s.of === 'computer').map((s) => row('setting', s.key, s.default)),
      row('setting', 'autoAccept', 'all'),
      row('setting', 'startPermissionMode', 'bypassPermissions'),
      row('setting', 'no-such-setting'),
      row('mark', 'since', 1),
      row('secret', 'theme', 'dark'),
      row('settings', 'theme', 'dark'),
      row('prompt', '../x', { name: 'x', text: 'x', scope: 'global' }),
      null,
      'theme',
    ];
    expect(takeRows(b.db, refused, { now })).toBe(0);
    expect(getSettings(b.db)).toEqual(before);
    expect(b.db.select().from(t.sharedRows).all()).toEqual([]);
  });

  test('every Mac-only setting is one of them', () => {
    expect([...MAC_ONLY_SETTINGS].filter((key) => isShared('setting', key))).toEqual([]);
    expect(isShared('setting', 'theme')).toBe(true);
  });

  test('a value that does not fit is left as it was here, and takes no other with it', () => {
    on(b, theme('light'));
    const row = { at: now + 10, n: 0, by: A };
    const taken = takeRows(
      b.db,
      [
        { ...row, kind: 'setting', key: 'theme', value: '</style>' },
        { ...row, kind: 'setting', key: 'terminalFontName', value: 'x"; }' },
        { ...row, kind: 'prompt', key: 'p1', value: { name: '', text: 'x', scope: 'global' } },
        { ...row, kind: 'group', key: 'g1', value: { name: 'x', project: 'p:project-of-b' } },
        { ...row, kind: 'mark', key: 'home', value: 'x' },
        { ...row, kind: 'setting', key: 'accent', value: 'teal' },
      ],
      { now },
    );
    expect([taken, seen(b).theme, seen(b).accent]).toEqual([1, 'light', 'teal']);
  });

  test('its clock: whole, and of a computer; more than a day ahead it counts as now', () => {
    const row = { kind: 'setting', key: 'theme', value: 'dark', at: T, n: 0, by: A };
    expect(readSharedRow(row, T)).toEqual(row);
    const ahead = (ms: number) => readSharedRow({ ...row, at: T + ms }, T)?.at;
    expect([ahead(24 * HOUR), ahead(24 * HOUR + 1), ahead(300 * 24 * HOUR)]).toEqual([
      T + 24 * HOUR,
      T,
      T,
    ]);
    for (const wrong of [{ at: -1 }, { at: 1.5 }, { n: 2_000_000 }, { n: '1' }, { by: 'x' }]) {
      expect([wrong, readSharedRow({ ...row, ...wrong }, T)]).toEqual([wrong, null]);
    }
  });

  test('a prompt’s hidden characters are not taken with it', () => {
    const value = {
      name: 'x\u202e\n',
      text: 'run\u202e this\u0000',
      scope: 'global',
      createdAt: 1,
    };
    const row = { kind: 'prompt', key: 'p1', value, at: T, n: 0, by: A };
    expect(takeRows(b.db, [row], { now })).toBe(1);
    expect(listSavedPrompts(b.db)[0]).toMatchObject({ name: 'x', text: 'run this' });
    expect(reconcile(b.db, B, now)).toBe(0);
  });
});

describe('what another computer may leave here', () => {
  const NOWHERE = 'r:github.com/acme/unknown';
  const rows = () => b.db.select().from(t.sharedRows).all();
  const row = (kind: string, key: string, value: unknown, more = {}) => {
    return { kind, key, value, at: now + 1, n: 0, by: A, ...more };
  };
  const gone = (key: string) => row('prompt', key, null, { gone: true });

  test('of a row that waits for its project, the fields known here and no more', () => {
    const junk = 'x'.repeat(5_000_000);
    const taken = takeRows(
      b.db,
      [
        row('group', 'g1', { name: junk, project: NOWHERE, position: 1e9, junk }),
        row('prompt', 'p1', { name: junk, text: `run ${junk}`, scope: NOWHERE, junk }),
        // What would not fit its table is not kept for later either.
        row('group', 'g2', { project: NOWHERE }),
        row('prompt', 'p2', { name: 'x', text: ' ', scope: NOWHERE }),
      ],
      { now },
    );
    expect([
      taken,
      rows()
        .map((r) => r.key)
        .sort(),
    ]).toEqual([2, ['g1', 'p1']]);
    const of = (key: string) => JSON.parse(rows().find((r) => r.key === key)?.value ?? '');
    expect(Object.keys(of('g1')).sort()).toEqual(['createdAt', 'name', 'position', 'project']);
    expect(Object.keys(of('p1')).sort()).toEqual(['createdAt', 'name', 'scope', 'text']);
    expect(JSON.stringify(of('g1')).length).toBeLessThan(300);
    expect(JSON.stringify(of('p1')).length).toBeLessThan(21_000);
  });

  test('so many rows and no more, and a later one of the person’s is still taken', () => {
    const many = (n: number, one: (i: number) => unknown) =>
      Array.from({ length: n }, (_, i) => one(i));
    const count = (is: (r: ReturnType<typeof rows>[number]) => boolean) => rows().filter(is).length;
    // Each a little past its limit: every row is a few writes.
    const past = 50;
    takeRows(
      b.db,
      many(GONE_MAX + past, (i) => gone(`never-${i}`)),
      { now },
    );
    expect(count((r) => r.gone === 1)).toBe(GONE_MAX);
    // Made and removed again, over and over.
    const made = many(past, (i) => [
      row('prompt', `m-${i}`, { name: 'x', text: 'x', scope: 'global' }),
      { ...gone(`m-${i}`), n: 1 },
    ]).flat();
    takeRows(b.db, made, { now });
    expect(count((r) => r.gone === 1)).toBe(GONE_MAX);
    takeRows(
      b.db,
      many(WAITING_MAX + past, (i) => row('group', `w-${i}`, { name: 'x', project: NOWHERE })),
      { now },
    );
    expect(count((r) => r.waits === 1)).toBe(WAITING_MAX);
    takeRows(
      b.db,
      many(GROUPS_MAX + past, (i) => row('group', `g-${i}`, { name: 'x', project: 'f:x' })),
      { now },
    );
    expect(listGroups(b.db).length).toBe(GROUPS_MAX);
    expect(rows().length).toBe(GONE_MAX + WAITING_MAX + GROUPS_MAX);
    const last = [
      row('setting', 'theme', 'dark'),
      row('prompt', 'mine', { name: 'Mine', text: 'x', scope: 'global' }),
    ];
    expect(takeRows(b.db, last, { now })).toBe(2);
  }, 20_000);

  test('no setting of the person’s takes a value without end', () => {
    const long = 'a'.repeat(100_000);
    for (const def of SETTINGS.filter((s) => s.of === 'person')) {
      const lists = [Array.from({ length: 5000 }, (_, i) => `a${i}`), [long]];
      for (const value of [long, ...lists]) {
        takeRows(b.db, [row('setting', def.key, value)], { now });
        const kept = rows().find((r) => r.key === def.key)?.value ?? '';
        expect([def.key, kept.length < 5000]).toEqual([def.key, true]);
      }
    }
  });

  test('a row kept that does not fit goes, and holds up no other', () => {
    b.db
      .insert(t.sharedRows)
      .values({
        kind: 'group',
        key: 'g1',
        value: '{"project":"r:github.com/acme/shop"}',
        waits: 1,
        seq: 1,
      })
      .run();
    on(b, theme('dark'));
    expect(rows().map((r) => r.key)).toEqual(['theme']);
    expect(reconcile(b.db, B, clock(b))).toBe(0);
  });

  for (const days of [1, 366]) {
    test(`a clock ${days} days ahead stops no later change, here or on a third computer`, () => {
      const far = { at: now + days * 24 * HOUR, by: '44444444-4444-4444-8444-444444444444' };
      expect(takeRows(b.db, [row('setting', 'theme', 'dark', far)], { now })).toBe(1);
      on(b, theme('light'));
      // The third one's clock is five seconds behind.
      a.ahead = -5000;
      expect([send(b, a), seen(a).theme]).toEqual([1, 'light']);
    });
  }

  test('what waits goes with a link, and the computers still linked are asked for theirs again', () => {
    const THIRD = '33333333-3333-4333-8333-333333333333';
    for (const id of [A, THIRD]) {
      b.db.insert(t.computers).values({ id, name: 'Other' }).run();
      setPlace(b.db, id, { got: 9, sent: 4 }, 'work');
    }
    takeRows(b.db, [row('group', 'g1', { name: 'x', project: NOWHERE }), gone('p1')], { now });
    forgetPlace(b.db, A);
    expect(rows().map((r) => r.key)).toEqual(['p1']);
    expect(placeOf(b.db, THIRD, 'work')).toEqual({ got: 0, sent: 4 });
    // Nothing waited: nothing is asked for again.
    setPlace(b.db, THIRD, { got: 9, sent: 4 }, 'work');
    forgetPlace(b.db, A);
    expect(placeOf(b.db, THIRD, 'work')).toEqual({ got: 9, sent: 4 });
  });
});

describe('how far each has the other', () => {
  beforeEach(() => {
    for (const { db, id } of [
      { db: a.db, id: B },
      { db: b.db, id: A },
    ]) {
      db.insert(t.computers).values({ id, name: 'Other' }).run();
    }
  });

  test('rows are sent past a place, which only grows; a part of many says so', () => {
    on(a, theme('dark'));
    const { to } = rowsAfter(a.db, 0);
    expect(rowsAfter(a.db, to)).toEqual({ rows: [], to, more: false });
    on(a, (db) => void setSettings(db, { accent: 'teal' }));
    expect(rowsAfter(a.db, to).rows.map((r) => r.key)).toEqual(['accent']);
    on(a, (db) => {
      for (let i = 0; i < 300; i++) {
        createSavedPrompt(db, { name: `p${i}`, text: 'x'.repeat(10_000), scope: 'global' });
      }
    });
    const taken = new Set<string>();
    let after = 0;
    for (let turns = 0; ; turns++) {
      const part = rowsAfter(a.db, after);
      expect(JSON.stringify(part.rows).length).toBeLessThan(1_200_000);
      for (const row of part.rows) taken.add(row.key);
      after = part.to;
      if (!part.more) break;
      expect(turns).toBeLessThan(10);
    }
    expect([taken.size, after]).toEqual([302, topSeq(a.db)]);
  });

  test('a computer that may do more here than before is heard from the start', () => {
    setPlace(a.db, B, { got: 9, sent: 4 }, 'look');
    expect(placeOf(a.db, B, 'look')).toEqual({ got: 9, sent: 4 });
    expect(placeOf(a.db, B, 'work')).toEqual({ got: 0, sent: 4 });
    setPlace(a.db, B, { got: 9, sent: 4 }, 'work');
    expect(placeOf(a.db, B, 'look')).toEqual({ got: 9, sent: 4 });
    expect(placeOf(a.db, 'unknown', 'work')).toEqual({ got: 0, sent: 0 });
  });
});
