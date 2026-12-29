// The person's arrangements, the same on every linked computer (docs/computers.md, "The same on
// every computer"): the settings that are the person's (`of` in src/shared/settings-registry.ts),
// the saved prompts, the Sessions list's groups, and when the home pane was last read. Nothing else
// is ever in here: `may` of each kind is asked for what goes out and for what comes in.
//
// Each lives in its own table, where the pages, the command and an older build read and write it.
// `shared_rows` holds a copy of each with a clock, and a tombstone for one that is gone: what
// differs from the copy was changed here since (`reconcile`), and what another computer sends with
// a later clock is written to both (`takeRows`). The later clock wins, row by row.
//
// The clock is the time, a counter, then the computer's id, and a change is never behind any clock
// this computer has seen: a computer whose own clock is an hour ahead wins until its row is seen,
// and not after. A change carries the time it was made, not the time it was found, where its table
// says when. `seq` is each row's place in this store alone, by which another computer says how far
// it has them.
//
// The other computer may be the one that was broken into, so what it leaves here has an end: of a
// value the fields known here, checked and clipped before it is kept, also while it waits for its
// project; so many rows of each sort (WAITING_MAX, GONE_MAX, SAVED_PROMPTS_MAX, GROUPS_MAX); and a
// clock far ahead counts as now.
import { and, asc, count, desc, eq, gt, lt, max, type SQL } from 'drizzle-orm';
import { SAVED_EVERYWHERE, SAVED_NAME_MAX } from '../shared/saved-prompts.ts';
import { settingOf } from '../shared/settings-registry.ts';
import type { ComputerLevel, SettingsPatch, SharedRow } from '../shared/types.ts';
import { blockText, isComputerId, plainText } from './computer.ts';
import { raises } from './computers.ts';
import { atomic, type Db } from './db.ts';
import {
  checkSavedPrompt,
  deleteSavedPrompt,
  putSavedPrompt,
  SavedPromptError,
} from './saved-prompts.ts';
import * as t from './schema.ts';
import { GroupError, groupName, putGroup, removeGroup } from './session-groups.ts';
import { checkSetting, resetSettings, SettingsError, setSettings } from './settings.ts';

// -------------------------------------------------------------------------------- the clock

export interface Clock {
  /** Milliseconds, by the clock of the computer that wrote it, or later. */
  at: number;
  /** The writes at one time, one after another. */
  n: number;
  /** The computer that wrote it. */
  by: string;
}

/** A counter goes no further; the next write is a millisecond later. */
const COUNT_MAX = 1_000_000;
/**
 * A clock further ahead than this counts as now: it is taken, and what is changed after it here is
 * later. A clock that is off by a time zone is within it.
 */
const AHEAD_MAX = 86_400_000;

/** The most rows kept that wait for a project this computer does not have. */
export const WAITING_MAX = 200;
/**
 * The most kept of what is gone, once others send some; the oldest go first. A computer that did
 * not hear of one of those may bring that row back.
 */
export const GONE_MAX = 1000;

/** Which was written later: above 0, `a`; 0, they are one write. */
export const compare = (a: Clock, b: Clock): number =>
  a.at - b.at || a.n - b.n || (a.by === b.by ? 0 : a.by > b.by ? 1 : -1);

/** The clock of a change made here at `wall`: later than every clock seen. */
export function tick(seen: Pick<Clock, 'at' | 'n'> | null, wall: number, by: string): Clock {
  if (seen === null || wall > seen.at) return { at: wall, n: 0, by };
  return seen.n < COUNT_MAX ? { at: seen.at, n: seen.n + 1, by } : { at: seen.at + 1, n: 0, by };
}

// -------------------------------------------------------------------------------- the kinds

export type SharedKind = 'setting' | 'prompt' | 'group' | 'mark';

/** As a table here has it: its value as JSON, and when it was last changed. */
interface Here {
  value: string;
  at: number;
}

interface Shelf {
  /** Whether this one is copied at all. */
  may(key: string): boolean;
  /** Everything here that is; null: here, but not to be copied as it stands. */
  read(db: Db): Map<string, Here | null>;
  /**
   * Writes one another computer sent, and gives its value as it is kept here: `waits`, when it names
   * a project this computer does not have yet, and nothing was written. What does not fit is thrown,
   * also of one that waits (SettingsError and the like).
   */
  put(db: Db, key: string, value: unknown, now: number): { value: string; waits: boolean };
  drop(db: Db, key: string, now: number): void;
}

