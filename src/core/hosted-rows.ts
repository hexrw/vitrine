// What the board knows of hosted sessions, added to each record as the web server answers (see
// HostedSession in src/shared/types.ts): the project its folder belongs to, its Claude session's
// name, tickets and pull request, when it last did something, and whether its Claude session
// runs somewhere else, and where. Read only: nothing here makes a project or writes a row, so a list can be
// answered as often as it is asked for.
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { CarryOnView, HostedSession, ProjectRef, PullRequestRef } from '../shared/types.ts';
import { carryOnView, heldCarryOns } from './after-sleep-store.ts';
import { waitingCounts } from './answers.ts';
import { withArchivedFrom } from './archived-from.ts';
import { hostedAutoAccept } from './auto-accept.ts';
import { blockedSince, blockerOf, dayStart } from './blocked.ts';
import { FRESH_WINDOW_MS, sessionCaches } from './cache.ts';
import { sessionAhead } from './calls.ts';
import { hookPointFile, sessionContext } from './compact.ts';
import type { Db } from './db.ts';
import { deriveTicket } from './derive.ts';
import { parseWorkItemUrl } from './forge.ts';
import { continuedIn, handoffTimes } from './fresh.ts';
import { getHosted, withSdkStatus } from './hosted.ts';
import { iconField } from './icon-store.ts';
import { type LastTurn, lastTurn } from './last-turn.ts';
import { carriesOn } from './limit-stop.ts';
import { limitSwitches } from './limit-wake.ts';
import { longMarks } from './long/keep-view.ts';
import { withMoves } from './moves.ts';
import { HOST } from './paths.ts';
import { type Location, locate, throwawayFolder } from './projects.ts';
import { type SessionRefs, sessionRefs, toProjectRef } from './refs.ts';
import { routineMarks } from './routines.ts';
import { openWakes, type ScheduleRow, wakeForecast, wakeView } from './schedule-store.ts';
import * as t from './schema.ts';
import { openSelf, selfView, withSelfReasons } from './self-control.ts';
import { groupMembership } from './session-groups.ts';
import { withThreads } from './session-links.ts';
import { readLive } from './sessions.ts';
import { getSettings } from './settings.ts';
import { heavyMarks } from './spend.ts';
import { teamPlaces, teamRules } from './teams.ts';
import { startTicketsOf } from './tickets/start-ticket.ts';
import { part } from './timed.ts';
import { type LiveProcess, whereSoon } from './where-running.ts';
import { overlapsWith } from './worktree-overlaps.ts';

/** The Claude sessions whose process runs now, from Claude Code's live session files. */
export type LiveSessions = () => ReadonlyMap<string, unknown>;

/** A live file's process, when the value read has one. */
const processOf = (value: unknown): LiveProcess | null =>
  value && typeof value === 'object' && typeof (value as LiveProcess).pid === 'number'
    ? (value as LiveProcess)
    : null;

type ProjectRow = typeof t.projects.$inferSelect;

/** Where a folder sits on disk rarely changes: it is looked at again after this long. */
const LOCATE_MS = 60_000;
const located = new Map<string, { at: number; where: Location }>();

function locateSoon(cwd: string, now: number): Location {
  const known = located.get(cwd);
  if (known && now - known.at < LOCATE_MS) return known.where;
  const where = locate(cwd);
  located.set(cwd, { at: now, where });
  return where;
}

/**
 * The project holding a folder on this machine, found the way projectForFolder finds it (its
 * worktree, checkout or folder among the projects' roots, then its origin remote), but never
 * made: null when no known project holds it, or the folder is throwaway.
 */
export function projectHolding(db: Db, cwd: string, now = Date.now()): ProjectRow | null {
  // A throwaway folder (a temporary directory) belongs to no project, whatever its remote.
  if (throwawayFolder(cwd)) return null;
  const where = locateSoon(cwd, now);
  const candidates = [where.worktreeRoot, where.mainRoot, where.folder].filter(
    (p): p is string => p !== null,
  );
  const roots = db
    .select({ path: t.projectRoots.path, projectId: t.projectRoots.projectId })
    .from(t.projectRoots)
    .where(and(eq(t.projectRoots.host, HOST), inArray(t.projectRoots.path, candidates)))
    .all();
  const byRoot = candidates
    .map((path) => roots.find((r) => r.path === path)?.projectId)
    .find((id) => id !== undefined);
  if (byRoot) return db.select().from(t.projects).where(eq(t.projects.id, byRoot)).get() ?? null;
  if (!where.remote) return null;
  return (
    db
      .select()
      .from(t.projects)
      .where(
        and(
          eq(t.projects.forgeHost, where.remote.host),
          eq(t.projects.repoPath, where.remote.repoPath),
        ),
      )
      .get() ?? null
  );
}

