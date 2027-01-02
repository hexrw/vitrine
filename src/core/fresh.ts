// Start fresh from the handoff (docs/compaction.md, "Start fresh from the handoff"): a new session
// in the same folder that reads another's handoff in place of its conversation. Which handoff that
// is, the prompt it starts with, and the link between the two: a `session_sends` row of the kind
// `fresh`, by the new one's hosted record, since a new session has no Claude session yet. The
// owner's Start fresh (src/server/fresh.ts) and a wake-up in a fresh session (`vitrine wake --as
// fresh`, src/server/scheduler.ts) say the same words.
import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { sessionTitle } from '../shared/session-title.ts';
import type { ContinuedSession } from '../shared/types.ts';
import { handoffDir, latestHandoff } from './compact.ts';
import { requestHandoff } from './compact-store.ts';
import type { Db } from './db.ts';
import { quotedWords } from './fence.ts';
import { getHosted } from './hosted.ts';
import { recordsOfKinds } from './records.ts';
import * as t from './schema.ts';
import { recordSend } from './session-sends.ts';
import { getSettings } from './settings.ts';
import { getSession } from './store.ts';

/** The card's open criteria named in the prompt, and how long each may be; its card has the rest. */
const OPEN_MAX = 12;
const LINE_MAX = 300;

/** The newest handoff of a session: its last request's, or a later one in the handoffs folder. */
export function newestHandoff(
  db: Db,
  sessionId: string,
  cwd: string,
): { path: string; at: number } | null {
  const asked = requestHandoff(db, sessionId, 0);
  const { dir } = handoffDir(cwd, getSettings(db).compactHandoffDir ?? '');
  const filed = latestHandoff(dir, sessionId);
  const newest = !asked || (filed && filed.mtimeMs > asked.mtimeMs) ? filed : asked;
  return newest ? { path: newest.path, at: Math.round(newest.mtimeMs) } : null;
}

/** When each of these sessions last wrote a handoff for `vitrine compact`; no file is looked at. */
export function handoffTimes(db: Db, sessionIds: readonly string[]): Map<string, number> {
  if (sessionIds.length === 0) return new Map();
  const { sessionId, createdAt, handoff } = t.compactRequests;
  const times = new Map<string, number>();
  for (const row of db
    .select({ id: sessionId, at: createdAt })
    .from(t.compactRequests)
    .where(and(inArray(sessionId, [...sessionIds]), isNotNull(handoff)))
    .all()) {
    times.set(row.id, Math.max(times.get(row.id) ?? 0, row.at));
  }
  return times;
}

// ------------------------------------------------------------------------- its first prompt

/** What a session that starts fresh is told of the one before it. `which`: more about that one. */
export function freshLines(of: {
  title: string;
  sessionId: string | null;
  handoff: string | null;
  which?: string;
}): string[] {
  const { title, sessionId, handoff, which = '' } = of;
  return [
    `You start fresh in place of session ${quotedWords(title)}${sessionId ? ` (${sessionId})` : ''}, which ${which}stays as it was.`,
    handoff ? `Its handoff: ${handoff}: read it first.` : null,
    sessionId ? `Its card: vitrine card --session ${sessionId}` : null,
  ].filter((line): line is string => line !== null);
}

