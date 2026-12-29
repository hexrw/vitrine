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
import { createGroup, listGroups, removeGroup, renameGroup } from '../src/core/session-groups.ts';
import { getSettings, resetSettings, setSettings } from '../src/core/settings.ts';
import {
  type Clock,
  compare,
  isShared,
  placeOf,
  readSharedRow,
  reconcile,
  rowsAfter,
  setPlace,
  takeRows,
  tick,
  topSeq,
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
const send = (from: One, to: One, texts = true): number => {
  reconcile(from.db, from.id, clock(from));
  reconcile(to.db, to.id, clock(to));
  return takeRows(to.db, JSON.parse(JSON.stringify(rowsAfter(from.db, 0).rows)), {
    texts,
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
  order: getSettings(db).sidebarOrder.slice(0, 3),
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
    on(a, (db) => void keepReadMarks(db, { home: clock(a) }, clock(a)));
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
      keepReadMarks(db, { since: 1, sessions: { h1: 1 } }, clock(a));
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
    expect(takeRows(b.db, refused, { texts: true, now })).toBe(0);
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
      { texts: true, now },
    );
    expect([taken, seen(b).theme, seen(b).accent]).toEqual([1, 'light', 'teal']);
  });

  test('its clock: a year ahead at most, whole, and of a computer', () => {
    const row = { kind: 'setting', key: 'theme', value: 'dark', at: T, n: 0, by: A };
    expect(readSharedRow(row, T)).toEqual(row);
    for (const wrong of [
      { at: T + 400 * 86_400_000 },
      { at: -1 },
      { at: 1.5 },
      { n: 2_000_000 },
      { n: '1' },
      { by: 'x' },
    ]) {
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
    expect(takeRows(b.db, [row], { texts: true, now })).toBe(1);
    expect(listSavedPrompts(b.db)[0]).toMatchObject({ name: 'x', text: 'run this' });
    expect(reconcile(b.db, B, now)).toBe(0);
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
    on(b, (db) => void createSavedPrompt(db, { name: 'x', text: 'x', scope: 'global' }));
    on(b, theme('dark'));
    // One that may only look here: its words for Claude are not taken.
    expect(send(b, a, false)).toBe(1);
    expect(seen(a)).toMatchObject({ theme: 'dark', prompts: [] });
    setPlace(a.db, B, { got: 9, sent: 4 }, 'look');
    expect(placeOf(a.db, B, 'look')).toEqual({ got: 9, sent: 4 });
    expect(placeOf(a.db, B, 'work')).toEqual({ got: 0, sent: 4 });
    setPlace(a.db, B, { got: 9, sent: 4 }, 'work');
    expect(placeOf(a.db, B, 'look')).toEqual({ got: 9, sent: 4 });
    expect(placeOf(a.db, 'unknown', 'work')).toEqual({ got: 0, sent: 0 });
  });
});