/**
 * The project of each of these sessions as their rows show it (withBoardFacts), by its id alone: its
 * Claude session's, else the one that holds its folder. Null where no known project does.
 */
export function projectIdsOf(
  db: Db,
  sessions: readonly Pick<HostedSession, 'id' | 'claudeSessionId' | 'cwd'>[],
  now = Date.now(),
): Map<string, string | null> {
  const claudeIds = sessions.flatMap((s) => (s.claudeSessionId ? [s.claudeSessionId] : []));
  const ofClaude = new Map(
    (claudeIds.length === 0
      ? []
      : db
          .select({ id: t.sessions.id, projectId: t.projects.id })
          .from(t.sessions)
          .innerJoin(t.projects, eq(t.projects.id, t.sessions.projectId))
          .where(inArray(t.sessions.id, claudeIds))
          .all()
    ).map((r) => [r.id, r.projectId]),
  );
  const byFolder = new Map<string, string | null>();
  return new Map(
    sessions.map((s) => {
      const own = s.claudeSessionId ? ofClaude.get(s.claudeSessionId) : undefined;
      if (own) return [s.id, own];
      if (!byFolder.has(s.cwd)) byFolder.set(s.cwd, projectHolding(db, s.cwd, now)?.id ?? null);
      return [s.id, byFolder.get(s.cwd) ?? null];
    }),
  );
}

/** Each key once, the first spelling kept, compared without case. */
function uniqueKeys(keys: readonly (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of keys) {
    const key = raw?.trim();
    if (!key || seen.has(key.toUpperCase())) continue;
    seen.add(key.toUpperCase());
    out.push(key);
  }
  return out;
}

/**
 * The files withBoardFacts reads for these records beside the store and Claude Code's live files:
 * each Claude session's transcript (its cache, how full its context is) and the window its hooks
 * found.
 */
export function boardFactsFiles(db: Db, sessions: readonly HostedSession[]): string[] {
  const ids = [
    ...new Set(sessions.map((s) => s.claudeSessionId).filter((id): id is string => !!id)),
  ];
  if (ids.length === 0) return [];
  const transcripts = db
    .select({ path: t.transcripts.path })
    .from(t.transcripts)
    .where(and(inArray(t.transcripts.sessionId, ids), isNull(t.transcripts.agentId)))
    .all()
    .map((r) => r.path);
  return [
    ...transcripts,
    ...ids.map(hookPointFile).filter((path): path is string => path !== null),
  ];
}

/** A promise older than this is history: nobody is waiting for the rest of it. */
const STOPPED_EARLY_MS = 24 * 3_600_000;

/** At rest: its turn has ended, or nothing runs it, here or elsewhere. */
const rests = (s: HostedSession, liveElsewhere: boolean): boolean =>
  s.state === 'running' ? s.status === 'idle' || s.status === 'waiting' : !liveElsewhere;

/**
 * Whether a session whose last message only promised work may have stopped before the end: at rest
 * with nothing it waits for, not archived, and the message less than a day old. A wake-up, answers
 * on their way, a carry-on or a compaction still to come, a restart that cut it off, an error, and
 * work in the background each say why it rests.
 */
function stoppedEarly(
  s: HostedSession,
  turn: LastTurn | null,
  now: number,
  ahead: () => number,
): { at: number | null } | null {
  if (!turn?.promises || (turn.at !== null && now - turn.at > STOPPED_EARLY_MS)) return null;
  if (s.state === 'running' ? s.status !== 'idle' : s.exitReason === 'crashed') return null;
  if (s.archivedAt || s.cutBusy || s.answersWaiting || s.wakeUps?.length) return null;
  if (s.selfControl || s.carryOn || s.moving) return null;
  // Its work goes on in the session started fresh from its handoff.
  if (s.continuedIn && (turn.at ?? 0) <= s.continuedIn.at) return null;
  return s.state === 'running' && ahead() > 0 ? null : { at: turn.at };
}

