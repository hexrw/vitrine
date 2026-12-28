// The computers linked with this one (docs/computers.md): what the gate finds a computer's request
// in (src/server/gate.ts), what each may do here, and the record of what crossed the link.
//
// A link is two keys, one per direction, each 32 random bytes. The computer that is called keeps
// only the SHA-256, in the store, as for a device's token (devices.ts). The one that calls keeps the
// key itself in the data folder's `links.json` (0600): outside the store, so neither a backup nor
// the Data page holds it. A key lets nobody in when its row is revoked, was made under another id
// than this computer's (a store restored on another one), or was not used for KEY_IDLE_DAYS.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { and, desc, eq, gt, inArray, isNull, ne } from 'drizzle-orm';
import type {
  Computer,
  ComputerAction,
  ComputerActRecord,
  ComputerLevel,
  MachineKind,
} from '../shared/types.ts';
import { isComputerId, knownComputerId } from './computer.ts';
import { atomic, type Db, newId } from './db.ts';
import { SEEN_EVERY_MS, tokenHash } from './devices.ts';
import { homeDir } from './paths.ts';
import * as t from './schema.ts';

/** A key unused this long lets nobody in; the computers are linked again. */
export const KEY_IDLE_DAYS = 30;
const DAY = 86_400_000;

/** Each level holds what the ones before it do. */
export const LEVELS: readonly ComputerLevel[] = ['look', 'work', 'host'];
export const isLevel = (value: unknown): value is ComputerLevel =>
  (LEVELS as readonly unknown[]).includes(value);
/** Whether `to` lets a computer do more than `from` (null: a level this build does not know). */
export const raises = (from: ComputerLevel | null, to: ComputerLevel): boolean =>
  from === null || LEVELS.indexOf(to) > LEVELS.indexOf(from);

export interface LinkedRow {
  /** Its own id. */
  id: string;
  name: string;
  kind: MachineKind;
  /** Where this computer reaches it; null when it cannot. */
  url: string | null;
  /** What it may do here; null when what is stored is none this build knows: nothing. */
  level: ComputerLevel | null;
  /** Whether it holds a key to this computer. */
  callsHere: boolean;
  pairedAt: number;
  lastSeenAt: number | null;
  revokedAt: number | null;
}

type Row = typeof t.computers.$inferSelect;

const toLinked = (row: Row): LinkedRow => ({
  id: row.id,
  name: row.name,
  kind: row.kind === 'server' ? 'server' : 'own',
  url: row.url,
  level: isLevel(row.level) ? row.level : null,
  callsHere: row.keyHash !== null,
  pairedAt: row.pairedAt,
  lastSeenAt: row.lastSeenAt,
  revokedAt: row.revokedAt,
});

/** A key as it crosses the link once, as the computers are linked. */
export const makeKey = (): string => randomBytes(32).toString('base64url');
export const isKey = (value: unknown): value is string =>
  typeof value === 'string' && /^[\w-]{43}$/.test(value);

/** What a computer sends with each request: who it is and its key, in `Authorization`. */
export const KEY_SCHEME = 'Vitrine-Computer';
export const keyHeader = (selfId: string, key: string): string => `${KEY_SCHEME} ${selfId}.${key}`;

/** Whether an Authorization header is meant as a computer's, well made or not. */
export const isKeyHeader = (header: string | null): header is string =>
  header !== null && /^\s*vitrine-computer(?![\w-])/i.test(header);

/** The id and the key of one; null when it is not well made. */
export function readKeyHeader(header: string): { id: string; key: string } | null {
  const match = /^vitrine-computer +([0-9a-f-]{36})\.([\w-]{43})$/i.exec(header);
  const [, id, key] = match ?? [];
  return isComputerId(id) && isKey(key) ? { id, key } : null;
}

