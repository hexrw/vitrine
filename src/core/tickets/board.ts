// A project's tickets by status, as last read, each with what only Vitrine knows: its session, its
// pull request, and what does not fit together (docs/tickets-board.md). Reads the store and nothing
// else: read.ts asks the trackers.
//
// Columns. Jira's are its own statuses, by where each stands (to do, in work, done) and, within
// that, in the order they were first seen, so none changes places. A GitHub Project's are the options
// of its Status, all of them in its order, after the tickets that have none. Issues of GitHub and
// GitLab alone are only open or closed, so theirs are worked out, the first that fits: done (closed),
// in review (an open pull request), in work (a session has it, or a draft), to do. A ticket stays
// where its tracker has it; what speaks against that is a mark on it, never another column.
import { and, eq, inArray } from 'drizzle-orm';
import { needsYou } from '../../shared/needs-you.ts';
import type {
  BoardTicket,
  PullRequestRef,
  SessionCard,
  TicketBoardColumn,
  TicketBoardResponse,
  TicketBoardSource,
  TicketMark,
  TicketSourceName,
  TicketStage,
} from '../../shared/types.ts';
import type { Db } from '../db.ts';
import { notShown } from '../moves.ts';
import {
  type BoardFacts,
  ISSUE,
  PROJECT_LIMIT,
  PULL_REQUEST,
  TICKET_LIMIT,
} from '../providers/issues.ts';
import { toProjectRef, toPullRequestRef } from '../refs.ts';
import * as t from '../schema.ts';
import { listSessions } from '../store.ts';
import type { SourcePlan } from '../ticket-sources.ts';
import { boardFacts, GONE_MS, lastReads, statusesIn } from './keep.ts';
import { matchPullRequests, matchWorkItems, removedTickets } from './match.ts';
import { scopesOf } from './read.ts';
import { stagesOf } from './status-stage.ts';

type BoardTicketRow = typeof t.boardTickets.$inferSelect;
type WorkItemRow = typeof t.workItems.$inferSelect;
type PullRequestRow = typeof t.pullRequests.$inferSelect;

/** In work, and none of its sessions did anything for this long: it says so. */
export const QUIET_MS = 3 * 24 * 3_600_000;

const SOURCE_NAME: Record<TicketSourceName, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  jira: 'Jira',
};
const WORKED: readonly TicketStage[] = ['todo', 'work', 'review', 'done'];
const GONE: TicketBoardColumn = { id: 'gone', name: null, stage: 'gone' };

/** What Vitrine knows of a ticket. */
interface Known {
  items: WorkItemRow[];
  /** Those that have it as their own ticket and are not archived. */
  sessions: SessionCard[];
  pulls: PullRequestRow[];
}

/** Each key's values, in the order given. */
function grouped<K, V>(pairs: Iterable<readonly [K, V]>): Map<K, V[]> {
  const out = new Map<K, V[]>();
  for (const [key, value] of pairs) {
    const list = out.get(key);
    if (list) list.push(value);
    else out.set(key, [value]);
  }
  return out;
}