const ID = /^[\w-]{1,64}$/;
const object = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
const moment = (value: unknown, now: number): number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? Math.min(value, now) : now;

/** A repository as a shared row names it: `r:github.com/owner/repo`. */
const REMOTE = /^r:[\w.:-]{1,200}\/[^\s\p{C}]{1,300}$/u;

/** A project's id is one computer's own; its repository's address is the same on all. */
function remotes(db: Db): { of: Map<string, string>; id: Map<string, string> } {
  const rows = db
    .select({ id: t.projects.id, host: t.projects.forgeHost, path: t.projects.repoPath })
    .from(t.projects)
    .all()
    .flatMap(({ id, host, path }) => (host && path ? [{ id, remote: `r:${host}/${path}` }] : []));
  return {
    of: new Map(rows.map((r) => [r.id, r.remote])),
    id: new Map(rows.map((r) => [r.remote, r.id])),
  };
}

const settings: Shelf = {
  may: (key) => settingOf(key)?.of === 'person',
  read: (db) =>
    new Map(
      db
        .select()
        .from(t.settings)
        .all()
        .flatMap(({ key, value, updatedAt }): [string, Here | null][] => {
          const def = settingOf(key);
          if (def?.of !== 'person') return [];
          try {
            checkSetting(def, JSON.parse(value), true);
            return [[key, { value, at: updatedAt }]];
          } catch {
            return [[key, null]];
          }
        }),
    ),
  put(db, key, value) {
    const def = settingOf(key);
    if (!def) throw new SettingsError(`no setting ${key}`);
    const kept = checkSetting(def, value, true);
    setSettings(db, { [key]: kept } as SettingsPatch);
    return { value: JSON.stringify(kept), waits: false };
  },
  drop: (db, key) => void resetSettings(db, [key]),
};

const prompts: Shelf = {
  may: (key) => ID.test(key),
  read(db) {
    const projects = remotes(db);
    return new Map(
      db
        .select()
        .from(t.savedPrompts)
        .all()
        .map((row): [string, Here | null] => {
          const scope = row.scope === SAVED_EVERYWHERE ? row.scope : projects.of.get(row.scope);
          if (scope === undefined) return [row.id, null];
          const { name, text, createdAt } = row;
          const value = JSON.stringify({ name, text, scope, createdAt });
          return [row.id, { value, at: row.updatedAt }];
        }),
    );
  },
  put(db, key, value, now) {
    const v = object(value);
    const { name = '', text = '' } = checkSavedPrompt(db, {
      name: plainText(v.name, SAVED_NAME_MAX),
      text: blockText(v.text) ?? '',
    });
    const createdAt = moment(v.createdAt, now);
    const said = JSON.stringify({ name, text, scope: v.scope, createdAt });
    if (v.scope === SAVED_EVERYWHERE) {
      putSavedPrompt(db, { id: key, name, text, scope: SAVED_EVERYWHERE, createdAt }, now);
      return { value: said, waits: false };
    }
    if (typeof v.scope !== 'string' || !REMOTE.test(v.scope)) {
      throw new SavedPromptError('scope: everywhere or a repository');
    }
    const scope = remotes(db).id.get(v.scope);
    if (scope !== undefined) putSavedPrompt(db, { id: key, name, text, scope, createdAt }, now);
    return { value: said, waits: scope === undefined };
  },
  drop(db, key) {
    if (prompts.read(db).has(key)) deleteSavedPrompt(db, key);
  },
};

