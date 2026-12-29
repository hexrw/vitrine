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
import { and, asc, eq, gt, max } from 'drizzle-orm';
import { SAVED_EVERYWHERE } from '../shared/saved-prompts.ts';
import { settingOf } from '../shared/settings-registry.ts';
import type { ComputerLevel, SettingsPatch, SharedRow } from '../shared/types.ts';
import { blockText, isComputerId, plainText } from './computer.ts';
import { raises } from './computers.ts';
import { atomic, type Db } from './db.ts';
import { deleteSavedPrompt, putSavedPrompt, SavedPromptError } from './saved-prompts.ts';
import * as t from './schema.ts';
import { GroupError, putGroup, removeGroup } from './session-groups.ts';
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
/** A clock further ahead than this is no clock. */
const AHEAD_MAX = 366 * 86_400_000;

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
   * Writes one another computer sent. Its value as it is kept here; null when it names a project
   * this computer does not have yet. What does not fit is thrown (SettingsError and the like).
   */
  put(db: Db, key: string, value: unknown, now: number): string | null;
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
    return JSON.stringify(kept);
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
    const name = plainText(v.name, 200);
    const text = blockText(v.text) ?? '';
    const createdAt = moment(v.createdAt, now);
    const scope =
      v.scope === SAVED_EVERYWHERE ? v.scope : remotes(db).id.get(String(v.scope ?? ''));
    if (scope === undefined) {
      if (typeof v.scope !== 'string' || !REMOTE.test(v.scope)) {
        throw new SavedPromptError('scope: everywhere or a repository');
      }
      return null;
    }
    const kept = putSavedPrompt(db, { id: key, name, text, scope: String(scope), createdAt }, now);
    return JSON.stringify({ name: kept.name, text: kept.text, scope: v.scope, createdAt });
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
    const project = typeof v.project === 'string' ? v.project : '';
    let projectKey = project;
    if (!project.startsWith('f:')) {
      if (!REMOTE.test(project)) throw new GroupError('project: a repository or a folder name');
      const id = remotes(db).id.get(project);
      if (id === undefined) return null;
      projectKey = `p:${id}`;
    }
    const position =
      typeof v.position === 'number' && Number.isInteger(v.position)
        ? Math.max(0, Math.min(v.position, 10_000))
        : 0;
    const createdAt = moment(v.createdAt, now);
    const kept = putGroup(db, { id: key, projectKey, name: v.name, position, createdAt }, now);
    return JSON.stringify({ name: kept.name, project, position, createdAt });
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
    return JSON.stringify(at);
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
        const kept = SHELVES[kind].put(db, key, JSON.parse(value ?? 'null'), now);
        if (kept === null) continue;
        db.update(t.sharedRows)
          .set({ value: kept, waits: 0 })
          .where(and(eq(t.sharedRows.kind, kind), eq(t.sharedRows.key, key)))
          .run();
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
  if (typeof at !== 'number' || !Number.isInteger(at) || at < 0 || at > now + AHEAD_MAX)
    return null;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > COUNT_MAX) return null;
  const row = { kind: String(kind), key: String(key), at, n, by };
  return v.gone === true ? { ...row, value: null, gone: true } : { ...row, value: v.value ?? null };
}

/**
 * Takes the rows another computer sent, each when its clock is later than the one here: the same
 * row twice, or an older one, changes nothing. `texts`: words the person will send to Claude are
 * taken from it, too (the saved prompts). How many were taken.
 */
export function takeRows(
  db: Db,
  given: readonly unknown[],
  { texts, now = Date.now() }: { texts: boolean; now?: number },
): number {
  return atomic(db, () => {
    let taken = 0;
    for (const one of given) {
      const row = readSharedRow(one, now);
      if (row === null || (row.kind === 'prompt' && !texts) || !isKind(row.kind)) continue;
      const { kind, key, at, n, by } = row;
      const known = db
        .select()
        .from(t.sharedRows)
        .where(and(eq(t.sharedRows.kind, kind), eq(t.sharedRows.key, key)))
        .get();
      if (known && compare(known, row) >= 0) continue;
      const shelf = SHELVES[kind];
      const clock = { at, n, by };
      try {
        if (row.gone) {
          shelf.drop(db, key, now);
          keep(db, { kind, key, value: null, gone: 1, waits: 0, ...clock }, now);
        } else {
          const kept = shelf.put(db, key, row.value, now);
          const value = kept ?? JSON.stringify(row.value);
          keep(db, { kind, key, value, gone: 0, waits: kept === null ? 1 : 0, ...clock }, now);
        }
        taken++;
      } catch (error) {
        // Not as this build has it: left as it was here.
        const fits = [SettingsError, SavedPromptError, GroupError].some(
          (no) => error instanceof no,
        );
        if (!fits) throw error;
      }
    }
    return taken;
  });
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

/** The link is over. */
export function forgetPlace(db: Db, computer: string): void {
  db.delete(t.sharedSeen).where(eq(t.sharedSeen.computerId, computer)).run();
}