/** The sessions and pull requests of these tickets, by `source ref`: a few questions for all. */
function knownOf(db: Db, rows: readonly BoardTicketRow[]): Map<string, Known> {
  const bySource = grouped(rows.map((row) => [row.source as TicketSourceName, row] as const));
  const items = new Map<string, WorkItemRow[]>();
  for (const [source, tickets] of bySource) {
    for (const [ref, found] of matchWorkItems(db, source, tickets)) {
      items.set(`${source} ${ref}`, found);
    }
  }
  // A pull request on a GitHub Project is its own, with the sessions that made it.
  const requests = matchPullRequests(
    db,
    rows.filter((row) => row.kind === PULL_REQUEST),
  );
  for (const ref of requests.keys()) items.set(`github ${ref}`, items.get(`github ${ref}`) ?? []);
  const ids = [...new Set([...items.values()].flat().map((item) => item.id))];
  if (items.size === 0) return new Map();

  const links = db
    .select({ item: t.sessionWorkItems.workItemId, session: t.sessions.id })
    .from(t.sessionWorkItems)
    .innerJoin(t.sessions, eq(t.sessions.id, t.sessionWorkItems.sessionId))
    .where(
      and(
        inArray(t.sessionWorkItems.workItemId, ids),
        eq(t.sessionWorkItems.main, true),
        eq(t.sessions.archived, 0),
      ),
    )
    .all();
  // One that moved to another computer is on that one's pages.
  const away = links.length + requests.size > 0 ? notShown(db) : new Set<string>();
  const here = (session: string) => !away.has(session);
  const own = grouped(
    links.filter((l) => here(l.session)).map((l) => [l.item, l.session] as const),
  );
  const makers = new Map(
    [...requests].map(([ref, request]) => [ref, request.sessions.filter(here)] as const),
  );
  const wanted = new Set([...own.values(), ...makers.values()].flat());
  // The last active first, as the board has them.
  const cards = wanted.size > 0 ? listSessions(db, { ids: [...wanted] }) : [];

  const pulls = grouped(
    db
      .select({ item: t.workItemPullRequests.workItemId, pull: t.pullRequests })
      .from(t.workItemPullRequests)
      .innerJoin(t.pullRequests, eq(t.pullRequests.id, t.workItemPullRequests.pullRequestId))
      .where(inArray(t.workItemPullRequests.workItemId, ids))
      .all()
      .map((r) => [r.item, r.pull] as const),
  );

  return new Map(
    [...items].map(([key, found]): [string, Known] => {
      const ref = key.slice(key.indexOf(' ') + 1);
      const request = key.startsWith('github ') ? requests.get(ref)?.pull : undefined;
      const sessions = new Set([
        ...found.flatMap((item) => own.get(item.id) ?? []),
        ...((request && makers.get(ref)) ?? []),
      ]);
      const linked = request ? [request] : found.flatMap((item) => pulls.get(item.id) ?? []);
      const unique = new Map(linked.map((pull) => [pull.id, pull]));
      return [
        key,
        {
          items: found,
          sessions: cards.filter((card) => sessions.has(card.id)),
          pulls: [...unique.values()],
        },
      ];
    }),
  );
}

const NOTHING: Known = { items: [], sessions: [], pulls: [] };

/** Whether a session waits for the owner: it asks now, or has a question, a to-do or a request open. */
export function waitsForOwner(card: SessionCard): boolean {
  const { asking, items } = needsYou([card], []);
  return asking + items > 0;
}

const has = (pulls: readonly PullRequestRow[], ...states: string[]) =>
  pulls.some((p) => p.state !== null && states.includes(p.state));

/** Where an issue that is only open or closed stands. */
function workedStage(row: BoardTicketRow, { sessions, pulls }: Known): TicketStage {
  if (row.stateCategory === 'done') return 'done';
  if (has(pulls, 'open')) return 'review';
  return sessions.length > 0 || has(pulls, 'draft') ? 'work' : 'todo';
}

/** Where a tracker's own status stands; one of no known group is still to do. */
const OWN_STAGE: Record<string, TicketStage> = { in_progress: 'work', done: 'done' };
const ownStage = (category: string | null): TicketStage => OWN_STAGE[category ?? ''] ?? 'todo';
/** Statuses of no known group first, then to do, in work, done. */
const RANK = [null, 'todo', 'in_progress', 'done'];
const rank = (category: string | null) => Math.max(0, RANK.indexOf(category));

/** A ticket without a status has a column of its own, which the page calls by its stage. */
const ownId = (status: string | null) => `own:${status ?? ''}`;

/** The columns of the tracker's own statuses: those its tickets have, in their order. */
function ownColumns(rows: readonly BoardTicketRow[], order: readonly string[]) {
  const seen = new Map<string | null, string | null>();
  for (const row of rows) if (!seen.has(row.state)) seen.set(row.state, row.stateCategory);
  const place = (name: string | null) => {
    const at = name === null ? -1 : order.indexOf(name);
    return at < 0 ? order.length : at;
  };
  return [...seen]
    .sort(([a, x], [b, y]) => rank(x) - rank(y) || place(a) - place(b))
    .map(
      ([name, category]): TicketBoardColumn => ({
        id: ownId(name),
        name,
        stage: ownStage(category),
      }),
    );
}