const groups: Shelf = {
  may: (key) => ID.test(key),
  read(db) {
    const projects = remotes(db);
    return new Map(
      db
        .select()
        .from(t.sessionGroups)
        .all()
        .map((row): [string, Here | null] => {
          const project = row.projectKey.startsWith('p:')
            ? projects.of.get(row.projectKey.slice(2))
            : row.projectKey;
          if (project === undefined || row.parentId !== null) return [row.id, null];
          const { name, position, createdAt } = row;
          const value = JSON.stringify({ name, project, position, createdAt });
          return [row.id, { value, at: row.updatedAt }];
        }),
    );
  },
  put(db, key, value, now) {
    const v = object(value);
    const name = groupName(v.name);
    const project = typeof v.project === 'string' ? v.project : '';
    const folder = project.startsWith('f:');
    if (!folder && !REMOTE.test(project)) {
      throw new GroupError('project: a repository or a folder name');
    }
    const position =
      typeof v.position === 'number' && Number.isInteger(v.position)
        ? Math.max(0, Math.min(v.position, 10_000))
        : 0;
    const createdAt = moment(v.createdAt, now);
    const id = folder ? null : remotes(db).id.get(project);
    if (id !== undefined) {
      const projectKey = id === null ? project : `p:${id}`;
      putGroup(db, { id: key, projectKey, name, position, createdAt }, now);
    }
    return {
      value: JSON.stringify({ name, project, position, createdAt }),
      waits: id === undefined,
    };
  },
  drop(db, key, now) {
    if (groups.read(db).has(key)) removeGroup(db, key, now);
  },
};

/** When the home pane was last read; the other marks are a computer's or a session's. */
const marks: Shelf = {
  may: (key) => key === 'home',
  read: (db) =>
    new Map(
      db
        .select()
        .from(t.ownerMarks)
        .where(eq(t.ownerMarks.name, 'home'))
        .all()
        .map((row) => [row.name, { value: JSON.stringify(row.at), at: row.at }]),
    ),
  put(db, key, value, now) {
    if (typeof value !== 'number') throw new SettingsError('a time');
    // Never later than now here: a clock ahead would keep what is new from showing.
    const at = moment(value, now);
    db.insert(t.ownerMarks)
      .values({ name: key, at })
      .onConflictDoUpdate({ target: t.ownerMarks.name, set: { at } })
      .run();
    return { value: JSON.stringify(at), waits: false };
  },
  drop() {},
};

const SHELVES: Readonly<Record<SharedKind, Shelf>> = {
  setting: settings,
  prompt: prompts,
  group: groups,
  mark: marks,
};
const KINDS = Object.keys(SHELVES) as SharedKind[];
const isKind = (value: unknown): value is SharedKind => KINDS.some((kind) => kind === value);

/** Whether a row of this kind and key is one that is copied; every other is refused, both ways. */
export const isShared = (kind: unknown, key: unknown): boolean =>
  isKind(kind) && typeof key === 'string' && SHELVES[kind].may(key);

/** What `run` gives; null when what came does not fit, as this build has it. */
function fitting<T>(run: () => T): T | null {
  try {
    return run();
  } catch (error) {
    if ([SettingsError, SavedPromptError, GroupError].some((no) => error instanceof no))
      return null;
    throw error;
  }
}

// ------------------------------------------------------------------------- what changed here

type Row = typeof t.sharedRows.$inferSelect;

/** The last place given in this store. A restored store goes on past every place it ever gave. */
export const topSeq = (db: Db): number =>
  db
    .select({ top: max(t.sharedRows.seq) })
    .from(t.sharedRows)
    .get()?.top ?? 0;

function keep(db: Db, row: Omit<Row, 'seq'>, now: number): void {
  const seq = Math.max(topSeq(db) + 1, now);
  const { kind, key, ...rest } = row;
  db.insert(t.sharedRows)
    .values({ kind, key, ...rest, seq })
    .onConflictDoUpdate({ target: [t.sharedRows.kind, t.sharedRows.key], set: { ...rest, seq } })
    .run();
}

const latest = (rows: readonly Row[]): Pick<Clock, 'at' | 'n'> | null =>
  rows.reduce<Pick<Clock, 'at' | 'n'> | null>(
    (last, { at, n }) => (last && (last.at - at || last.n - n) >= 0 ? last : { at, n }),
    null,
  );

/** What reconcile writes: a copy, a tombstone, or one that waited and can be written now. */
interface Change {
  kind: SharedKind;
  key: string;
  what: 'here' | 'gone' | 'ready';
  /** `here`: as it is; `ready`: as it was sent. */
  value: string | null;
  at: number;
}

