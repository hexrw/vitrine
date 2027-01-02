// What sessions are refused, and what they cannot go on without (docs/blocked.md).
//
// Each refusal is a row of `blocked_events`, whoever refused: Claude Code's automatic check, a
// permission rule, the owner at a prompt, one of Vitrine's guards, another hook, or a tool that says
// a login is missing. One refusal heard of twice (by a hook and in the transcript) is kept once.
//
// A blocker says "I cannot go on with X": what, why, who can lift it and the exact step. A session
// records its own (`vitrine blocked`); Vitrine makes one when the same action is refused a second
// time, or when a turn ends soon after a refusal with the session saying that it cannot go on. The
// same thing blocked again is the same blocker, its count raised. It clears when the action later
// runs, when the session says so (its own only), or when the owner answers or dismisses it.
//
// What never becomes a blocker by itself: the owner's own No, which they know of, and the heavy
// slot, which another session frees.
import {
  and,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import {
  actionParts,
  actionWords,
  covers,
  sameAction,
  WHOLE_INPUT,
} from '../shared/blocked-action.ts';
import { BLOCKED_BY, BLOCKER_NEEDS } from '../shared/blocked-words.ts';
import { readSent } from '../shared/sent-from.ts';
import { settingOf } from '../shared/settings-registry.ts';
import type {
  BlockedBy,
  BlockedEvent,
  BlockedResponse,
  Blocker,
  BlockerNeeds,
  SentFrom,
  SessionBlocker,
} from '../shared/types.ts';
import { isOn, leavesSandbox } from './auto-accept.ts';
import { blockerWords } from './blocked-steps.ts';
import { atomic, type Db, newId } from './db.ts';
import { getHosted } from './hosted.ts';
import { clip, excerpt, isWhole, oneLine, redact } from './redact.ts';
import { targetOf } from './refusals.ts';
import * as t from './schema.ts';
import { ensureSession } from './store.ts';

type Obj = Record<string, unknown>;
type EventRow = typeof t.blockedEvents.$inferSelect;
type BlockerRow = typeof t.blockers.$inferSelect;

/** A turn that ends this long after a refusal may have ended because of it. */
export const TURN_MS = 10 * 60_000;
/** A refusal this old is another matter than the one now. */
export const SAME_MS = 24 * 3_600_000;
/** One refusal told by two ways comes within this. */
const TWICE_MS = 60_000;
const WHAT_MAX = 160;
const TEXT_MAX = 600;
/** A refusal read later than this, in a transcript say, is kept and blocks nothing by itself. */
const FRESH_MS = 3_600_000;
/** Newest refusals looked at for one that is the same. */
const LOOK_BACK = 200;

export const ANSWER_MAX = 4000;

export class BlockedError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

// --------------------------------------------------------------------- rows

const partsIn = (action: string | null): string[] => action?.split('\n').filter(Boolean) ?? [];
const joined = (parts: readonly string[]): string | null => parts.join('\n') || null;
const oneOf = <T extends string>(all: readonly T[], value: string | null): T | null =>
  all.find((one) => one === value) ?? null;

const toEvent = (row: EventRow): BlockedEvent => ({
  id: row.id,
  sessionId: row.sessionId,
  hostedId: row.hostedId,
  at: row.at,
  tool: row.tool,
  target: row.target,
  by: oneOf(BLOCKED_BY, row.refusedBy) ?? 'vitrine',
  guard: row.guard,
  reason: row.reason,
  liftedAt: row.liftedAt,
  blockerId: row.blockerId,
});

/** Where the answer came from, beside the answer it belongs to. */
function answeredFrom(row: BlockerRow): Pick<Blocker, 'answerFrom'> {
  const from = row.answer === null ? null : readSent(row.answerFrom);
  return from ? { answerFrom: from } : {};
}

const toBlocker = (row: BlockerRow): Blocker => ({
  id: row.id,
  sessionId: row.sessionId,
  hostedId: row.hostedId,
  what: row.what,
  why: row.why,
  needs: oneOf(BLOCKER_NEEDS, row.needs) ?? 'other',
  step: row.step,
  refused: row.refused === null ? null : { text: row.refused, whole: row.refusedWhole === 1 },
  say: row.say,
  command: row.command,
  setting: row.setting,
  madeBy: row.madeBy === 'vitrine' ? 'vitrine' : 'session',
  by: oneOf(BLOCKED_BY, row.refusedBy),
  guard: row.guard,
  count: row.count,
  since: row.createdAt,
  lastAt: row.lastAt,
  clearedAt: row.clearedAt,
  clearedBy: oneOf(['session', 'owner', 'vitrine'] as const, row.clearedBy),
  answer: row.answer,
  ...answeredFrom(row),
});

const openRows = (db: Db, where?: SQL): BlockerRow[] =>
  db
    .select()
    .from(t.blockers)
    .where(and(isNull(t.blockers.clearedAt), where))
    .orderBy(desc(t.blockers.lastAt), desc(t.blockers.id))
    .all();

const ofSession = (sessionId: string): SQL => eq(t.blockers.sessionId, sessionId);

/** A session's blockers that stand, the one hit last first. */
export const openBlockers = (db: Db, sessionId: string): Blocker[] =>
  openRows(db, ofSession(sessionId)).map(toBlocker);

/** Every blocker that stands, the one hit last first. */
export const allOpenBlockers = (db: Db): Blocker[] => openRows(db).map(toBlocker);

export function blockerById(db: Db, id: string): Blocker | null {
  const row = db.select().from(t.blockers).where(eq(t.blockers.id, id)).get();
  return row ? toBlocker(row) : null;
}

/** The blocker each session's row shows; only sessions with one are in it. */
export function blockerOf(db: Db, sessionIds: readonly string[]): Map<string, SessionBlocker> {
  const out = new Map<string, SessionBlocker>();
  if (sessionIds.length === 0) return out;
  for (const row of openRows(db, inArray(t.blockers.sessionId, [...sessionIds]))) {
    const first = out.get(row.sessionId);
    if (first) first.more++;
    else out.set(row.sessionId, { ...toBlocker(row), more: 0 });
  }
  return out;
}

/** How often something of each session's was refused since `from`. */
export function blockedSince(
  db: Db,
  sessionIds: readonly string[],
  from: number,
): Map<string, number> {
  if (sessionIds.length === 0) return new Map();
  const { sessionId, at } = t.blockedEvents;
  return new Map(
    db
      .select({ id: sessionId, n: sql<number>`count(*)` })
      .from(t.blockedEvents)
      .where(and(gte(at, from), inArray(sessionId, [...sessionIds])))
      .groupBy(sessionId)
      .all()
      .map((row) => [row.id, row.n]),
  );
}

/** The start of the day `now` is in, in this computer's time. */
export const dayStart = (now: number): number => new Date(now).setHours(0, 0, 0, 0);

// ----------------------------------------------------------------- refusals

export interface BlockedCall {
  sessionId: string;
  hostedId?: string | null;
  tool: string;
  input: Obj;
  by: BlockedBy;
  guard?: string | null;
  reason?: string | null;
  /** The kind of danger auto mode's check named, in Claude Code's word: `undermining_oversight`. */
  category?: string | null;
  callId?: string | null;
  /** When it was refused; now when absent. */
  at?: number;
  /** The folder the session works in, as the caller knows it (inStore). */
  cwd?: string | null;
}

/** What came of a refusal told: a blocker that is new, or was hit again; nothing when it was known. */
export interface Kept {
  event: BlockedEvent;
  blocker: Blocker | null;
  /** The blocker was not there, or cleared, before this. */
  fresh: boolean;
}

/** Whether a refusal may become a blocker without the session saying so. */
export const mayBlock = (e: { by: BlockedBy; guard?: string | null }): boolean =>
  e.by !== 'owner' && e.guard !== 'slot';

const partsOf = (tool: string, input: Obj): string[] =>
  actionParts(tool, input, targetOf(tool, input)).map(redact);

/** A reason with the category of auto mode's check, unless it says it already. */
function withCategory(reason: string | null, category: string | null | undefined): string | null {
  if (!category || !/^[a-z][a-z_ ]{1,60}$/i.test(category)) return reason;
  const words = category.replaceAll('_', ' ').toLowerCase();
  if (!reason) return `Category: ${words}`;
  return plain(reason).includes(words) ? reason : `${reason} (category: ${words})`;
}

/** The transcript names the category of a refusal the hook told without one. */
function addCategory(db: Db, id: string, category: string | null | undefined): void {
  const e = t.blockedEvents;
  const row = db.select().from(e).where(eq(e.id, id)).get();
  const reason = withCategory(row?.reason ?? null, category);
  if (!row || reason === row.reason) return;
  db.update(e).set({ reason }).where(eq(e.id, id)).run();
  if (row.blockerId === null) return;
  const why = row.reason === null ? isNull(t.blockers.why) : eq(t.blockers.why, row.reason);
  db.update(t.blockers)
    .set({ why: reason })
    .where(and(eq(t.blockers.id, row.blockerId), eq(t.blockers.madeBy, 'vitrine'), why))
    .run();
}

/**
 * Whether `target`, which is kept of a call, is all that the call would do: nothing was cut, hidden
 * or folded, and no option beside it changes what allowing it means.
 */
function wholeCall(tool: string, input: Obj, target: string | null): boolean {
  // A request to this server is named whole (refusedRoute in blocked-notices.ts).
  const asked = input[tool === 'Vitrine' ? 'asked' : (WHOLE_INPUT[tool] ?? '')];
  if (typeof asked !== 'string' || target === null) return false;
  if (leavesSandbox(tool, input) || isOn(input.run_in_background)) return false;
  return isWhole(asked.trim(), target);
}

/** What a blocker holds of the refusal it stands for: all of one, never parts of two. */
const standsFor = (e: EventRow) => ({
  why: e.reason,
  refusedBy: e.refusedBy,
  guard: e.guard,
  action: e.action,
  refused: e.target,
  refusedWhole: e.whole,
});
const wordsOf = (e: EventRow) =>
  blockerWords({
    by: oneOf(BLOCKED_BY, e.refusedBy) ?? 'vitrine',
    guard: e.guard,
    reason: e.reason,
    target: e.target,
    whole: e.whole === 1,
  });
/** All that Vitrine itself says of a refusal on a blocker. */
const toldBy = (e: EventRow) => ({
  what: clip(actionWords(e.tool, partsIn(e.action), e.target), WHAT_MAX),
  ...standsFor(e),
  ...wordsOf(e),
});

/** The row of a refusal already told by another way; its call's id is noted when it was not known. */
function toldBefore(db: Db, call: BlockedCall, target: string | null, at: number): boolean {
  const e = t.blockedEvents;
  const mine = eq(e.sessionId, call.sessionId);
  if (call.callId) {
    const same = and(mine, eq(e.callId, call.callId));
    const known = db.select({ id: e.id }).from(e).where(same).get();
    if (known) {
      addCategory(db, known.id, call.category);
      return true;
    }
  }
  const near = db
    .select({ id: e.id, callId: e.callId })
    .from(e)
    .where(
      and(
        mine,
        eq(e.tool, call.tool),
        target === null ? isNull(e.target) : eq(e.target, target),
        gt(e.at, at - TWICE_MS),
        lt(e.at, at + TWICE_MS),
        call.callId ? isNull(e.callId) : isNotNull(e.callId),
      ),
    )
    .orderBy(desc(e.at))
    .get();
  if (!near) return false;
  if (call.callId) db.update(e).set({ callId: call.callId }).where(eq(e.id, near.id)).run();
  addCategory(db, near.id, call.category);
  return true;
}

/** Refusals of a session that stand, newest first. */
const standing = (db: Db, sessionId: string, from: number): EventRow[] =>
  db
    .select()
    .from(t.blockedEvents)
    .where(
      and(
        eq(t.blockedEvents.sessionId, sessionId),
        isNull(t.blockedEvents.liftedAt),
        gte(t.blockedEvents.at, from),
      ),
    )
    .orderBy(desc(t.blockedEvents.at), desc(t.blockedEvents.id))
    .limit(LOOK_BACK)
    .all();

/** Since when something of a session's stands refused; null when nothing does. */
export function standsSince(db: Db, sessionId: string): number | null {
  const e = t.blockedEvents;
  const event = db
    .select({ at: sql<number | null>`min(at)` })
    .from(e)
    .where(and(eq(e.sessionId, sessionId), isNull(e.liftedAt)))
    .get();
  const blocker = openRows(db, and(ofSession(sessionId), isNotNull(t.blockers.action))).at(-1);
  const all = [event?.at, blocker?.createdAt].filter((at): at is number => at != null);
  return all.length > 0 ? Math.min(...all) : null;
}

const join = (db: Db, events: readonly EventRow[], blockerId: string): void => {
  if (events.length === 0) return;
  const ids = events.map((e) => e.id);
  db.update(t.blockedEvents).set({ blockerId }).where(inArray(t.blockedEvents.id, ids)).run();
};

/** The blocker of an action: one that stands, else one the owner answered, which then stands again. */
function blockerFor(db: Db, sessionId: string, parts: readonly string[], from: number) {
  const rows = db
    .select()
    .from(t.blockers)
    .where(
      and(
        ofSession(sessionId),
        or(
          isNull(t.blockers.clearedAt),
          and(eq(t.blockers.clearedBy, 'owner'), gte(t.blockers.clearedAt, from)),
        ),
      ),
    )
    .orderBy(sql`cleared_at IS NOT NULL`, desc(t.blockers.lastAt))
    .all();
  return rows.find((row) => sameAction(partsIn(row.action), parts)) ?? null;
}

const reread = (db: Db, id: string): Blocker => {
  const blocker = blockerById(db, id);
  if (!blocker) throw new BlockedError('no such blocker', 404);
  return blocker;
};

/**
 * The blocker's session in the store, where a blocker may be the first thing kept of it. Its row has
 * its folder from the start: without one every page, and what it then sends to another session, would
 * name it by the start of its id.
 */
function inStore(
  db: Db,
  { sessionId, hostedId }: Pick<EventRow, 'sessionId' | 'hostedId'>,
  cwd: string | null | undefined,
): void {
  const own = hostedId ? getHosted(db, hostedId) : null;
  ensureSession(db, sessionId, { cwd: own?.cwd ?? cwd ?? null });
}

/** Makes a blocker of refusals of one action, the newest first. */
function blockerFrom(
  db: Db,
  events: readonly [EventRow, ...EventRow[]],
  cwd: string | null | undefined,
): Blocker {
  const [last] = events;
  const first = events[events.length - 1] ?? last;
  // The one that tried the least is what it cannot go on without; of several alike the newest.
  const one = events.reduce((a, b) =>
    partsIn(b.action).length < partsIn(a.action).length ? b : a,
  );
  const id = newId();
  inStore(db, last, cwd);
  db.insert(t.blockers)
    .values({
      id,
      sessionId: last.sessionId,
      hostedId: last.hostedId,
      ...toldBy(one),
      madeBy: 'vitrine',
      count: events.length,
      createdAt: first.at,
      lastAt: last.at,
    })
    .run();
  join(db, events, id);
  return reread(db, id);
}

/**
 * Keeps one refusal, and says which blocker it makes or hits again. Null when it was told already.
 */
export function keepBlocked(db: Db, call: BlockedCall, now = Date.now()): Kept | null {
  const at = call.at ?? now;
  const target = targetOf(call.tool, call.input);
  const parts = partsOf(call.tool, call.input);
  return atomic(db, (): Kept | null => {
    if (toldBefore(db, call, target, at)) return null;
    const row: EventRow = {
      id: newId(),
      sessionId: call.sessionId,
      hostedId: call.hostedId ?? null,
      at,
      tool: call.tool,
      target,
      whole: wholeCall(call.tool, call.input, target) ? 1 : 0,
      action: joined(parts),
      callId: call.callId ?? null,
      refusedBy: call.by,
      guard: call.guard ?? null,
      reason: withCategory(call.reason ? excerpt(call.reason, TEXT_MAX) : null, call.category),
      liftedAt: null,
      blockerId: null,
    };
    const before = standing(db, call.sessionId, at - SAME_MS).filter(
      (e) => e.at <= at && sameAction(partsIn(e.action), parts),
    );
    db.insert(t.blockedEvents).values(row).run();
    const event = toEvent(row);
    if (!mayBlock(call) || at < now - FRESH_MS) return { event, blocker: null, fresh: false };
    const known = blockerFor(db, call.sessionId, parts, at - SAME_MS);
    if (known) {
      // Dismissed: the owner said it is none. Only the session saying so brings it back.
      if (known.clearedAt !== null && known.answer === null) {
        return { event, blocker: null, fresh: false };
      }
      // The card the owner reads stays as it is, unless this try does less than the one on it. A
      // blocker they answered comes back for what is refused now. A session's own keeps its words.
      const anew = known.clearedAt !== null || parts.length < partsIn(known.action).length;
      const own = { ...standsFor(row), say: wordsOf(row).say, why: known.why };
      db.update(t.blockers)
        .set({
          ...(anew ? (known.madeBy === 'session' ? own : toldBy(row)) : {}),
          count: known.count + 1,
          lastAt: Math.max(known.lastAt, at),
          clearedAt: null,
          clearedBy: null,
        })
        .where(eq(t.blockers.id, known.id))
        .run();
      join(db, [row], known.id);
      const blocker = reread(db, known.id);
      return { event: { ...event, blockerId: known.id }, blocker, fresh: known.clearedAt !== null };
    }
    const earlier = before.filter((e) =>
      mayBlock({ by: oneOf(BLOCKED_BY, e.refusedBy) ?? 'vitrine', guard: e.guard }),
    );
    if (earlier.length === 0) return { event, blocker: null, fresh: false };
    const blocker = blockerFrom(db, [row, ...earlier], call.cwd);
    return { event: { ...event, blockerId: blocker.id }, blocker, fresh: true };
  });
}

/**
 * A call ran, at `now`: refusals of the same action before it are lifted, and the blockers they made
 * clear. `failed`: it ran and did not work, which says nothing of a missing login. Returns the
 * blockers it cleared.
 */
export function liftBlocked(
  db: Db,
  { sessionId, tool, input }: { sessionId: string; tool: string; input: Obj },
  { failed = false, now = Date.now() }: { failed?: boolean; now?: number } = {},
): Blocker[] {
  // Before nearly every call there is nothing to lift: two reads of an index, and no more.
  const events = standing(db, sessionId, 0).filter((e) => e.at <= now);
  const blockers = openRows(db, and(ofSession(sessionId), isNotNull(t.blockers.action))).filter(
    (b) => b.lastAt <= now,
  );
  if (events.length === 0 && blockers.length === 0) return [];
  const ran = partsOf(tool, input);
  // What only the owner does is done by them: a command that was turned away "ran" as well.
  const lifts = (row: { action: string | null; refusedBy: string | null; guard: string | null }) =>
    row.guard !== 'owner-only' &&
    !(failed && row.refusedBy === 'login') &&
    covers(ran, partsIn(row.action));
  const lifted = events.filter(lifts).map((e) => e.id);
  const cleared = blockers.filter(lifts).map((b) => b.id);
  if (lifted.length + cleared.length === 0) return [];
  return atomic(db, () => {
    if (cleared.length > 0) {
      db.update(t.blockers)
        .set({ clearedAt: now, clearedBy: 'vitrine' })
        .where(inArray(t.blockers.id, cleared))
        .run();
    }
    db.update(t.blockedEvents)
      .set({ liftedAt: now })
      .where(
        and(
          isNull(t.blockedEvents.liftedAt),
          or(
            lifted.length > 0 ? inArray(t.blockedEvents.id, lifted) : undefined,
            cleared.length > 0 ? inArray(t.blockedEvents.blockerId, cleared) : undefined,
          ),
        ),
      )
      .run();
    return cleared.map((id) => reread(db, id));
  });
}

// ---------------------------------------------------------- the end of a turn

/** Words that say the session cannot go on. English, and Czech by its stems. */
const CANNOT =
  /\b(?:can(?:no|['’])t|can ?not|could(?: not|n['’]t)|unable to|not able to|not (?:allowed|permitted)|blocked|refused|denied|declined|needs? your|waiting (?:for|on) you|won['’]t let|without your)\b|nemohu|nemůžu|nelze|nepodařilo|zablokov|odmítn|zamítn|nepovolil/iu;

export const saysCannot = (text: string | null | undefined): boolean => CANNOT.test(text ?? '');

/**
 * A turn ended with these last words: a refusal of the last ten minutes that stands, is none of a
 * blocker yet and may be one becomes one when the words say that the session cannot go on.
 */
export function blockerAtTurnEnd(
  db: Db,
  sessionId: string,
  words: string | null,
  now = Date.now(),
  cwd: string | null = null,
): Blocker | null {
  if (!saysCannot(words)) return null;
  return atomic(db, () => {
    const all = standing(db, sessionId, now - SAME_MS);
    const last = all.find(
      (e) =>
        e.at >= now - TURN_MS &&
        mayBlock({ by: oneOf(BLOCKED_BY, e.refusedBy) ?? 'vitrine', guard: e.guard }),
    );
    if (!last || last.blockerId !== null) return null;
    const parts = partsIn(last.action);
    if (blockerFor(db, sessionId, parts, now - SAME_MS)) return null;
    // The session said it in its own words this turn: one blocker is enough.
    if (openRows(db, ofSession(sessionId)).some((b) => b.lastAt >= last.at)) return null;
    const same = all.filter((e) => e.id !== last.id && sameAction(partsIn(e.action), parts));
    return blockerFrom(db, [last, ...same], cwd);
  });
}

// ---------------------------------------------------------- a session's own

export interface OwnBlocker {
  what: string;
  why?: string | null;
  needs: BlockerNeeds;
  step?: string | null;
}

const plain = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Words that say nothing of what a refusal was about. */
const COMMON = new Set(
  'this that with without from have been into your permission action denied refused auto mode classifier claude code check safety reason command session owner need needs word pull request users home'.split(
    ' ',
  ),
);
const isNumber = (word: string): boolean => /^\d+$/.test(word);
/** The start of each telling word, and each number: "merging pull request 99" is merg and 99. */
const stems = (text: string): string[] => [
  ...new Set(
    plain(text)
      .split(' ')
      .filter((w) => isNumber(w) || (w.length >= 4 && !COMMON.has(w)))
      .map((w) => (isNumber(w) ? w : w.slice(0, 4))),
  ),
];

/**
 * Whether a session's words are about a refusal: they share two telling words or numbers, or all
 * that the words have. One alone is chance: run 99 and a folder named shop-99. Where both name
 * numbers, one is the same: pull request 98 is not 99.
 */
export function aboutSame(words: string, refused: string): boolean {
  const said = stems(words);
  const tried = stems(refused);
  const shared = said.filter((stem) => tried.includes(stem));
  if (said.some(isNumber) && tried.some(isNumber) && !shared.some(isNumber)) return false;
  return shared.length >= Math.min(2, Math.max(1, said.length));
}

/** The command in backticks a step names, for the owner to copy. */
const commandIn = (step: string | null): string | null => {
  const found = step ? (/`([^`\n]{2,300})`/.exec(step)?.[1]?.trim() ?? null) : null;
  return found?.includes(' ') ? found : null;
};
/** A setting a step names by its key. */
const settingIn = (text: string): string | null =>
  (text.match(/\b[a-z]+[A-Z][A-Za-z]+\b/g) ?? []).find((word) => settingOf(word)) ?? null;

const line = (text: string | null | undefined, max: number): string | null =>
  (text && excerpt(oneLine(text), max)) || null;

/**
 * What a session says it cannot go on without. The same words again, or words about a refusal that
 * made a blocker already, are that blocker, in the session's words from now on.
 */
export function recordBlocker(
  db: Db,
  sessionId: string,
  given: OwnBlocker,
  {
    hostedId = null,
    now = Date.now(),
    cwd = null,
  }: { hostedId?: string | null; now?: number; cwd?: string | null } = {},
): { blocker: Blocker; fresh: boolean } {
  const what = line(given.what, WHAT_MAX);
  if (!what) throw new BlockedError('say what is blocked, in one line');
  if (!BLOCKER_NEEDS.includes(given.needs)) {
    throw new BlockedError(`needs: ${BLOCKER_NEEDS.join(', ')}`);
  }
  const why = line(given.why, TEXT_MAX);
  const step = line(given.step, TEXT_MAX);
  inStore(db, { sessionId, hostedId }, cwd);
  return atomic(db, () => {
    const words = [what, why, step].filter(Boolean).join(' ');
    const event = standing(db, sessionId, now - SAME_MS).find((e) => {
      const refused = [e.target, e.reason].join(' ');
      return e.refusedBy !== 'owner' && [what, words].some((said) => aboutSame(said, refused));
    });
    const rows = openRows(db, ofSession(sessionId));
    const old =
      rows.find((b) => plain(b.what) === plain(what)) ??
      (event?.blockerId ? rows.find((b) => b.id === event.blockerId) : undefined);
    const fields = {
      what,
      why: why ?? old?.why ?? event?.reason ?? null,
      needs: given.needs,
      step: step ?? old?.step ?? null,
      command: commandIn(step) ?? old?.command ?? null,
      setting:
        (given.needs === 'setting' ? settingIn([step, what, why].join(' ')) : null) ??
        old?.setting ??
        null,
      lastAt: now,
    };
    if (old) {
      // Said again with nothing refused between is the same hit, told in the session's words.
      const again = old.madeBy === 'session' && old.lastAt < now - TWICE_MS;
      db.update(t.blockers)
        .set({ ...fields, count: old.count + (again ? 1 : 0) })
        .where(eq(t.blockers.id, old.id))
        .run();
      return { blocker: reread(db, old.id), fresh: false };
    }
    const id = newId();
    db.insert(t.blockers)
      .values({
        id,
        sessionId,
        hostedId,
        ...(event ? { ...standsFor(event), say: wordsOf(event).say } : {}),
        ...fields,
        madeBy: 'session',
        createdAt: now,
      })
      .run();
    if (event) join(db, [event], id);
    return { blocker: reread(db, id), fresh: true };
  });
}

/** A session takes back its own blocker, by its id or the start of it. */
export function clearOwn(db: Db, sessionId: string, ref: string, now = Date.now()): Blocker {
  const found = openRows(db).filter((b) => b.id === ref || b.id.endsWith(ref));
  const row = found.find((b) => b.sessionId === sessionId) ?? found[0];
  if (!row || ref.length < 4)
    throw new BlockedError(`no open blocker ${ref} (vitrine blocked --list)`, 404);
  if (row.sessionId !== sessionId) {
    throw new BlockedError('that blocker is another session’s: each session clears its own', 403);
  }
  if (row.madeBy === 'vitrine') {
    throw new BlockedError(
      'Vitrine recorded this blocker itself: it clears when the action goes through, or when the owner answers or dismisses it',
      403,
    );
  }
  return clear(db, row.id, 'session', null, now);
}

function clear(
  db: Db,
  id: string,
  by: 'session' | 'owner',
  answer: string | null,
  now: number,
): Blocker {
  const set = { clearedAt: now, clearedBy: by, ...(answer === null ? {} : { answer }) };
  db.update(t.blockers).set(set).where(eq(t.blockers.id, id)).run();
  return reread(db, id);
}

const standingOne = (db: Db, id: string): Blocker => {
  const blocker = reread(db, id);
  if (blocker.clearedAt !== null) throw new BlockedError('That is no longer blocked.', 409);
  return blocker;
};

/** One the owner may answer or dismiss; refused in words when it stands no more. */
export const blockerToAnswer = standingOne;

/** The owner told the session what to do. Refused again, the blocker stands again. */
export function answerBlocker(
  db: Db,
  id: string,
  text: string,
  now = Date.now(),
  from: SentFrom | null = null,
): Blocker {
  const { id: known } = standingOne(db, id);
  const answerFrom = from && JSON.stringify(from);
  db.update(t.blockers).set({ answerFrom }).where(eq(t.blockers.id, known)).run();
  return clear(db, known, 'owner', clip(redact(text.trim()), ANSWER_MAX), now);
}

/** Not a blocker, says the owner: refusals of the same action make none again for a day. */
export function dismissBlocker(db: Db, id: string, now = Date.now()): Blocker {
  const { id: known } = standingOne(db, id);
  db.update(t.blockers).set({ answer: null }).where(eq(t.blockers.id, known)).run();
  return clear(db, known, 'owner', null, now);
}

// --------------------------------------------------------------- the transcript

/** How far this transcript of a session's was read; null when it never was. */
export function readTo(db: Db, sessionId: string, path: string): number | null {
  const row = db
    .select()
    .from(t.blockedReads)
    .where(and(eq(t.blockedReads.sessionId, sessionId), eq(t.blockedReads.path, path)))
    .get();
  return row?.readTo ?? null;
}

export function noteRead(db: Db, sessionId: string, path: string, to: number): void {
  db.insert(t.blockedReads)
    .values({ sessionId, path, readTo: to })
    .onConflictDoUpdate({ target: t.blockedReads.sessionId, set: { path, readTo: to } })
    .run();
}

// --------------------------------------------------------------------- the list

export const EVENTS_PAGE = 100;

/** A session's refusals, newest first, and how many there are. */
export function blockedEventsOf(
  db: Db,
  sessionId: string,
  limit = EVENTS_PAGE,
): { events: BlockedEvent[]; total: number } {
  const mine = eq(t.blockedEvents.sessionId, sessionId);
  const events = db
    .select()
    .from(t.blockedEvents)
    .where(mine)
    .orderBy(desc(t.blockedEvents.at), desc(t.blockedEvents.id))
    .limit(limit)
    .all()
    .map(toEvent);
  const row = db.select({ n: sql<number>`count(*)` }).from(t.blockedEvents).where(mine).get();
  return { events, total: row?.n ?? 0 };
}

export interface BlockedFind {
  by?: BlockedBy | null;
  sessionId?: string | null;
  /** The `next` of the page before. */
  before?: string | null;
  limit?: number;
}

/** What was refused across sessions. `titles`: what each session is called on the lists. */
export function listBlocked(
  db: Db,
  find: BlockedFind,
  titles: (ids: readonly string[]) => Map<string, { title: string; hostedId: string | null }>,
  now = Date.now(),
): BlockedResponse {
  const e = t.blockedEvents;
  const limit = Math.min(Math.max(find.limit ?? EVENTS_PAGE, 1), 500);
  const ofOne = find.sessionId ? eq(e.sessionId, find.sessionId) : undefined;
  const ofBy = find.by ? eq(e.refusedBy, find.by) : undefined;
  const [at, id] = (find.before ?? '').split(':');
  const older =
    at && id && Number.isFinite(Number(at))
      ? or(lt(e.at, Number(at)), and(eq(e.at, Number(at)), lt(e.id, id)))
      : undefined;
  const rows = db
    .select()
    .from(e)
    .where(and(ofOne, ofBy, older))
    .orderBy(desc(e.at), desc(e.id))
    .limit(limit + 1)
    .all();
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const count = sql<number>`count(*)`;
  const byRows = db
    .select({ by: e.refusedBy, n: count })
    .from(e)
    .where(ofOne)
    .groupBy(e.refusedBy)
    .all();
  const perSession = db
    .select({ id: e.sessionId, n: count, last: sql<number>`max(at)` })
    .from(e)
    .where(ofBy)
    .groupBy(e.sessionId)
    .orderBy(desc(sql`max(at)`))
    .limit(200)
    .all();
  const blockers = openRows(db, find.sessionId ? ofSession(find.sessionId) : undefined).map(
    toBlocker,
  );
  // A session that only recorded a blocker itself was refused nothing, and is named all the same.
  const quiet = new Set(blockers.map((one) => one.sessionId));
  for (const { id } of perSession) quiet.delete(id);
  const sessions = [...perSession, ...[...quiet].map((id) => ({ id, n: 0 }))];
  const named = titles(sessions.map((one) => one.id));
  return {
    blockers,
    events: page.map(toEvent),
    sessions: sessions.map((s) => ({
      id: s.id,
      title: named.get(s.id)?.title ?? s.id,
      hostedId: named.get(s.id)?.hostedId ?? null,
      count: s.n,
    })),
    by: Object.fromEntries(
      byRows.flatMap((r) => {
        const by = oneOf(BLOCKED_BY, r.by);
        return by ? [[by, r.n]] : [];
      }),
    ),
    total: find.by
      ? (byRows.find((r) => r.by === find.by)?.n ?? 0)
      : byRows.reduce((n, r) => n + r.n, 0),
    next: rows.length > limit && last ? `${last.at}:${last.id}` : null,
    now,
  };
}
