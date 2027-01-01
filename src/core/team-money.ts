// What a team's sessions cost, and its budget for a day (docs/teams.md, "What a team costs"). Money is
// counted as a long-living session's is (long/keep-store.ts): each turn the owner did not start is a
// run with what the session had cost before it, and the budget holds the sum of those runs. A wake-up
// a member set and a nudge have such a run already; a message of a teammate, and the work a session
// was started for by one of the team, get one here. The owner's next prompt ends it.
//
// The page also shows the whole cost, whoever started the turns: from each session's own history, the
// days it was in the team.
import { createHash } from 'node:crypto';
import { and, eq, gte, isNotNull, isNull, or } from 'drizzle-orm';
import type { TeamCost } from '../shared/types.ts';
import { dayOf, startOfDay } from './calendar.ts';
import type { Db } from './db.ts';
import { getHosted } from './hosted.ts';
import { raiseQuietly } from './inbox.ts';
import { hasOpenRun, ownSpend, rollRun } from './long/keep-store.ts';
import { chainFor, createTyped, deliver, type RunRow, TEAM_KIND } from './schedule-store.ts';
import * as t from './schema.ts';
import { dayCosts, daysBefore, readSessionSpend } from './spend.ts';
import { getTeam, goOnTeam, inQuotes, type MemberRow, memberNow, pauseTeam } from './teams.ts';
import { freshSpend } from './usage-tail.ts';

/** A session's whole cost so far; null when it is not known. */
export type TotalOf = (sessionId: string) => number | null;

/**
 * Begins the run of a turn that a teammate has a session take. `key` names what it is for, so that it
 * is begun once. The turn's time is written when it was typed (`startedAt` null until then).
 */
export function beginTeamRun(
  db: Db,
  r: {
    key: string;
    teamId: string;
    hostedId: string;
    sessionId: string | null;
    note: string;
    base: number | null;
    startedAt: number | null;
  },
  now: number,
): RunRow | null {
  const id = `t-${createHash('sha256').update(r.key).digest('hex').slice(0, 16)}`;
  const { hostedId, sessionId } = r;
  const entry = createTyped(
    db,
    { id, kind: TEAM_KIND, payload: { team: r.teamId }, hostedId, sessionId, note: r.note },
    now,
  );
  if (!entry) return null;
  return deliver(
    db,
    entry,
    {
      firedAt: now,
      outcome: 'fired',
      // The wake-ups it had since the owner last touched it still count.
      chain: chainFor(db, hostedId) - 1,
      hostedId,
      sessionId,
      spendBase: r.base,
      startedAt: r.startedAt,
    },
    ['active'],
    now,
  );
}

/** A session of the team started this one into it: the work it was started for is the team's. */
export function startedByTeam(db: Db, teamId: string, hostedId: string, now = Date.now()): void {
  const sessionId = getHosted(db, hostedId)?.claudeSessionId ?? null;
  // One that goes on with an old conversation had cost something before.
  const base = sessionId === null ? 0 : (totalOf(db, now)(sessionId) ?? 0);
  const run = { key: `start:${hostedId}`, teamId, hostedId, sessionId, note: 'started' };
  beginTeamRun(db, { ...run, base, startedAt: now }, now);
}

/** The runs of teams' messages still open: whose turns are not the owner's. */
export const openTeamRuns = (db: Db): RunRow[] =>
  db
    .select({ run: t.scheduleRuns })
    .from(t.scheduleRuns)
    .innerJoin(t.schedules, eq(t.schedules.id, t.scheduleRuns.scheduleId))
    .where(
      and(
        eq(t.schedules.kind, TEAM_KIND),
        isNotNull(t.scheduleRuns.startedAt),
        isNull(t.scheduleRuns.endedAt),
      ),
    )
    .all()
    .map((row) => row.run);

const midnight = (now: number): number => startOfDay(dayOf(now)) ?? now;

/** Ends yesterday's open runs at what they had cost; the same runs go on as today's. */
export function rollTeamRuns(db: Db, runs: readonly RunRow[], total: TotalOf, now: number): void {
  const today = midnight(now);
  for (const run of runs) {
    if ((run.startedAt ?? now) >= today || !run.sessionId) continue;
    const sum = total(run.sessionId);
    if (sum !== null) rollRun(db, run, sum, now);
  }
}

/** Those in the team now, and those that left it today for no other team. */
function countedToday(db: Db, teamId: string, today: number): MemberRow[] {
  const m = t.teamMembers;
  return db
    .select()
    .from(m)
    .where(and(eq(m.teamId, teamId), or(isNull(m.leftAt), gte(m.leftAt, today))))
    .all()
    .filter((row) => row.leftAt === null || memberNow(db, row.hostedId) === null);
}

