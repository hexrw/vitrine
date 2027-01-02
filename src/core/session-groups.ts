// Groups the owner makes inside a project on the Sessions list (docs/sessions.md, "Groups"):
// named, ordered, with sessions in them, removed without touching their sessions. A group belongs
// to the list's project key (`p:<project id>`, or `f:<folder name>` for a folder no project
// holds); a hosted session is in one group at most. One level today: `parent_id` stays null and
// waits for nesting. Kept apart from hosted_sessions, which the daemon reads; a session removed
// drops its row here, and a row whose session is gone is never sent.
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { SessionGroup } from '../shared/types.ts';
import { atomic, type Db, newId } from './db.ts';
import * as t from './schema.ts';

/** What the owner asked for cannot be done: a bad name or key (400), a group that is gone (404). */
export class GroupError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

/** A group's name: one line, at most this long. */
export const GROUP_NAME_MAX = 80;
/** Past so many groups none is taken from a linked computer (putGroup). */
export const GROUPS_MAX = 500;

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it finds
const CONTROL = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;
const hasControl = (text: string) => new RegExp(CONTROL.source).test(text);

/** One line as kept: control and direction marks out, spaces folded, trimmed, cut. */
export const cleanLine = (raw: string, max: number): string =>
  raw.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();

/** A group's name as kept (cleanLine); GroupError when empty. */
export function groupName(raw: unknown): string {
  if (typeof raw !== 'string') throw new GroupError('expected a name');
  const name = cleanLine(raw, GROUP_NAME_MAX);
  if (!name) throw new GroupError('a group needs a name');
  return name;
}

/** The list's project key: `p:` and a project id, or `f:` and a folder's name. */
export function projectKey(raw: unknown): string {
  if (typeof raw !== 'string' || !/^[pf]:.{1,300}$/.test(raw) || hasControl(raw)) {
    throw new GroupError('expected a project key (p:<project id> or f:<folder name>)');
  }
  return raw;
}

type GroupRow = typeof t.sessionGroups.$inferSelect;

const toGroup = (r: GroupRow): SessionGroup => ({
  id: r.id,
  projectKey: r.projectKey,
  parentId: r.parentId,
  name: r.name,
  position: r.position,
  createdAt: r.createdAt,
});

/** Every group, by project, in each project's order. */
export function listGroups(db: Db): SessionGroup[] {
  return db
    .select()
    .from(t.sessionGroups)
    .orderBy(
      asc(t.sessionGroups.projectKey),
      asc(t.sessionGroups.position),
      asc(t.sessionGroups.createdAt),
    )
    .all()
    .map(toGroup);
}

function getGroup(db: Db, id: string): GroupRow {
  const row = db.select().from(t.sessionGroups).where(eq(t.sessionGroups.id, id)).get();
  if (!row) throw new GroupError(`no group ${id}`, 404);
  return row;
}

/** The group each of these hosted sessions is in, by hosted id; those in none are left out. */
export function groupMembership(db: Db, hostedIds: readonly string[]): Map<string, string> {
  if (hostedIds.length === 0) return new Map();
  const rows = db
    .select({ hostedId: t.sessionGroupMembers.hostedId, groupId: t.sessionGroupMembers.groupId })
    .from(t.sessionGroupMembers)
    .where(inArray(t.sessionGroupMembers.hostedId, [...hostedIds]))
    .all();
  return new Map(rows.map((r) => [r.hostedId, r.groupId]));
}

const ids = (raw: readonly unknown[]): string[] => [
  ...new Set(raw.filter((x): x is string => typeof x === 'string' && x.length > 0)),
];

/** Puts these sessions in `group` (one group each), or takes them out of theirs (null). */
export function setMembers(
  db: Db,
  sessions: readonly unknown[],
  group: string | null,
  now = Date.now(),
): void {
  const hosted = ids(sessions);
  atomic(db, () => {
    if (group !== null) getGroup(db, group);
    if (hosted.length === 0) return;
    if (group === null) {
      db.delete(t.sessionGroupMembers).where(inArray(t.sessionGroupMembers.hostedId, hosted)).run();
      return;
    }
    for (const hostedId of hosted) {
      db.insert(t.sessionGroupMembers)
        .values({ hostedId, groupId: group, addedAt: now })
        .onConflictDoUpdate({
          target: t.sessionGroupMembers.hostedId,
          set: { groupId: group, addedAt: now },
        })
        .run();
    }
  });
}

/** A session removed: its row goes. */
export function forgetMember(db: Db, hostedId: string): void {
  db.delete(t.sessionGroupMembers).where(eq(t.sessionGroupMembers.hostedId, hostedId)).run();
}

const projectRows = (db: Db, key: string) =>
  db
    .select()
    .from(t.sessionGroups)
    .where(and(eq(t.sessionGroups.projectKey, key), isNull(t.sessionGroups.parentId)))
    .orderBy(asc(t.sessionGroups.position), asc(t.sessionGroups.createdAt))
    .all();