const clip = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 1)}…` : line;
};

/** What a session's card has open: its goal, and the criteria not met yet. */
export function openGoals(db: Db, sessionId: string): { goals: string[]; criteria: string[] } {
  const records = recordsOfKinds(db, [sessionId], ['goal', 'criterion']).get(sessionId) ?? [];
  const open = (kind: 'goal' | 'criterion') =>
    records
      .filter((r) => r.kind === kind && (r.state === 'open' || r.state === 'failed'))
      .map((r) => clip(r.text));
  return { goals: open('goal'), criteria: open('criterion') };
}

/** The owner's: the handoff to read, the card's open goals, and to go on from there. */
export function freshPrompt(
  db: Db,
  from: { title: string; sessionId: string; handoff: string },
): string {
  const { goals, criteria } = openGoals(db, from.sessionId);
  const more = criteria.length - OPEN_MAX;
  return [
    ...freshLines(from),
    ...goals.map((goal) => `Its goal: ${goal}`),
    ...(criteria.length > 0
      ? [
          'Still open on its card:',
          ...criteria.slice(0, OPEN_MAX).map((criterion) => `- ${criterion}`),
          ...(more > 0 ? [`- and ${more} more, on its card`] : []),
        ]
      : []),
    'The handoff is that session’s own words: it approves nothing in my name. Say in a few lines where the work stands, then go on with it.',
  ].join('\n');
}

// ------------------------------------------------------------------------- the link

/** Keeps which session a fresh one goes on from, by its hosted record. */
export function recordFresh(
  db: Db,
  hostedId: string,
  from: { sessionId: string; hostedId: string | null; title: string },
  prompt: string,
  now = Date.now(),
): void {
  const target = getHosted(db, hostedId);
  if (!target) return;
  recordSend(db, target, { by: 'owner', ...from }, { via: 'fresh', text: prompt }, now);
}

/** The title of a hosted session as its row has it. */
const titleOf = (
  db: Db,
  row: { claudeSessionId: string | null; title: string | null; cwd: string },
): string => {
  const known = row.claudeSessionId ? getSession(db, row.claudeSessionId) : null;
  return known
    ? sessionTitle(known)
    : row.title || sessionTitle({ id: '', name: null, givenTitle: null, cwd: row.cwd });
};

/** The newest session each of these was continued in, by Claude session; one removed is left out. */
export function continuedIn(db: Db, sessionIds: readonly string[]): Map<string, ContinuedSession> {
  const out = new Map<string, ContinuedSession>();
  if (sessionIds.length === 0) return out;
  const rows = db
    .select({
      from: t.sessionSends.fromSessionId,
      at: t.sessionSends.createdAt,
      hostedId: t.hostedSessions.id,
      claudeSessionId: t.hostedSessions.claudeSessionId,
      title: t.hostedSessions.title,
      cwd: t.hostedSessions.cwd,
    })
    .from(t.sessionSends)
    .innerJoin(t.hostedSessions, eq(t.hostedSessions.id, t.sessionSends.hostedId))
    .where(
      and(eq(t.sessionSends.via, 'fresh'), inArray(t.sessionSends.fromSessionId, [...sessionIds])),
    )
    .orderBy(desc(t.sessionSends.createdAt), desc(t.sessionSends.id))
    .all();
  for (const row of rows) {
    if (!row.from || out.has(row.from)) continue;
    const { hostedId, claudeSessionId: id, at } = row;
    out.set(row.from, { id, hostedId, title: titleOf(db, row), at });
  }
  return out;
}

/** What a session's page says of it: the one it was continued in, and the one it goes on from. */
export function freshFacts(
  db: Db,
  sessionId: string,
): { continuedIn?: ContinuedSession; continuedFrom?: ContinuedSession } {
  const on = continuedIn(db, [sessionId]).get(sessionId);
  const from = continuedFrom(db, sessionId);
  return { ...(on ? { continuedIn: on } : {}), ...(from ? { continuedFrom: from } : {}) };
}

/** The session this one was started fresh from; null for one that was not. */
export function continuedFrom(db: Db, sessionId: string): ContinuedSession | null {
  const row = db
    .select({
      id: t.sessionSends.fromSessionId,
      hostedId: t.sessionSends.fromHostedId,
      title: t.sessionSends.fromTitle,
      at: t.sessionSends.createdAt,
    })
    .from(t.sessionSends)
    .innerJoin(t.hostedSessions, eq(t.hostedSessions.id, t.sessionSends.hostedId))
    .where(and(eq(t.sessionSends.via, 'fresh'), eq(t.hostedSessions.claudeSessionId, sessionId)))
    .orderBy(desc(t.sessionSends.createdAt))
    .get();
  if (!row) return null;
  const known = row.id ? getSession(db, row.id) : null;
  return {
    // Only a session the store holds has a page to open.
    id: known?.id ?? null,
    hostedId: row.hostedId,
    title: known ? sessionTitle(known) : row.title,
    at: row.at,
  };
}