function changesHere(db: Db, rows: readonly Row[], now: number): Change[] {
  const projects = rows.some((row) => row.waits) ? remotes(db).id : null;
  return KINDS.flatMap((kind) => {
    const shelf = SHELVES[kind];
    const here = shelf.read(db);
    const known = new Map(rows.filter((r) => r.kind === kind).map((r) => [r.key, r]));
    const changes: Change[] = [];
    for (const [key, one] of here) {
      const row = known.get(key);
      const same = row !== undefined && !row.gone && row.value === one?.value;
      if (one !== null && shelf.may(key) && !same) {
        changes.push({ kind, key, what: 'here', value: one.value, at: Math.min(one.at, now) });
      }
    }
    for (const [key, { gone, waits, value }] of known) {
      if (gone || here.has(key) || !shelf.may(key)) continue;
      if (!waits) changes.push({ kind, key, what: 'gone', value: null, at: now });
      else {
        // It named a project this computer did not have: perhaps it does now.
        const { project, scope } = object(JSON.parse(value ?? 'null'));
        if (projects?.has(String(project ?? scope))) {
          changes.push({ kind, key, what: 'ready', value, at: now });
        }
      }
    }
    return changes;
  });
}

/**
 * Notes what was changed here since the last time, by whichever process: a row for each that is new
 * or another, a tombstone for each that is gone. `self`: this computer's id. How many. The store is
 * only read while there is nothing to note.
 */
export function reconcile(db: Db, self: string, now = Date.now()): number {
  const find = () => {
    const rows = db.select().from(t.sharedRows).all();
    return { rows, changes: changesHere(db, rows, now) };
  };
  if (find().changes.length === 0) return 0;
  return atomic(db, () => {
    const { rows, changes } = find();
    const seen = latest(rows);
    for (const { kind, key, what, value, at } of changes) {
      if (what === 'ready') {
        const row = and(eq(t.sharedRows.kind, kind), eq(t.sharedRows.key, key));
        const put = fitting(() => SHELVES[kind].put(db, key, JSON.parse(value ?? 'null'), now));
        // One that does not fit after all would be found again each time: it goes.
        if (put === null) db.delete(t.sharedRows).where(row).run();
        else {
          const waits = put.waits ? 1 : 0;
          db.update(t.sharedRows).set({ value: put.value, waits }).where(row).run();
        }
        continue;
      }
      const gone = what === 'gone' ? 1 : 0;
      keep(db, { kind, key, value, gone, waits: 0, ...tick(seen, at, self) }, now);
    }
    return changes.length;
  });
}

// ------------------------------------------------------------------------------- both ways

/** The most of one message. */
export const ROWS_MAX = 200;
const BYTES_MAX = 1024 * 1024;

export interface Outgoing {
  rows: SharedRow[];
  /** The place of the last of them, or of the last row there is. */
  to: number;
  more: boolean;
}

/** This computer's rows past a place, in their order; what is not copied stays out. */
export function rowsAfter(db: Db, after: number): Outgoing {
  const found = db
    .select()
    .from(t.sharedRows)
    .where(gt(t.sharedRows.seq, after))
    .orderBy(asc(t.sharedRows.seq))
    .limit(ROWS_MAX + 1)
    .all();
  const rows: SharedRow[] = [];
  let to = after;
  let bytes = 0;
  let taken = 0;
  for (const { kind, key, value, gone, at, n, by, seq } of found.slice(0, ROWS_MAX)) {
    bytes += value?.length ?? 0;
    if (taken > 0 && bytes > BYTES_MAX) break;
    taken++;
    to = seq;
    if (!isShared(kind, key)) continue;
    const row = { kind, key, at, n, by };
    rows.push(
      gone ? { ...row, value: null, gone: true } : { ...row, value: JSON.parse(value ?? 'null') },
    );
  }
  return { rows, to, more: taken < found.length };
}

/** A row as it came; null when it is none, or none that is copied. */
export function readSharedRow(value: unknown, now = Date.now()): SharedRow | null {
  const v = object(value);
  const { kind, key, at, n, by } = v;
  if (!isShared(kind, key) || !isComputerId(by)) return null;
  if (typeof at !== 'number' || !Number.isInteger(at) || at < 0) return null;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > COUNT_MAX) return null;
  const time = at > now + AHEAD_MAX ? now : at;
  const row = { kind: String(kind), key: String(key), at: time, n, by };
  return v.gone === true ? { ...row, value: null, gone: true } : { ...row, value: v.value ?? null };
}