/** Numbers a project's groups 0, 1, 2... in the order given. */
function number(db: Db, rows: readonly GroupRow[], now: number): void {
  rows.forEach((row, position) => {
    if (row.position === position) return;
    db.update(t.sessionGroups)
      .set({ position, updatedAt: now })
      .where(eq(t.sessionGroups.id, row.id))
      .run();
  });
}

/**
 * A new group in a project, last of its groups, with `sessions` moved into it. With `id` and
 * `position` it is a removed group put back where it was (Undo); an id in use is refused.
 */
export function createGroup(
  db: Db,
  input: {
    projectKey: unknown;
    name: unknown;
    sessions?: unknown;
    id?: unknown;
    position?: unknown;
  },
  now = Date.now(),
): SessionGroup {
  const key = projectKey(input.projectKey);
  const name = groupName(input.name);
  const id =
    input.id === undefined || input.id === null
      ? newId()
      : typeof input.id === 'string' && /^[\w-]{1,64}$/.test(input.id)
        ? input.id
        : null;
  if (!id) throw new GroupError('expected an id of letters, digits, - and _');
  const sessions = Array.isArray(input.sessions) ? input.sessions : [];
  return atomic(db, () => {
    if (db.select().from(t.sessionGroups).where(eq(t.sessionGroups.id, id)).get()) {
      throw new GroupError(`a group ${id} is there already`);
    }
    const rows = projectRows(db, key);
    const at =
      typeof input.position === 'number' && Number.isInteger(input.position)
        ? Math.max(0, Math.min(input.position, rows.length))
        : rows.length;
    db.insert(t.sessionGroups)
      .values({
        id,
        projectKey: key,
        parentId: null,
        name,
        position: at,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const created = getGroup(db, id);
    number(db, [...rows.slice(0, at), created, ...rows.slice(at)], now);
    setMembers(db, sessions, id, now);
    return toGroup(getGroup(db, id));
  });
}

/**
 * A group as a linked computer has it (src/core/shared-rows.ts): made, or changed to that. Its
 * place is the one given there; two groups at one place stand by when they were made.
 */
export function putGroup(
  db: Db,
  group: { id: string; projectKey: string; name: unknown; position: number; createdAt: number },
  now = Date.now(),
): SessionGroup {
  const { id, position, createdAt } = group;
  const fields = {
    projectKey: projectKey(group.projectKey),
    name: groupName(group.name),
    position,
    createdAt,
    updatedAt: now,
  };
  const known = db.select().from(t.sessionGroups).where(eq(t.sessionGroups.id, id)).get();
  const count = db.select({ n: sql<number>`count(*)` }).from(t.sessionGroups).get();
  if (!known && (count?.n ?? 0) >= GROUPS_MAX) {
    throw new GroupError(`at most ${GROUPS_MAX} groups from a linked computer`, 409);
  }
  db.insert(t.sessionGroups)
    .values({ id, parentId: null, ...fields })
    .onConflictDoUpdate({ target: t.sessionGroups.id, set: fields })
    .run();
  return toGroup(getGroup(db, id));
}

/** A group's new name. */
export function renameGroup(db: Db, id: string, name: unknown, now = Date.now()): SessionGroup {
  const next = groupName(name);
  return atomic(db, () => {
    getGroup(db, id);
    db.update(t.sessionGroups)
      .set({ name: next, updatedAt: now })
      .where(eq(t.sessionGroups.id, id))
      .run();
    return toGroup(getGroup(db, id));
  });
}

/**
 * A project's groups in the order of `order`; any of its groups `order` leaves out keep their
 * order after those named. Ids of other projects' groups are ignored.
 */
export function reorderGroups(
  db: Db,
  key: unknown,
  order: readonly unknown[],
  now = Date.now(),
): SessionGroup[] {
  const project = projectKey(key);
  const wanted = ids(order);
  return atomic(db, () => {
    const rows = projectRows(db, project);
    const named = wanted.flatMap((id) => rows.filter((r) => r.id === id));
    number(db, [...named, ...rows.filter((r) => !wanted.includes(r.id))], now);
    return projectRows(db, project).map(toGroup);
  });
}

/** Removes a group: its sessions go back to the project's top level, nothing else changes. */
export function removeGroup(
  db: Db,
  id: string,
  now = Date.now(),
): { group: SessionGroup; sessions: string[] } {
  return atomic(db, () => {
    const group = toGroup(getGroup(db, id));
    const sessions = db
      .select({ hostedId: t.sessionGroupMembers.hostedId })
      .from(t.sessionGroupMembers)
      .where(eq(t.sessionGroupMembers.groupId, id))
      .all()
      .map((r) => r.hostedId);
    db.delete(t.sessionGroupMembers).where(eq(t.sessionGroupMembers.groupId, id)).run();
    db.delete(t.sessionGroups).where(eq(t.sessionGroups.parentId, id)).run();
    db.delete(t.sessionGroups).where(eq(t.sessionGroups.id, id)).run();
    number(db, projectRows(db, group.projectKey), now);
    return { group, sessions };
  });
}