/** The start of a prompt, on one line: enough for a name. Null when there is none. */
function startOf(prompt: string | null | undefined): string | null {
  return prompt?.slice(0, 1000).replace(/\s+/g, ' ').trim().slice(0, 120) || null;
}

/**
 * The records with what the board knows of each (HostedSession's last fields), in their order.
 * `live` is read only when a record that does not run here has a Claude session.
 */
export function withBoardFacts(
  db: Db,
  all: readonly HostedSession[],
  now = Date.now(),
  live: LiveSessions = readLive,
): HostedSession[] {
  const given = part('moves', () => withMoves(db, all));
  const sessions = part('threads', () =>
    withThreads(db, withArchivedFrom(db, withSelfReasons(db, given.map(withSdkStatus)))),
  );
  const claudeIds = [
    ...new Set(sessions.map((s) => s.claudeSessionId).filter((id): id is string => !!id)),
  ];
  const rows =
    claudeIds.length === 0
      ? []
      : db
          .select({
            id: t.sessions.id,
            name: t.sessions.name,
            givenTitle: t.sessions.givenTitle,
            ticket: t.sessions.ticket,
            projectId: t.sessions.projectId,
            updatedAt: t.sessions.updatedAt,
            statusAt: t.sessions.statusAt,
            icon: t.sessions.icon,
          })
          .from(t.sessions)
          .where(inArray(t.sessions.id, claudeIds))
          .all();
  const boardRow = new Map(rows.map((r) => [r.id, r]));
  // The last moment of each Claude session's transcript, as far as the board has read it, and the
  // start of its first prompt.
  const read =
    claudeIds.length === 0
      ? []
      : db
          .select({
            id: t.activity.sessionId,
            at: t.activity.endedAt,
            prompt: t.activity.firstPrompt,
          })
          .from(t.activity)
          .where(inArray(t.activity.sessionId, claudeIds))
          .all();
  const transcriptAt = new Map(read.map((r) => [r.id, r.at]));
  const promptOf = new Map(read.map((r) => [r.id, r.prompt]));
  const elsewhere = sessions.some((s) => s.state !== 'running' && s.claudeSessionId)
    ? part('live files', live)
    : new Map<string, unknown>();
  const refs: Map<string, SessionRefs> =
    claudeIds.length === 0
      ? new Map()
      : part('tickets and pull requests', () => sessionRefs(db, claudeIds, true));
  const heavy = part('heavy marks', () => heavyMarks(db, claudeIds));
  // Caches: brought up to date from the transcript of what runs, here or elsewhere, or ran lately.
  const caches = part('caches', () =>
    sessionCaches(
      db,
      claudeIds,
      sessions.flatMap((s) =>
        s.claudeSessionId &&
        (s.state === 'running' ||
          elsewhere.has(s.claudeSessionId) ||
          (transcriptAt.get(s.claudeSessionId) ?? 0) > now - FRESH_WINDOW_MS ||
          (boardRow.get(s.claudeSessionId)?.updatedAt ?? 0) > now - FRESH_WINDOW_MS)
          ? [s.claudeSessionId]
          : [],
      ),
      now,
    ),
  );
  const waiting = part('waiting answers', () => waitingCounts(db, claudeIds));
  // The group the owner put each in on the Sessions list.
  const groupOf = groupMembership(
    db,
    sessions.map((s) => s.id),
  );
  // The team each is in, and its own word there (docs/teams.md); none while teams are off.
  const teamOf =
    teamRules(getSettings(db)).teams === 'off'
      ? null
      : teamPlaces(
          db,
          sessions.map((s) => s.id),
        );
  const accepting = part('auto accept', () => hostedAutoAccept(db, sessions));
  const blockers = part('blockers', () => blockerOf(db, claudeIds));
  const refused = part('refusals', () => blockedSince(db, claudeIds, dayStart(now)));
  const { declineUnanswered: declines, declineExcept: leftWaiting = [] } = getSettings(db);
  // Each Claude session's own transcript, for how full its context is (read again when it changed).
  const transcriptOf = new Map(
    (claudeIds.length === 0
      ? []
      : db
          .select({ id: t.transcripts.sessionId, path: t.transcripts.path })
          .from(t.transcripts)
          .where(and(inArray(t.transcripts.sessionId, claudeIds), isNull(t.transcripts.agentId)))
          .all()
    ).map((r) => [r.id, r.path]),
  );
  // By record: two of one Claude session may run in different folders, whose settings differ.
  const contexts = part(
    'contexts',
    () =>
      new Map(
        sessions.map((s) => [
          s.id,
          s.claudeSessionId
            ? sessionContext(
                s.claudeSessionId,
                transcriptOf.get(s.claudeSessionId) ?? null,
                s.cwd,
                now,
              )
            : null,
        ]),
      ),
  );
  const projectIds = [...new Set(rows.map((r) => r.projectId).filter((id): id is string => !!id))];
  const projects = new Map<string, ProjectRef>(
    (projectIds.length === 0
      ? []
      : db.select().from(t.projects).where(inArray(t.projects.id, projectIds)).all()
    ).map((p) => [p.id, toProjectRef(p)]),
  );
  // Folders without a Claude session the board placed: each looked up once per answer.
  const byFolder = new Map<string, ProjectRef | null>();
  const holding = (cwd: string): ProjectRef | null => {
    if (!byFolder.has(cwd)) {
      const found = part('folders', () => projectHolding(db, cwd, now));
      byFolder.set(cwd, found ? toProjectRef(found) : null);
    }
    return byFolder.get(cwd) ?? null;
  };

  // The wake-ups each asked for that are still pending (docs/scheduling.md).
  const wakes = new Map<string, ScheduleRow[]>();
  for (const w of openWakes(
    db,
    sessions.map((s) => s.id),
  )) {
    if (w.targetId) wakes.set(w.targetId, [...(wakes.get(w.targetId) ?? []), w]);
  }

  // What each asked for itself, still to come (src/core/self-control.ts), the newest.
  const selfs = new Map(
    openSelf(
      db,
      sessions.map((s) => s.id),
    )
      .reverse()
      .map((r) => [r.targetId, selfView(r)]),
  );

  // The carry-on held for each after the Mac slept, the newest (docs/scheduling.md).
  const held = new Map<string, CarryOnView>();
  for (const c of heldCarryOns(db)) if (c.targetId) held.set(c.targetId, carryOnView(c, null));

  // Which are carried on by themselves after a plan limit: their own switch, else the setting.
  const switches = limitSwitches(db);
  const settings = getSettings(db);
  const carriedOn = settings.limitCarryOn === true;

  // The routine whose run started or prompted each, for its mark (docs/scheduling.md).
  const routines = routineMarks(
    db,
    sessions.map((s) => s.id),
  );

  // The ticket each was started for: shown until its Claude session has it as its own.
  const startedFor = startTicketsOf(
    db,
    sessions.map((s) => s.id),
  );

  const long = longMarks(db, now);
  // What a resting session said last: its transcript's end, read once per turn (last-turn.ts).
  const sayWords = settings.sessionLastWords !== false;
  const sayStopped = settings.sessionStoppedEarly !== false;

  // Start fresh (docs/compaction.md): which have a handoff, and the session each went on in.
  const handoffs = handoffTimes(db, claudeIds);
  const continued = continuedIn(db, claudeIds);

  return sessions.map((s): HostedSession => {
    const wentOn = s.claudeSessionId ? continued.get(s.claudeSessionId) : undefined;
    const row = s.claudeSessionId ? boardRow.get(s.claudeSessionId) : undefined;
    const ref = s.claudeSessionId ? refs.get(s.claudeSessionId) : undefined;
    const project = (row?.projectId ? projects.get(row.projectId) : undefined) ?? holding(s.cwd);
    const started = startedFor.get(s.id);
    const main = ref?.pullRequests[0];
    let pullRequest: PullRequestRef | null = null;
    if (main) {
      const { link: _link, ...rest } = main;
      pullRequest = rest;
    }
    // Claude's status time belongs to the run on screen only: a stopped session's board row
    // says when the board noticed it end, which may be long after.
    const statusAt = s.state === 'running' && s.status !== null ? (row?.statusAt ?? null) : null;
    const liveElsewhere =
      s.state !== 'running' && !!s.claudeSessionId && elsewhere.has(s.claudeSessionId);
    const transcript = s.claudeSessionId ? (transcriptAt.get(s.claudeSessionId) ?? null) : null;
    // Claude Code writes its live file whenever its process starts (a resume, another tool
    // reopening it), worked in or not: that time counts while the Claude session runs, here or
    // elsewhere, and otherwise only until the board has read the transcript.
    const reported =
      s.state === 'running' || liveElsewhere || transcript === null ? (row?.updatedAt ?? 0) : 0;
    // The daemon stopping puts what ran to sleep: that end says nothing of the work.
    const ended = s.state === 'exited' ? s.exitedAt : null;
    const cache = s.claudeSessionId ? (caches.get(s.claudeSessionId) ?? null) : null;
    const context = contexts.get(s.id) ?? null;
    const activeAt =
      Math.max(
        transcript ?? 0,
        reported,
        statusAt ?? 0,
        s.startedAt ?? 0,
        ended ?? 0,
        s.promptedAt ?? 0,
      ) || s.createdAt;
    const path = s.claudeSessionId ? (transcriptOf.get(s.claudeSessionId) ?? null) : null;
    const turn =
      (sayWords || sayStopped) && !s.archivedAt && rests(s, liveElsewhere) ? lastTurn(path) : null;
    const record: HostedSession = {
      ...s,
      project,
      claudeTitle: row?.name?.trim() || null,
      boardTitle: row?.givenTitle?.trim() || null,
      firstPrompt:
        s.claudeSessionId && !row?.name?.trim() && !row?.givenTitle?.trim()
          ? startOf(promptOf.get(s.claudeSessionId))
          : null,
      tickets: uniqueKeys([
        started?.givenAt === null ? started.key : null,
        // One set by its address is called by its key, as on its page.
        parseWorkItemUrl(row?.ticket)?.key ?? row?.ticket,
        ...(ref?.workItems ?? []).map((w) => w.key),
        // Started for a ticket, its name and folder say nothing more: issue-12 is #12, no ISSUE-12.
        started ? null : deriveTicket(s.title, s.cwd),
      ]),
      pullRequest,
      activeAt,
      statusAt,
      liveElsewhere,
      // Where it runs, as read once per process (src/core/where-running.ts); never waited for.
      liveWhere:
        liveElsewhere && s.claudeSessionId
          ? whereSoon(processOf(elsewhere.get(s.claudeSessionId)))
          : null,
      cache,
      heavy: s.claudeSessionId ? (heavy.get(s.claudeSessionId) ?? null) : null,
      overlaps: overlapsWith(s.claudeSessionId ?? s.id),
      context,
      answersWaiting: s.claudeSessionId ? (waiting.get(s.claudeSessionId) ?? 0) : 0,
      groupId: groupOf.get(s.id) ?? null,
      ...(teamOf ? { team: teamOf.get(s.id) ?? null } : {}),
      autoAccept: accepting.get(s.id) ?? null,
      blocker: (s.claudeSessionId && blockers.get(s.claudeSessionId)) || null,
      ...(s.claudeSessionId && refused.has(s.claudeSessionId)
        ? { blockedToday: refused.get(s.claudeSessionId) }
        : {}),
      declinedWhenAway: declines ? !leftWaiting.includes(s.id) : null,
      ...iconField(row?.icon),
      wakeUps: (wakes.get(s.id) ?? []).map((w) => ({
        ...wakeView(w, (id) => getHosted(db, id)?.title ?? null),
        forecast: wakeForecast(w, { state: s.state, cache, context }),
      })),
      selfControl: selfs.get(s.id) ?? null,
      routine: routines.get(s.id) ?? null,
      carryOn: held.get(s.id) ?? null,
      lastWords: sayWords ? (turn?.words ?? null) : null,
      limitCarryOn: carriesOn(switches[s.id] ?? null, carriedOn),
      long: long.get(s.id) ?? null,
      handoffAt: s.claudeSessionId ? (handoffs.get(s.claudeSessionId) ?? null) : null,
      ...(wentOn ? { continuedIn: wentOn } : {}),
    };
    record.stoppedEarly = sayStopped
      ? stoppedEarly(record, turn, now, () =>
          s.claudeSessionId ? sessionAhead(s.claudeSessionId, () => path, { cwd: s.cwd }) : 0,
        )
      : null;
    return record;
  });
}
