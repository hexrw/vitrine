// Removing for good (docs/sessions.md, "Removing for good"; docs/data-and-sync.md, "Removed for
// good"): ended, archived sessions with everything Vitrine holds about them, and work items.
//
// A session: its rows in every table keyed by it, in one transaction (SESSION_COLUMNS says, column
// by column, whether the row goes, stays with its link cleared, or stays on purpose; a test walks
// schema.ts and fails on a column it does not name), then Vitrine's own files of it under the data
// folder (sessionFiles). Claude Code's files (the transcript under its folder), the session's
// folder or worktree, git and a project's handoff files are never touched. Kept on purpose: the
// usage history and the per-day usage and time read from its transcripts (activity_usage,
// activity_days), so no figure of the Usage page changes. Its id goes to removed_sessions, with
// its project and main work item (where those kept rows count), which every importer respects
// (src/core/removed.ts) until the transcript is written again.
//
// A session that was rewound takes the conversation before the rewind with it (rewoundBefore): the
// same conversation as it was, which nobody archives by itself. Its branches are sessions of their
// own and stay, their parent named by an id Vitrine no longer has.
//
// A work item made from a mention only (never read at its source) that the removal leaves with no
// session and no pull request goes too, with no record: nothing would make it again but a mention.
//
// A work item removed by hand (removeWorkItem): the item, its links to sessions and pull requests,
// and the provider's fields on its row. Its identity goes to removed_work_items, so a mention does
// not make it again; an explicit pick lifts that (liftRemovedTicket in removed.ts).

