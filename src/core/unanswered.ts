// What waits for the owner's answer and is told again (docs/inbox.md, "Told again"): a question a
// session recorded that is still open, and a session Vitrine runs whose own dialog waits (a
// permission prompt, a question, a plan). Once after `remindAfterMinutes`, a last time after
// `remindLastHours`, then never. Which of it is due is worked out here; src/server/unanswered.ts
// looks every half minute and tells it.
//
// How often each was told is one row of `settings` that is no setting (UNANSWERED), so a server
// that starts again neither begins anew nor forgets one, and whoever shows what waits can read it
// (`tellings`). It is written only when an entry comes, goes or is told.
import { and, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm';
import type { AppSettings, NeedsBrief } from '../shared/types.ts';
import type { Db } from './db.ts';
import { needsBriefs } from './decisions.ts';
import { notShown } from './moves.ts';
import { getRecord } from './records.ts';
import * as t from './schema.ts';
import { isVitrineFolder } from './sessions.ts';
import { putOffs } from './todo-later.ts';

const MINUTE = 60_000;
/** Until then a dialog is not followed: most are answered, and each one followed writes the store. */
export const PROMPT_FOLLOWED_MS = 5 * MINUTE;

const UNANSWERED = 'unansweredTold';

/** The ages at which something is told again, from the settings; none when both are off. */
export const stepsOf = (s: Pick<AppSettings, 'remindAfterMinutes' | 'remindLastHours'>): number[] =>
  [(s.remindAfterMinutes ?? 15) * MINUTE, (s.remindLastHours ?? 4) * 60 * MINUTE]
    .filter((ms) => ms > 0)
    .sort((a, b) => a - b);

export interface Waiting {
  /** `q:<record>`, or `d:<session>:<since>`: the next dialog of a session is another. */
  key: string;
  kind: 'question' | 'dialog';
  sessionId: string;
  since: number;
  /** The session went on without the answer: told again once at most. */
  wentOn: boolean;
}

interface Told {
  /** When the time began to run: when it was asked, or came back. */
  from: number;
  /** Steps that are over, told or not. */
  steps: number;
  /** How often it was told, the first time among them. */
  told: number;
}

interface Book {
  /** When it was written last. */
  at: number;
  told: Record<string, Told>;
}

const isTold = (v: unknown): v is Told =>
  typeof v === 'object' &&
  v !== null &&
  ['from', 'steps', 'told'].every((k) => typeof (v as Record<string, unknown>)[k] === 'number');

/** What was kept; null before the first look ever. */
function readBook(db: Db): Book | null {
  const row = db
    .select({ value: t.settings.value })
    .from(t.settings)
    .where(eq(t.settings.key, UNANSWERED))
    .get();
  if (!row) return null;
  try {
    const { at, told } = JSON.parse(row.value) as { at?: unknown; told?: unknown };
    const entries = Object.entries(told && typeof told === 'object' ? told : {}).filter(
      (entry): entry is [string, Told] => isTold(entry[1]),
    );
    return { at: typeof at === 'number' ? at : 0, told: Object.fromEntries(entries) };
  } catch {
    return { at: 0, told: {} };
  }
}

function writeBook(db: Db, told: Record<string, Told>, now: number): void {
  const value = JSON.stringify({ at: now, told } satisfies Book);
  db.insert(t.settings)
    .values({ key: UNANSWERED, value, updatedAt: now })
    .onConflictDoUpdate({ target: t.settings.key, set: { value, updatedAt: now } })
    .run();
}

/** How often each entry was told, the first time among them; those told only once are left out. */
export function tellings(db: Db): ReadonlyMap<string, number> {
  const told = readBook(db)?.told ?? {};
  return new Map(Object.entries(told).flatMap(([key, v]) => (v.told > 1 ? [[key, v.told]] : [])));
}

/** Everything that waits for an answer now. */
export function waitingNow(db: Db, now = Date.now()): Waiting[] {
  const elsewhere = notShown(db);
  const away = putOffs(db);
  const { id, sessionId, createdAt } = t.workRecords;
  const questions = db
    .select({ id, sessionId, createdAt, cwd: t.sessions.cwd })
    .from(t.workRecords)
    .leftJoin(t.sessions, eq(t.sessions.id, sessionId))
    .where(and(eq(t.workRecords.kind, 'question'), isNull(t.workRecords.closedAt)))
    .all()
    // One the owner put off comes back by itself, as a reminder.
    .filter((q) => (away.get(q.id)?.until ?? null) === null)
    .map((q): Waiting & { cwd: string | null } => ({
      key: `q:${q.id}`,
      kind: 'question',
      sessionId: q.sessionId,
      since: q.createdAt,
      wentOn: false,
      cwd: q.cwd,
    }));
  // Only sessions Vitrine runs: the first notification was about those alone.
  const hosted = db
    .select({ id: t.hostedSessions.claudeSessionId })
    .from(t.hostedSessions)
    .where(and(eq(t.hostedSessions.state, 'running'), isNotNull(t.hostedSessions.claudeSessionId)))
    .all()
    .flatMap((h) => (h.id ? [h.id] : []));
  const dialogs = db
    .select({ id: t.sessions.id, statusAt: t.sessions.statusAt, cwd: t.sessions.cwd })
    .from(t.sessions)
    .where(
      and(
        eq(t.sessions.status, 'waiting'),
        eq(t.sessions.archived, 0),
        inArray(t.sessions.id, hosted),
      ),
    )
    .all()
    .flatMap(({ id: of, statusAt, cwd }) =>
      statusAt === null || now - statusAt < PROMPT_FOLLOWED_MS
        ? []
        : [
            {
              key: `d:${of}:${statusAt}`,
              kind: 'dialog' as const,
              sessionId: of,
              since: statusAt,
              wentOn: false,
              cwd,
            },
          ],
    );
  return [...questions, ...dialogs]
    .filter((w) => !elsewhere.has(w.sessionId) && !isVitrineFolder(w.cwd))
    .map(({ cwd: _, ...w }) => w);
}

/**
 * Whether the session went on without the answer, where a question's record says so. This build
 * keeps no such word; one that does (`wentOn` on the record) is heard with no change here.
 */
export function wentOnWithout(db: Db, key: string): boolean {
  if (!key.startsWith('q:')) return false;
  const record = getRecord(db, key.slice(2));
  return record !== null && 'wentOn' in record && Boolean(record.wentOn);
}

export interface Due extends Waiting {
  /** When the time began to run. */
  from: number;
  /** How often it was told before. */
  told: number;
}

/**
 * One look: what is to be told again now. What newly waits is taken up, what no longer does is
 * forgotten. The first look ever tells nothing of what was asked before it: an owner who updates
 * is not told of a month's open questions. A question that waited before and is open again counts
 * from now.
 */
export function lookAtWaiting(
  db: Db,
  waiting: readonly Waiting[],
  steps: readonly number[],
  now = Date.now(),
): Due[] {
  const book = readBook(db);
  const told: Record<string, Told> = {};
  const due: Due[] = [];
  let changed = book === null;
  for (const w of waiting) {
    let known = book?.told[w.key];
    if (!known) {
      const back = w.kind === 'question' && book !== null && w.since <= book.at;
      known = { from: back ? now : w.since, steps: book === null ? steps.length : 0, told: 1 };
      changed = true;
    }
    told[w.key] = known;
    const over = steps.filter((ms) => now - known.from >= ms).length;
    if (over > known.steps) due.push({ ...w, from: known.from, told: known.told });
  }
  if (Object.keys(book?.told ?? {}).some((key) => !(key in told))) changed = true;
  if (changed) writeBook(db, told, now);
  // Asked of the records only once it matters: this reads each one whole.
  return due.filter((w) => {
    const last = wentOnWithout(db, w.key) && w.told > 1;
    if (last) passStep(db, [w.key], [], steps, now);
    return !last;
  });
}

/** The step of these is over: `heard` were told, the others kept quiet. */
export function passStep(
  db: Db,
  keys: readonly string[],
  heard: readonly string[],
  steps: readonly number[],
  now = Date.now(),
): void {
  const book = readBook(db);
  if (!book) return;
  for (const key of keys) {
    const known = book.told[key];
    if (!known) continue;
    const over = steps.filter((ms) => now - known.from >= ms).length;
    const told = known.told + (heard.includes(key) ? 1 : 0);
    book.told[key] = { ...known, steps: Math.max(known.steps, over), told };
  }
  writeBook(db, book.told, now);
}

/** Whether what a notice of the Inbox tells of (its key without the kind) waits no more. */
export function answered(db: Db, key: string): boolean {
  if (key.startsWith('q:')) {
    const row = db
      .select({ id: t.workRecords.id })
      .from(t.workRecords)
      .where(and(eq(t.workRecords.id, key.slice(2)), isNull(t.workRecords.closedAt)))
      .get();
    return row === undefined;
  }
  const at = key.lastIndexOf(':');
  const row = db
    .select({ statusAt: t.sessions.statusAt })
    .from(t.sessions)
    .where(and(eq(t.sessions.id, key.slice(2, at)), eq(t.sessions.status, 'waiting')))
    .get();
  return row?.statusAt !== Number(key.slice(at + 1));
}

/** What each asks, in a line. */
export function asked(db: Db, due: readonly Waiting[]): Map<string, string> {
  const dialogs = due.filter((w) => w.kind === 'dialog');
  const briefs: Map<string, NeedsBrief> = needsBriefs(
    db,
    dialogs.length === 0
      ? []
      : db
          .select({
            id: t.sessions.id,
            waitingFor: t.sessions.waitingFor,
            statusAt: t.sessions.statusAt,
          })
          .from(t.sessions)
          .where(
            and(
              inArray(
                t.sessions.id,
                dialogs.map((w) => w.sessionId),
              ),
              ne(t.sessions.status, 'ended'),
            ),
          )
          .all()
          .map((s) => ({ ...s, status: 'waiting' })),
  );
  return new Map(
    due.map((w) => {
      const record = w.kind === 'question' ? getRecord(db, w.key.slice(2)) : null;
      const text = record?.kind === 'question' ? record.text : briefs.get(w.sessionId)?.text;
      return [w.key, (text ?? 'Waiting for your answer').replace(/\s+/g, ' ').trim()];
    }),
  );
}

/** "15 min", "4 h", "3 d". */
export function ageWords(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / MINUTE));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} d`;
}

const TIMES = ['', 'once', 'twice', 'three times', 'four times'];
/** "Asked 4 h ago, told three times." */
export const toldLine = (age: number, told: number): string =>
  `Asked ${ageWords(age)} ago, told ${TIMES[told] ?? `${told} times`}.`;