/** Links a computer, or links it anew: `key` is the one it will call with, null when it may not. */
export function saveComputer(
  db: Db,
  {
    computer,
    selfId,
    key,
    level = 'look',
    now = Date.now(),
  }: {
    computer: Pick<Computer, 'id' | 'name' | 'kind' | 'url'>;
    selfId: string;
    key: string | null;
    level?: ComputerLevel;
    now?: number;
  },
): LinkedRow {
  const row = {
    selfId,
    name: computer.name,
    kind: computer.kind,
    url: computer.url,
    keyHash: key === null ? null : tokenHash(key),
    level,
    pairedAt: now,
    lastSeenAt: null,
    revokedAt: null,
  };
  db.insert(t.computers)
    .values({ id: computer.id, ...row })
    .onConflictDoUpdate({ target: t.computers.id, set: row })
    .run();
  return toLinked({ id: computer.id, ...row });
}

/** Rows that count: not revoked, and made while this computer had the id it has. */
const live = (db: Db, selfId: string) =>
  db
    .select()
    .from(t.computers)
    .where(and(isNull(t.computers.revokedAt), eq(t.computers.selfId, selfId)))
    .orderBy(t.computers.pairedAt, t.computers.id);

/** The computers linked now, the first linked first; none when this one has no id (yet). */
export function linkedComputers(db: Db, selfId = knownComputerId()): LinkedRow[] {
  return selfId === null ? [] : live(db, selfId).all().map(toLinked);
}

/** How many rows were made while this computer had another id: a store restored from elsewhere. */
export function linksOfAnother(db: Db, selfId = knownComputerId()): number {
  return db
    .select({ selfId: t.computers.selfId })
    .from(t.computers)
    .where(isNull(t.computers.revokedAt))
    .all()
    .filter((row) => row.selfId !== selfId).length;
}

/** Until when its key lets a computer in, unless it is used. */
export const keyExpiresAt = (row: Pick<LinkedRow, 'pairedAt' | 'lastSeenAt'>): number =>
  (row.lastSeenAt ?? row.pairedAt) + KEY_IDLE_DAYS * DAY;

/**
 * The linked computer that calls with this id and key; null for none. Every live row's hash is
 * compared, in constant time and to the end, so the time taken says nothing about which one, or how
 * much of one, matched (as findDevice).
 */
export function findComputer(
  db: Db,
  id: string,
  key: string,
  { now = Date.now(), selfId = knownComputerId() }: { now?: number; selfId?: string | null } = {},
): LinkedRow | null {
  if (selfId === null) return null;
  const given = Buffer.from(tokenHash(key), 'hex');
  let found: Row | null = null;
  for (const row of live(db, selfId).all()) {
    const stored = Buffer.from(row.keyHash ?? '', 'hex');
    const same = stored.byteLength === given.byteLength && timingSafeEqual(stored, given);
    if (same && row.id === id) found = row;
  }
  return found === null || now > keyExpiresAt(found) ? null : toLinked(found);
}

/** Notes that a computer called: written at most once a minute. */
export function touchComputer(db: Db, id: string, now = Date.now()): void {
  const row = db.select().from(t.computers).where(eq(t.computers.id, id)).get();
  if (!row || (row.lastSeenAt !== null && now - row.lastSeenAt < SEEN_EVERY_MS)) return;
  db.update(t.computers).set({ lastSeenAt: now }).where(eq(t.computers.id, id)).run();
}

/**
 * What a linked computer says of itself now: its name and kind follow it. Its address never does:
 * the key would go wherever the other computer said.
 */
export function updateComputer(
  db: Db,
  id: string,
  { name, kind }: Pick<Computer, 'name' | 'kind'>,
): boolean {
  const row = db.select().from(t.computers).where(eq(t.computers.id, id)).get();
  if (!row || (row.name === name && row.kind === kind)) return false;
  db.update(t.computers).set({ name, kind }).where(eq(t.computers.id, id)).run();
  return true;
}

/** What a linked computer may do here from now on; false when no such computer is linked. */
export function setComputerLevel(
  db: Db,
  id: string,
  level: ComputerLevel,
  selfId = knownComputerId(),
): boolean {
  if (selfId === null) return false;
  const done = db
    .update(t.computers)
    .set({ level })
    .where(
      and(eq(t.computers.id, id), eq(t.computers.selfId, selfId), isNull(t.computers.revokedAt)),
    )
    .run();
  return done.changes > 0;
}

