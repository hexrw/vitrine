// The moves of this computer's sessions to linked ones, and of theirs to it, as they stand in the
// store (table `moves`; docs/computers.md, "Moving a session"): the row each step is written to
// before it is done, and what everything else asks of it. Whether a session is here is said by its
// moves alone: gone once the switch wrote the way to it (`post`), here again once a later move back
// has arrived. So the importers, the lists, the session daemon and the pages need one question each:
//
//   leftOut       sessions no importer reads: gone, or not arrived yet
//   notShown      sessions no list shows: the same, but one that starts here is shown, since it may
//                 ask something first (the folder trust dialog)
//   wakeRefusal   why a session may not start here now, in words
//   signpostOf    the way to a session that is gone
//
// The steps and what follows from each are src/core/move/plan.ts; who does them, src/server/move/.
import { and, desc, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import type { HostedSession, SessionMove, SessionMoved } from '../shared/types.ts';
import { linkedComputers } from './computers.ts';
import { atomic, type Db } from './db.ts';
import type { SessionArrival, SessionPack } from './move/pack.ts';
import {
  canCancel,
  canKeepHere,
  type MoveRecord,
  mayWakeHere,
  movingWords,
  type Signpost,
  type StepNumber,
  signpostWords,
} from './move/plan.ts';
import { realFolder } from './paths.ts';
import * as t from './schema.ts';

export type MoveRow = typeof t.moves.$inferSelect;
export type MovePatch = Partial<Omit<MoveRow, 'id' | 'sessionId' | 'direction'>>;

/** What was asked for as the move began, and what the steps have to remember. */
export interface MoveAsked {
  when: 'now' | 'wrap-up';
  /** The folder to make there: the working tree's root, or the plain folder's. */
  top: string;
  /** The session's folder here. */
  cwd: string;
  /** Where the repository comes from; null: in none, or it has no remote. */
  origin: string | null;
  take: string[];
  /** The folder's work stays: it was copied by hand. */
  leaveFolder: boolean;
  title: string;
  /** It ran when it was stopped for the move: an undo wakes it again. */
  ran?: boolean;
  /** When the prompt to wrap up was sent. */
  wrappedAt?: number;
  /** On the computer it comes to: the pack's own list, as announced. */
  list?: { name: string; size: number; sha256: string };
}

const OPEN = ['going', 'undoing'];

const json = <T>(text: string | null): T | null => {
  if (text === null) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
};

export const askedOf = (row: MoveRow): MoveAsked =>
  json<MoveAsked>(row.asked) ?? {
    when: 'now',
    top: '',
    cwd: '',
    origin: null,
    take: [],
    leaveFolder: false,
    title: '',
  };
/** The pack as far as it is made: each step adds its part, the last one makes it whole. */
export const packOf = (row: MoveRow): Partial<SessionPack> => json<SessionPack>(row.pack) ?? {};
export const arrivalOf = (row: MoveRow): SessionArrival | null => json(row.arrival);
export const keptOf = (row: MoveRow): string[] => json<string[]>(row.kept) ?? [];
export const isWhole = (pack: Partial<SessionPack>): pack is SessionPack =>
  pack.version !== undefined && pack.conversation !== undefined && pack.records !== undefined;

/** The part of a row the state machine knows (plan.ts). */
export const recordOf = (row: MoveRow): MoveRecord => ({
  id: row.id,
  sessionId: row.sessionId,
  computerId: row.computerId,
  count: row.count,
  state: row.state as MoveRecord['state'],
  step: row.step as StepNumber,
  there: row.there as MoveRecord['there'],
  why: row.why,
  startedAt: row.startedAt,
  at: row.at,
});

export const getMove = (db: Db, id: string): MoveRow | null =>
  db.select().from(t.moves).where(eq(t.moves.id, id)).get() ?? null;

export function insertMove(
  db: Db,
  move: MoveRecord,
  more: Pick<MoveRow, 'direction' | 'computerName'> & { asked: MoveAsked; allBytes?: number },
): MoveRow {
  const { asked, ...rest } = more;
  return db
    .insert(t.moves)
    .values({ ...move, ...rest, asked: JSON.stringify(asked) })
    .returning()
    .get();
}

/** Writes what is new of a move; `only`: the state it must still be in. False when it was not. */
export function setMove(
  db: Db,
  id: string,
  patch: MovePatch,
  only: Partial<Pick<MoveRow, 'state' | 'step' | 'there'>> = {},
): boolean {
  const holds = [
    eq(t.moves.id, id),
    ...(only.state === undefined ? [] : [eq(t.moves.state, only.state)]),
    ...(only.step === undefined ? [] : [eq(t.moves.step, only.step)]),
    ...(only.there === undefined
      ? []
      : [only.there === null ? isNull(t.moves.there) : eq(t.moves.there, only.there)]),
  ];
  return (
    db
      .update(t.moves)
      .set(patch)
      .where(and(...holds))
      .returning({ id: t.moves.id })
      .all().length > 0
  );
}

/** What the state machine changed of a move, written down. */
export function saveMove(db: Db, move: MoveRecord, more: MovePatch = {}): void {
  const { state, step, there, why, count, at } = move;
  setMove(db, move.id, { state, step, there, why, count, at, ...more });
}

export const addAsked = (db: Db, row: MoveRow, more: Partial<MoveAsked>): void => {
  setMove(db, row.id, { asked: JSON.stringify({ ...askedOf(row), ...more }) });
};

/** The moves that are not over, the newest first. */
export const openMoves = (db: Db, direction?: 'out' | 'in'): MoveRow[] =>
  db
    .select()
    .from(t.moves)
    .where(
      and(
        inArray(t.moves.state, OPEN),
        direction === undefined ? undefined : eq(t.moves.direction, direction),
      ),
    )
    .orderBy(desc(t.moves.startedAt))
    .all();

export const openMoveOf = (db: Db, sessionId: string): MoveRow | null =>
  openMoves(db).find((row) => row.sessionId === sessionId) ?? null;

/** Moves whose other computer still has to hear that they are off. */
export const owedMoves = (db: Db): MoveRow[] =>
  db.select().from(t.moves).where(eq(t.moves.owed, 1)).all();

const movesOf = (db: Db, sessionId?: string): MoveRow[] =>
  db
    .select()
    .from(t.moves)
    .where(
      and(
        sessionId === undefined ? undefined : eq(t.moves.sessionId, sessionId),
        // Those that say something of where it is: under way, gone, or arrived.
        or(inArray(t.moves.state, OPEN), isNotNull(t.moves.post), eq(t.moves.there, 'arrived')),
      ),
    )
    .all();

/** How often a session has moved, as far as this computer knows. */
export const movedBefore = (db: Db, sessionId: string): number =>
  Math.max(
    0,
    ...db
      .select({ count: t.moves.count })
      .from(t.moves)
      .where(eq(t.moves.sessionId, sessionId))
      .all()
      .map((row) => row.count),
  );

/** The row whose signpost holds: the session left, and no later move brought it back. */
function goneBy(rows: readonly MoveRow[]): MoveRow | null {
  let gone: MoveRow | null = null;
  let back = 0;
  for (const row of rows) {
    if (row.post !== null && row.count > (gone?.count ?? 0)) gone = row;
    if (row.direction === 'in' && row.there === 'arrived' && row.state !== 'undone') {
      back = Math.max(back, row.count);
    }
  }
  return gone !== null && gone.count > back ? gone : null;
}

/** Whether a session is on its way here: its rows and its file may be here, and are not its own yet. */
const arriving = (row: MoveRow): boolean =>
  row.direction === 'in' && OPEN.includes(row.state) && row.step >= 6 && row.there !== 'arrived';
/** Asked to start here, and not taken back: it is looked at, since it may ask something. */
const starting = (row: MoveRow): boolean =>
  row.direction === 'in' && row.state === 'going' && row.step === 7 && row.there === null;

function bySession(db: Db): Map<string, MoveRow[]> {
  const found = new Map<string, MoveRow[]>();
  for (const row of movesOf(db)) {
    const rows = found.get(row.sessionId);
    if (rows) rows.push(row);
    else found.set(row.sessionId, [row]);
  }
  return found;
}

/** The sessions no importer makes or reads here (see the head of this file). */
export function leftOut(db: Db): Set<string> {
  const out = new Set<string>();
  for (const [id, rows] of bySession(db)) if (goneBy(rows) || rows.some(arriving)) out.add(id);
  return out;
}

/** Whether an importer leaves this one out. */
export function isLeftOut(db: Db, sessionId: string): boolean {
  const rows = movesOf(db, sessionId);
  return rows.length > 0 && (goneBy(rows) !== null || rows.some(arriving));
}

/** The sessions no list shows. */
export function notShown(db: Db): Set<string> {
  const out = new Set<string>();
  for (const [id, rows] of bySession(db)) {
    if (rows.some(starting)) continue;
    if (goneBy(rows) || rows.some(arriving)) out.add(id);
  }
  return out;
}

/** Hosted records without those of sessions that are elsewhere; one under way says so (`moving`). */
export function withMoves(db: Db, sessions: readonly HostedSession[]): readonly HostedSession[] {
  const moves = bySession(db);
  if (moves.size === 0) return sessions;
  const hidden = notShown(db);
  return sessions.flatMap((s) => {
    const id = s.claudeSessionId;
    if (id === null || !moves.has(id)) return [s];
    if (hidden.has(id)) return [];
    const open = moves.get(id)?.find((row) => OPEN.includes(row.state) && row.there !== 'arrived');
    return [open ? { ...s, moving: moveView(open) } : s];
  });
}

/** The way to a session that has left this computer; null while it is here. */
export function signpostOf(db: Db, sessionId: string): Signpost | null {
  const row = goneBy(movesOf(db, sessionId));
  return row === null ? null : json<Signpost>(row.post);
}

/** The signpost as the pages show it, with the session's address there while the link stands. */
export function movedOf(db: Db, sessionId: string, now = Date.now()): SessionMoved | null {
  const post = signpostOf(db, sessionId);
  if (post === null) return null;
  const link = linkedComputers(db).find((one) => one.id === post.computerId);
  const name = link?.name ?? post.computerName;
  return {
    sessionId,
    computer: { id: post.computerId, name },
    movedAt: post.movedAt,
    words: signpostWords({ ...post, computerName: name }, now),
    url: link?.url ? `${link.url}/s/${encodeURIComponent(sessionId)}` : null,
  };
}

/** Why a session may not be started here now, in words; null when it may. */
export function wakeRefusal(db: Db, sessionId: string | null): string | null {
  if (sessionId === null) return null;
  const rows = movesOf(db, sessionId);
  if (rows.some(starting)) return null;
  for (const row of rows) {
    if (!OPEN.includes(row.state)) continue;
    const { computerName } = row;
    if (row.direction === 'out' && !mayWakeHere(recordOf(row))) return `Moving to ${computerName}`;
    if (arriving(row)) return `Arriving from ${computerName}`;
  }
  const moved = movedOf(db, sessionId);
  return moved === null ? null : `${moved.words}: open it there`;
}

/** The sessions whose wake-ups wait: they are on their way, one way or the other. */
export const underWay = (db: Db): Set<string> =>
  new Set(
    openMoves(db)
      .filter((row) => row.there !== 'arrived' || row.direction === 'out')
      .map((row) => row.sessionId),
  );

/**
 * What Claude Code's start hook says of a session that was asked to start here: it has arrived when
 * it runs under its own id, in the folder it was given. In any other folder it has not, and will
 * not. Written by the hook itself, so nothing said meanwhile is lost while the server is off.
 */
export function noteStarted(
  db: Db,
  sessionId: string,
  cwd: string | null,
  now = Date.now(),
): 'arrived' | 'refused' | null {
  return atomic(db, () => {
    const row = movesOf(db, sessionId).find(starting);
    if (!row) return null;
    const folder = arrivalOf(row)?.folder ?? null;
    const right = cwd === null || folder === null || realFolder(cwd) === realFolder(folder);
    const only = { state: 'going', step: 7, there: null };
    if (right) {
      return setMove(db, row.id, { there: 'arrived', why: null, at: now }, only) ? 'arrived' : null;
    }
    const why = `Claude Code went on in ${cwd}, not in ${folder}`;
    const refused = { state: 'undoing', there: 'refused', why, at: now };
    return setMove(db, row.id, refused, only) ? 'refused' : null;
  });
}

/** A move as the pages show it; `waits`: what it waits for on the computer it comes to. */
export function moveView(row: MoveRow, waits: SessionMove['waits'] = null): SessionMove {
  const move = recordOf(row);
  const { computerId, computerName, sentBytes, allBytes } = row;
  const out = row.direction === 'out';
  const sent = allBytes > 0 ? { done: sentBytes, all: allBytes } : undefined;
  return {
    id: row.id,
    sessionId: row.sessionId,
    computer: { id: computerId, name: computerName },
    direction: out ? 'out' : 'in',
    state: move.state,
    step: move.step,
    words: out ? movingWords(move, computerName, sent) : `Arriving from ${computerName}`,
    why: row.why,
    waits,
    sent: sent && move.step === 5 ? sent : null,
    startedAt: row.startedAt,
    canCancel: out && canCancel(move),
    canKeepHere: out && canKeepHere(move),
    kept: keptOf(row),
  };
}

/** The latest move of a session away from here, whatever became of it. */
export const latestMoveOf = (db: Db, sessionId: string): MoveRow | null =>
  db
    .select()
    .from(t.moves)
    .where(eq(t.moves.sessionId, sessionId))
    .orderBy(desc(t.moves.startedAt), desc(t.moves.count))
    .get() ?? null;
