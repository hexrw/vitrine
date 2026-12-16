// Which icon a session or a project has: stored as JSON in its `icon` column, the session's own
// pick and the owner's apart, so "let the session choose" brings the session's pick back. The
// owner's choice wins and is never overwritten by the session (`vitrine icon` answers that it was
// kept). A project's icon is the owner's alone. What shows when none was chosen (the default) is
// src/shared/icons.ts's.
import { and, eq, gt, isNull, ne } from 'drizzle-orm';
import { iconName } from '../shared/icon-sets.ts';
import {
  defaultColor,
  ICON_COLORS,
  type IconColor,
  type IconSetter,
  isIconColor,
  stableHash,
} from '../shared/icons.ts';
import type { IconChoice } from '../shared/types.ts';
import { atomic, type Db } from './db.ts';
import * as t from './schema.ts';

interface Pick {
  name: string;
  color: IconColor;
  at: number;
}

interface Stored {
  agent?: Pick;
  owner?: Pick;
}

const pickOf = (v: unknown): Pick | undefined => {
  if (!v || typeof v !== 'object') return undefined;
  const { name, color, at } = v as Record<string, unknown>;
  return iconName(name) && isIconColor(color) && typeof name === 'string'
    ? { name, color, at: typeof at === 'number' ? at : 0 }
    : undefined;
};

function stored(json: string | null | undefined): Stored {
  if (!json) return {};
  try {
    const raw: unknown = JSON.parse(json);
    if (!raw || typeof raw !== 'object') return {};
    const { agent, owner } = raw as Record<string, unknown>;
    return { agent: pickOf(agent), owner: pickOf(owner) };
  } catch {
    return {};
  }
}

const write = (s: Stored): string | null => (s.agent || s.owner ? JSON.stringify(s) : null);

/** The icon a row shows: the owner's, else the session's own; null when neither chose one. */
export function chosenIcon(json: string | null | undefined): IconChoice | null {
  const s = stored(json);
  if (s.owner) return { name: s.owner.name, color: s.owner.color, by: 'owner' };
  if (s.agent) return { name: s.agent.name, color: s.agent.color, by: 'agent' };
  return null;
}

/** `{ icon }` when one was chosen, else nothing: an answer carries the field only when it has one. */
export function iconField(json: string | null | undefined): { icon?: IconChoice } {
  const icon = chosenIcon(json);
  return icon ? { icon } : {};
}

/** A choice to store: a valid name and a palette colour, or why not. */
export function checkChoice(name: unknown, color: unknown): string | null {
  if (!iconName(name)) return 'name: set:name from an offered set, such as lucide:bug';
  if (!isIconColor(color)) return `color: one of ${ICON_COLORS.join(', ')}`;
  return null;
}

/**
 * Sets a session's icon. The session's own (`agent`) never replaces the owner's: then 'kept' and
 * nothing changes. Throws on a name or colour that is not one (checkChoice first).
 */
export function setSessionIcon(
  db: Db,
  sessionId: string,
  choice: { name: string; color: string },
  by: IconSetter,
  now = Date.now(),
): 'set' | 'kept' | 'no-session' {
  const why = checkChoice(choice.name, choice.color);
  if (why) throw new Error(why);
  return atomic(db, () => {
    const row = db
      .select({ icon: t.sessions.icon })
      .from(t.sessions)
      .where(eq(t.sessions.id, sessionId))
      .get();
    if (!row) return 'no-session';
    const s = stored(row.icon);
    if (by === 'agent' && s.owner) return 'kept';
    s[by] = { name: choice.name, color: choice.color as IconColor, at: now };
    db.update(t.sessions)
      .set({ icon: write(s) })
      .where(eq(t.sessions.id, sessionId))
      .run();
    return 'set';
  });
}

/**
 * A terminal Vitrine runs moved on to another Claude session (/clear, a resume): its row keeps its
 * icon, carried to the new session when that one has none yet and is already known.
 */