/** Ends a link here: its key lets nobody in, and this computer's key to it is gone. */
export function revokeComputer(db: Db, id: string, now = Date.now()): boolean {
  dropLinkKey(id);
  const done = db
    .update(t.computers)
    .set({ revokedAt: now, keyHash: null })
    .where(and(eq(t.computers.id, id), isNull(t.computers.revokedAt)))
    .run();
  return done.changes > 0;
}

// ------------------------------------------------------------------ the keys this computer holds

export const linksFile = (home = homeDir()): string => join(home, 'links.json');

/** The keys this computer calls the others with, by their ids. */
function readLinks(home?: string): Record<string, string> {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(linksFile(home), 'utf8'));
  } catch {
    return {};
  }
  if (typeof value !== 'object' || value === null) return {};
  const keys = (value as { keys?: unknown }).keys;
  if (typeof keys !== 'object' || keys === null) return {};
  return Object.fromEntries(
    Object.entries(keys).filter((entry) => isComputerId(entry[0]) && isKey(entry[1])),
  );
}

/** Written whole to a file of its own (0600), then renamed over the old one. */
function writeLinks(keys: Record<string, string>, home?: string): void {
  const path = linksFile(home);
  const temporary = `${path}.${process.pid}.tmp`;
  rmSync(temporary, { force: true });
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    writeSync(fd, `${JSON.stringify({ keys }, null, 2)}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, path);
}

/** The key this computer calls another with; null when it holds none. */
export const linkKey = (id: string, home?: string): string | null => readLinks(home)[id] ?? null;

export function saveLinkKey(id: string, key: string, home?: string): void {
  writeLinks({ ...readLinks(home), [id]: key }, home);
}

export function dropLinkKey(id: string, home?: string): void {
  const { [id]: gone, ...rest } = readLinks(home);
  if (gone !== undefined) writeLinks(rest, home);
}

// ------------------------------------------------------------------ what crossed the link

/** The last reads kept of each computer, each way; a read made again this soon is the same visit. */
export const VISITS_KEPT = 20;
export const SAME_VISIT_MS = 60_000;

/** A read this long after the last one is another visit. */
export const VISIT_MS = 5 * 60_000;
const VISITS_REMEMBERED = 500;

/**
 * Which reads begin a visit: a page asks for a session's parts every few seconds, and the record
 * has one line for it (recordComputerAction), also when it stays open for an hour.
 */
export class Visits {
  readonly #last = new Map<string, number>();

  /** Whether a read about this session (null: about none) begins one. */
  begins(computer: string, sessionId: string | null, now: number): boolean {
    const key = `${computer}\n${sessionId ?? ''}`;
    const before = this.#last.get(key);
    // Put last, so that the ones let go of are those nobody has asked about for the longest.
    this.#last.delete(key);
    this.#last.set(key, now);
    for (const oldest of this.#last.keys()) {
      if (this.#last.size <= VISITS_REMEMBERED) break;
      this.#last.delete(oldest);
    }
    return before === undefined || now - before >= VISIT_MS;
  }
}

export type ComputerActed = Omit<ComputerAction, 'sessionId'> & {
  computerId: string;
  sessionId?: string | null;
};

/** Records what one computer asked of the other: a write each time, a read as one line per visit. */
export function recordComputerAction(db: Db, acted: ComputerActed): void {
  const row = { ...acted, sessionId: acted.sessionId ?? null };
  if (acted.method !== 'GET') {
    db.insert(t.computerActions)
      .values({ id: newId(), ...row })
      .run();
    return;
  }
  atomic(db, () => {
    const before = db
      .select()
      .from(t.computerActions)
      .where(
        and(
          eq(t.computerActions.computerId, acted.computerId),
          eq(t.computerActions.method, 'GET'),
          eq(t.computerActions.direction, acted.direction),
        ),
      )
      .orderBy(desc(t.computerActions.at))
      .all();
    const last = before.find((a) => a.path === acted.path && a.status === acted.status);
    if (last && acted.at - last.at < SAME_VISIT_MS) return;
    db.insert(t.computerActions)
      .values({ id: newId(), ...row })
      .run();
    const past = before.slice(VISITS_KEPT - 1).map((a) => a.id);
    if (past.length > 0) {
      db.delete(t.computerActions).where(inArray(t.computerActions.id, past)).run();
    }
  });
}

/** What crossed the link with a computer, both ways, newest first. */
export function computerActions(db: Db, id: string, limit = 20): ComputerAction[] {
  return db
    .select()
    .from(t.computerActions)
    .where(eq(t.computerActions.computerId, id))
    .orderBy(desc(t.computerActions.at), desc(t.computerActions.id))
    .limit(limit)
    .all()
    .map(({ at, direction, method, path, sessionId, status }) => ({
      at,
      direction: direction === 'out' ? 'out' : 'in',
      method,
      path,
      sessionId,
      status,
    }));
}

/** How far back a session's Activity names what came from another computer, and how much of it. */
const ACTS_DAYS = 30;
const ACTS_MAX = 100;

/** What was done to a session here from linked computers, by its ids (Claude's and Vitrine's). */
export function actsFromComputers(
  db: Db,
  sessionIds: readonly string[],
  now = Date.now(),
): ComputerActRecord[] {
  const names = new Map(
    db
      .select({ id: t.computers.id, name: t.computers.name })
      .from(t.computers)
      .all()
      .map(({ id, name }) => [id, name]),
  );
  if (names.size === 0 || sessionIds.length === 0) return [];
  return db
    .select()
    .from(t.computerActions)
    .where(
      and(
        inArray(t.computerActions.computerId, [...names.keys()]),
        gt(t.computerActions.at, now - ACTS_DAYS * DAY),
        eq(t.computerActions.direction, 'in'),
        ne(t.computerActions.method, 'GET'),
        inArray(t.computerActions.sessionId, [...sessionIds]),
      ),
    )
    .orderBy(desc(t.computerActions.at), desc(t.computerActions.id))
    .limit(ACTS_MAX)
    .all()
    .map(({ id, at, computerId, method, path, status }) => ({
      id,
      at,
      computer: names.get(computerId) ?? '',
      method,
      path,
      status,
    }));
}

/** The gate's view of the store (src/server/gate.ts, ComputerBook). */
export const computerBook = (db: Db, now: () => number = Date.now) => ({
  find: (id: string, key: string) => findComputer(db, id, key, { now: now() }),
  seen: (id: string) => touchComputer(db, id, now()),
});

// ------------------------------------------------------------------ vitrine doctor

const agoText = (ms: number): string => {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 90) return minutes === 0 ? 'just now' : `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
};

/**
 * `vitrine doctor`'s lines on linked computers, the first under `computers`: each with whether this
 * one reaches it and when it last asked here; then what makes a link count for nothing, and a file
 * of keys that others can read.
 */
export function computersDoctor(db: Db, now = Date.now(), home?: string): string[] {
  const selfId = knownComputerId(home);
  const linked = linkedComputers(db, selfId);
  const lines = linked.map((row) => {
    const reached =
      row.url === null
        ? 'sees this computer, not seen from here'
        : linkKey(row.id, home) === null
          ? `${row.url}, NOT reached: its key is gone, link the two again`
          : row.url;
    const asked = !row.callsHere
      ? 'does not see this computer'
      : now > keyExpiresAt(row)
        ? `let in no more: it did not ask for ${KEY_IDLE_DAYS} days`
        : row.lastSeenAt === null
          ? 'has not asked here yet'
          : `asked here ${agoText(now - row.lastSeenAt)}`;
    return `${row.name}: ${reached}; ${asked}`;
  });
  const others = linksOfAnother(db, selfId);
  if (others > 0) {
    lines.push(
      `${others} ${others === 1 ? 'link was' : 'links were'} made by another computer, whose store this was: NOT used, link them again`,
    );
  }
  const mode = linksFileMode(home);
  if (mode !== null && (mode & 0o077) !== 0) {
    lines.push(
      `${linksFile(home)} can be read by other accounts (mode ${mode.toString(8)}): chmod 600 it`,
    );
  }
  return lines.length > 0 ? lines : ['none linked'];
}

function linksFileMode(home?: string): number | null {
  try {
    return statSync(linksFile(home)).mode & 0o777;
  } catch {
    return null;
  }
}