/** The columns of a GitHub Project: its options, and whatever Status a ticket has besides. */
function projectColumns(rows: readonly BoardTicketRow[], options: readonly string[]) {
  const by = grouped(rows.map((row) => [row.status, row] as const));
  const names = [...options];
  for (const name of by.keys()) if (name !== null && !names.includes(name)) names.push(name);
  const stages = stagesOf(
    names,
    (name) => by.get(name)?.every((row) => row.stateCategory === 'done') ?? false,
  );
  const columns = names.map(
    (name): TicketBoardColumn => ({ id: ownId(name), name, stage: stages.get(name) ?? 'todo' }),
  );
  return by.has(null)
    ? [{ id: ownId(null), name: null, stage: 'todo' as const }, ...columns]
    : columns;
}

const lastActive = (card: SessionCard) =>
  Math.max(card.updatedAt ?? 0, card.lastItemAt, card.activity?.lastMessageAt ?? 0);

/** What the tracker says and what Vitrine knows, where they do not fit. */
function marksOf(
  row: BoardTicketRow,
  stage: TicketStage,
  { sessions, pulls }: Known,
  waits: boolean,
  now: number,
): TicketMark[] {
  if (stage === 'gone') return row.goneWhy === 'archived' ? ['archived'] : [];
  const marks: TicketMark[] = [];
  const open = row.kind !== PULL_REQUEST && has(pulls, 'open', 'draft');
  const done = row.stateCategory === 'done';
  if (done && open) marks.push('closed-pull-open');
  // Of an issue in a GitHub Project: its Status is set apart from it, and may lag behind.
  else if (done && row.kind === ISSUE && stage !== 'done') marks.push('closed-not-done');
  if (!done && !open && has(pulls, 'merged')) marks.push('merged-ticket-open');
  // In work with no session here is somebody else's work, and says nothing.
  if (
    stage === 'work' &&
    sessions.length > 0 &&
    !waits &&
    sessions.every((s) => s.status !== 'busy' && now - lastActive(s) > QUIET_MS)
  ) {
    marks.push('quiet');
  }
  return marks;
}

/** An open one, else a draft, else the newest. */
function pullToShow(pulls: readonly PullRequestRow[]): PullRequestRef | null {
  const newest = [...pulls].sort((a, b) => b.createdAt - a.createdAt || b.number - a.number);
  const shown =
    newest.find((p) => p.state === 'open') ?? newest.find((p) => p.state === 'draft') ?? newest[0];
  return shown ? toPullRequestRef(shown) : null;
}

const labelsOf = (row: BoardTicketRow) => statusesIn(row.labels);

/** The page of a ticket's work item: the one a session has as its own, else the one of its ref. */
function pageOf(row: BoardTicketRow, { items, sessions }: Known): string | null {
  const mine = new Set(
    sessions.flatMap((s) => (s.workItems ?? []).filter((w) => w.link.main).map((w) => w.id)),
  );
  const item = items.find((i) => mine.has(i.id)) ?? items.find((i) => i.ref === row.ref);
  return (item ?? items[0])?.id ?? null;
}

function ticketOf(
  row: BoardTicketRow,
  stage: TicketStage,
  column: string,
  known: Known,
  now: number,
) {
  const { sessions, pulls } = known;
  const waiting = sessions.find(waitsForOwner);
  const session = waiting ?? sessions.find((s) => s.status === 'busy') ?? sessions[0] ?? null;
  return {
    source: row.source as TicketSourceName,
    ref: row.ref,
    key: row.key,
    title: row.title,
    url: row.url,
    kind: row.kind,
    labels: labelsOf(row),
    column,
    workItemId: pageOf(row, known),
    session,
    moreSessions: Math.max(0, sessions.length - 1),
    pullRequest: pullToShow(pulls),
    morePullRequests: Math.max(0, pulls.length - 1),
    waits: waiting !== undefined,
    marks: marksOf(row, stage, known, waiting !== undefined, now),
    updatedAt: row.updatedAt,
  } satisfies BoardTicket;
}