import type { SQLQueryBindings } from 'bun:sqlite';
import { lstatSync, readdirSync, rmSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { eq } from 'drizzle-orm';
import type {
  RemoveRefused,
  RewoundSession,
  SessionRemovalResponse,
  WorkItemRemoval,
} from '../shared/types.ts';
import { atomic, type Db } from './db.ts';
import { givenTitleOf } from './given-titles.ts';
import { type HostedRow, listHosted } from './hosted.ts';
import { homeDir } from './paths.ts';
import * as t from './schema.ts';
import { branchesOf, threadFacts } from './session-links.ts';

/** The most ids one request may name, as archiving takes. */
export const REMOVE_MAX = 500;

/**
 * What a removal does to a column that holds a board session's id (`session`: the Claude session
 * id) or a hosted record's (`hosted`): the row goes, the row stays with the column cleared, the row
 * stays as it is (why), or the column holds some other session's id (why).
 */
export type ColumnRule =
  | { how: 'delete'; holds: 'session' | 'hosted' }
  | { how: 'unlink'; holds: 'session' | 'hosted'; why: string }
  | { how: 'keep'; why: string }
  | { how: 'other'; why: string };

const gone = (holds: 'session' | 'hosted' = 'session'): ColumnRule => ({ how: 'delete', holds });
const unlink = (why: string, holds: 'session' | 'hosted' = 'session'): ColumnRule => ({
  how: 'unlink',
  holds,
  why,
});
const USAGE = 'the usage: kept so no figure of the Usage page changes (docs/usage.md)';
const AUDIT = 'a record of what was done with a secret, an app or a device: kept as written';
const MADE_BY = 'it is the owner’s now; who made it is cleared';

/**
 * Every column that holds a session's or a hosted record's id, in the order the removal goes
 * through them (rows that point at others first). A column named like one (`*session_id`,
 * `*hosted_id`, `created_by_ref`) that is not here fails tests/removal.test.ts.
 */
export const SESSION_COLUMNS: Readonly<Record<string, ColumnRule>> = {
  // What was read from its transcripts (src/core/activity.ts), and the cursors of that reading.
  'transcripts.session_id': gone(),
  'activity.session_id': gone(),
  'activity_reports.session_id': gone(),
  'activity_tasks.session_id': gone(),
  'activity_decisions.session_id': gone(),
  'activity_events.session_id': gone(),
  'activity_skills.session_id': gone(),
  'activity_files.session_id': gone(),
  'activity_refs.session_id': gone(),
  // Its links to work items and pull requests; those stay (placeholders aside).
  'session_work_items.session_id': gone(),
  'session_pull_requests.session_id': gone(),
  // Its records (questions, action items, checks...) with their versions, evidence and waits;
  // a version it wrote on another session's record stays, without who wrote it.
  'work_record_versions.session_id': unlink('a version of another session’s record stays with it'),
  'work_records.session_id': gone(),
  // What its page shows, and their files (objects).
  'items.session_id': gone(),
  // The Inbox: notices about it go; one it sent about another session stays with that one.
  'notifications.session_id': gone(),
  'notifications.from_session_id': unlink('a notice it sent about another session stays there'),
  // Self-compaction (src/core/compact-store.ts).
  'compact_reminders.session_id': gone(),
  'compact_requests.session_id': gone(),
  // A long-living session's memory (src/core/long/memory.ts), with its texts and lessons (removeSteps).
  'long_memories.session_id': gone(),
  'long_memories.hosted_id': gone('hosted'),
  // Prompts accepted by themselves, and its switch.
  'auto_accepts.session_id': gone(),
  'auto_accepts.hosted_id': gone('hosted'),
  'auto_accept_changes.session_id': gone(),
  // What it was refused, and what it could not go on without (src/core/blocked.ts).
  'blockers.session_id': gone(),
  'blockers.hosted_id': gone('hosted'),
  'blocked_events.session_id': gone(),
  'blocked_events.hosted_id': gone('hosted'),
  'blocked_reads.session_id': gone(),
  'auto_accept_changes.hosted_id': gone('hosted'),
  'auto_accept_switches.hosted_id': gone('hosted'),
  // What was sent to it by command goes; what it sent to another session stays there, by its title.
  'session_sends.session_id': gone(),
  'session_sends.hosted_id': gone('hosted'),
  'session_sends.from_session_id': unlink('what it sent to another session stays with that one'),
  'session_sends.from_hosted_id': unlink(
    'what it sent to another session stays with that one',
    'hosted',
  ),
  // What it was asked, with the answers (src/core/asks.ts).
  'session_asks.session_id': gone(),
  // Up to when the owner read it, and what is written in its chat and not sent.
  'read_marks.hosted_id': gone('hosted'),
  'chat_drafts.hosted_id': gone('hosted'),
  // Project sections and session groups it is in.
  'session_sections.session_id': gone(),
  'session_group_members.hosted_id': gone('hosted'),
  // The team it is or was in, and the one it made (src/core/teams.ts).
  'team_members.hosted_id': gone('hosted'),
  'teams.made_by_hosted_id': unlink('a team outlives the session that made it', 'hosted'),
  // What its team wrote to it goes; what it wrote stays with who has it, by its title.
  'team_messages.to_hosted_id': gone('hosted'),
  'team_messages.from_hosted_id': unlink('what it wrote stays with who got it', 'hosted'),
  // Its place on the map (src/core/map/places.ts).
  'map_places.hosted_id': gone('hosted'),
  // The owner's comments on its changes (src/core/reviews.ts), and what they looked at (reviews/).
  'reviews.session_id': gone(),
  // The ticket it was started for (src/core/tickets/start-ticket.ts).
  'start_tickets.hosted_id': gone('hosted'),
  // What it was branched from. Its own branches keep its id as their parent (parent_id), which
  // then reads as a session Vitrine does not have.
  'session_links.session_id': gone(),
  'lineage_reads.session_id': gone(),
  // What the master holds about it.
  'master_actions.session_id': gone(),
  'master_actions.hosted_id': gone('hosted'),
  'master_sends.session_id': gone(),
  'master_sends.hosted_id': gone('hosted'),
  'master_watches.hosted_id': gone('hosted'),
  'master_digests.session_id': gone(),
  'master_digests.hosted_id': gone('hosted'),
  'master_events.hosted_id': gone('hosted'),
  // Its wake-ups go (removeSteps); other entries and runs stay, unlinked.
  'schedule_runs.session_id': unlink('a run of an entry that stays is the entry’s history'),
  'schedule_runs.hosted_id': unlink(
    'a run of an entry that stays is the entry’s history',
    'hosted',
  ),
  'schedules.session_id': unlink('an entry that is not its wake-up stays'),
  'schedules.created_by_ref': unlink(MADE_BY),
  // The owner's reminders and routines stay; their links to it are cleared.
  'reminders.link_session_id': unlink('a reminder is the owner’s; its link is cleared'),
  'reminders.link_hosted_id': unlink('a reminder is the owner’s; its link is cleared', 'hosted'),
  'reminders.created_by_ref': unlink(MADE_BY),
  'routine_runs.session_id': unlink('a routine’s run is the routine’s history'),
  'routine_runs.hosted_id': unlink('a routine’s run is the routine’s history', 'hosted'),
  'routines.continue_hosted_id': unlink('the routine starts a new session next time', 'hosted'),
  'routines.created_by_ref': unlink(MADE_BY),
  // Improvements it filed may be decided or applied already (improve_applies points at them).
  'suggestions.session_id': unlink('an improvement outlives the session that filed it'),
  'suggestions.hosted_id': unlink('an improvement outlives the session that filed it', 'hosted'),
  // Kept on purpose.
  'usage_history.session_id': { how: 'keep', why: USAGE },
  'usage_agents.session_id': { how: 'keep', why: USAGE },
  'usage_flags.session_id': { how: 'keep', why: USAGE },
  // The Usage page's tokens, time, turns and prompts per day, project and ticket (src/core/usage.ts):
  // only the Usage page reads them without its session (removed_sessions says where they count).
  'activity_usage.session_id': { how: 'keep', why: USAGE },
  'activity_days.session_id': { how: 'keep', why: USAGE },
  'vault_uses.session_id': { how: 'keep', why: AUDIT },
  'vault_uses.hosted_id': { how: 'keep', why: AUDIT },
  'composio_calls.session_id': { how: 'keep', why: AUDIT },
  'composio_calls.hosted_id': { how: 'keep', why: AUDIT },
  'device_actions.session_id': { how: 'keep', why: AUDIT },
  'computer_actions.session_id': { how: 'keep', why: AUDIT },
  // Without its row an importer would read the transcript that stayed here as a session's again.
  'moves.session_id': { how: 'keep', why: 'says where the session is, and what stays of its move' },
  // What it had the desktop app do stays on record; what it was allowed goes with it.
  'system_requests.session_id': { how: 'keep', why: AUDIT },
  'system_rules.session_id': gone(),
  'session_starts.session_id': gone(),
  // Not a board session's id.
  'composio_sessions.session_id': { how: 'other', why: 'Composio’s own session id' },
  'helper_conversations.claude_session_id': { how: 'other', why: 'the helper’s own session' },
  'master_conversations.claude_session_id': { how: 'other', why: 'the master’s own session' },
  'improve_runs.claude_session_id': { how: 'other', why: 'the reviewer’s own session' },
  // The hosted records of it go last but one, the session itself last (removeSteps).
  'hosted_sessions.claude_session_id': gone(),
};

// ------------------------------------------------------------------ the steps

/** A fragment of SQL and its bound values. */
interface Sql {
  text: string;
  params: SQLQueryBindings[];
}

const sqlOf = (text: string, ...params: SQLQueryBindings[][]): Sql => ({
  text,
  params: params.flat(),
});

const inList = (ids: readonly string[]): Sql =>
  ids.length === 0 ? sqlOf('(NULL)') : sqlOf(`(${ids.map(() => '?').join(', ')})`, [...ids]);

/** `a OR b`, each fragment's values in order. */
const anyOf = (parts: readonly Sql[]): Sql =>
  sqlOf(parts.map((p) => `(${p.text})`).join(' OR '), ...parts.map((p) => p.params));

/** One statement of a removal: rows that go, or columns cleared in rows that stay. */
interface Step {
  table: string;
  where: Sql;
  /** Columns cleared (unlink); none: the rows go. */
  clear?: { column: string; match: Sql }[];
}

interface Scope {
  sessions: readonly string[];
  hosted: readonly string[];
  /** Placeholder work items left with nothing: they go too. */
  workItems: readonly string[];
}

const matchOf = (column: string, rule: ColumnRule, s: Scope): Sql =>
  sqlOf(
    `${column} IN ${'holds' in rule && rule.holds === 'hosted' ? inList(s.hosted).text : inList(s.sessions).text}`,
    'holds' in rule && rule.holds === 'hosted' ? [...s.hosted] : [...s.sessions],
  );

/** Each table's rules, in SESSION_COLUMNS' order. */
function byTable(): Map<string, { column: string; rule: ColumnRule }[]> {
  const tables = new Map<string, { column: string; rule: ColumnRule }[]>();
  for (const [key, rule] of Object.entries(SESSION_COLUMNS)) {
    const [table = '', column = ''] = key.split('.');
    tables.set(table, [...(tables.get(table) ?? []), { column, rule }]);
  }
  return tables;
}

/**
 * Every statement of a removal, in order. Each step's rows are its own: a table's rows that go
 * are left out of its cleared ones, so the counts taken before (the preview) are what it does.
 */
function removeSteps(s: Scope): Step[] {
  const S = () => inList(s.sessions);
  const H = () => inList(s.hosted);
  const records = () =>
    sqlOf(`SELECT id FROM work_records WHERE session_id IN ${S().text}`, S().params);
  const items = () => sqlOf(`SELECT id FROM items WHERE session_id IN ${S().text}`, S().params);
  // Its wake-ups: entries that wake one of its hosted records, or that it asked for itself.
  const wakeups = sqlOf(
    `(target_kind = 'hosted' AND target_id IN ${H().text}) OR (kind = 'wake' AND session_id IN ${S().text})`,
    H().params,
    S().params,
  );
  // Rows that go before the tables' own rules: those that point at its records, items, wake-ups.
  const extra = new Map<string, Sql>([
    ['work_record_versions', sqlOf(`record_id IN (${records().text})`, records().params)],
    [
      'schedule_runs',
      sqlOf(`schedule_id IN (SELECT id FROM schedules WHERE ${wakeups.text})`, wakeups.params),
    ],
    ['schedules', wakeups],
  ]);
  // What hangs on its long-living memory, by that one's id.
  const memories = sqlOf(
    `SELECT id FROM long_memories WHERE session_id IN ${S().text} OR hosted_id IN ${H().text}`,
    S().params,
    H().params,
  );
  const ofMemory = sqlOf(`memory_id IN (${memories.text})`, memories.params);
  const steps: Step[] = [
    {
      table: 'long_lesson_versions',
      where: sqlOf(
        `lesson_id IN (SELECT id FROM long_lessons WHERE ${ofMemory.text})`,
        ofMemory.params,
      ),
    },
    { table: 'long_lessons', where: ofMemory },
    { table: 'long_texts', where: ofMemory },
    { table: 'long_queue', where: ofMemory },
    { table: 'long_events', where: ofMemory },
    { table: 'long_days', where: ofMemory },
    {
      table: 'work_record_evidence',
      where: sqlOf(
        `record_id IN (${records().text}) OR item_id IN (${items().text})`,
        records().params,
        items().params,
      ),
    },
    { table: 'question_waits', where: sqlOf(`record_id IN (${records().text})`, records().params) },
    {
      table: 'reminders',
      where: sqlOf(`link_todo_id IN (${records().text})`, records().params),
      clear: [
        {
          column: 'link_todo_id',
          match: sqlOf(`link_todo_id IN (${records().text})`, records().params),
        },
      ],
    },
  ];
  for (const [table, rules] of byTable()) {
    if (table === 'hosted_sessions') continue;
    const goes = [
      ...(extra.has(table) ? [extra.get(table) as Sql] : []),
      ...rules.filter((r) => r.rule.how === 'delete').map((r) => matchOf(r.column, r.rule, s)),
    ];
    if (goes.length > 0) steps.push({ table, where: anyOf(goes) });
    const cleared = rules
      .filter((r) => r.rule.how === 'unlink')
      .map((r) => ({ column: r.column, match: matchOf(r.column, r.rule, s) }));
    if (cleared.length === 0) continue;
    const any = anyOf(cleared.map((c) => c.match));
    steps.push({
      table,
      where:
        goes.length === 0
          ? any
          : sqlOf(`(${any.text}) AND NOT (${anyOf(goes).text})`, any.params, anyOf(goes).params),
      clear: cleared,
    });
  }
  steps.push(
    // The index of its files: every object under files/<session>/.
    {
      table: 'objects',
      where: sqlOf(
        `instr(key, '/') > 0 AND substr(key, 1, instr(key, '/') - 1) IN ${S().text}`,
        S().params,
      ),
    },
    { table: 'work_items', where: sqlOf(`id IN ${inList(s.workItems).text}`, [...s.workItems]) },
    {
      table: 'hosted_sessions',
      where: sqlOf(`id IN ${H().text} OR claude_session_id IN ${S().text}`, H().params, S().params),
    },
    { table: 'sessions', where: sqlOf(`id IN ${S().text}`, S().params) },
  );
  return steps;
}

const countOf = (db: Db, step: Step): number =>
  (
    db.sqlite
      .query(`SELECT count(*) AS n FROM ${step.table} WHERE ${step.where.text}`)
      .get(...step.where.params) as { n: number }
  ).n;

function runStep(db: Db, step: Step): void {
  if (!step.clear) {
    db.sqlite.query(`DELETE FROM ${step.table} WHERE ${step.where.text}`).run(...step.where.params);
    return;
  }
  const set = step.clear.map(
    (c) => `${c.column} = CASE WHEN ${c.match.text} THEN NULL ELSE ${c.column} END`,
  );
  db.sqlite
    .query(`UPDATE ${step.table} SET ${set.join(', ')} WHERE ${step.where.text}`)
    .run(...step.clear.flatMap((c) => c.match.params), ...step.where.params);
}

// ------------------------------------------------------------------ who may go

// An id names a file only when it cannot leave its folder: never `.`, `..` or a hidden name.
const USABLE = /^[\w-][\w.-]{0,199}$/;
const usable = (id: string) => USABLE.test(id);

/**
 * Which of the named sessions may go and which may not, and why. An id is a hosted record's or a
 * board session's (a Claude session id), as archiving takes them; each goes with its other side.
 * Only a session both ended and archived goes: its board session has ended, none of its hosted
 * records runs, and every side of it is archived.
 */
export function judgeRemoval(
  db: Db,
  ids: readonly string[],
): { sessions: string[]; hosted: string[]; refused: RemoveRefused[] } {
  const all = listHosted(db);
  const sessions = new Set<string>();
  const hosted = new Set<string>();
  const refused: RemoveRefused[] = [];
  const seen = new Set<string>();
  for (const id of new Set(ids)) {
    const own = all.find((r) => r.id === id);
    const claude = own ? own.claudeSessionId : id;
    const key = claude ?? `hosted:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const row = claude
      ? (db.select().from(t.sessions).where(eq(t.sessions.id, claude)).get() ?? null)
      : null;
    const records: HostedRow[] = claude
      ? all.filter((r) => r.claudeSessionId === claude || r.id === id)
      : own
        ? [own]
        : [];
    const title =
      (claude ? givenTitleOf(db, claude) : null) ?? records[0]?.title ?? row?.name ?? null;
    const refuse = (reason: RemoveRefused['reason']) => refused.push({ id, reason, title });
    if (!row && records.length === 0) refuse('unknown');
    else if (row && row.status !== 'ended') refuse('running');
    else if (records.some((r) => r.state === 'running')) refuse('hosted-alive');
    else if ((row && row.archived !== 1) || records.some((r) => r.archivedAt === null)) {
      refuse('not-archived');
    } else {
      if (claude) sessions.add(claude);
      for (const r of records) hosted.add(r.id);
    }
  }
  return { sessions: [...sessions], hosted: [...hosted], refused };
}

/**
 * The conversations the going sessions went on from by a rewind, archived or not. One stays when
 * it is a session of its own again: it runs, Vitrine holds a record of it, another session that
 * stays went on from it too, or it was named itself and refused.
 */
function rewoundBefore(
  db: Db,
  { sessions, refused }: Pick<SessionRemovalResponse, 'sessions' | 'refused'>,
): RewoundSession[] {
  const going = new Set(sessions);
  const own = new Set(listHosted(db).map((r) => r.claudeSessionId));
  for (const r of refused) own.add(r.id);
  const found: RewoundSession[] = [];
  for (const id of sessions) {
    // The newest first, so the session that went on from each is judged before it.
    for (const was of threadFacts(db, id).rewoundFrom ?? []) {
      if (going.has(was.id) || own.has(was.id)) continue;
      const row = db.select().from(t.sessions).where(eq(t.sessions.id, was.id)).get();
      if (row?.status !== 'ended') continue;
      const next = branchesOf(db, was.id).filter((link) => link.kind === 'rewind');
      if (next.some((link) => !going.has(link.sessionId))) continue;
      going.add(was.id);
      found.push(was);
    }
  }
  return found;
}

/** Work items made from a mention only that would be left with no session and no pull request. */
function placeholders(db: Db, sessions: readonly string[]): string[] {
  if (sessions.length === 0) return [];
  const S = inList(sessions);
  return (
    db.sqlite
      .query(
        `SELECT w.id AS id FROM work_items w
         WHERE w.fetched_at IS NULL
           AND EXISTS (SELECT 1 FROM session_work_items l
                       WHERE l.work_item_id = w.id AND l.session_id IN ${S.text})
           AND NOT EXISTS (SELECT 1 FROM session_work_items l
                           WHERE l.work_item_id = w.id AND l.session_id NOT IN ${S.text})
           AND NOT EXISTS (SELECT 1 FROM work_item_pull_requests p WHERE p.work_item_id = w.id)`,
      )
      .all(...S.params, ...S.params) as { id: string }[]
  ).map((r) => r.id);
}

// ------------------------------------------------------------------ files

/** `name` in `folder`, when it lies strictly inside it, one level down; null otherwise. */
function inside(folder: string, name: string): string | null {
  const base = resolve(folder);
  const path = resolve(base, name);
  const rel = relative(base, path);
  return rel && rel !== '..' && !isAbsolute(rel) && !rel.includes(sep) ? path : null;
}

/**
 * Vitrine's own files of these sessions and hosted records under its data folder, each strictly
 * inside its own folder there. A link among them is removed as a link, never followed.
 */
export function sessionFiles(sessions: readonly string[], hosted: readonly string[]): string[] {
  const home = homeDir();
  const screens = join(home, 'terminals', 'screens');
  return [
    ...sessions
      .filter(usable)
      .flatMap((id) => [
        inside(join(home, 'files'), id),
        inside(join(home, 'hooks'), id),
        inside(join(home, 'reviews'), id),
      ]),
    ...hosted
      .filter(usable)
      .flatMap((id) => [inside(join(home, 'attachments'), id), inside(screens, `${id}.screen`)]),
  ].filter((path): path is string => path !== null);
}

/** How many files a path holds and their size; links are counted, never followed. */
function measure(path: string): { files: number; bytes: number } {
  let st: ReturnType<typeof lstatSync>;
  try {
    st = lstatSync(path);
  } catch {
    return { files: 0, bytes: 0 };
  }
  if (!st.isDirectory()) return { files: 1, bytes: st.size };
  let files = 0;
  let bytes = 0;
  let names: string[] = [];
  try {
    names = readdirSync(path);
  } catch {
    // unreadable: counted as empty
  }
  for (const name of names) {
    const m = measure(join(path, name));
    files += m.files;
    bytes += m.bytes;
  }
  return { files, bytes };
}

// ------------------------------------------------------------------ sessions

/**
 * Where a session's usage counts on the Usage page (src/core/usage.ts, spend.ts, history.ts): its
 * project, its main work item with the item's key, as the roll-up by ticket finds it, and its
 * start, for what is usual of its project (src/core/heavy.ts).
 */
function usageKeys(
  db: Db,
  id: string,
): {
  projectId: string | null;
  workItemId: string | null;
  workItemKey: string | null;
  startedAt: number | null;
} {
  const row = db.sqlite
    .query(
      `SELECT s.project_id AS projectId, w.id AS workItemId, w.key AS workItemKey,
         s.started_at AS startedAt
       FROM sessions s
       LEFT JOIN session_work_items l ON l.session_id = s.id AND l.main = 1
       LEFT JOIN work_items w ON w.id = l.work_item_id
       WHERE s.id = ?
       ORDER BY w.id IS NULL
       LIMIT 1`,
    )
    .get(id) as {
    projectId: string | null;
    workItemId: string | null;
    workItemKey: string | null;
    startedAt: number | null;
  } | null;
  return {
    projectId: row?.projectId ?? null,
    workItemId: row?.workItemId ?? null,
    workItemKey: row?.workItemId ? row.workItemKey : null,
    startedAt: row?.startedAt ?? null,
  };
}

/** `keepBefore`: the conversations before a rewind stay (rewoundBefore); they go otherwise. */
interface RemovalOptions {
  keepBefore?: boolean;
}

function plan(
  db: Db,
  ids: readonly string[],
  { keepBefore = false }: RemovalOptions,
): SessionRemovalResponse & { steps: Step[] } {
  const named = judgeRemoval(db, ids);
  const before = rewoundBefore(db, named);
  const judged = keepBefore
    ? named
    : { ...named, sessions: [...named.sessions, ...before.map((s) => s.id)] };
  const scope: Scope = { ...judged, workItems: placeholders(db, judged.sessions) };
  const steps = removeSteps(scope);
  const rows: Record<string, number> = {};
  const unlinked: Record<string, number> = {};
  for (const step of steps) {
    const n = countOf(db, step);
    if (n === 0) continue;
    const into = step.clear ? unlinked : rows;
    into[step.table] = (into[step.table] ?? 0) + n;
  }
  let files = 0;
  let bytes = 0;
  for (const path of sessionFiles(judged.sessions, judged.hosted)) {
    const m = measure(path);
    files += m.files;
    bytes += m.bytes;
  }
  return {
    sessions: judged.sessions,
    hosted: judged.hosted,
    refused: judged.refused,
    rows,
    unlinked,
    files,
    bytes,
    workItems: scope.workItems.length,
    removed: false,
    ...(before.length > 0 ? { before } : {}),
    steps,
  };
}

/** What removing these sessions for good would take, and which may not go and why. Changes nothing. */
export function previewRemoval(
  db: Db,
  ids: readonly string[],
  opts: RemovalOptions = {},
): SessionRemovalResponse {
  const { steps: _, ...preview } = plan(db, ids, opts);
  return preview;
}

/**
 * Removes for good each named session that has ended and is archived, with its hosted records and
 * the conversations before its rewinds, in one transaction, then Vitrine's own files of them; the rest are refused by name and reason
 * and nothing of theirs changes. Answers what went, as previewRemoval counts it.
 */
export function removeSessions(
  db: Db,
  ids: readonly string[],
  now = Date.now(),
  opts: RemovalOptions = {},
): SessionRemovalResponse {
  const done = atomic(db, () => {
    const p = plan(db, ids, opts);
    // Where its kept usage counts, read before its rows go.
    const where = new Map(p.sessions.map((id) => [id, usageKeys(db, id)]));
    for (const step of p.steps) runStep(db, step);
    for (const id of p.sessions) {
      const kept = { removedAt: now, ...where.get(id) };
      db.insert(t.removedSessions)
        .values({ id, ...kept })
        .onConflictDoUpdate({ target: t.removedSessions.id, set: kept })
        .run();
    }
    return p;
  });
  // Files after the rows: a file that cannot be removed leaves no row pointing at nothing.
  for (const path of sessionFiles(done.sessions, done.hosted)) {
    try {
      rmSync(path, { recursive: true, force: true });
    } catch (error) {
      console.warn(`vitrine: could not remove ${path}: ${(error as Error).message}`);
    }
  }
  const { steps: _, ...answer } = done;
  return { ...answer, removed: true };
}

// ------------------------------------------------------------------ work items

/**
 * Removes a work item for good: the item, its links to sessions and pull requests, and the
 * provider's fields on its row. The sessions and pull requests stay. Its identity is kept, so a
 * mention does not make it again; picking or linking it again on purpose does. Null: no such item.
 */
export function removeWorkItem(db: Db, id: string, now = Date.now()): WorkItemRemoval | null {
  return atomic(db, () => {
    const row = db.select().from(t.workItems).where(eq(t.workItems.id, id)).get();
    if (!row) return null;
    const sessions = db
      .delete(t.sessionWorkItems)
      .where(eq(t.sessionWorkItems.workItemId, id))
      .returning({ id: t.sessionWorkItems.sessionId })
      .all().length;
    const pullRequests = db
      .delete(t.workItemPullRequests)
      .where(eq(t.workItemPullRequests.workItemId, id))
      .returning({ id: t.workItemPullRequests.pullRequestId })
      .all().length;
    db.delete(t.workItems).where(eq(t.workItems.id, id)).run();
    const kept = { key: row.key, tracker: row.tracker, host: row.host, removedAt: now };
    db.insert(t.removedWorkItems)
      .values({ ref: row.ref, ...kept })
      .onConflictDoUpdate({ target: t.removedWorkItems.ref, set: kept })
      .run();
    return { id, key: row.key, sessions, pullRequests };
  });
}