export function carryIcon(db: Db, from: string | null, to: string): void {
  if (!from || from === to) return;
  atomic(db, () => {
    const old = db
      .select({ icon: t.sessions.icon })
      .from(t.sessions)
      .where(eq(t.sessions.id, from))
      .get();
    if (!old?.icon) return;
    db.update(t.sessions)
      .set({ icon: old.icon })
      .where(and(eq(t.sessions.id, to), isNull(t.sessions.icon)))
      .run();
  });
}

/** The owner lets go of their choice: the session's own pick shows again, else the default. */
export function letSessionChoose(db: Db, sessionId: string): 'set' | 'no-session' {
  return atomic(db, () => {
    const row = db
      .select({ icon: t.sessions.icon })
      .from(t.sessions)
      .where(eq(t.sessions.id, sessionId))
      .get();
    if (!row) return 'no-session';
    const { owner: _owner, ...rest } = stored(row.icon);
    db.update(t.sessions)
      .set({ icon: write(rest) })
      .where(eq(t.sessions.id, sessionId))
      .run();
    return 'set';
  });
}

/** The owner's icon for a project; null takes it back to the default. False: no such project. */
export function setProjectIcon(
  db: Db,
  projectId: string,
  choice: { name: string; color: string } | null,
  now = Date.now(),
): boolean {
  if (choice) {
    const why = checkChoice(choice.name, choice.color);
    if (why) throw new Error(why);
  }
  const icon = choice
    ? write({ owner: { name: choice.name, color: choice.color as IconColor, at: now } })
    : null;
  const done = db
    .update(t.projects)
    .set({ icon })
    .where(eq(t.projects.id, projectId))
    .returning({ id: t.projects.id })
    .all();
  return done.length > 0;
}

/** The colour a session's mark shows: its chosen icon's, else its default's (from its id). */
export const sessionColor = (row: { id: string; icon: string | null }) =>
  chosenIcon(row.icon)?.color ?? defaultColor(row.id);

/** How far back "recent" sessions of a project reach, for the colours they use. */
const RECENT_MS = 14 * 24 * 3600_000;

/**
 * The palette's colours, least used first by the project's recent sessions (chosen or default,
 * leaving `except` out). Ties go in the palette's order turned by `except` (the session asking),
 * so the first sessions of new projects are not all offered the same colours. Without a project:
 * every recent session.
 */
export function leastUsedColors(
  db: Db,
  projectId: string | null,
  except: string | null,
  now = Date.now(),
): IconColor[] {
  const rows = db
    .select({ id: t.sessions.id, icon: t.sessions.icon })
    .from(t.sessions)
    .where(
      and(
        projectId ? eq(t.sessions.projectId, projectId) : undefined,
        gt(t.sessions.updatedAt, now - RECENT_MS),
        except ? ne(t.sessions.id, except) : undefined,
      ),
    )
    .all();
  const used = new Map<string, number>();
  for (const row of rows) used.set(sessionColor(row), (used.get(sessionColor(row)) ?? 0) + 1);
  const n = ICON_COLORS.length;
  const turn = except ? stableHash(except) % n : 0;
  const place = (c: IconColor) => (ICON_COLORS.indexOf(c) - turn + n) % n;
  return [...ICON_COLORS].sort(
    (a, b) => (used.get(a) ?? 0) - (used.get(b) ?? 0) || place(a) - place(b),
  );
}

/** Titles of other sessions of the project, not ended and active within a day, with this icon. */
export function sameIconRunning(
  db: Db,
  sessionId: string,
  projectId: string | null,
  choice: { name: string; color: string },
  now = Date.now(),
): string[] {
  if (!projectId) return [];
  return db
    .select({ id: t.sessions.id, name: t.sessions.name, icon: t.sessions.icon })
    .from(t.sessions)
    .where(
      and(
        eq(t.sessions.projectId, projectId),
        ne(t.sessions.id, sessionId),
        ne(t.sessions.status, 'ended'),
        gt(t.sessions.updatedAt, now - 24 * 3600_000),
      ),
    )
    .all()
    .filter((r) => {
      const icon = chosenIcon(r.icon);
      return icon?.name === choice.name && icon.color === choice.color;
    })
    .map((r) => r.name?.trim() || r.id.slice(0, 8));
}