/** The project's board as last read; null for no such project. */
export function ticketBoard(
  db: Db,
  projectId: string,
  plan: SourcePlan,
  now = Date.now(),
): TicketBoardResponse | null {
  const project = db.select().from(t.projects).where(eq(t.projects.id, projectId)).get();
  if (!project) return null;
  const scopes = scopesOf(plan);
  const reads = lastReads(db, projectId);
  const removed = removedTickets(db, project.issueKeyPrefix);
  // What another scope brought is not this board's; the next reading clears it away.
  const current = [...scopes].filter(([source, scope]) => reads.get(source)?.scope === scope);
  const rows =
    current.length === 0
      ? []
      : db
          .select()
          .from(t.boardTickets)
          .where(
            and(
              eq(t.boardTickets.projectId, projectId),
              inArray(
                t.boardTickets.source,
                current.map(([source]) => source),
              ),
            ),
          )
          .orderBy(t.boardTickets.place, t.boardTickets.ref)
          .all()
          .filter((row) => !removed(row) && (row.goneAt === null || now - row.goneAt <= GONE_MS));
  const known = knownOf(db, rows);

  const sources: TicketBoardSource[] = [];
  const tickets: BoardTicket[] = [];
  const counts = { todo: 0, work: 0, review: 0, done: 0, waits: 0 };
  for (const [source] of scopes) {
    const read = current.some(([name]) => name === source) ? reads.get(source) : undefined;
    const facts: BoardFacts | null = source === 'github' ? boardFacts(read) : null;
    const project = facts?.project ?? null;
    const own = source === 'jira' || project !== null;
    const mine = rows.filter((row) => row.source === source);
    const here = mine.filter((row) => row.goneAt === null);
    const columns = project
      ? projectColumns(here, statusesIn(read?.statuses))
      : own
        ? ownColumns(here, statusesIn(read?.statuses))
        : WORKED.map((stage): TicketBoardColumn => ({ id: `worked:${stage}`, name: null, stage }));
    const byId = new Map(columns.map((column) => [column.id, column]));
    if (mine.length > here.length) columns.push(GONE);
    const placed = new Map<string, BoardTicket[]>(columns.map((column) => [column.id, []]));
    for (const row of mine) {
      const about = known.get(`${source} ${row.ref}`) ?? NOTHING;
      const status = project ? row.status : row.state;
      const column =
        row.goneAt !== null
          ? GONE
          : byId.get(own ? ownId(status) : `worked:${workedStage(row, about)}`);
      if (!column) continue;
      const ticket = ticketOf(row, column.stage, column.id, about, now);
      placed.get(column.id)?.push(ticket);
      if (column.stage === 'gone') continue;
      counts[column.stage]++;
      if (ticket.waits) counts.waits++;
    }
    for (const list of placed.values()) tickets.push(...list);
    sources.push({
      source,
      label: plan.view.sources.find((s) => s.source === source)?.label ?? null,
      columnsFrom: own ? 'own' : 'worked',
      columns,
      readAt: read?.readAt ?? null,
      problem: read?.problem ?? null,
      cut: read?.cut ? { limit: project ? PROJECT_LIMIT : TICKET_LIMIT, total: read.total } : null,
      ...(facts && {
        project,
        elsewhere: facts.elsewhere,
        outside: facts.outside,
        need: facts.need,
      }),
    });
  }
  return {
    project: toProjectRef(project),
    sources,
    tickets,
    counts,
    missing: sources.length > 0 ? [] : missing(plan),
  };
}

/** Why no source is read, one reason each. */
const missing = (plan: SourcePlan): string[] =>
  plan.view.sources.map(
    (s) =>
      // Turned off by the owner, whatever else would be missing.
      (plan.view.settings[s.source] === false ? null : s.problem) ??
      `${SOURCE_NAME[s.source]} is turned off in the project’s Ticket sources.`,
  );