/** What the team's sessions spent today in turns the owner did not start: what its budget counts. */
export function teamSpentToday(db: Db, teamId: string, total: TotalOf, now: number): number {
  const today = midnight(now);
  // One that left and came back counts from when it first joined today.
  const since = new Map<string, number>();
  for (const row of countedToday(db, teamId, today)) {
    const from = Math.max(today, row.joinedAt);
    since.set(row.hostedId, Math.min(from, since.get(row.hostedId) ?? from));
  }
  let sum = 0;
  for (const [hostedId, from] of since) {
    const sessionId = getHosted(db, hostedId)?.claudeSessionId ?? null;
    const open = sessionId !== null && hasOpenRun(db, [hostedId]);
    sum += ownSpend(db, [hostedId], from, open ? total(sessionId) : null);
  }
  return sum;
}

/**
 * Pauses each team whose budget for today is used, which the Inbox tells once a day, and lets go on
 * those that an earlier day's budget paused. Whether anything changed.
 */
export function budgetsNow(db: Db, total: TotalOf, now: number): boolean {
  const today = midnight(now);
  let changed = false;
  for (const team of db
    .select()
    .from(t.teams)
    .where(and(isNotNull(t.teams.budgetUsd), isNull(t.teams.dissolvedAt)))
    .all()) {
    if (team.pausedBy === 'vitrine' && (team.pausedAt ?? now) < today) {
      goOnTeam(db, team.id, now);
      changed = true;
    } else if (team.pausedAt !== null) continue;
    const budget = team.budgetUsd ?? 0;
    const spent = teamSpentToday(db, team.id, total, now);
    if (spent < budget) continue;
    pauseTeam(db, team.id, 'vitrine', 'budget', now);
    changed = true;
    raiseQuietly(
      db,
      {
        kind: 'team-paused',
        title: `Paused by its budget: the team ${inQuotes(team.name)}`,
        body:
          `Its sessions spent $${spent.toFixed(2)} at list price today in turns you did not start, and its budget is ` +
          `$${budget.toFixed(2)} a day. Nothing starts by itself in them until tomorrow. What works now goes on to its end, and a prompt of yours is never held.\n\n` +
          'To let it go on today, raise the budget on the team’s page, under Limits.',
        // A larger budget used up as well, the same day, is news.
        key: `team-paused:${team.id}:${dayOf(now)}:${budget}`,
        about: { type: 'page', id: 'sessions' },
      },
      { once: true, now },
    );
  }
  return changed;
}

/** A session's cost so far, its transcript's unread end with it. */
export const totalOf =
  (db: Db, now: number): TotalOf =>
  (sessionId) =>
    readSessionSpend(db, sessionId, freshSpend(db, [sessionId], now)).total.cost;

/** What the team costs, for its page. */
export function teamCost(db: Db, teamId: string, now = Date.now()): TeamCost {
  getTeam(db, teamId);
  const today = dayOf(now);
  const weekFrom = daysBefore(today, 6);
  const times = new Map<string, { from: string; to: string }[]>();
  for (const row of db.select().from(t.teamMembers).where(eq(t.teamMembers.teamId, teamId)).all()) {
    const span = { from: dayOf(row.joinedAt), to: dayOf(row.leftAt ?? now) };
    times.set(row.hostedId, [...(times.get(row.hostedId) ?? []), span]);
  }
  const members: TeamCost['members'] = {};
  let todayUsd = 0;
  let sinceUsd = 0;
  let weekUsd = 0;
  for (const [hostedId, spans] of times) {
    const sessionId = getHosted(db, hostedId)?.claudeSessionId;
    if (!sessionId) continue;
    const inTeam = (day: string) => spans.some((s) => day >= s.from && day <= s.to);
    const { total, days } = readSessionSpend(db, sessionId, freshSpend(db, [sessionId], now));
    const kept = days.reduce((sum, d) => sum + d.total.cost, 0);
    const mine = { todayUsd: 0, sinceUsd: 0 };
    for (const d of days) {
      if (!inTeam(d.day)) continue;
      mine.sinceUsd += d.total.cost;
      if (d.day === today) mine.todayUsd += d.total.cost;
      if (d.day >= weekFrom) weekUsd += d.total.cost;
    }
    // What its transcript holds beyond the history was written within the last hours: today's.
    if (inTeam(today)) {
      const unread = Math.max(0, total.cost - kept);
      mine.todayUsd += unread;
      mine.sinceUsd += unread;
    }
    members[hostedId] = mine;
    todayUsd += mine.todayUsd;
    sinceUsd += mine.sinceUsd;
  }
  const week = [...dayCosts(db, weekFrom, today, now).values()].reduce((a, b) => a + b, 0);
  return {
    todayUsd,
    sinceUsd,
    byItselfUsd: teamSpentToday(db, teamId, totalOf(db, now), now),
    weekShare: week > 0 ? Math.min(1, weekUsd / week) : null,
    members,
  };
}
