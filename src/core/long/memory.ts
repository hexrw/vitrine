// A long-living session's lasting memory (docs/long-living.md): which session has one, whether it is
// in use, and the texts of its charter and its handoffs. Its lessons are in lessons.ts, the words it
// comes back under in words.ts.
//
// The charter is the owner's. What a session writes here is `proposed` and waits for the owner's Keep
// or Drop; keepText, dropText and setText are called for the owner alone, by their own routes and by
// the command outside a session. Nothing reads a charter or a lesson to decide what a session may do.
import { and, asc, desc, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { CHARTER_MAX, CHARTER_PARTS, dayOf, PROPOSALS_MAX } from '../../shared/long.ts';
import { seenWords } from '../../shared/seen-words.ts';
import type { LongAuthor, LongCharterPart, LongMode, LongText } from '../../shared/types.ts';
import { atomic, type Db, newId } from '../db.ts';
import { getHosted, hostedIdsOf } from '../hosted.ts';
import { redact } from '../redact.ts';
import { keepsMemory } from '../routine-options.ts';
import * as t from '../schema.ts';
import { parentOf } from '../session-links.ts';
import { getSession } from '../store.ts';
import type { Said } from './quotes.ts';

export type MemoryRow = typeof t.longMemories.$inferSelect;
type TextRow = typeof t.longTexts.$inferSelect;

/** What cannot be done with a memory, in words for whoever asked. */
export class LongError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

// ------------------------------------------------------------------ whose it is

/** The memory of a Claude session, or of the hosted record it runs in before it has started. */
export function memoryOf(db: Db, sessionId: string): MemoryRow | null {
  const m = t.longMemories;
  const own = db
    .select()
    .from(m)
    .where(eq(m.sessionId, sessionId))
    .orderBy(desc(m.updatedAt))
    .get();
  if (own) return own;
  const hosted = hostedIdsOf(db, sessionId);
  if (hosted.length === 0) return null;
  return (
    db
      .select()
      .from(m)
      .where(and(inArray(m.hostedId, hosted), isNull(m.sessionId)))
      .get() ?? null
  );
}

/** Claude Code's own title, or the record's, on one line: what another session may read of it. */
const NAME_SHOWN = 40;

/** What a memory is called: its session's title, or its routine's name. Null: whose it was is gone. */
export function memoryName(db: Db, memoryId: string): string | null {
  const row = getMemory(db, memoryId);
  if (!row) return null;
  const r = t.routines;
  const name = row.routineId
    ? db.select({ name: r.name }).from(r).where(eq(r.id, row.routineId)).get()?.name
    : ((row.hostedId ? getHosted(db, row.hostedId)?.title : null) ??
      (row.sessionId ? getSession(db, row.sessionId)?.name : null) ??
      'A session');
  if (!name) return null;
  const line = name.replace(/["“”{}\s]+/g, ' ').trim();
  return line.length > NAME_SHOWN ? `${line.slice(0, NAME_SHOWN - 1)}…` : line;
}

/** The memory a hosted record's session has. */
export const memoryOfHosted = (db: Db, hostedId: string): MemoryRow | null =>
  db
    .select()
    .from(t.longMemories)
    .where(eq(t.longMemories.hostedId, hostedId))
    .orderBy(desc(t.longMemories.updatedAt))
    .get() ?? null;

export const getMemory = (db: Db, id: string): MemoryRow | null =>
  db.select().from(t.longMemories).where(eq(t.longMemories.id, id)).get() ?? null;

export const isLong = (row: Pick<MemoryRow, 'mode'> | null): boolean => row?.mode === 'long';

/** The hosted records whose session is long-living now, for the lists. */
export function longHosted(db: Db): Set<string> {
  const rows = db.select().from(t.longMemories).where(eq(t.longMemories.mode, 'long')).all();
  const found = new Set<string>();
  for (const row of rows) {
    if (row.sessionId) for (const id of hostedIdsOf(db, row.sessionId)) found.add(id);
    else if (row.hostedId) found.add(row.hostedId);
  }
  return found;
}

const patch = (db: Db, id: string, values: Partial<MemoryRow>, now: number): void => {
  db.update(t.longMemories)
    .set({ ...values, updatedAt: now })
    .where(eq(t.longMemories.id, id))
    .run();
};

/** How a conversation started, as Claude Code's SessionStart hook says it. */
export type StartSource = 'startup' | 'resume' | 'clear' | 'compact' | 'fork' | null;

/**
 * The memory of a session that just started, which goes along with the conversation:
 *   - one made for a hosted record before Claude ran gets the session it runs;
 *   - after /clear the new conversation in the same terminal takes it over;
 *   - a session that goes on after a rewind takes over the one it was;
 *   - a branch, or another conversation resumed in the terminal, has none, and the memory stays with
 *     the session it was: two writing one playbook would fight.
 * Done twice (two hooks run at once) it does nothing more.
 */
export function followMemory(
  db: Db,
  {
    sessionId,
    hostedId,
    source,
  }: { sessionId: string; hostedId: string | null; source: StartSource },
  now = Date.now(),
): MemoryRow | null {
  return atomic(db, () => {
    const m = t.longMemories;
    const take = (row: MemoryRow, values: Partial<MemoryRow>) => {
      patch(db, row.id, values, now);
      return { ...row, ...values, updatedAt: now };
    };
    const own = db.select().from(m).where(eq(m.sessionId, sessionId)).get();
    if (own) return hostedId && own.hostedId !== hostedId ? take(own, { hostedId }) : own;
    const link = parentOf(db, sessionId);
    if (link?.kind === 'rewind') {
      const before = db.select().from(m).where(eq(m.sessionId, link.parentId)).get();
      if (before) return take(before, { sessionId, ...(hostedId ? { hostedId } : {}) });
    }
    if (!hostedId) return null;
    const there = memoryOfHosted(db, hostedId);
    if (!there) return null;
    if (there.sessionId === null || source === 'clear') return take(there, { sessionId });
    if (source !== null) take(there, { hostedId: null });
    return null;
  });
}

// ------------------------------------------------------------------ a routine's

const OPEN_RUN = ['running', 'waiting'];

/**
 * The memory the runs of a routine share, made when it has none. Its stored mode stays `normal`, so
 * that nothing which looks for long-living sessions takes it for one: whether it is in use is the
 * routine's own switch (`options.long`).
 */
export function ensureRoutineMemory(db: Db, routineId: string, now = Date.now()): MemoryRow {
  return atomic(db, () => {
    const known = routineMemory(db, routineId);
    if (known) return known;
    const row = newMemory({ routineId }, now);
    db.insert(t.longMemories).values(row).run();
    return row;
  });
}

/** What a routine's runs keep; its mode is `long` while the switch of one that is there is on. Null before the first such run. */
export function routineMemory(db: Db, routineId: string): MemoryRow | null {
  const [m, r] = [t.longMemories, t.routines];
  const row = db.select().from(m).where(eq(m.routineId, routineId)).get();
  if (!row) return null;
  const routine = db
    .select({ options: r.options, state: r.state })
    .from(r)
    .where(eq(r.id, routineId))
    .get();
  const on = routine && routine.state !== 'deleted' && keepsMemory(routine);
  return { ...row, mode: on ? 'long' : 'normal' };
}

/** Those of the routines that keep one now. */
export const routineMemories = (db: Db): MemoryRow[] =>
  db
    .select({ id: t.longMemories.routineId })
    .from(t.longMemories)
    .where(isNotNull(t.longMemories.routineId))
    .all()
    .flatMap(({ id }) => {
      const memory = id ? routineMemory(db, id) : null;
      return isLong(memory) && memory ? [memory] : [];
    });

/** The run of a routine a session carries out now; null for any other, and once it has ended. */
export function openRunOf(
  db: Db,
  sessionId: string,
  hostedId: string | null = null,
): { routineId: string; startedAt: number | null } | null {
  const x = t.routineRuns;
  const hosted = [...hostedIdsOf(db, sessionId), ...(hostedId ? [hostedId] : [])];
  return (
    db
      .select({ routineId: x.routineId, startedAt: x.startedAt })
      .from(x)
      .where(
        and(
          inArray(x.outcome, OPEN_RUN),
          or(
            eq(x.sessionId, sessionId),
            ...(hosted.length > 0 ? [inArray(x.hostedId, hosted)] : []),
          ),
        ),
      )
      .get() ?? null
  );
}

/**
 * The memory a session works with: its own while it is long-living; else, while it carries out a run
 * of a routine that has one, the routine's. Once that run has ended the session is one like any other,
 * so a conversation its owner goes on with changes nothing for the next run. `hostedId`: the record it
 * runs in, for the start of a run, whose Claude session nobody knows yet.
 */
export function workMemory(
  db: Db,
  sessionId: string,
  hostedId: string | null = null,
): MemoryRow | null {
  const own = memoryOf(db, sessionId);
  if (isLong(own)) return own;
  const run = openRunOf(db, sessionId, hostedId);
  const shared = run ? routineMemory(db, run.routineId) : null;
  return isLong(shared) ? shared : own;
}

// ------------------------------------------------------------------ the mode

const newMemory = (
  whose: Partial<Pick<MemoryRow, 'sessionId' | 'hostedId' | 'routineId'>>,
  now: number,
): MemoryRow => ({
  id: newId(),
  sessionId: null,
  hostedId: null,
  routineId: null,
  ...whose,
  mode: 'normal',
  modeAt: now,
  state: null,
  stoppedWhy: null,
  stoppedAt: null,
  options: '{}',
  lookedAt: null,
  createdAt: now,
  updatedAt: now,
});

/** The memory of a session, made when it has none. */
export function ensureMemory(
  db: Db,
  { sessionId, hostedId }: { sessionId: string | null; hostedId: string | null },
  now = Date.now(),
): MemoryRow {
  return atomic(db, () => {
    const known =
      (sessionId ? memoryOf(db, sessionId) : null) ??
      (hostedId && !sessionId ? memoryOfHosted(db, hostedId) : null);
    if (known) return known;
    const row = newMemory({ sessionId, hostedId }, now);
    db.insert(t.longMemories).values(row).run();
    return row;
  });
}

/** Turns it on or off. Off keeps everything: only nothing of it comes back to the session. */
export function setMode(db: Db, memory: MemoryRow, mode: LongMode, now = Date.now()): MemoryRow {
  if (memory.mode === mode) return memory;
  patch(db, memory.id, { mode, modeAt: now }, now);
  return { ...memory, mode, modeAt: now, updatedAt: now };
}

/** Makes a session long-living for the owner, with what it is for when its charter has none yet. */
export function makeLong(
  db: Db,
  whose: { sessionId: string | null; hostedId: string | null },
  purpose: string | null,
  now = Date.now(),
): MemoryRow {
  return atomic(db, () => {
    const memory = setMode(db, ensureMemory(db, whose, now), 'long', now);
    const text = purpose?.trim();
    if (text && !charterOf(db, memory.id).purpose) setText(db, memory.id, 'purpose', text, now);
    return memory;
  });
}

// ------------------------------------------------------------------ the charter

export interface Charter {
  purpose: LongText | null;
  words: LongText[];
  bounds: LongText | null;
  idle: LongText | null;
  proposed: LongText[];
}

const toText = (row: TextRow): LongText => ({
  id: row.id,
  part: row.part as LongCharterPart,
  text: row.text,
  by: row.by as LongAuthor,
  state: row.state as LongText['state'],
  saidAt: row.saidAt,
  at: row.at,
});

export function charterOf(db: Db, memoryId: string): Charter {
  const x = t.longTexts;
  const rows = db
    .select()
    .from(x)
    .where(
      and(
        eq(x.memoryId, memoryId),
        inArray(x.part, [...CHARTER_PARTS]),
        inArray(x.state, ['kept', 'proposed']),
      ),
    )
    .orderBy(asc(x.at), asc(x.n))
    .all();
  const kept = (part: LongCharterPart) =>
    rows.filter((r) => r.part === part && r.state === 'kept').map(toText);
  return {
    purpose: kept('purpose').at(-1) ?? null,
    words: kept('words'),
    bounds: kept('bounds').at(-1) ?? null,
    idle: kept('idle').at(-1) ?? null,
    proposed: rows.filter((r) => r.state === 'proposed').map(toText),
  };
}

/** The charter as the session gets it: what CHARTER_MAX counts. */
export function charterText(
  charter: Pick<Charter, 'purpose' | 'words' | 'bounds' | 'idle'>,
): string {
  const { purpose, words, bounds, idle } = charter;
  return [
    purpose ? `Purpose: ${purpose.text}` : null,
    words.length > 0
      ? `The owner's words, exact:\n${words.map((w) => `- ${dayOf(w.saidAt ?? w.at)}: "${w.text}"`).join('\n')}`
      : null,
    bounds ? `Bounds: ${bounds.text}` : null,
    idle ? `When nothing is left: ${idle.text}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

/** Lines are the owner's; other runs of spaces, more than one empty line and what no screen shows are not. */
const tidy = (text: string) =>
  seenWords(text)
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

function checkText(text: string): string {
  const own = tidy(text);
  if (!own) throw new LongError('A charter needs words.');
  if (redact(own) !== own) {
    throw new LongError(
      'That looks like a secret (a key, a token or a password), so it was not kept: keep it in the vault.',
    );
  }
  if (own.length > CHARTER_MAX) {
    throw new LongError(
      `The charter is at most ${CHARTER_MAX} characters; this alone is ${own.length}.`,
    );
  }
  return own;
}

/** The purpose of a session that is about to start, or null for none; throws when it cannot be kept. */
export const checkedPurpose = (text: string | null): string | null =>
  text?.trim() ? checkText(text) : null;

/** Refuses a charter that would not come back whole: only the owner shortens their words. */
function checkRoom(charter: Charter): void {
  const { length } = charterText(charter);
  if (length <= CHARTER_MAX) return;
  throw new LongError(
    `With this the charter is ${length} characters, over the ${CHARTER_MAX} that come back after every compaction. Shorten or drop a part first; Vitrine never does.`,
    409,
  );
}

const nextOf = (db: Db, memoryId: string, part: string): number =>
  (db
    .select({ n: t.longTexts.n })
    .from(t.longTexts)
    .where(and(eq(t.longTexts.memoryId, memoryId), eq(t.longTexts.part, part)))
    .orderBy(desc(t.longTexts.n))
    .get()?.n ?? 0) + 1;

function addText(
  db: Db,
  memoryId: string,
  row: Pick<TextRow, 'part' | 'text' | 'by' | 'state'> & Partial<TextRow>,
  now: number,
): TextRow {
  const full: TextRow = {
    id: newId(),
    memoryId,
    n: nextOf(db, memoryId, row.part),
    source: null,
    saidAt: null,
    at: now,
    decidedAt: null,
    ...row,
  };
  db.insert(t.longTexts).values(full).run();
  return full;
}

const decide = (db: Db, id: string, state: string, now: number): void => {
  db.update(t.longTexts).set({ state, decidedAt: now }).where(eq(t.longTexts.id, id)).run();
};

/** Each part but the owner's words is one text: the one before stays as a version. */
function replaceBefore(db: Db, memoryId: string, part: LongCharterPart, now: number): void {
  if (part === 'words') return;
  const x = t.longTexts;
  db.update(x)
    .set({ state: 'replaced', decidedAt: now })
    .where(and(eq(x.memoryId, memoryId), eq(x.part, part), eq(x.state, 'kept')))
    .run();
}

/** The owner writes a part themselves; an empty text takes it away (not their words: drop those). */
export function setText(
  db: Db,
  memoryId: string,
  part: LongCharterPart,
  text: string,
  now = Date.now(),
): void {
  atomic(db, () => {
    if (!text.trim() && part !== 'words') {
      replaceBefore(db, memoryId, part, now);
      patch(db, memoryId, {}, now);
      return;
    }
    const own = checkText(text);
    const same = charterOf(db, memoryId);
    if (part === 'words' ? same.words.some((w) => w.text === own) : same[part]?.text === own)
      return;
    replaceBefore(db, memoryId, part, now);
    addText(db, memoryId, { part, text: own, by: 'owner', state: 'kept', saidAt: now }, now);
    checkRoom(charterOf(db, memoryId));
    patch(db, memoryId, {}, now);
  });
}

/**
 * A session asks for a change of its charter. It is written down as a proposal and nothing else: the
 * owner keeps or drops it. `said`: where the owner's words stand, for a quote of them.
 */
export function proposeText(
  db: Db,
  memoryId: string,
  part: Exclude<LongCharterPart, 'idle'>,
  text: string,
  said: Said | null,
  now = Date.now(),
): LongText {
  if (part === 'words' && !said) {
    throw new LongError('The owner’s words are proposed only with the message they stand in.');
  }
  return atomic(db, () => {
    const own = checkText(text);
    const charter = charterOf(db, memoryId);
    const known = part === 'words' ? charter.words : [charter[part]].filter((x) => x !== null);
    if (known.some((x) => x.text === own))
      throw new LongError('The charter says this already.', 409);
    const waiting = charter.proposed.find((x) => x.part === part && x.text === own);
    if (waiting) return waiting;
    const dropped = db
      .select({ id: t.longTexts.id })
      .from(t.longTexts)
      .where(
        and(
          eq(t.longTexts.memoryId, memoryId),
          eq(t.longTexts.part, part),
          eq(t.longTexts.state, 'dropped'),
          eq(t.longTexts.text, own),
        ),
      )
      .get();
    if (dropped) throw new LongError('The owner dropped this one: it is not proposed again.', 409);
    // A newer proposal of the purpose or the bounds stands in the place of the one before.
    const before = part === 'words' ? null : charter.proposed.find((x) => x.part === part);
    if (before) decide(db, before.id, 'replaced', now);
    else if (charter.proposed.length >= PROPOSALS_MAX) {
      throw new LongError(`${PROPOSALS_MAX} proposals wait for the owner already.`, 409);
    }
    const row = addText(
      db,
      memoryId,
      {
        part,
        text: own,
        by: 'session',
        state: 'proposed',
        source: said?.source ?? null,
        saidAt: said?.at ?? null,
      },
      now,
    );
    patch(db, memoryId, {}, now);
    return toText(row);
  });
}

/** A text of this memory's charter, by its id or the start of it. */
export function findText(db: Db, memoryId: string, ref: string): LongText {
  const { purpose, words, bounds, idle, proposed } = charterOf(db, memoryId);
  const all = [purpose, ...words, bounds, idle, ...proposed].filter((x) => x !== null);
  const found = all.filter((x) => x.id === ref || (ref.length >= 6 && x.id.endsWith(ref)));
  const [one] = found;
  if (!one || found.length > 1) throw new LongError(`No text ${ref} in this charter.`, 404);
  return one;
}

/** The owner keeps a proposal: from then on it is part of the charter, as written. */
export function keepText(db: Db, memoryId: string, id: string, now = Date.now()): void {
  atomic(db, () => {
    const text = findText(db, memoryId, id);
    if (text.state !== 'proposed') return;
    replaceBefore(db, memoryId, text.part, now);
    decide(db, text.id, 'kept', now);
    checkRoom(charterOf(db, memoryId));
    patch(db, memoryId, {}, now);
  });
}

/** The owner drops a proposal, or takes a text out of the charter. */
export function dropText(db: Db, memoryId: string, id: string, now = Date.now()): void {
  atomic(db, () => {
    decide(db, findText(db, memoryId, id).id, 'dropped', now);
    patch(db, memoryId, {}, now);
  });
}

/** Every proposal waiting for the owner, newest first, with whose it is: To do lists them. */
export function openProposals(db: Db): { memory: MemoryRow; text: LongText }[] {
  const rows = db
    .select()
    .from(t.longTexts)
    .innerJoin(t.longMemories, eq(t.longMemories.id, t.longTexts.memoryId))
    .where(and(eq(t.longTexts.state, 'proposed'), eq(t.longMemories.mode, 'long')))
    .orderBy(desc(t.longTexts.at))
    .all();
  return rows.map((r) => ({ memory: r.long_memories, text: toText(r.long_texts) }));
}

// ------------------------------------------------------------------ the state

/** Handoffs kept of one session; older ones go as a new one comes. */
export const STATES_KEPT = 40;
/** Those a page shows. */
export const STATES_SHOWN = 10;

export interface StateRow {
  id: string;
  text: string;
  at: number;
  /** The file it was saved to as well. */
  path: string | null;
}

export function statesOf(db: Db, memoryId: string, limit = STATES_SHOWN): StateRow[] {
  const x = t.longTexts;
  return db
    .select({ id: x.id, text: x.text, at: x.at, path: x.source })
    .from(x)
    .where(and(eq(x.memoryId, memoryId), eq(x.part, 'state'), eq(x.state, 'kept')))
    .orderBy(desc(x.n))
    .limit(limit)
    .all();
}

/**
 * Keeps a handoff of a long-living session, or of a routine's run whose routine keeps a memory, in the
 * store beside its file; nothing for any other.
 */
export function keepState(
  db: Db,
  sessionId: string,
  text: string,
  path: string | null,
  now = Date.now(),
): boolean {
  const memory = workMemory(db, sessionId);
  if (!memory || !isLong(memory)) return false;
  atomic(db, () => {
    addText(
      db,
      memory.id,
      { part: 'state', text: text.trim(), by: 'session', state: 'kept', source: path },
      now,
    );
    // One its owner took back (undo.ts) is of no more use once another is written.
    const x = t.longTexts;
    db.delete(x)
      .where(and(eq(x.memoryId, memory.id), eq(x.part, 'state'), eq(x.state, 'dropped')))
      .run();
    const old = statesOf(db, memory.id, 1000).slice(STATES_KEPT);
    if (old.length > 0) {
      db.delete(t.longTexts)
        .where(
          inArray(
            t.longTexts.id,
            old.map((s) => s.id),
          ),
        )
        .run();
    }
    patch(db, memory.id, {}, now);
  });
  return true;
}