/**
 * Takes the rows another computer sent, each when its clock is later than the one here: the same
 * row twice, or an older one, changes nothing. Whether it may send any is its caller's to know
 * (src/server/link/shared.ts). How many were taken.
 */
export function takeRows(
  db: Db,
  given: readonly unknown[],
  { now = Date.now() }: { now?: number } = {},
): number {
  return atomic(db, () => {
    let taken = 0;
    let waiting = numberOf(db, eq(t.sharedRows.waits, 1));
    for (const one of given) {
      const row = readSharedRow(one, now);
      if (row === null || !isKind(row.kind)) continue;
      const { kind, key, at, n, by } = row;
      const known = db
        .select()
        .from(t.sharedRows)
        .where(and(eq(t.sharedRows.kind, kind), eq(t.sharedRows.key, key)))
        .get();
      if (known && compare(known, row) >= 0) continue;
      const shelf = SHELVES[kind];
      const clock = { at, n, by };
      if (row.gone) {
        shelf.drop(db, key, now);
        keep(db, { kind, key, value: null, gone: 1, waits: 0, ...clock }, now);
      } else {
        const put = fitting(() => shelf.put(db, key, row.value, now));
        // Not as this build has it, or one too many: left as it was here.
        if (put === null || (put.waits && !known?.waits && waiting >= WAITING_MAX)) continue;
        const waits = put.waits ? 1 : 0;
        keep(db, { kind, key, value: put.value, gone: 0, waits, ...clock }, now);
        waiting += waits;
      }
      waiting -= known?.waits ?? 0;
      taken++;
    }
    if (taken > 0) dropOldestGone(db);
    return taken;
  });
}

const numberOf = (db: Db, which: SQL): number =>
  db.select({ n: count() }).from(t.sharedRows).where(which).get()?.n ?? 0;

/** Of what is gone the last GONE_MAX stay. */
function dropOldestGone(db: Db): void {
  const gone = eq(t.sharedRows.gone, 1);
  const oldest = db
    .select({ seq: t.sharedRows.seq })
    .from(t.sharedRows)
    .where(gone)
    .orderBy(desc(t.sharedRows.seq))
    .limit(1)
    .offset(GONE_MAX - 1)
    .get();
  if (oldest)
    db.delete(t.sharedRows)
      .where(and(gone, lt(t.sharedRows.seq, oldest.seq)))
      .run();
}

// ------------------------------------------------------------------- how far each has the other

export interface Place {
  /** How far this computer has the other one's rows, by the other's places. */
  got: number;
  /** How far the other one said it has this computer's. */
  sent: number;
}

/**
 * How far this computer and a linked one are. One that may do more here than when its rows were
 * last taken is heard from the start: some of them may have been left out.
 */
export function placeOf(db: Db, computer: string, level: ComputerLevel): Place {
  const row = db.select().from(t.sharedSeen).where(eq(t.sharedSeen.computerId, computer)).get();
  if (!row) return { got: 0, sent: 0 };
  const more = raises(row.level as ComputerLevel, level);
  return { got: more ? 0 : row.got, sent: row.sent };
}

export function setPlace(db: Db, computer: string, place: Place, level: ComputerLevel): void {
  db.insert(t.sharedSeen)
    .values({ computerId: computer, ...place, level })
    .onConflictDoUpdate({ target: t.sharedSeen.computerId, set: { ...place, level } })
    .run();
}

/**
 * The link is over. What waits here for a project may be that computer's alone, whatever it says of
 * who wrote it: all of it goes, and those still linked are heard from the start, so theirs is back.
 */
export function forgetPlace(db: Db, computer: string): void {
  atomic(db, () => {
    db.delete(t.sharedSeen).where(eq(t.sharedSeen.computerId, computer)).run();
    const waits = eq(t.sharedRows.waits, 1);
    if (numberOf(db, waits) === 0) return;
    db.delete(t.sharedRows).where(waits).run();
    db.update(t.sharedSeen).set({ got: 0 }).run();
  });
}
