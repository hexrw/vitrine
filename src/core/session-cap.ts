// How many sessions may run at once (docs/sessions.md, "How many may run"): one cap for those that
// sessions, routines and the master started, one for each of these starters, and one for all, which
// is off until the owner sets it. A start over a cap is refused with the count and the setting, and
// nothing is queued: whoever asked decides what to do. Who started what is read from the records
// each start leaves already: a send of `vitrine session new` by a session, a routine's run, an act
// of the master's that no card was pressed for. A session that sleeps does not run.
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { AppSettings } from '../shared/types.ts';
import type { Db } from './db.ts';
import * as t from './schema.ts';
import type { Sender } from './session-sends.ts';
import { teamCapOf } from './teams.ts';

/** Who starts one: the owner, or another starter by its own name. */
export type Starter = 'owner' | `session:${string}` | `routine:${string}` | 'master';

export interface Caps {
  /** Running at once, whoever started them; 0: no cap. */
  all: number;
  started: number;
  each: number;
}

export const sessionCaps = (s: Partial<AppSettings>): Caps => ({
  all: s.sessionsAtOnce ?? 0,
  started: s.startedSessionsAtOnce ?? 6,
  each: s.startedSessionsEach ?? 3,
});

export interface Running {
  all: number;
  /** Of these, how many each starter but the owner started. */
  by: ReadonlyMap<Starter, number>;
}

/** The starter a command's caller is. */
export const starterOf = (caller: Pick<Sender, 'by' | 'hostedId' | 'sessionId'>): Starter =>
  caller.by === 'owner' ? 'owner' : `session:${caller.hostedId ?? caller.sessionId ?? ''}`;

/** Who started these hosted sessions; the owner's are left out. */
export function startersOf(db: Db, ids: readonly string[]): Map<string, Starter> {
  const by = new Map<string, Starter>();
  if (ids.length === 0) return by;
  const sends = db
    .select({
      id: t.sessionSends.hostedId,
      hostedId: t.sessionSends.fromHostedId,
      sessionId: t.sessionSends.fromSessionId,
    })
    .from(t.sessionSends)
    .where(
      and(
        inArray(t.sessionSends.hostedId, [...ids]),
        inArray(t.sessionSends.via, ['new', 'start']),
        eq(t.sessionSends.sender, 'session'),
      ),
    )
    .all();
  for (const s of sends) by.set(s.id, starterOf({ by: 'session', ...s }));
  // A routine's session counts while its run does: once it ended, the session only waits to be
  // read or put to sleep, and the next run must not be refused over it.
  const runs = db
    .select({ id: t.routineRuns.hostedId, routine: t.routineRuns.routineId })
    .from(t.routineRuns)
    .where(and(inArray(t.routineRuns.hostedId, [...ids]), isNull(t.routineRuns.endedAt)))
    .all();
  for (const r of runs) if (r.id) by.set(r.id, `routine:${r.routine}`);
  // What the owner pressed a card for is the owner's own start.
  const acts = db
    .select({ id: t.masterActions.hostedId })
    .from(t.masterActions)
    .where(
      and(
        inArray(t.masterActions.hostedId, [...ids]),
        inArray(t.masterActions.tool, ['start', 'resume']),
        eq(t.masterActions.approvedBy, 'right-away'),
      ),
    )
    .all();
  for (const a of acts) if (a.id) by.set(a.id, 'master');
  return by;
}

/** How many run now, and who started them. */
export function runningNow(db: Db, sessions: readonly { id: string; state: string }[]): Running {
  const running = sessions.filter((s) => s.state === 'running').map((s) => s.id);
  const by = new Map<Starter, number>();
  for (const starter of startersOf(db, running).values())
    by.set(starter, (by.get(starter) ?? 0) + 1);
  return { all: running.length, by };
}

const startedOf = (running: Running): number =>
  [...running.by.values()].reduce((sum, n) => sum + n, 0);

const NOTHING = 'Nothing was started, and nothing is queued.';

/**
 * The number its owner gave the team of a session that starts another: how many that the team's
 * sessions started run at once. It stands in place of the setting for each alone; null: none given.
 */
export interface TeamCap {
  name: string;
  most: number;
  running: number;
}

export function teamCap(db: Db, running: Running, starter: Starter): TeamCap | null {
  if (!starter.startsWith('session:')) return null;
  const team = teamCapOf(db, starter.slice('session:'.length));
  if (!team) return null;
  const by = (hostedId: string) => running.by.get(`session:${hostedId}`) ?? 0;
  return {
    name: team.name,
    most: team.most,
    running: team.members.reduce((sum, id) => sum + by(id), 0),
  };
}

/** Why `starter` may not start one more now, in words; null when it may. */
export function capRefusal(
  caps: Caps,
  running: Running,
  starter: Starter,
  team: TeamCap | null = null,
): string | null {
  if (caps.all > 0 && running.all >= caps.all) {
    return `${running.all} of ${caps.all} sessions run now, the most at once (Settings, This machine’s load: Running sessions, yours too). ${NOTHING} Stop one or let it sleep first.`;
  }
  if (starter === 'owner') return null;
  const own = running.by.get(starter) ?? 0;
  if (team && team.running >= team.most) {
    return `${team.running} of ${team.most} sessions that the team “${team.name}” started run now, the most its owner gave it (the team’s page: Limits). ${NOTHING} Wait until one is done and stop it, or do the work here.`;
  }
  if (!team && own >= caps.each) {
    const who =
      starter === 'master'
        ? 'the Master'
        : starter.startsWith('routine:')
          ? 'this routine'
          : 'this session';
    return `${own} of ${caps.each} sessions that ${who} started run now, the most for one (Settings, This machine’s load: Of these, started by one). ${NOTHING} Wait until one is done and stop it, or do the work here.`;
  }
  const started = startedOf(running);
  if (started >= caps.started) {
    return `${started} of ${caps.started} sessions that sessions, routines and the Master started run now, the most at once on this machine (Settings, This machine’s load: Running sessions that others started). ${NOTHING} Try again once one of them is done.`;
  }
  return null;
}

/** What a session reads after it started one: how many run, of how many. `running` is with it. */
export const capLine = (
  caps: Caps,
  running: Running,
  starter: Starter,
  team: TeamCap | null = null,
): string =>
  (team
    ? `running now: ${team.running} of ${team.most} this team may start, `
    : `running now: ${running.by.get(starter) ?? 0} of ${caps.each} this session may start, `) +
  `${startedOf(running)} of ${caps.started} that sessions, routines and the Master started`;
