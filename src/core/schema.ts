import { sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

// Conventions, so the same models can move to Postgres: ids of new entities are
// text UUIDv7 made in code (newId in db.ts), times are integer epoch
// milliseconds, booleans use integer's boolean mode, JSON is text parsed in
// code, and every reference is a declared foreign key (enforced: db.ts turns
// PRAGMA foreign_keys on), except from the activity tables, a cache rebuilt
// from transcripts. Sessions keep Claude Code's own ids, items their integer
// ids. db.ts holds the migrations; tests/model.test.ts fails when this file
// and a migrated database disagree.

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  name: text('name'),
  cwd: text('cwd'),
  project: text('project'),
  ticket: text('ticket'),
  status: text('status'),
  waitingFor: text('waiting_for'),
  pid: integer('pid'),
  host: text('host'),
  branch: text('branch'),
  prUrl: text('pr_url'),
  summary: text('summary'),
  startedAt: integer('started_at'),
  updatedAt: integer('updated_at'),
  endedAt: integer('ended_at'),
  archived: integer('archived').notNull().default(0),
  /** When it was archived and why (owner, untouched, gone); null when not, or archived before these were kept. */
  archivedAt: integer('archived_at'),
  archivedWhy: text('archived_why'),
  /** The project the session ran in; `project` mirrors its name. */
  projectId: text('project_id').references((): AnySQLiteColumn => projects.id, {
    onDelete: 'set null',
  }),
  /** When the owner pinned the session; null when not pinned. */
  pinnedAt: integer('pinned_at'),
  /** When the owner last opened the session's page. */
  viewedAt: integer('viewed_at'),
  /** The item the owner chose as the card's picture. */
  coverItemId: integer('cover_item_id').references((): AnySQLiteColumn => items.id, {
    onDelete: 'set null',
  }),
  /** feature, bugfix, investigation, review, ops, docs, ...; see TaskTypeInfo in shared/types.ts. */
  taskType: text('task_type'),
  /** classifier, agent or owner; null while nobody has set a task type. */
  taskTypeBy: text('task_type_by'),
  taskTypeAt: integer('task_type_at'),
  /** Claude Code's statusUpdatedAt: when `status` last changed. */
  statusAt: integer('status_at'),
  /** When the Claude Code process running it now started (a resume starts a new one); null when none runs. */
  processStartedAt: integer('process_started_at'),
  /** Its icon as JSON, the session's own pick and the owner's (src/core/icon-store.ts); null: none. */
  icon: text('icon'),
  /** The name the owner gave it with Rename (src/daemon/rename.ts); null for the automatic title. */
  givenTitle: text('given_title'),
  /** When Vitrine first had it run through the Agent SDK (src/core/sdk-mark.ts); null for never. */
  sdkAt: integer('sdk_at'),
});

export const objects = sqliteTable('objects', {
  key: text('key').primaryKey(),
  sha256: text('sha256'),
  size: integer('size'),
  mime: text('mime'),
  createdAt: integer('created_at'),
});

export const items = sqliteTable(
  'items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sessionId: text('session_id')
      .notNull()
      .references((): AnySQLiteColumn => sessions.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    title: text('title'),
    caption: text('caption'),
    objectKey: text('object_key'),
    posterKey: text('poster_key'),
    url: text('url'),
    body: text('body'),
    meta: text('meta'),
    createdAt: integer('created_at'),
    section: text('section'),
    thumbKey: text('thumb_key'),
    width: integer('width'),
    height: integer('height'),
    /** Manual order within the session: 1, 2, 3... New items go last. */
    position: integer('position').notNull().default(0),
    /** When the item was moved to the trash; null while it is on the page. */
    trashedAt: integer('trashed_at'),
    /** The thumbnail's own size (thumb_key). */
    thumbWidth: integer('thumb_width'),
    thumbHeight: integer('thumb_height'),
  },
  (table) => [index('items_session').on(table.sessionId, table.createdAt)],
);

export const historyFiles = sqliteTable('history_files', {
  path: text('path').primaryKey(),
  mtime: integer('mtime'),
  size: integer('size'),
});

// ------------------------------------------------- activity from transcripts

/** How far each transcript file has been read, and what the parser carries over. */
export const transcripts = sqliteTable(
  'transcripts',
  {
    path: text('path').primaryKey(),
    sessionId: text('session_id').notNull(),
    /** Null for the session's own transcript; the subagent's id for its file. */
    agentId: text('agent_id'),
    byteOffset: integer('byte_offset').notNull().default(0),
    size: integer('size').notNull().default(0),
    mtime: integer('mtime'),
    /** The file's first bytes, to notice it being replaced. */
    head: text('head'),
    state: text('state'),
    lines: integer('lines').notNull().default(0),
    malformed: integer('malformed').notNull().default(0),
    indexedAt: integer('indexed_at'),
  },
  (table) => [index('transcripts_session').on(table.sessionId)],
);

/** One row of headline facts per session. */
export const activity = sqliteTable('activity', {
  sessionId: text('session_id').primaryKey(),
  version: integer('version').notNull(),
  cwd: text('cwd'),
  branch: text('branch'),
  firstPrompt: text('first_prompt'),
  firstPromptAt: integer('first_prompt_at'),
  prompts: integer('prompts').notNull().default(0),
  lastMessage: text('last_message'),
  lastMessageAt: integer('last_message_at'),
  recap: text('recap'),
  recapAt: integer('recap_at'),
  startedAt: integer('started_at'),
  endedAt: integer('ended_at'),
  activeMs: integer('active_ms').notNull().default(0),
  workMs: integer('work_ms').notNull().default(0),
  /** JSON: assistant replies per model. */
  models: text('models'),
  /** JSON: tool calls per tool name, subagents included. */
  tools: text('tools'),
  toolCalls: integer('tool_calls').notNull().default(0),
  subagents: integer('subagents').notNull().default(0),
  commits: integer('commits').notNull().default(0),
  events: integer('events').notNull().default(0),
  updatedAt: integer('updated_at'),
  /** Agent turns Claude Code measured (turn_duration lines). */
  turns: integer('turns').notNull().default(0),
  /** The newest report: the last substantial reply, the turn in progress included. */
  report: text('report'),
  reportAt: integer('report_at'),
  reportTurnAt: integer('report_turn_at'),
  /** Working time of the session and its subagents together. */
  agentMs: integer('agent_ms').notNull().default(0),
  /**
   * The main conversation's prompt cache as of the last line read (src/core/cache.ts): when its
   * last request was sent (or a compaction after it), the lifetime in ms and how it was found
   * (CacheLifetimeFrom), and the tokens it holds. Null until a request that used the cache is read.
   */
  cacheAt: integer('cache_at'),
  cacheLifetime: integer('cache_lifetime'),
  cacheFrom: text('cache_from'),
  cacheTokens: integer('cache_tokens'),
});

/** Reports of turns that ended, the last few per session. */
export const activityReports = sqliteTable(
  'activity_reports',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sessionId: text('session_id').notNull(),
    at: integer('at').notNull(),
    turnAt: integer('turn_at'),
    text: text('text').notNull(),
  },
  (table) => [index('activity_reports_session').on(table.sessionId, table.at)],
);

/** Claude Code's own task list (TaskCreate/TaskUpdate/TaskList, or TodoWrite) as it stands. */
export const activityTasks = sqliteTable(
  'activity_tasks',
  {
    sessionId: text('session_id').notNull(),
    taskId: text('task_id').notNull(),
    subject: text('subject').notNull(),
    activeForm: text('active_form'),
    description: text('description'),
    /** pending, in_progress or completed. */
    status: text('status').notNull(),
    position: integer('position').notNull().default(0),
    /** tasks or todos: which tools kept it. */
    source: text('source').notNull(),
    createdAt: integer('created_at'),
    changedAt: integer('changed_at'),
    startedAt: integer('started_at'),
    completedAt: integer('completed_at'),
  },
  (table) => [primaryKey({ columns: [table.sessionId, table.taskId] })],
);

/** Questions, plans and permission prompts put to the person, and their interrupts. */
export const activityDecisions = sqliteTable(
  'activity_decisions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sessionId: text('session_id').notNull(),
    /** The tool call's id, or interrupt:<time>. */
    key: text('key').notNull(),
    /** question, plan, permission or interrupt. */
    kind: text('kind').notNull(),
    /** answered, approved, rejected, interrupted, pending or unanswered. */
    outcome: text('outcome').notNull(),
    askedAt: integer('asked_at'),
    at: integer('at'),
    tool: text('tool'),
    text: text('text'),
    /** JSON: action, feedback, questions, answers, notes, plan. */
    detail: text('detail'),
    agentId: text('agent_id'),
  },
  (table) => [uniqueIndex('activity_decisions_key').on(table.sessionId, table.key)],
);

/** Tokens per session, local day and model, the session's own replies and its subagents' apart. */
export const activityUsage = sqliteTable(
  'activity_usage',
  {
    sessionId: text('session_id').notNull(),
    day: text('day').notNull(),
    model: text('model').notNull(),
    subagent: integer('subagent').notNull().default(0),
    replies: integer('replies').notNull().default(0),
    input: integer('input').notNull().default(0),
    output: integer('output').notNull().default(0),
    cacheRead: integer('cache_read').notNull().default(0),
    cacheWrite: integer('cache_write').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.sessionId, table.day, table.model, table.subagent] }),
    index('activity_usage_day').on(table.day),
  ],
);

/** Time, turns and prompts per session and local day. */
export const activityDays = sqliteTable(
  'activity_days',
  {
    sessionId: text('session_id').notNull(),
    day: text('day').notNull(),
    activeMs: integer('active_ms').notNull().default(0),
    workMs: integer('work_ms').notNull().default(0),
    turns: integer('turns').notNull().default(0),
    prompts: integer('prompts').notNull().default(0),
    firstAt: integer('first_at'),
    lastAt: integer('last_at'),
    /** Working time of the session and its subagents together. */
    agentMs: integer('agent_ms').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.sessionId, table.day] }),
    index('activity_days_day').on(table.day),
  ],
);

/** The timeline: prompts, commits, pull requests, test runs, subagents, idle gaps. */
export const activityEvents = sqliteTable(
  'activity_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sessionId: text('session_id').notNull(),
    at: integer('at').notNull(),
    kind: text('kind').notNull(),
    text: text('text'),
    ref: text('ref'),
    status: text('status'),
    detail: text('detail'),
    runs: integer('runs').notNull().default(1),
    agentId: text('agent_id'),
  },
  (table) => [index('activity_events_session').on(table.sessionId, table.at)],
);

/** Skills and slash commands a session used: how often and when, by how they were started. */
export const activitySkills = sqliteTable(
  'activity_skills',
  {
    sessionId: text('session_id').notNull(),
    /** As it was started: `name`, or `plugin:name`; a slash command's name without the slash. */
    skill: text('skill').notNull(),
    /** tool: the Skill tool (a subagent's too); command: `/name` typed or sent by a plugin. */
    via: text('via').notNull(),
    uses: integer('uses').notNull().default(0),
    firstAt: integer('first_at'),
    lastAt: integer('last_at'),
  },
  (table) => [
    primaryKey({ columns: [table.sessionId, table.skill, table.via] }),
    index('activity_skills_skill').on(table.skill),
  ],
);

export const activityFiles = sqliteTable(
  'activity_files',
  {
    sessionId: text('session_id').notNull(),
    path: text('path').notNull(),
    edits: integer('edits').notNull().default(0),
    created: integer('created').notNull().default(0),
    firstAt: integer('first_at'),
    lastAt: integer('last_at'),
  },
  (table) => [primaryKey({ columns: [table.sessionId, table.path] })],
);

/** Pull requests, tickets, links and branches a session made or mentioned. */
export const activityRefs = sqliteTable(
  'activity_refs',
  {
    sessionId: text('session_id').notNull(),
    kind: text('kind').notNull(),
    value: text('value').notNull(),
    label: text('label'),
    created: integer('created').notNull().default(0),
    mentions: integer('mentions').notNull().default(1),
    firstAt: integer('first_at'),
    lastAt: integer('last_at'),
  },
  (table) => [primaryKey({ columns: [table.sessionId, table.kind, table.value] })],
);

// ------------------------------------------------------------- the work model

/** A codebase the owner works in. */
export const projects = sqliteTable(
  'projects',
  {
    id: text('id').primaryKey(),
    /** The checkout's folder name, as sessions.project has always shown it. */
    name: text('name').notNull(),
    /** github, gitlab or other; null when the project has no git remote. */
    forge: text('forge'),
    /** github.com, gitlab.com, git.example.com. */
    forgeHost: text('forge_host'),
    /** owner/repo, or group/subgroup/repo on GitLab. */
    repoPath: text('repo_path'),
    /** The origin remote as configured, without credentials. */
    remoteUrl: text('remote_url'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    /**
     * The ticket key prefix of the repository's own issues: WEB when WEB-142
     * is issue #142 (forge.ts, issueKeys.ts). Null: none, or not known yet.
     */
    issueKeyPrefix: text('issue_key_prefix'),
    /** Who set issueKeyPrefix: 'inferred' (from the sessions' evidence) or 'owner'; null: nobody yet. */
    issueKeyBy: text('issue_key_by'),
    /** The icon the owner chose for it, as JSON (src/core/icon-store.ts); null: the default. */
    icon: text('icon'),
  },
  (table) => [uniqueIndex('projects_repo').on(table.forgeHost, table.repoPath)],
);

/** Folders sessions run in for a project: its checkout and each worktree, per machine. */
export const projectRoots = sqliteTable(
  'project_roots',
  {
    host: text('host').notNull(),
    path: text('path').notNull(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    worktree: integer('worktree', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.host, table.path] }),
    index('project_roots_project').on(table.projectId),
  ],
);

/** A ticket or issue in any tracker (Jira, GitHub, GitLab, Linear), or none. */
export const workItems = sqliteTable(
  'work_items',
  {
    id: text('id').primaryKey(),
    /** Identity: the key for key-style trackers (PRJ-1176), host/owner/repo#123 for forge issues. */
    ref: text('ref').notNull(),
    tracker: text('tracker').notNull(),
    host: text('host'),
    /** owner/repo for forge issues, the workspace for Linear, null for Jira. */
    scope: text('scope'),
    key: text('key').notNull(),
    number: integer('number'),
    url: text('url'),
    /** The repository a forge issue lives in, when it is a known project. */
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    title: text('title'),
    /** The tracker's own word for the state: "In Progress", "opened". */
    state: text('state'),
    /** todo, in_progress, done or null: the state on one scale for every tracker. */
    stateCategory: text('state_category'),
    /** Bug, Story, Task... as the tracker calls it. */
    type: text('type'),
    /** When a provider sync last read it; null until one has. */
    fetchedAt: integer('fetched_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    /** Why the provider sync's last read failed; null when it worked or never ran. */
    syncError: text('sync_error'),
    /** When the provider sync last tried it. */
    syncAttemptAt: integer('sync_attempt_at'),
    /** Failed reads in a row: each one makes the next try wait longer. */
    syncFailures: integer('sync_failures').notNull().default(0),
    /** What the provider sent to tell a change next time: an ETag, an update time. */
    syncEtag: text('sync_etag'),
  },
  (table) => [
    uniqueIndex('work_items_ref').on(table.ref),
    index('work_items_project').on(table.projectId),
  ],
);

/** A GitHub pull request or a GitLab merge request. */
export const pullRequests = sqliteTable(
  'pull_requests',
  {
    id: text('id').primaryKey(),
    /** github or gitlab. */
    forge: text('forge').notNull(),
    host: text('host').notNull(),
    repoPath: text('repo_path').notNull(),
    /** The number; a merge request's iid. */
    number: integer('number').notNull(),
    url: text('url').notNull(),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    title: text('title'),
    /** open, draft, merged, closed; null until known. */
    state: text('state'),
    /** pending, running, passed, failed, canceled; null until known. */
    ciState: text('ci_state'),
    /** approved, changes_requested, review_required; null until known. */
    reviewState: text('review_state'),
    sourceBranch: text('source_branch'),
    targetBranch: text('target_branch'),
    fetchedAt: integer('fetched_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    /** Why the provider sync's last read failed; null when it worked or never ran. */
    syncError: text('sync_error'),
    /** When the provider sync last tried it. */
    syncAttemptAt: integer('sync_attempt_at'),
    /** Failed reads in a row: each one makes the next try wait longer. */
    syncFailures: integer('sync_failures').notNull().default(0),
    /** What the provider sent to tell a change next time: an ETag, an update time. */
    syncEtag: text('sync_etag'),
  },
  (table) => [
    uniqueIndex('pull_requests_number').on(table.host, table.repoPath, table.number),
    index('pull_requests_project').on(table.projectId),
  ],
);

/** Which sessions worked on which work items. */
export const sessionWorkItems = sqliteTable(
  'session_work_items',
  {
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    workItemId: text('work_item_id')
      .notNull()
      .references(() => workItems.id, { onDelete: 'cascade' }),
    /** The session's own ticket (what sessions.ticket names); at most one per session. */
    main: integer('main', { mode: 'boolean' }).notNull().default(false),
    /** Where the link was first found: session, item, transcript, title, owner, agent. */
    source: text('source').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sessionId, table.workItemId] }),
    index('session_work_items_item').on(table.workItemId),
  ],
);

/** Which sessions created or referenced which pull requests. */
export const sessionPullRequests = sqliteTable(
  'session_pull_requests',
  {
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    pullRequestId: text('pull_request_id')
      .notNull()
      .references(() => pullRequests.id, { onDelete: 'cascade' }),
    /** The session's own pull request (what sessions.pr_url names); at most one per session. */
    main: integer('main', { mode: 'boolean' }).notNull().default(false),
    /** The session opened it; false when it only mentioned or linked it. */
    created: integer('created', { mode: 'boolean' }).notNull().default(false),
    source: text('source').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sessionId, table.pullRequestId] }),
    index('session_pull_requests_pr').on(table.pullRequestId),
  ],
);

/** Which pull requests carry which work items. */
export const workItemPullRequests = sqliteTable(
  'work_item_pull_requests',
  {
    workItemId: text('work_item_id')
      .notNull()
      .references(() => workItems.id, { onDelete: 'cascade' }),
    pullRequestId: text('pull_request_id')
      .notNull()
      .references(() => pullRequests.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workItemId, table.pullRequestId] }),
    index('work_item_pull_requests_pr').on(table.pullRequestId),
  ],
);

/**
 * What a session recorded about its work: goal, acceptance criteria,
 * decisions, verifications, changes outside version control, questions
 * for the owner, what the owner did, and action items for the owner. One
 * table; `kind` says which, `state` uses that kind's words, and `data` (JSON)
 * holds the kind's own fields (see records.ts).
 */
export const workRecords = sqliteTable(
  'work_records',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    state: text('state').notNull(),
    text: text('text').notNull(),
    data: text('data'),
    /** Order among the session's records of the same kind. */
    position: integer('position').notNull().default(0),
    /** owner, agent or classifier. */
    createdBy: text('created_by').notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    /** When it reached a closing state (met, dropped, answered...). */
    closedAt: integer('closed_at'),
    /** The session's handle for it (an action item's --key): a later write with it updates this one. */
    key: text('key'),
    /** Who moved it to its closing state: owner, agent, classifier or system. */
    closedBy: text('closed_by'),
  },
  (table) => [index('work_records_session').on(table.sessionId, table.kind)],
);

/**
 * Each version of a record: its text, state and fields after a change, oldest
 * first (n = 1, 2...). records.ts writes one with every create and every
 * update that changes them.
 */
export const workRecordVersions = sqliteTable(
  'work_record_versions',
  {
    recordId: text('record_id')
      .notNull()
      .references(() => workRecords.id, { onDelete: 'cascade' }),
    n: integer('n').notNull(),
    at: integer('at').notNull(),
    /** owner, agent, classifier or system. */
    author: text('author').notNull(),
    /** The session whose agent wrote it; null for the owner and Vitrine. */
    sessionId: text('session_id').references(() => sessions.id, { onDelete: 'set null' }),
    state: text('state').notNull(),
    text: text('text').notNull(),
    data: text('data'),
  },
  (table) => [
    primaryKey({ columns: [table.recordId, table.n] }),
    index('work_record_versions_session').on(table.sessionId),
  ],
);

/** Items that prove a record: a criterion's or a verification's evidence. */
export const workRecordEvidence = sqliteTable(
  'work_record_evidence',
  {
    recordId: text('record_id')
      .notNull()
      .references(() => workRecords.id, { onDelete: 'cascade' }),
    itemId: integer('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.recordId, table.itemId] }),
    index('work_record_evidence_item').on(table.itemId),
  ],
);

/** The owner's app settings, one JSON value per key (see settings.ts). */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/**
 * A Claude Code session the session daemon runs, or can run again: its
 * folder and the Claude session to resume. Backed by a terminal now ('chat',
 * an Agent SDK process, later). `claude_session_id` is not a foreign key: the
 * hook reports it before the board's own row for that session exists.
 */
export const hostedSessions = sqliteTable(
  'hosted_sessions',
  {
    id: text('id').primaryKey(),
    title: text('title'),
    cwd: text('cwd').notNull(),
    claudeSessionId: text('claude_session_id'),
    /** terminal, or chat later. */
    backing: text('backing').notNull().default('terminal'),
    /** running, exited or sleeping. */
    state: text('state').notNull(),
    position: integer('position').notNull().default(0),
    /** new, resume or herdr: how it was made. */
    origin: text('origin').notNull(),
    /** What it came from, such as a herdr pane id. */
    originRef: text('origin_ref'),
    pid: integer('pid'),
    exitCode: integer('exit_code'),
    cols: integer('cols'),
    rows: integer('rows'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    startedAt: integer('started_at'),
    exitedAt: integer('exited_at'),
    lastAttachedAt: integer('last_attached_at'),
    /** When a prompt was last submitted to it (`vitrine session prompt`): Enter pressed. */
    promptedAt: integer('prompted_at'),
    /** How the last process ended: stopped (asked to), exited (code 0) or crashed. */
    exitReason: text('exit_reason'),
    /** 1: never put to sleep for being idle (the owner's Keep awake switch). */
    keepAwake: integer('keep_awake').notNull().default(0),
    /** When a rule or the owner last put it to sleep, and why (HostedSleptWhy). */
    sleptAt: integer('slept_at'),
    sleptWhy: text('slept_why'),
    /** When it was archived and why (HostedArchivedWhy); null while it is not. */
    archivedAt: integer('archived_at'),
    archivedWhy: text('archived_why'),
    /** When the daemon resumed it by itself after a forced restart. */
    restartResumedAt: integer('restart_resumed_at'),
    /** 1: that restart cut it off in the middle of a turn. */
    cutBusy: integer('cut_busy'),
    /**
     * The start options it was made with (HostedStartOptions as JSON, src/shared/start-options.ts),
     * applied at each start of its terminal; null when none.
     */
    startOptions: text('start_options'),
  },
  (table) => [index('hosted_sessions_claude').on(table.claudeSessionId)],
);

/**
 * A conversation of the helper (src/server/helper/). `claude_session_id` is the Claude session it
 * resumes; `start` says how it began (first, new, quiet, summary, continued) and `carried` holds
 * the summary of the one before when it began with one. The current conversation is the one most
 * recently made active.
 */
export const helperConversations = sqliteTable(
  'helper_conversations',
  {
    id: text('id').primaryKey(),
    claudeSessionId: text('claude_session_id'),
    start: text('start').notNull(),
    previousId: text('previous_id'),
    carried: text('carried'),
    startedAt: integer('started_at').notNull(),
    lastOwnerAt: integer('last_owner_at'),
    activeAt: integer('active_at').notNull(),
    /** The running total Claude Code reports for the session, list price. */
    costUsd: real('cost_usd').notNull().default(0),
  },
  (table) => [index('helper_conversations_active').on(table.activeAt)],
);

/** One message of a helper conversation: the owner's, or the helper's answer and what it did (`parts`, JSON). */
export const helperMessages = sqliteTable(
  'helper_messages',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => helperConversations.id, { onDelete: 'cascade' }),
    /** owner or helper. */
    role: text('role').notNull(),
    text: text('text').notNull().default(''),
    /** done, answering, cut, stopped or failed. */
    state: text('state').notNull(),
    page: text('page'),
    /** Steps, rows, cards, changes, links and a page opened at once, as JSON. */
    parts: text('parts'),
    error: text('error'),
    model: text('model'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    firstWordMs: integer('first_word_ms'),
    createdAt: integer('created_at').notNull(),
    endedAt: integer('ended_at'),
  },
  (table) => [
    index('helper_messages_conversation').on(table.conversationId, table.createdAt),
    index('helper_messages_created').on(table.createdAt),
  ],
);

/**
 * A notification of the Inbox (src/core/inbox.ts): what happened and is worth knowing. `key` folds
 * repeats into one row (`count`, `latest_at`, unread again); `session_id` is the session it is
 * about (its marks), `from_session_id` the one that sent it with `vitrine notify`.
 */
export const notifications = sqliteTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    body: text('body'),
    /** info, notice or warning. */
    severity: text('severity').notNull().default('info'),
    /** session, project, setting, plugin, todo, page or routine; null when about nothing. */
    aboutType: text('about_type'),
    aboutId: text('about_id'),
    sessionId: text('session_id').references(() => sessions.id, { onDelete: 'cascade' }),
    /** vitrine, session or outside. */
    raisedBy: text('raised_by').notNull().default('vitrine'),
    fromSessionId: text('from_session_id').references(() => sessions.id, {
      onDelete: 'set null',
    }),
    key: text('key'),
    count: integer('count').notNull().default(1),
    createdAt: integer('created_at').notNull(),
    latestAt: integer('latest_at').notNull(),
    readAt: integer('read_at'),
    dismissedAt: integer('dismissed_at'),
  },
  (table) => [
    uniqueIndex('notifications_key').on(table.key),
    index('notifications_latest').on(table.latestAt),
    index('notifications_session').on(table.sessionId),
  ],
);

/** A raise by a session (its id) or from outside ('outside'), kept a while for the rate limit. */
export const notificationRaises = sqliteTable(
  'notification_raises',
  {
    source: text('source').notNull(),
    at: integer('at').notNull(),
  },
  (table) => [index('notification_raises_source').on(table.source, table.at)],
);

/** A reminder to compact that the hooks sent a session (src/core/compact-store.ts). */
export const compactReminders = sqliteTable(
  'compact_reminders',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    at: integer('at').notNull(),
    /** The context's size then, and the auto-compact window it was measured against. */
    tokens: integer('tokens').notNull(),
    autoWindow: integer('auto_window').notNull(),
    /** Claude Code's own compaction was near. */
    late: integer('late', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => [index('compact_reminders_session').on(table.sessionId, table.at)],
);

/**
 * A compaction Claude asked for with `vitrine compact`: where it is typed (`host` vitrine, herdr,
 * or none: the person was asked), and how far the detached run carried it (`state`).
 */
export const compactRequests = sqliteTable(
  'compact_requests',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
    focus: text('focus').notNull(),
    continueAfter: integer('continue_after', { mode: 'boolean' }).notNull().default(false),
    /** The handoff file, and the item that shows it on the session's page. */
    handoff: text('handoff'),
    itemId: integer('item_id'),
    host: text('host').notNull(),
    /** The hosted session's id or the herdr pane. */
    target: text('target'),
    /** waiting, compacting, compacted, continued, failed, cancelled, asked. */
    state: text('state').notNull(),
    reason: text('reason'),
    /** The detached run's process while it runs. */
    pid: integer('pid'),
    /** The context's size when asked. */
    tokens: integer('tokens'),
    sentAt: integer('sent_at'),
    compactedAt: integer('compacted_at'),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('compact_requests_session').on(table.sessionId, table.createdAt)],
);

// ------------------------------------------------------------ usage history

// What sessions spent, kept apart from the activity tables so it outlives the transcripts it was
// read from (src/core/history.ts). Tokens are stored, never dollars: src/core/prices.ts prices
// them when read.

/**
 * Per session, subagent (agent_id '' for the session's own conversation, '*' for its subagents
 * together as an older build counted them), local day, model and rate (prices.ts: '', or `fast`,
 * `long`, `us` joined by '+'): tokens by kind, replies, tool calls and working time. Kept
 * `usageSessionKeepDays`.
 */
export const usageHistory = sqliteTable(
  'usage_history',
  {
    sessionId: text('session_id').notNull(),
    agentId: text('agent_id').notNull().default(''),
    day: text('day').notNull(),
    model: text('model').notNull(),
    rate: text('rate').notNull().default(''),
    replies: integer('replies').notNull().default(0),
    input: integer('input').notNull().default(0),
    output: integer('output').notNull().default(0),
    cacheRead: integer('cache_read').notNull().default(0),
    cacheWrite5m: integer('cache_write_5m').notNull().default(0),
    cacheWrite1h: integer('cache_write_1h').notNull().default(0),
    /** Of the cache writes, those made after the cache had expired. */
    cacheRewrite: integer('cache_rewrite').notNull().default(0),
    webSearch: integer('web_search').notNull().default(0),
    toolCalls: integer('tool_calls').notNull().default(0),
    workMs: integer('work_ms').notNull().default(0),
  },
  (table) => [
    primaryKey({
      columns: [table.sessionId, table.agentId, table.day, table.model, table.rate],
    }),
    index('usage_history_day').on(table.day),
  ],
);

/** Each subagent of the usage history: its kind, what it was asked to do and the call that started it. */
export const usageAgents = sqliteTable(
  'usage_agents',
  {
    sessionId: text('session_id').notNull(),
    agentId: text('agent_id').notNull(),
    /** Its subagent type (general-purpose, Explore, a custom agent's name); null when unknown. */
    kind: text('kind'),
    /** Its description, or a team member's name. */
    label: text('label'),
    /** The id of the Agent tool call that started it. */
    callId: text('call_id'),
    startedAt: integer('started_at'),
  },
  (table) => [primaryKey({ columns: [table.sessionId, table.agentId] })],
);

/**
 * The usage history added up per local day, project ('' for none), kind ('' for sessions' own
 * conversations, else the subagent kind), model and rate, with the sessions counted in it. Kept
 * `usageDayKeepDays` (by default for good), after the per-session rows are gone.
 */
export const usageDaily = sqliteTable(
  'usage_daily',
  {
    day: text('day').notNull(),
    projectId: text('project_id').notNull().default(''),
    kind: text('kind').notNull().default(''),
    model: text('model').notNull(),
    rate: text('rate').notNull().default(''),
    sessions: integer('sessions').notNull().default(0),
    replies: integer('replies').notNull().default(0),
    input: integer('input').notNull().default(0),
    output: integer('output').notNull().default(0),
    cacheRead: integer('cache_read').notNull().default(0),
    cacheWrite5m: integer('cache_write_5m').notNull().default(0),
    cacheWrite1h: integer('cache_write_1h').notNull().default(0),
    cacheRewrite: integer('cache_rewrite').notNull().default(0),
    webSearch: integer('web_search').notNull().default(0),
    toolCalls: integer('tool_calls').notNull().default(0),
    workMs: integer('work_ms').notNull().default(0),
  },
  (table) => [
    primaryKey({
      columns: [table.day, table.projectId, table.kind, table.model, table.rate],
    }),
  ],
);

/**
 * Sessions, or one subagent of a session (agent_id), flagged as using far more than usual
 * (src/core/heavy.ts): the highest step raised, so each step is told once, and the factor and
 * figures of the last check.
 */
export const usageFlags = sqliteTable(
  'usage_flags',
  {
    sessionId: text('session_id').notNull(),
    agentId: text('agent_id').notNull().default(''),
    step: integer('step').notNull(),
    factor: real('factor').notNull(),
    /** Its cost so far and the usual cost it was compared with, USD at list price. */
    cost: real('cost').notNull(),
    usual: real('usual').notNull(),
    /** When it reached its step, and when it was last checked. */
    at: integer('at').notNull(),
    checkedAt: integer('checked_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.sessionId, table.agentId] })],
);

/** A permission prompt the server accepted by itself (src/core/auto-accept.ts). */
export const autoAccepts = sqliteTable(
  'auto_accepts',
  {
    id: text('id').primaryKey(),
    /** The Claude session; the hosted record when Vitrine runs it. */
    sessionId: text('session_id').notNull(),
    hostedId: text('hosted_id'),
    at: integer('at').notNull(),
    tool: text('tool').notNull(),
    /** The command, the file, the address; clipped and redacted. */
    target: text('target'),
    /**
     * edits, commands or everything: the kind the setting accepted. Or a refusal, in the forms of
     * src/core/refusals.ts.
     */
    rule: text('rule').notNull(),
  },
  (table) => [index('auto_accepts_session').on(table.sessionId, table.at)],
);

/** Hosted sessions switched on for accepting prompts by themselves ("Accept prompts by itself"). */
export const autoAcceptSwitches = sqliteTable('auto_accept_switches', {
  hostedId: text('hosted_id').primaryKey(),
  since: integer('since').notNull(),
});

/** Each time a hosted session's "Accept prompts by itself" was switched, by whom and from where. */
export const autoAcceptChanges = sqliteTable(
  'auto_accept_changes',
  {
    id: text('id').primaryKey(),
    hostedId: text('hosted_id').notNull(),
    /** Its Claude session then, when it had one. */
    sessionId: text('session_id'),
    at: integer('at').notNull(),
    turnedOn: integer('turned_on').notNull(),
    /** page: this server's own page; request: a request without one (a script, a command). */
    who: text('who').notNull(),
    /** Where in the page: row, bar, palette, key. */
    via: text('via'),
    /** The browser or program, from its user agent; ", automated" when the page said so. */
    client: text('client'),
  },
  (table) => [index('auto_accept_changes_hosted').on(table.hostedId, table.at)],
);

/**
 * Where the New session dialog's Ticket field searches for a project (src/core/ticket-sources.ts).
 * No row, or a null, is the automatic default.
 */
export const projectTicketSources = sqliteTable('project_ticket_sources', {
  projectId: text('project_id')
    .primaryKey()
    .references(() => projects.id, { onDelete: 'cascade' }),
  /** 1 on, 0 off, null automatic: on when the repository is on GitHub. */
  github: integer('github'),
  /** 1 on, 0 off, null automatic: on when a site is connected and a project key is known. */
  jira: integer('jira'),
  /** The Jira site's host; null: the site suggested, else the first connected. */
  jiraSite: text('jira_site'),
  /** The Jira project key (PRJ); null: the one suggested. */
  jiraProject: text('jira_project'),
  /** A JQL filter searched instead of the project key. */
  jiraJql: text('jira_jql'),
  updatedAt: integer('updated_at').notNull(),
  /** owner/number, or `issues` for no GitHub Project; null automatic: the one linked alone. */
  githubProject: text('github_project'),
  /** 1 on, 0 off, null automatic: on when the repository is on GitLab. */
  gitlab: integer('gitlab'),
});

// ------------------------------------------------------------ project sections

/**
 * A project's own folder in Vitrine's data folder, `<data>/projects/<folder>`, made the first time
 * something of the project is kept there (src/core/project-sections.ts). Named after the project,
 * with -2, -3... when the name is taken; never renamed.
 */
export const projectFolders = sqliteTable(
  'project_folders',
  {
    projectId: text('project_id')
      .primaryKey()
      .references(() => projects.id, { onDelete: 'cascade' }),
    folder: text('folder').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [uniqueIndex('project_folders_folder').on(table.folder)],
);

/**
 * A section every session of a project fills on its page (docs/project-sections.md). Its
 * instructions are the Markdown file `file` in the project's folder (`sections/`, or `removed/`
 * once removed); the rest is here. Removed sections stay, so what sessions filled still shows.
 */
export const projectSections = sqliteTable(
  'project_sections',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    /** The instructions' file name in the project's folder, chosen once: qa-report.md. */
    file: text('file').notNull(),
    position: integer('position').notNull().default(0),
    /** Off: sessions are not told about it and it is not expected; what was filled still shows. */
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    /** always, or done: once the session reports its work done. */
    expected: text('expected').notNull().default('always'),
    summaryRequired: integer('summary_required', { mode: 'boolean' }).notNull().default(false),
    /** A summary's length in characters, when given; null: no bound. */
    summaryMin: integer('summary_min'),
    summaryMax: integer('summary_max'),
    itemRequired: integer('item_required', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    removedAt: integer('removed_at'),
  },
  (table) => [index('project_sections_project').on(table.projectId, table.position)],
);

/**
 * A session's part in a project section: when it was told about it, and what it filled (a
 * summary, steps, or why it does not apply). Its items are the session's items whose section is
 * the section's title.
 */
export const sessionSections = sqliteTable(
  'session_sections',
  {
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    sectionId: text('section_id')
      .notNull()
      .references(() => projectSections.id, { onDelete: 'cascade' }),
    /** When the session was first told about the section (session start, or vitrine section). */
    toldAt: integer('told_at'),
    summary: text('summary'),
    /** Why the section does not apply to this session; null when it does. */
    na: text('na'),
    /** JSON list of steps, in order. */
    steps: text('steps'),
    /** agent or owner. */
    filledBy: text('filled_by'),
    filledAt: integer('filled_at'),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sessionId, table.sectionId] }),
    index('session_sections_section').on(table.sectionId),
  ],
);

/**
 * A group the owner made inside a project on the Sessions list, to put sessions in and fold. By
 * the list's project key (`p:<project id>`, or `f:<folder name>` for a folder no project holds).
 * One level today: `parentId` is null; it is there for nesting later.
 */
export const sessionGroups = sqliteTable(
  'session_groups',
  {
    id: text('id').primaryKey(),
    projectKey: text('project_key').notNull(),
    parentId: text('parent_id').references((): AnySQLiteColumn => sessionGroups.id, {
      onDelete: 'cascade',
    }),
    name: text('name').notNull(),
    /** Its place among its project's groups, from 0. */
    position: integer('position').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('session_groups_project').on(table.projectKey, table.position)],
);

/**
 * The group a hosted session is in (one at most). No reference to hosted_sessions, which the daemon
 * reads: removing a session drops its row here (src/core/session-groups.ts), and a row whose
 * session is gone is never read.
 */
export const sessionGroupMembers = sqliteTable(
  'session_group_members',
  {
    hostedId: text('hosted_id').primaryKey(),
    groupId: text('group_id')
      .notNull()
      .references(() => sessionGroups.id, { onDelete: 'cascade' }),
    addedAt: integer('added_at').notNull(),
  },
  (table) => [index('session_group_members_group').on(table.groupId)],
);
/** The master agent's conversations (src/server/master/): one current, resumed by Claude session id. */
export const masterConversations = sqliteTable(
  'master_conversations',
  {
    id: text('id').primaryKey(),
    claudeSessionId: text('claude_session_id'),
    startedAt: integer('started_at').notNull(),
    lastOwnerAt: integer('last_owner_at'),
    activeAt: integer('active_at').notNull(),
    model: text('model'),
    /** The running total Claude Code reports for the session, list price. */
    costUsd: real('cost_usd').notNull().default(0),
    /** open, or closed once a newer one took its place. */
    state: text('state').notNull().default('open'),
    /** When the master's last turn began: the board note names the digests changed since. */
    seenAt: integer('seen_at'),
  },
  (table) => [index('master_conversations_active').on(table.activeAt)],
);

/** One message of the master's chat: the owner's, the master's answer, or an event it posted. */
export const masterMessages = sqliteTable(
  'master_messages',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => masterConversations.id, { onDelete: 'cascade' }),
    /** owner, master or event. */
    role: text('role').notNull(),
    text: text('text').notNull().default(''),
    /** done, answering, cut, stopped or failed. */
    state: text('state').notNull(),
    /** Who started the turn: owner, event or schedule. */
    startedBy: text('started_by').notNull().default('owner'),
    /** Steps, rows, links, picks, a direct send, a posted note, as JSON. */
    parts: text('parts'),
    error: text('error'),
    model: text('model'),
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    firstWordMs: integer('first_word_ms'),
    createdAt: integer('created_at').notNull(),
    endedAt: integer('ended_at'),
  },
  (table) => [
    index('master_messages_conversation').on(table.conversationId, table.createdAt),
    index('master_messages_created').on(table.createdAt),
  ],
);

/** A card of the master's: an act on a session shown with its exact target, and how it was decided. */
export const masterCards = sqliteTable(
  'master_cards',
  {
    id: text('id').primaryKey(),
    messageId: text('message_id')
      .notNull()
      .references(() => masterMessages.id, { onDelete: 'cascade' }),
    /** start, resume, wake, stop, sleep, compact, archive, keep_awake, rename. */
    kind: text('kind').notNull(),
    /** The hosted session it acts on; null for a new session. */
    target: text('target'),
    /** What it does and what the target was when it was made, as JSON. */
    payload: text('payload').notNull(),
    /** open, done, refused (dismissed), stale or failed. */
    state: text('state').notNull(),
    /** Why it is a card and not done at once. */
    why: text('why'),
    /** What happened, or why it went stale or failed, in words. */
    outcome: text('outcome'),
    createdAt: integer('created_at').notNull(),
    decidedAt: integer('decided_at'),
    /** press (the owner pressed it) or asked-now (the server's rule let it act at once). */
    decidedBy: text('decided_by'),
  },
  (table) => [
    index('master_cards_message').on(table.messageId),
    index('master_cards_state').on(table.state),
  ],
);

/** What the master did to a session: shown in that session's Activity, with its Undo when it has one. */
export const masterActions = sqliteTable(
  'master_actions',
  {
    id: text('id').primaryKey(),
    cardId: text('card_id'),
    /** The act: start, wake, stop, sleep, compact, archive, keep_awake, rename, direct. */
    tool: text('tool').notNull(),
    hostedId: text('hosted_id'),
    /** The Claude session it reached, when known. */
    sessionId: text('session_id'),
    title: text('title'),
    /** Text typed or set: a first prompt, a new title, a compaction's focus, the owner's words. */
    text: text('text'),
    why: text('why'),
    /** press, asked-now, owner (Send as mine) or undo. */
    approvedBy: text('approved_by').notNull(),
    outcome: text('outcome').notNull(),
    /** How to put it back, as JSON, for the reversible ones. */
    undo: text('undo'),
    undoneAt: integer('undone_at'),
    at: integer('at').notNull(),
  },
  (table) => [
    index('master_actions_hosted').on(table.hostedId, table.at),
    index('master_actions_session').on(table.sessionId, table.at),
  ],
);

/** A message the master typed into a session, for the prompt hook to match once by its text's hash. */
export const masterSends = sqliteTable(
  'master_sends',
  {
    actionId: text('action_id').primaryKey(),
    sessionId: text('session_id'),
    hostedId: text('hosted_id').notNull(),
    textHash: text('text_hash').notNull(),
    createdAt: integer('created_at').notNull(),
    matchedAt: integer('matched_at'),
  },
  (table) => [index('master_sends_hash').on(table.textHash, table.createdAt)],
);

/** A session the master chat watches until its turn ends, to post the reply. */
export const masterWatches = sqliteTable(
  'master_watches',
  {
    id: text('id').primaryKey(),
    hostedId: text('hosted_id').notNull(),
    title: text('title'),
    actionId: text('action_id'),
    /** The chat message that started it (a direct send, a pressed card). */
    messageId: text('message_id'),
    since: integer('since').notNull(),
    until: integer('until').notNull(),
    /** watching, replied, expired or gone. */
    state: text('state').notNull(),
    /** When it was first seen working after `since`. */
    busyAt: integer('busy_at'),
    /** When its last question to the owner was posted. */
    askedAt: integer('asked_at'),
    endedAt: integer('ended_at'),
  },
  (table) => [index('master_watches_state').on(table.state)],
);

/** One short digest per session, rebuilt with no model call when what it says changes. */
export const masterDigests = sqliteTable('master_digests', {
  /** The hosted id, else the Claude session id. */
  key: text('key').primaryKey(),
  sessionId: text('session_id'),
  hostedId: text('hosted_id'),
  json: text('json').notNull(),
  /** What the digest was made from: when it differs, the digest is made again. */
  signature: text('signature').notNull(),
  version: integer('version').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/**
 * What the scheduler does when (src/core/schedule-store.ts, docs/scheduling.md): one row per
 * entry, whatever made it. Phase one writes self wake-ups (kind wake) only.
 */
export const schedules = sqliteTable(
  'schedules',
  {
    /** 'w-' and eight hex digits for a wake-up. */
    id: text('id').primaryKey(),
    /** What made it: wake (a session's own wake-up); routine, reminder, event, chase, master later. */
    kind: text('kind').notNull(),
    /**
     * What it does when due: wake (prompt a hosted session with the note), notify (an Inbox
     * notification for the owner); later start (start a session with a prompt) and run (a command).
     */
    action: text('action').notNull(),
    /** The action's details as JSON (a wake-up's way of waking, its focus, its handoff). */
    payload: text('payload'),
    /** hosted (a hosted session), owner (the owner's Inbox); routine, server later. */
    targetKind: text('target_kind').notNull(),
    /** The hosted session's record id, for target hosted. */
    targetId: text('target_id'),
    /** The Claude session that asked, as it was then. */
    sessionId: text('session_id'),
    /** once (cron and every later). */
    ruleKind: text('rule_kind').notNull(),
    /** For once: the instant, epoch ms, as text. */
    rule: text('rule').notNull(),
    tz: text('tz'),
    followMacTz: integer('follow_mac_tz').notNull().default(0),
    /** When it is next due; null once done or cancelled. */
    nextAt: integer('next_at'),
    lastAt: integer('last_at'),
    /** active, queued (rides on the next prompt), held (waits for the owner), done, cancelled. */
    state: text('state').notNull(),
    /** Why it waits, is held or was cancelled: a word of ScheduleWhy. */
    why: text('why'),
    /** late-once, skip or ask: what a time missed while the Mac slept does. */
    missed: text('missed').notNull(),
    /** How late still counts as on time. */
    lateMs: integer('late_ms').notNull(),
    note: text('note'),
    /** Which wake-up this is in a chain the owner has not touched (1 for the first). */
    chain: integer('chain').notNull().default(0),
    condition: text('condition'),
    machine: text('machine').notNull().default(''),
    /** session, owner, vitrine (helper, routine, master later). */
    createdBy: text('created_by').notNull(),
    createdByRef: text('created_by_ref'),
    /** command, page, api. */
    createdVia: text('created_via').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    cancelledAt: integer('cancelled_at'),
    cancelledBy: text('cancelled_by'),
  },
  (table) => [
    index('schedules_due').on(table.state, table.nextAt),
    index('schedules_target').on(table.targetKind, table.targetId),
  ],
);

/** Each time an entry came due, and what happened then (no dollars but two baselines). */
export const scheduleRuns = sqliteTable(
  'schedule_runs',
  {
    id: text('id').primaryKey(),
    scheduleId: text('schedule_id')
      .notNull()
      .references(() => schedules.id, { onDelete: 'cascade' }),
    dueAt: integer('due_at').notNull(),
    firedAt: integer('fired_at'),
    /** fired, late, delivered (on the next prompt), held, missed, failed, fresh. */
    outcome: text('outcome').notNull(),
    why: text('why'),
    attempt: integer('attempt').notNull().default(1),
    chain: integer('chain').notNull().default(0),
    hostedId: text('hosted_id'),
    sessionId: text('session_id'),
    /** The context it read again and whether the cache was still warm (warm, gone, unknown). */
    tokens: integer('tokens'),
    cache: text('cache'),
    /** The session's spend at list price when it fired and when the run ended: its own is the difference. */
    spendBase: real('spend_base'),
    spendEnd: real('spend_end'),
    /** When 80% and all of the per-wake spend were reached. */
    warnedAt: integer('warned_at'),
    limitedAt: integer('limited_at'),
    startedAt: integer('started_at'),
    /** When the owner next touched the session, or the next wake-up came: the run's spend stops there. */
    endedAt: integer('ended_at'),
    snoozedUntil: integer('snoozed_until'),
  },
  (table) => [
    index('schedule_runs_schedule').on(table.scheduleId, table.dueAt),
    index('schedule_runs_hosted').on(table.hostedId, table.firedAt),
  ],
);

/** When the scheduler's clock stopped: the Mac asleep, or the server down (a deploy, a crash). */
export const clockGaps = sqliteTable(
  'clock_gaps',
  {
    id: text('id').primaryKey(),
    fromAt: integer('from_at').notNull(),
    toAt: integer('to_at').notNull(),
    /** asleep or down. */
    why: text('why').notNull(),
  },
  (table) => [index('clock_gaps_to').on(table.toAt)],
);

/**
 * The master's memory (src/server/master/memory.ts): one short text each, kept by the master or
 * the owner, for the install, a project or a session.
 */
export const masterMemories = sqliteTable(
  'master_memories',
  {
    /** 'm-' and eight hex digits: short, as the index in front of a conversation names it. */
    id: text('id').primaryKey(),
    /** preference, fact, decision, rule or note. */
    kind: text('kind').notNull(),
    /** install, project or session. */
    scope: text('scope').notNull(),
    /** The project's id or the session's id; null for the install. */
    scopeId: text('scope_id'),
    /** The project's name or the session's title when it was kept. */
    scopeName: text('scope_name'),
    /** At most 500 characters, passed through the redaction rules unchanged. */
    text: text('text').notNull(),
    /** chat, conversation (the closing pass), session (a note only) or page. */
    source: text('source').notNull(),
    /** The session or the conversation it came from. */
    sourceId: text('source_id'),
    sourceTitle: text('source_title'),
    /** The master's answer that kept it. */
    fromMessageId: text('from_message_id'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    /** When recall last returned it. */
    lastUsedAt: integer('last_used_at'),
    /** How many times recall returned it. */
    uses: integer('uses').notNull().default(0),
    pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
    /** kept. */
    state: text('state').notNull().default('kept'),
  },
  (table) => [index('master_memories_scope').on(table.scope, table.scopeId)],
);

/** A memory's earlier text and kind, kept by each edit. */
export const masterMemoryVersions = sqliteTable(
  'master_memory_versions',
  {
    id: text('id').primaryKey(),
    memoryId: text('memory_id')
      .notNull()
      .references((): AnySQLiteColumn => masterMemories.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    text: text('text').notNull(),
    at: integer('at').notNull(),
  },
  (table) => [index('master_memory_versions_memory').on(table.memoryId, table.at)],
);

/**
 * A reminder (something the owner should do at a time; lands in To do until done) or an event
 * (something that happens at a time or over a span; noted in the Inbox). Each occurrence fires
 * through a `schedules` entry of the same kind (src/core/reminders.ts).
 */
export const reminders = sqliteTable(
  'reminders',
  {
    /** 'm-' and eight hex digits. */
    id: text('id').primaryKey(),
    /** reminder or event. */
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    notes: text('notes'),
    /** The first occurrence's start, epoch ms (local midnight in its zone when all day). */
    startAt: integer('start_at'),
    /** An event's end; null for a moment. */
    endAt: integer('end_at'),
    allDay: integer('all_day').notNull().default(0),
    /** YYYY-MM-DD when all day. */
    startDay: text('start_day'),
    endDay: text('end_day'),
    /** How it comes again, JSON (src/shared/repeat.ts Repeat); null once. */
    repeat: text('repeat'),
    /** The IANA zone its wall-clock time is kept in; null: the machine's. */
    tz: text('tz'),
    /** An event's notice ahead of its start (5, 15, 60 minutes or a day); null: at the start. */
    notifyBeforeMs: integer('notify_before_ms'),
    /** Links: a Claude session, a hosted session, a project, a ticket, a To do item, a URL. */
    linkSessionId: text('link_session_id'),
    linkHostedId: text('link_hosted_id'),
    linkProjectId: text('link_project_id'),
    linkTicket: text('link_ticket'),
    linkTodoId: text('link_todo_id'),
    linkUrl: text('link_url'),
    /** owner, session or helper. */
    createdBy: text('created_by').notNull(),
    /** The Claude session that made it, for session. */
    createdByRef: text('created_by_ref'),
    /** page, palette, command, helper, api; later: it brings a To do item back (todo-later.ts). */
    createdVia: text('created_via').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    /** Cancelled: kept, its open occurrences cancelled. */
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    index('reminders_start').on(table.startAt),
    index('reminders_made_by').on(table.createdByRef, table.createdAt),
  ],
);

/**
 * A call of a session that waits for the owner's answer to its question (ask_owner, `vitrine
 * question --wait`): until when. An answer given meanwhile goes back through that call.
 */
export const questionWaits = sqliteTable('question_waits', {
  recordId: text('record_id')
    .primaryKey()
    .references(() => workRecords.id, { onDelete: 'cascade' }),
  until: integer('until').notNull(),
  startedAt: integer('started_at').notNull(),
});

/**
 * A routine (src/core/routines.ts, docs/scheduling.md "Routines"): what Vitrine runs by itself at
 * its times, or on Run now. Each time is a `schedules` entry of kind routine whose action is this
 * row's (start a session with the prompt, or run the command); each run a `routine_runs` row.
 */
export const routines = sqliteTable(
  'routines',
  {
    /** 'r-' and eight hex digits. */
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    /** start (a hosted session started with the prompt) or run (the command, no agent). */
    action: text('action').notNull(),
    prompt: text('prompt'),
    /** For run: one command line, run by /bin/sh in the folder with a clean environment. */
    command: text('command'),
    cwd: text('cwd').notNull(),
    projectId: text('project_id'),
    model: text('model'),
    /** default only until the daemon can start a session in another mode. */
    permissionMode: text('permission_mode').notNull().default('default'),
    /** fresh (a new session each run) or continued (the same hosted session prompted again). */
    sessionMode: text('session_mode').notNull().default('fresh'),
    continueHostedId: text('continue_hosted_id'),
    /** demand (Run now only), once or repeat. */
    ruleKind: text('rule_kind').notNull(),
    /** once: the time; repeat: the first occurrence, whose wall-clock time the repeat keeps. */
    startAt: integer('start_at'),
    /** How it comes again, JSON (src/shared/repeat.ts Repeat). */
    repeat: text('repeat'),
    tz: text('tz'),
    /** late-once, skip or ask: what a time missed while the clock had stopped does. */
    missed: text('missed').notNull(),
    maxWorkMinutes: integer('max_work_minutes'),
    maxSpendUsd: real('max_spend_usd'),
    maxRunsPerDay: integer('max_runs_per_day'),
    /** A run routine's deadline; null: the setting's. */
    timeoutMinutes: integer('timeout_minutes'),
    /** always, news, failure or never: when a run's end is told in the Inbox. */
    notify: text('notify').notNull().default('always'),
    keepRuns: integer('keep_runs').notNull().default(10),
    /** proposed, active, paused, finished, dismissed or deleted. */
    state: text('state').notNull(),
    /** Failed or limited runs in a row; three pause it. */
    failures: integer('failures').notNull().default(0),
    /** owner, session or helper. */
    createdBy: text('created_by').notNull(),
    createdByRef: text('created_by_ref'),
    /** page, command, helper or api. */
    createdVia: text('created_via').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    /** When the owner accepted a proposal. */
    acceptedAt: integer('accepted_at'),
    pausedAt: integer('paused_at'),
    /** owner; failures or blocked: it paused itself. */
    pausedWhy: text('paused_why'),
    deletedAt: integer('deleted_at'),
    /**
     * What its runs start with beyond permissions and model, and what tidying its old runs
     * remembers, JSON { effort?, check?, until?, maxRuns?, runsFrom?, finished?, conditions?,
     * worktree?, tidied? } (src/core/routine-options.ts); null when it has none. Keys a build
     * does not know are kept.
     */
    options: text('options'),
  },
  (table) => [index('routines_made_by').on(table.createdByRef, table.createdAt)],
);

/** Each run of a routine: when, how it went, its session or its command's exit and output's end. */
export const routineRuns = sqliteTable(
  'routine_runs',
  {
    id: text('id').primaryKey(),
    routineId: text('routine_id')
      .notNull()
      .references(() => routines.id, { onDelete: 'cascade' }),
    /** The entry it came from. */
    scheduleId: text('schedule_id'),
    /** schedule, now (the owner's Run now) or retry. */
    trigger: text('trigger').notNull(),
    dueAt: integer('due_at').notNull(),
    startedAt: integer('started_at'),
    endedAt: integer('ended_at'),
    /** running, waiting, done, failed, limit, skipped, refused, missed or nothing. */
    outcome: text('outcome').notNull(),
    why: text('why'),
    attempt: integer('attempt').notNull().default(1),
    late: integer('late').notNull().default(0),
    hostedId: text('hosted_id'),
    sessionId: text('session_id'),
    exitCode: integer('exit_code'),
    /** The output's last lines, clipped and redacted. */
    output: text('output'),
    /** The session's spend at list price when the run started and ended. */
    spendBase: real('spend_base'),
    spendEnd: real('spend_end'),
    /** When the session was last seen working since the run (or its limit) began. */
    busyAt: integer('busy_at'),
    /** Time worked, not counting time waiting on the owner. */
    workMs: integer('work_ms').notNull().default(0),
    countedAt: integer('counted_at'),
    waitingSince: integer('waiting_since'),
    waitingNotedAt: integer('waiting_noted_at'),
    /** When its time or spend limit was reached and it was told to stop. */
    limitedAt: integer('limited_at'),
    /** What its check did, what its session said of it, how it failed: JSON (RunData, routines.ts). */
    data: text('data'),
  },
  (table) => [
    index('routine_runs_routine').on(table.routineId, table.dueAt),
    index('routine_runs_hosted').on(table.hostedId),
    index('routine_runs_started').on(table.startedAt),
  ],
);

/**
 * A suggested improvement: what a session (or Vitrine itself) thinks future sessions should be
 * told, the target it would change, the evidence and its state (src/core/suggestions.ts).
 */
export const suggestions = sqliteTable(
  'suggestions',
  {
    /** 'sg-' and eight hex digits. */
    id: text('id').primaryKey(),
    /** Who filed it: session, owner or vitrine. */
    source: text('source').notNull().default('session'),
    /** The Claude session that filed it; null for the owner and Vitrine. */
    sessionId: text('session_id'),
    /** The hosted session it ran in, when Vitrine started it. */
    hostedId: text('hosted_id'),
    /** Recorded without asking: the project, folder, branch and model at the time. */
    projectId: text('project_id'),
    cwd: text('cwd'),
    branch: text('branch'),
    model: text('model'),
    /** global, project, rules, skill, section, setting, hook, permission, memory or vitrine. */
    target: text('target').notNull(),
    /** The target's scope: the glob for rules, the skill's name, the section's title, the key. */
    scope: text('scope'),
    /** The change, as it should read in the target. */
    text: text('text').notNull(),
    /** What went wrong, one line. */
    what: text('what').notNull(),
    /** Why another session on other work would hit it too. */
    why: text('why'),
    /** Where it came from, a JSON list: owner, failure, denial, repeat, cost. */
    origins: text('origins'),
    /** The failing command. */
    cmd: text('cmd'),
    /** The existing rule it changes, quoted exactly. */
    replaces: text('replaces'),
    /** The transcript position: the last owner-typed prompt's uuid, the last failed result's. */
    promptUuid: text('prompt_uuid'),
    failureUuid: text('failure_uuid'),
    /** Why its text looks suspicious, comma-separated (url, shell pipe, ...); null when clean. */
    suspicious: text('suspicious'),
    /** The earlier open suggestion with the same target and text, from another session. */
    duplicateOf: text('duplicate_of'),
    /** new, in review, proposed, approved, applied, rejected, parked, expired, merged, withdrawn. */
    state: text('state').notNull().default('new'),
    stateAt: integer('state_at'),
    /** Who moved it last: session, owner, reviewer or vitrine. */
    stateBy: text('state_by'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    /** The reviewer's verdict: accept, merge, rewrite, park or reject (suggestion-review.ts). */
    verdict: text('verdict'),
    /** Its reason, at most 140 characters, in words the session would understand. */
    verdictReason: text('verdict_reason'),
    /** The rejection rule it broke, R1 to R8; null for any other verdict. */
    verdictRule: text('verdict_rule'),
    /** The topic key it was judged under (kebab-case, stable across runs): a parked one waits under it. */
    topic: text('topic'),
    /** The drafted change, JSON (SuggestionDraft): on the suggestion that carries a group's change. */
    draft: text('draft'),
    /** The reviewer run that took it in its batch (improve_runs.id). */
    batchId: text('batch_id'),
    /** The suggestion whose change it was merged into, in the same verdict. */
    mergedInto: text('merged_into'),
    /** When the owner approved or rejected the proposed change, and who (owner); null after an undo. */
    decidedAt: integer('decided_at'),
    decidedBy: text('decided_by'),
    /** Approved: the text that would be applied, word for word (the draft's, or the owner's edit). */
    approvedText: text('approved_text'),
    /** Rejected by the owner: the one-line reason, and the quick choice (duplicate, not-now, ...). */
    rejectedReason: text('rejected_reason'),
    rejectedQuick: text('rejected_quick'),
  },
  (table) => [
    index('suggestions_session').on(table.sessionId, table.createdAt),
    index('suggestions_state').on(table.state, table.createdAt),
    index('suggestions_batch').on(table.batchId),
  ],
);

/**
 * What the master posted on events (src/server/master/events.ts): one row per entry, for folding
 * repeats and the caps; kind `switch` keeps what Master acts was before the stop switch.
 */
export const masterEvents = sqliteTable(
  'master_events',
  {
    id: text('id').primaryKey(),
    hostedId: text('hosted_id').notNull(),
    /** waiting, failed, heavy, cache; or switch. */
    kind: text('kind').notNull(),
    /** What the entry was about: the same signature again folds into it. */
    signature: text('signature').notNull(),
    messageId: text('message_id'),
    at: integer('at').notNull(),
  },
  (table) => [
    index('master_events_at').on(table.at),
    index('master_events_hosted').on(table.hostedId, table.kind, table.at),
  ],
);

/**
 * One run of the improvements' reviewer (src/server/improve/service.ts): when, how many
 * suggestions its batch took and how many verdicts it recorded, the model, what it spent and how
 * it ended (running, done, capped, limited, failed) with why.
 */
export const improveRuns = sqliteTable(
  'improve_runs',
  {
    /** 'ir-' and eight hex digits. */
    id: text('id').primaryKey(),
    /** review (apply comes later). */
    mode: text('mode').notNull().default('review'),
    /** Who started it: owner (by hand) or schedule. */
    trigger: text('trigger').notNull(),
    startedAt: integer('started_at').notNull(),
    endedAt: integer('ended_at'),
    /** Suggestions its batch took. */
    suggestions: integer('suggestions').notNull().default(0),
    /** Verdicts it recorded (one may cover a group). */
    verdicts: integer('verdicts').notNull().default(0),
    model: text('model'),
    /** The Claude session of the run, whose transcript stays in the reviewer's folder. */
    claudeSessionId: text('claude_session_id'),
    turns: integer('turns'),
    toolCalls: integer('tool_calls').notNull().default(0),
    /** List price, as the SDK reports it. */
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    /** running, done, capped (turns, tool calls or dollars), limited (usage limits), failed. */
    outcome: text('outcome').notNull(),
    /** Why it stopped early, or what failed. */
    error: text('error'),
  },
  (table) => [index('improve_runs_started').on(table.startedAt)],
);

/**
 * One approved change applied (src/core/improve-apply.ts): the file or section written, the hashes
 * before and after, the backup's place in the data folder, what was added and what it replaced,
 * and when it was undone.
 */
export const improveApplies = sqliteTable(
  'improve_applies',
  {
    /** 'ia-' and eight hex digits. */
    id: text('id').primaryKey(),
    /** The Apply it was part of ('ab-' and eight hex digits): its backups' folder. */
    batch: text('batch').notNull(),
    suggestionId: text('suggestion_id').notNull(),
    /** The reviewer run whose batch drafted it. */
    runId: text('run_id'),
    /** global, local, skill or section. */
    kind: text('kind').notNull(),
    /** The file or section in words. */
    target: text('target').notNull(),
    /** The real path written; null for a section. */
    path: text('path'),
    projectId: text('project_id'),
    sectionId: text('section_id'),
    /** sha256 of the whole text before and after the write. */
    beforeHash: text('before_hash').notNull(),
    afterHash: text('after_hash').notNull(),
    /** The backup, relative to the data folder; null once pruned. */
    backup: text('backup'),
    /** The text placed, with the line breaks put before it; Undo takes exactly this out. */
    added: text('added').notNull(),
    /** The lines it replaced; null for an addition. */
    removed: text('removed'),
    /** The owner ticked "weakens a rule: I agree". */
    agreed: integer('agreed', { mode: 'boolean' }).notNull().default(false),
    appliedAt: integer('applied_at').notNull(),
    undoneAt: integer('undone_at'),
    /** restored (the backup put back) or removed (the added lines taken out). */
    undoneHow: text('undone_how'),
  },
  (table) => [
    index('improve_applies_suggestion').on(table.suggestionId, table.appliedAt),
    index('improve_applies_batch').on(table.batch),
  ],
);

/** The reviewer's own notes (update_notes): at most 40 short items, read back at every run. */
export const improveNotes = sqliteTable('improve_notes', {
  /** 'in-' and eight hex digits. */
  id: text('id').primaryKey(),
  text: text('text').notNull(),
  /** The run that wrote it. */
  runId: text('run_id'),
  createdAt: integer('created_at').notNull(),
});

/**
 * A call to a model outside any conversation (src/core/model-calls.ts): what it was for, when,
 * the model, what it cost and how it ended.
 */
export const modelCalls = sqliteTable(
  'model_calls',
  {
    id: text('id').primaryKey(),
    /** What the call was for: routine-when (the New routine form's When box). */
    label: text('label').notNull(),
    at: integer('at').notNull(),
    model: text('model'),
    /** List price, as the SDK reports it. */
    costUsd: real('cost_usd'),
    /** understood, not-understood or unavailable. */
    outcome: text('outcome').notNull(),
  },
  (table) => [index('model_calls_label').on(table.label, table.at)],
);

// --------------------------------------------------------------------------------- vault
// The vault's record (src/core/vault/uses.ts): who did what to which entry, never a value. The
// entries live only in the encrypted vault file, never in this store or its backup.
export const vaultUses = sqliteTable(
  'vault_uses',
  {
    id: text('id').primaryKey(),
    at: integer('at').notNull(),
    /** page, session or vitrine. */
    who: text('who').notNull(),
    sessionId: text('session_id'),
    hostedId: text('hosted_id'),
    /** setup, unlock, lock, password, reveal, code, add, change, move, delete, vault-add, ... */
    act: text('act').notNull(),
    /** ok or refused. */
    outcome: text('outcome').notNull().default('ok'),
    vaultId: text('vault_id'),
    entryId: text('entry_id'),
    /** The entry's name when it was used. */
    entryName: text('entry_name'),
    /** A field's name, a lock's cause; never a value. */
    detail: text('detail'),
  },
  (table) => [
    index('vault_uses_at').on(table.at),
    index('vault_uses_entry').on(table.entryId, table.at),
  ],
);

// ------------------------------------------------------------------------------ composio
// Composio's apps (src/core/composio/apps.ts, docs/composio.md "Apps"): one row per account
// Vitrine's Composio user connected, with the scope and mode Vitrine keeps for it. No secret: the
// account's tokens stay at Composio, the project key in connections.json.
export const composioApps = sqliteTable(
  'composio_apps',
  {
    id: text('id').primaryKey(),
    /** The Composio user the account belongs to (vitrine_…), as the login named it then. */
    userId: text('user_id').notNull(),
    /** Composio's toolkit slug: gmail, outlook. */
    toolkit: text('toolkit').notNull(),
    /** The toolkit's name as the catalogue gave it. */
    name: text('name'),
    /** Composio's connected-account id (ca_…); null until the service names one. */
    accountId: text('account_id'),
    alias: text('alias'),
    /** The account as the service named it (an address) when last read. */
    label: text('label'),
    /** pending, active, failed, expired, inactive, gone or removing (types.ts, ComposioAppState). */
    state: text('state').notNull().default('pending'),
    /** What went wrong last, in words. */
    problem: text('problem'),
    /** all or projects. */
    scope: text('scope').notNull().default('all'),
    /** JSON array of project ids, for the `projects` scope. */
    projectIds: text('project_ids').notNull().default('[]'),
    /** read or all. */
    mode: text('mode').notNull().default('read'),
    /** Until when a pending sign-in is waited for. */
    linkExpiresAt: integer('link_expires_at'),
    connectedAt: integer('connected_at'),
    /** Revoked at the app's provider by a removal that has not finished deleting. */
    revokedAt: integer('revoked_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('composio_apps_user').on(table.userId, table.createdAt),
    index('composio_apps_account').on(table.accountId),
  ],
);

// --------------------------------------------------------------------------------- devices
// Paired devices (src/core/devices.ts): the gate's check 7 finds a remote request's device by the
// hash of its cookie's token; the token is never stored. Nothing pairs one yet.
export const devices = sqliteTable(
  'devices',
  {
    id: text('id').primaryKey(),
    /** What the owner called it when pairing. */
    name: text('name').notNull(),
    /** The Tailscale login it was paired under; a request under another login is refused. */
    login: text('login').notNull(),
    /** SHA-256 of the cookie's token, hex. */
    tokenHash: text('token_hash').notNull(),
    pairedAt: integer('paired_at').notNull(),
    lastSeenAt: integer('last_seen_at'),
    revokedAt: integer('revoked_at'),
  },
  (table) => [uniqueIndex('devices_token').on(table.tokenHash)],
);

// Each write a paired device made through the gate (src/server/serve.ts): when, which device,
// what and on which session, and the status it was answered with.
export const deviceActions = sqliteTable(
  'device_actions',
  {
    id: text('id').primaryKey(),
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id),
    at: integer('at').notNull(),
    method: text('method').notNull(),
    /** The path without its query. */
    path: text('path').notNull(),
    sessionId: text('session_id'),
    status: integer('status'),
  },
  (table) => [index('device_actions_device').on(table.deviceId, table.at)],
);

// Composio's relay (src/core/composio/scopes.ts, docs/composio.md "The relay"): one Composio
// session per scope that has apps, made with only that scope's apps, accounts and (read-only apps)
// reading tools; made when first needed, changed when its apps change, dropped with its last app.
export const composioSessions = sqliteTable(
  'composio_sessions',
  {
    id: text('id').primaryKey(),
    /** The Composio user (vitrine_…) the session acts as. */
    userId: text('user_id').notNull(),
    /** `global` (the apps for all projects) or a project id (global's apps and its own). */
    scope: text('scope').notNull(),
    /** Composio's session id (trs_…). */
    sessionId: text('session_id').notNull(),
    /** The path of the session's MCP endpoint on the region's host; the key goes nowhere else. */
    mcpPath: text('mcp_path').notNull(),
    /** A hash of the configuration it was made or last changed with. */
    configHash: text('config_hash').notNull(),
    /** Composio's configuration version, for a change (not confirmed). */
    configVersion: text('config_version'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [uniqueIndex('composio_sessions_scope').on(table.userId, table.scope)],
);

// Every tool call a session made through Vitrine's relay (src/core/composio/relay.ts), refused or
// sent: never its arguments or its result, only their sizes.
export const composioCalls = sqliteTable(
  'composio_calls',
  {
    id: text('id').primaryKey(),
    at: integer('at').notNull(),
    /** The Claude Code session that called, as the relay found it. */
    sessionId: text('session_id'),
    hostedId: text('hosted_id'),
    projectId: text('project_id'),
    /** The scope whose session it went through: `global` or a project id. */
    scope: text('scope'),
    toolkit: text('toolkit'),
    /** The tool as the session named it. */
    tool: text('tool').notNull(),
    /** ok, tool-error, refused-<why>, capped, down, limited, key or failed (relay.ts, OUTCOMES). */
    outcome: text('outcome').notNull(),
    ms: integer('ms'),
    argsBytes: integer('args_bytes'),
    resultBytes: integer('result_bytes'),
  },
  (table) => [
    index('composio_calls_at').on(table.at),
    index('composio_calls_hosted').on(table.hostedId, table.at),
  ],
);

// --------------------------------------------------------------------- removed for good
// What was removed for good (src/core/removal.ts) and must not come back by itself: a session's
// id and when, and where its kept usage counts (the next sync would read it back from its
// transcript, which stays on disk), and a work item by its identity at its source (a mention
// would make it again).

export const removedSessions = sqliteTable('removed_sessions', {
  /** The Claude session's id. */
  id: text('id').primaryKey(),
  removedAt: integer('removed_at').notNull(),
  /**
   * Where its kept usage counts on the Usage page (step 47): its project, and its main work item
   * with that item's key (the item may go with it), and when it started (what is usual for its
   * project counts it). Null: none, or removed before step 47.
   */
  projectId: text('project_id'),
  workItemId: text('work_item_id'),
  workItemKey: text('work_item_key'),
  startedAt: integer('started_at'),
});

export const removedWorkItems = sqliteTable('removed_work_items', {
  /** The work item's identity (work_items.ref): the key, or host/owner/repo#123 for a forge issue. */
  ref: text('ref').primaryKey(),
  key: text('key').notNull(),
  tracker: text('tracker').notNull(),
  host: text('host'),
  removedAt: integer('removed_at').notNull(),
});

// Saved prompts (src/core/saved-prompts.ts; docs/chat.md, "Prepared and saved prompts"): the
// owner's own prompts, put into any session's chat box at the caret, never sent by themselves.
export const savedPrompts = sqliteTable(
  'saved_prompts',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull().default(''),
    /** At most 20,000 characters; no attachments. */
    text: text('text').notNull().default(''),
    /** `global` (Everywhere) or a project's id (projects.id; not a foreign key: kept if it goes). */
    scope: text('scope').notNull().default('global'),
    createdAt: integer('created_at').notNull().default(0),
    updatedAt: integer('updated_at').notNull().default(0),
    /** How many times it was put into a box. */
    uses: integer('uses').notNull().default(0),
    usedAt: integer('used_at'),
  },
  (table) => [index('saved_prompts_scope').on(table.scope)],
);

// Threads (src/core/session-links.ts; docs/sessions.md, "Threads"): a session made by copying
// another's conversation (a branch, a fork in Claude Code's words) and what it was copied from.
export const sessionLinks = sqliteTable(
  'session_links',
  {
    /** The branch: a Claude session's id (sessions.id; not a foreign key, it may not be known yet). */
    sessionId: text('session_id').primaryKey(),
    /** The Claude session it was copied from; kept when Vitrine does not have that session. */
    parentId: text('parent_id').notNull(),
    /** The thread's first session: the parent's root, or the parent. Rewritten as links arrive. */
    rootId: text('root_id').notNull(),
    /** The last message copied; null when not known. */
    atUuid: text('at_uuid'),
    /** LinkKind (src/core/session-links.ts). */
    kind: text('kind').notNull().default('branch'),
    /** LinkSource: how it was learned. */
    learned: text('learned').notNull().default('transcript'),
    /** Who made it (owner, routine, wake, session); null when it was not made by Vitrine. */
    madeBy: text('made_by'),
    /** The routine or the schedule entry that made it. */
    madeByRef: text('made_by_ref'),
    /** When it was branched, as near as is known. */
    createdAt: integer('created_at').notNull().default(0),
  },
  (table) => [
    index('session_links_parent').on(table.parentId),
    index('session_links_root').on(table.rootId),
  ],
);

/** The sessions whose transcript's head was read for a link to its end (src/core/lineage.ts). */
export const lineageReads = sqliteTable('lineage_reads', {
  sessionId: text('session_id').primaryKey(),
  readAt: integer('read_at').notNull().default(0),
});

// What was sent to a hosted session by command, and who sent it (src/core/session-sends.ts;
// docs/sessions.md, "Sent by command"). Neither the prompt nor a typed character is kept.
export const sessionSends = sqliteTable(
  'session_sends',
  {
    id: text('id').primaryKey(),
    /** The session it was sent to: its hosted record, and its Claude session then. */
    hostedId: text('hosted_id').notNull().default(''),
    sessionId: text('session_id'),
    /**
     * The command: prompt, keys, new (a session's first prompt), start (none), answer, stop,
     * archive, rename, wake, unarchive; of the owner also typed (Enter in a terminal; without a
     * hash until the prompt hook hears which words) and elsewhere (to no session).
     */
    via: text('via').notNull().default('prompt'),
    /** owner (a shell outside any session), self (the session itself), session (another one). */
    sender: text('sender').notNull().default('session'),
    fromSessionId: text('from_session_id'),
    fromHostedId: text('from_hosted_id'),
    /** The sender's title then, for when its session is gone. */
    fromTitle: text('from_title'),
    /** A prompt's hash; null for keys. */
    textHash: text('text_hash'),
    /** A JSON array of key names, an empty one for each typed character; null for a prompt. */
    keys: text('keys'),
    /** The transcript's item (ChatPromptItem.id) the prompt was found as. */
    itemId: text('item_id'),
    createdAt: integer('created_at').notNull().default(0),
    /** Where the owner wrote it from (SentFrom as JSON; src/core/sent-from.ts); null otherwise. */
    sentFrom: text('sent_from'),
  },
  (table) => [
    index('session_sends_hosted').on(table.hostedId, table.createdAt),
    index('session_sends_session').on(table.sessionId, table.createdAt),
  ],
);

// Ask (src/core/asks.ts; docs/sessions.md, "Ask"): the questions put to a session without waking
// it, answered by a copy of it that is never saved. The newest 20 of each session and all of today's are kept.
export const sessionAsks = sqliteTable(
  'session_asks',
  {
    /** The copy's own session id too, so that its process is never taken for a session. */
    id: text('id').primaryKey(),
    /** The Claude session asked. */
    sessionId: text('session_id').notNull().default(''),
    question: text('question').notNull().default(''),
    /** SessionAskState: running, answered, stopped, timeout, failed. */
    state: text('state').notNull().default('running'),
    answer: text('answer'),
    /** Why there is no answer, in words. */
    error: text('error'),
    model: text('model'),
    /** At list price (src/core/prices.ts). */
    costUsd: real('cost_usd'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    cacheReadTokens: integer('cache_read_tokens'),
    cacheWriteTokens: integer('cache_write_tokens'),
    /** 1: the conversation came from the prompt cache; 0: it was read again. */
    cacheRead: integer('cache_read'),
    /** The Vitrine process that runs it; null once it is over. */
    runnerPid: integer('runner_pid'),
    createdAt: integer('created_at').notNull().default(0),
    endedAt: integer('ended_at'),
  },
  (table) => [
    index('session_asks_session').on(table.sessionId, table.createdAt),
    index('session_asks_state').on(table.state),
  ],
);

// What follows the owner from one device to the next (docs/remote.md, "What follows you").

/** When the owner last looked at each hosted session, on any device (src/core/read-marks.ts). */
export const readMarks = sqliteTable('read_marks', {
  hostedId: text('hosted_id').primaryKey(),
  /** Seen up to this moment (ms). */
  seenAt: integer('seen_at').notNull().default(0),
});

/**
 * The owner's own moments: `home`, when the home pane was last left or marked seen; `since`, when
 * the marks began (nothing older is news).
 */
export const ownerMarks = sqliteTable('owner_marks', {
  name: text('name').primaryKey(),
  at: integer('at').notNull().default(0),
});

/**
 * What is written in a hosted session's chat and not sent (src/core/kept-drafts.ts), the Master
 * page's too under the key `master`: the owner's alone. `vitrine sql` refuses a statement that names this table (src/core/data.ts).
 */
export const chatDrafts = sqliteTable('chat_drafts', {
  hostedId: text('hosted_id').primaryKey(),
  text: text('text').notNull().default(''),
  caret: integer('caret').notNull().default(0),
  /** A JSON array of the attached files the server keeps: name, original, bytes. */
  files: text('files').notNull().default('[]'),
  /** A JSON array of the prepared prompts: id, text, files, at. */
  prepared: text('prepared').notNull().default('[]'),
  /** The page that last changed the text or its files (KeptDraftInput.page). */
  page: text('page').notNull().default(''),
  /** When the text, its files or its picks last changed (ms): the version a page is level with. */
  textAt: integer('text_at').notNull().default(0),
  updatedAt: integer('updated_at').notNull().default(0),
  /** A JSON array of the sessions picked with @ on the Master page. */
  picks: text('picks').notNull().default('[]'),
});

// ------------------------------------------------------------------------------- linked computers
// The computers this one was linked with (src/core/computers.ts; docs/computers.md): the gate finds
// a computer's request by its id and the hash of its key; the key itself is never stored.
export const computers = sqliteTable('computers', {
  /** The other computer's own id (Computer.id). */
  id: text('id').primaryKey(),
  /** This computer's id when they were linked: under another one the link counts as revoked. */
  selfId: text('self_id').notNull().default(''),
  name: text('name').notNull().default(''),
  /** `own` or `server` (MachineKind). */
  kind: text('kind').notNull().default('own'),
  /** Where this computer reaches it; null when it cannot. */
  url: text('url'),
  /** SHA-256 of the key it calls this computer with, hex; null when it may not call. */
  keyHash: text('key_hash'),
  /** What it may do here (ComputerLevel). */
  level: text('level').notNull().default('look'),
  pairedAt: integer('paired_at').notNull().default(0),
  /** When it last called this computer, written at most once a minute. */
  lastSeenAt: integer('last_seen_at'),
  revokedAt: integer('revoked_at'),
});

// A linked computer's keys beside the one in use (src/core/computer-keys.ts), changed each week.
export const computerKeys = sqliteTable(
  'computer_keys',
  {
    /** SHA-256 of the key, hex. */
    hash: text('hash').primaryKey(),
    computerId: text('computer_id')
      .notNull()
      .references(() => computers.id),
    /** When another key took its place; null: given, and not used yet. */
    replacedAt: integer('replaced_at'),
  },
  (table) => [index('computer_keys_computer').on(table.computerId)],
);

// A session's move to a linked computer or from one (src/core/moves.ts): one row on each of the two,
// kept for good. `state`, `step`, `there` and `count` are MoveRecord's (src/core/move/plan.ts).
export const moves = sqliteTable(
  'moves',
  {
    /** Made by the computer the session leaves; the same on both. */
    id: text('id').primaryKey(),
    sessionId: text('session_id').notNull(),
    /** The other computer, and its name when the move began. */
    computerId: text('computer_id').notNull(),
    computerName: text('computer_name').notNull().default(''),
    /** `out`: it leaves this computer; `in`: it comes here. */
    direction: text('direction').notNull().default('out'),
    count: integer('count').notNull().default(1),
    state: text('state').notNull().default('going'),
    step: integer('step').notNull().default(1),
    there: text('there'),
    why: text('why'),
    startedAt: integer('started_at').notNull().default(0),
    /** When the state or the step last changed. */
    at: integer('at').notNull().default(0),
    /** What was asked for, JSON (MoveAsked). */
    asked: text('asked').notNull().default('{}'),
    /** The pack's list, JSON (SessionPack): as far as it is packed. */
    pack: text('pack'),
    /** Where each part goes, JSON (SessionArrival); on the computer it comes to. */
    arrival: text('arrival'),
    sentBytes: integer('sent_bytes').notNull().default(0),
    allBytes: integer('all_bytes').notNull().default(0),
    /** The way to the session once it has left, JSON (Signpost). */
    post: text('post'),
    /** Files an undo did not delete, JSON (paths). */
    kept: text('kept'),
    /** 1: the other computer still has to be told that it is not to go on. */
    owed: integer('owed').notNull().default(0),
  },
  (table) => [index('moves_session').on(table.sessionId)],
);

// What crossed the link with a computer: `in`, it asked this one; `out`, this one asked it.
export const computerActions = sqliteTable(
  'computer_actions',
  {
    id: text('id').primaryKey(),
    computerId: text('computer_id')
      .notNull()
      .references(() => computers.id),
    at: integer('at').notNull().default(0),
    direction: text('direction').notNull().default('in'),
    method: text('method').notNull().default(''),
    /** The path without its query. */
    path: text('path').notNull().default(''),
    /** The session it was about, on the computer that was asked. */
    sessionId: text('session_id'),
    status: integer('status'),
  },
  (table) => [index('computer_actions_computer').on(table.computerId, table.at)],
);

// The person's arrangements, the same on every linked computer (src/core/shared-rows.ts): the
// settings that are the person's, saved prompts, the Sessions list's groups, when home was read.
export const sharedRows = sqliteTable(
  'shared_rows',
  {
    /** `setting`, `prompt`, `group` or `mark`. */
    kind: text('kind').notNull(),
    key: text('key').notNull(),
    /** JSON, with a project as its repository's address; null once it is gone. */
    value: text('value'),
    gone: integer('gone').notNull().default(0),
    /** 1: it names a project this computer does not have, and is written when it does. */
    waits: integer('waits').notNull().default(0),
    /** The clock of its last write: the time, a counter, the computer that wrote it. */
    at: integer('at').notNull().default(0),
    n: integer('n').notNull().default(0),
    by: text('by').notNull().default(''),
    /** Its place in this store; only ever grows. */
    seq: integer('seq').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.kind, table.key] }),
    index('shared_rows_seq').on(table.seq),
  ],
);

// How far a linked computer and this one have each other's shared rows.
export const sharedSeen = sqliteTable('shared_seen', {
  computerId: text('computer_id')
    .primaryKey()
    .references(() => computers.id),
  /** Its rows taken here, up to this place in its store. */
  got: integer('got').notNull().default(0),
  /** This computer's rows it said it has, up to this place here. */
  sent: integer('sent').notNull().default(0),
  /** What it might do here when its rows were last taken (ComputerLevel). */
  level: text('level').notNull().default('look'),
});

// What sessions ask the desktop app to do on this computer (src/core/system-requests.ts).

/**
 * Where a session started, written once as the server first knew it (src/core/session-starts.ts):
 * what a rule of the allow list hangs on, since the row in `sessions` follows the session's word.
 */
export const sessionStarts = sqliteTable('session_starts', {
  sessionId: text('session_id').primaryKey(),
  folder: text('folder').notNull().default(''),
  /** The main checkout around the folder, or the folder itself. */
  root: text('root').notNull().default(''),
});

/** Every request a session made, those refused and those a rule let through included. */
export const systemRequests = sqliteTable(
  'system_requests',
  {
    id: text('id').primaryKey(),
    /** The Claude session that asked, as the server traced it. */
    sessionId: text('session_id').notNull().default(''),
    /** The project it started in, and that project's checkout (src/core/session-starts.ts). */
    projectId: text('project_id'),
    root: text('root').notNull().default(''),
    /** One of the named actions (SystemAction in src/shared/types.ts). */
    action: text('action').notNull().default(''),
    /** Where a folder or a file opens: editor, terminal or files; null for the others. */
    place: text('place'),
    /**
     * The whole address, or the file's path from the session's folder; '' for the folder itself; a
     * saved action's name and values as JSON.
     */
    target: text('target').notNull().default(''),
    /** The session's folder as it asked; '' for an address. */
    folder: text('folder').notNull().default(''),
    /** What a rule for it fixes: an address's host and port, a saved action's id and hash, else the place and the folder. */
    fixed: text('fixed').notNull().default(''),
    why: text('why').notNull().default(''),
    /** waiting, allowed, denied, lapsed, refused or cancelled. */
    state: text('state').notNull().default('waiting'),
    /** 1: a rule covers it, and it waits only because the session had something opened just now. */
    ready: integer('ready').notNull().default(0),
    /** owner, rule or vitrine; null while it waits. */
    decidedBy: text('decided_by'),
    /** once, session or project: how far the owner's word reached, or the rule's reach. */
    reach: text('reach'),
    ruleId: text('rule_id'),
    /** done, failed or not-here; null until the app said. */
    outcome: text('outcome'),
    /** Why it was refused or failed, in words. */
    say: text('say'),
    createdAt: integer('created_at').notNull().default(0),
    decidedAt: integer('decided_at'),
    /** When the app took it to do, which happens once. */
    claimedAt: integer('claimed_at'),
    endedAt: integer('ended_at'),
  },
  (table) => [
    index('system_requests_state').on(table.state),
    index('system_requests_session').on(table.sessionId, table.createdAt),
  ],
);

/** The allow list: what sessions may have done here without being asked about it again. */
export const systemRules = sqliteTable('system_rules', {
  id: text('id').primaryKey(),
  action: text('action').notNull().default(''),
  /** The whole value a request has to have (`fixed` in system_requests). */
  fixed: text('fixed').notNull().default(''),
  /** For this session alone; null for a project's. */
  sessionId: text('session_id'),
  /** For every session that started in this project; null for one session's. */
  projectId: text('project_id'),
  /** The checkout they started in: a rule holds for no other folder, of the same project either. */
  root: text('root').notNull().default(''),
  uses: integer('uses').notNull().default(0),
  createdAt: integer('created_at').notNull().default(0),
  usedAt: integer('used_at'),
});

/**
 * The owner's saved actions (src/core/saved-actions.ts). `text` is theirs: no route tells a session
 * one, the download of the backup included, and `vitrine sql` there refuses this table
 * (src/core/data.ts). The store's file holds it, as it holds all of the store.
 */
export const systemActions = sqliteTable('system_actions', {
  id: text('id').primaryKey(),
  name: text('name').notNull().default(''),
  /** applescript, jxa, shortcut, dbus or command (SavedKind in src/shared/types.ts). */
  kind: text('kind').notNull().default('command'),
  about: text('about').notNull().default(''),
  text: text('text').notNull().default(''),
  /** JSON: SavedArg[]. */
  args: text('args').notNull().default('[]'),
  /** 1: sessions may ask for it by its name. */
  sessions: integer('sessions').notNull().default(0),
  /** 1: what a rule lets through runs while the owner is away too. */
  whileAway: integer('while_away').notNull().default(0),
  createdAt: integer('created_at').notNull().default(0),
  updatedAt: integer('updated_at').notNull().default(0),
  /** The last run; null before the first. */
  ranAt: integer('ran_at'),
  outcome: text('outcome'),
  say: text('say'),
});

// Long-living sessions (src/core/long/; docs/long-living.md). The children hang on the memory's own
// id: only `long_memories` names a session.

/** A session's lasting memory: one row for a session that is or was long-living. */
export const longMemories = sqliteTable(
  'long_memories',
  {
    id: text('id').primaryKey(),
    /** The Claude session whose memory it is now; null until a new one has started. */
    sessionId: text('session_id'),
    /** The hosted record it runs in; null for one Vitrine does not run. */
    hostedId: text('hosted_id'),
    /** Whose runs share it, in place of a session; its `mode` then stays normal (src/core/long/memory.ts). */
    routineId: text('routine_id'),
    /** long or normal (LongMode in src/shared/types.ts); normal keeps everything. */
    mode: text('mode').notNull().default('long'),
    modeAt: integer('mode_at').notNull().default(0),
    /**
     * How it goes on by itself (LongWord in src/shared/types.ts), why it waits or stopped, and since
     * when; null before the server's clock first looked at it.
     */
    state: text('state'),
    stoppedWhy: text('stopped_why'),
    stoppedAt: integer('stopped_at'),
    /** JSON: what the owner set for this session alone (LongOptions in src/core/long/keep-store.ts). */
    options: text('options').notNull().default('{}'),
    lookedAt: integer('looked_at'),
    createdAt: integer('created_at').notNull().default(0),
    updatedAt: integer('updated_at').notNull().default(0),
  },
  (table) => [
    index('long_memories_session').on(table.sessionId),
    index('long_memories_hosted').on(table.hostedId),
  ],
);

/** The charter's texts and the session's handoffs, each change a version of its own. */
export const longTexts = sqliteTable(
  'long_texts',
  {
    id: text('id').primaryKey(),
    memoryId: text('memory_id').notNull(),
    /** purpose, words, bounds, idle (LongCharterPart) or state (a handoff). */
    part: text('part').notNull().default('purpose'),
    /** Its number in its part: a version, and for `words` which of the owner's sentences. */
    n: integer('n').notNull().default(1),
    text: text('text').notNull().default(''),
    /** owner or session: who wrote it. A session's stands as `proposed` until the owner keeps it. */
    by: text('by').notNull().default('owner'),
    /** kept, proposed, dropped or replaced. */
    state: text('state').notNull().default('kept'),
    /** The prompt a quote stands in (its item in the transcript), or the handoff's file. */
    source: text('source'),
    /** When the owner said it, for a quote. */
    saidAt: integer('said_at'),
    at: integer('at').notNull().default(0),
    decidedAt: integer('decided_at'),
  },
  (table) => [index('long_texts_memory').on(table.memoryId, table.part, table.n)],
);

/** The playbook: what the session learned about its own work, one row a lesson. */
export const longLessons = sqliteTable(
  'long_lessons',
  {
    id: text('id').primaryKey(),
    memoryId: text('memory_id').notNull(),
    /** Its number in this memory: l4. */
    n: integer('n').notNull().default(1),
    /** session, proposed or project: who gets it, or may once the owner says so (src/core/long/share.ts). */
    scope: text('scope').notNull().default('session'),
    projectId: text('project_id'),
    /** kept, candidate (waits for the owner), dropped or merged. */
    state: text('state').notNull().default('kept'),
    rule: text('rule').notNull().default(''),
    happened: text('happened').notNull().default(''),
    /** When it applies (lessonMoment in src/shared/long.ts); null: always. */
    moment: text('moment'),
    /** JSON: string[], each a record, a commit or a pull request Vitrine found. */
    proof: text('proof').notNull().default('[]'),
    /** How often what it is about was seen. */
    count: integer('count').notNull().default(1),
    pinned: integer('pinned').notNull().default(0),
    by: text('by').notNull().default('session'),
    /** Why it was dropped. */
    why: text('why'),
    mergedInto: text('merged_into'),
    /** How often its moment came since it was last seen, and when last; nothing counts them yet. */
    came: integer('came').notNull().default(0),
    cameAt: integer('came_at'),
    seenAt: integer('seen_at'),
    createdAt: integer('created_at').notNull().default(0),
    updatedAt: integer('updated_at').notNull().default(0),
  },
  (table) => [index('long_lessons_memory').on(table.memoryId, table.n)],
);

/** Every change of a lesson, with who made it. */
export const longLessonVersions = sqliteTable(
  'long_lesson_versions',
  {
    id: text('id').primaryKey(),
    lessonId: text('lesson_id').notNull(),
    n: integer('n').notNull().default(1),
    /** added, edited, again, pinned, unpinned, dropped, kept or merged. */
    change: text('change').notNull().default('added'),
    rule: text('rule').notNull().default(''),
    happened: text('happened').notNull().default(''),
    moment: text('moment'),
    count: integer('count').notNull().default(1),
    by: text('by').notNull().default('session'),
    why: text('why'),
    at: integer('at').notNull().default(0),
  },
  (table) => [index('long_lesson_versions_lesson').on(table.lessonId, table.n)],
);

/** What a long-living session has left to do, in its order (src/core/long/queue.ts). */
export const longQueue = sqliteTable(
  'long_queue',
  {
    id: text('id').primaryKey(),
    memoryId: text('memory_id').notNull(),
    /** Its number in this memory: n4. */
    n: integer('n').notNull().default(1),
    /** Its place among the open ones; ties by number. */
    place: integer('place').notNull().default(0),
    text: text('text').notNull().default(''),
    /** open, doing, done or dropped (LongItemState in src/shared/types.ts). */
    state: text('state').notNull().default('open'),
    by: text('by').notNull().default('session'),
    /** The question or action item of the session it waits for: q3, a2. */
    waits: text('waits'),
    /** Not before this time. */
    untilAt: integer('until_at'),
    /** What shows that it is done: a record, a commit or a pull request. */
    proof: text('proof'),
    /** Why it was dropped. */
    why: text('why'),
    createdAt: integer('created_at').notNull().default(0),
    updatedAt: integer('updated_at').notNull().default(0),
    startedAt: integer('started_at'),
    closedAt: integer('closed_at'),
  },
  (table) => [index('long_queue_memory').on(table.memoryId, table.state, table.place)],
);

/** What happened to a long-living session, in Vitrine's own words for it (src/core/long/keep-store.ts). */
export const longEvents = sqliteTable(
  'long_events',
  {
    id: text('id').primaryKey(),
    memoryId: text('memory_id').notNull(),
    /** EventKind in src/core/long/keep-store.ts: turn-end, nudge, correction, look-back; an open set. */
    kind: text('kind').notNull().default(''),
    at: integer('at').notNull().default(0),
    /** The queue's item it is about: n4. */
    item: text('item'),
    why: text('why'),
    data: text('data').notNull().default('{}'),
    /** Its short name for the session, e5, when it is one a look back shows (facts.ts). */
    n: integer('n'),
  },
  (table) => [index('long_events_memory').on(table.memoryId, table.kind, table.at)],
);

/**
 * What one finished day of a long-living session counted (src/core/long/score.ts). Kept for good: the
 * transcripts and rows it was counted from are not.
 */
export const longDays = sqliteTable(
  'long_days',
  {
    memoryId: text('memory_id').notNull(),
    /** The local day: 2026-12-29. */
    day: text('day').notNull(),
    workMs: integer('work_ms').notNull().default(0),
    /** At list price. */
    usd: real('usd').notNull().default(0),
    corrections: integer('corrections').notNull().default(0),
    /** Checks and criteria that had passed and turned out wrong. */
    passedWrong: integer('passed_wrong').notNull().default(0),
    /** Idle though a step was left and nothing held it back. */
    idleMs: integer('idle_ms').notNull().default(0),
    /** Lessons seen again, and commands that failed three times. */
    again: integer('again').notNull().default(0),
    /** Its pull requests, on the day they were first seen merged; steps closed with a proof. */
    merged: integer('merged').notNull().default(0),
    steps: integer('steps').notNull().default(0),
    /** Its own calls that were read, and of those the ones that failed or were refused. */
    calls: integer('calls').notNull().default(0),
    wasted: integer('wasted').notNull().default(0),
    helpers: integer('helpers').notNull().default(0),
    helpersLost: integer('helpers_lost').notNull().default(0),
    /** Questions Vitrine had the answer to, and those it took back. */
    questions: integer('questions').notNull().default(0),
    checks: integer('checks').notNull().default(0),
    nudges: integer('nudges').notNull().default(0),
    wakes: integer('wakes').notNull().default(0),
    compactions: integer('compactions').notNull().default(0),
    at: integer('at').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.memoryId, table.day] })],
);

/**
 * A team (src/core/teams.ts; docs/teams.md): hosted sessions that work on one goal, with one lead at
 * most. Dissolved it stays, with who was in it. The limits and the pause are there for later.
 */
export const teams = sqliteTable('teams', {
  id: text('id').primaryKey(),
  name: text('name').notNull().default(''),
  goal: text('goal'),
  /** JSON IconChoice (src/core/icon-store.ts); null: the default mark. */
  icon: text('icon'),
  /** owner, master or session. */
  madeBy: text('made_by').notNull().default('owner'),
  /** The hosted record of the session that made it. */
  madeByHostedId: text('made_by_hosted_id'),
  maxRunning: integer('max_running'),
  budgetUsd: real('budget_usd'),
  pausedAt: integer('paused_at'),
  pausedBy: text('paused_by'),
  pausedWhy: text('paused_why'),
  dissolvedAt: integer('dissolved_at'),
  /** owner or session. */
  dissolvedBy: text('dissolved_by'),
  position: integer('position').notNull().default(0),
  createdAt: integer('created_at').notNull().default(0),
  updatedAt: integer('updated_at').notNull().default(0),
});

/**
 * Who is in a team (`leftAt` null), and who was. A session is in one at a time, and a team has one
 * lead: two unique indexes hold both. No reference to hosted_sessions, which the daemon reads.
 */
export const teamMembers = sqliteTable(
  'team_members',
  {
    id: text('id').primaryKey(),
    teamId: text('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    hostedId: text('hosted_id').notNull(),
    /** lead or member. */
    role: text('role').notNull().default('member'),
    /** owner, master, session, or start: it was started by a session of the team. */
    addedBy: text('added_by').notNull().default('owner'),
    task: text('task'),
    taskAt: integer('task_at'),
    /** Its own word on its work: on, blocked or done; null when it said none. */
    word: text('word'),
    wordText: text('word_text'),
    wordAt: integer('word_at'),
    joinedAt: integer('joined_at').notNull().default(0),
    leftAt: integer('left_at'),
    /** owner, self, moved, dissolved or other-team. */
    leftWhy: text('left_why'),
  },
  (table) => [
    uniqueIndex('team_members_one').on(table.hostedId).where(sql`left_at IS NULL`),
    uniqueIndex('team_members_lead').on(table.teamId).where(sql`role = 'lead' AND left_at IS NULL`),
    index('team_members_team').on(table.teamId, table.joinedAt),
  ],
);

/**
 * What a team's sessions and its owner write to one another, a row for each session it goes to
 * (src/core/team-messages.ts). The newest 500 of a team are kept.
 */
export const teamMessages = sqliteTable(
  'team_messages',
  {
    id: text('id').primaryKey(),
    teamId: text('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    /** One press or one command, which may reach many. */
    batch: text('batch').notNull().default(''),
    /** task, message or report (a member's blocked or done, to its lead). */
    kind: text('kind').notNull().default('message'),
    /** owner or session. */
    fromBy: text('from_by').notNull().default('session'),
    fromHostedId: text('from_hosted_id'),
    fromTitle: text('from_title'),
    toHostedId: text('to_hosted_id').notNull().default(''),
    toTitle: text('to_title'),
    /** As it is typed, secrets taken out. */
    text: text('text').notNull().default(''),
    /** The hash of the whole prompt it was typed as (sendHash), for the prompt hook. */
    textHash: text('text_hash'),
    /** The owner asked to wake who sleeps for it. */
    wake: integer('wake').notNull().default(0),
    /** Never typed by itself: given with the session's next prompt. */
    quiet: integer('quiet').notNull().default(0),
    /** The press's own id, so that one sent again reaches nobody twice. */
    sendId: text('send_id'),
    /** waits, typing, typed, with-next, refused or dropped. */
    state: text('state').notNull().default('waits'),
    /** Why it waits, was refused or dropped: a word (TeamMessageWhy) or a sentence. */
    why: text('why'),
    createdAt: integer('created_at').notNull().default(0),
    stateAt: integer('state_at').notNull().default(0),
    typedAt: integer('typed_at'),
    /** When the prompt hook knew it. */
    matchedAt: integer('matched_at'),
  },
  (table) => [
    uniqueIndex('team_messages_once')
      .on(table.sendId, table.toHostedId)
      .where(sql`send_id IS NOT NULL`),
    index('team_messages_team').on(table.teamId, table.createdAt),
    index('team_messages_to').on(table.toHostedId, table.state),
  ],
);

/**
 * Where each session and each region stands on the map (src/core/map/places.ts; docs/map.md). Only
 * the server writes it, as sessions come and go; a page that shows the map reads it.
 */
export const mapPlaces = sqliteTable(
  'map_places',
  {
    /** `s:` and a session's id, `c:` with a linked computer's session; a region's key (src/shared/map-regions.ts). */
    key: text('key').primaryKey(),
    /** The session of this computer that stands there. */
    hostedId: text('hosted_id'),
    /** The region a session stands in; null: the row is a region itself. */
    region: text('region'),
    /** A region's top left corner; a session's column and row in its region. */
    x: integer('x').notNull().default(0),
    y: integer('y').notNull().default(0),
    /** A region's size in cells. */
    cols: integer('cols').notNull().default(0),
    rows: integer('rows').notNull().default(0),
    /** auto or person. */
    placedBy: text('placed_by').notNull().default('auto'),
    updatedAt: integer('updated_at').notNull().default(0),
  },
  (table) => [index('map_places_hosted').on(table.hostedId)],
);

// The owner's comments on a session's changes (docs/reviews.md).

/** One review: comments written together and sent as one prompt. */
export const reviews = sqliteTable(
  'reviews',
  {
    id: text('id').primaryKey(),
    /** The Claude session whose changes they are about. */
    sessionId: text('session_id').notNull().default(''),
    /** ReviewState: draft, sending, sent. */
    state: text('state').notNull().default('draft'),
    /** Why the last try to send it failed, in words. */
    why: text('why'),
    /** JSON, a ReviewSnapshot per repository (src/core/review-snapshot.ts). */
    snapshots: text('snapshots').notNull().default('[]'),
    createdAt: integer('created_at').notNull().default(0),
    stateAt: integer('state_at').notNull().default(0),
    sentAt: integer('sent_at'),
  },
  (table) => [
    uniqueIndex('reviews_draft').on(table.sessionId).where(sql`state = 'draft'`),
    index('reviews_session').on(table.sessionId, table.sentAt),
  ],
);

export const reviewComments = sqliteTable(
  'review_comments',
  {
    id: text('id').primaryKey(),
    reviewId: text('review_id')
      .notNull()
      .references(() => reviews.id, { onDelete: 'cascade' }),
    /** The repository's folder, absolute. */
    repository: text('repository').notNull().default(''),
    path: text('path').notNull().default(''),
    /** ReviewPlace: where it was written: committed, uncommitted, commit, since. */
    place: text('place').notNull().default('committed'),
    /** The commit whose own diff it is on, for `commit`. */
    sha: text('sha'),
    /** new: the lines as they are; old: the lines that were removed. */
    side: text('side').notNull().default('new'),
    /** First and last line in that version of the file; null: the whole file. */
    fromLine: integer('from_line'),
    toLine: integer('to_line'),
    /** Those lines as they were read. */
    lines: text('lines').notNull().default(''),
    /** git's id of the version of the file it was written on; null when it could not be had. */
    blob: text('blob'),
    text: text('text').notNull().default(''),
    createdAt: integer('created_at').notNull().default(0),
    updatedAt: integer('updated_at').notNull().default(0),
  },
  (table) => [index('review_comments_review').on(table.reviewId, table.createdAt)],
);

// --------------------------------------------------------- a project's tickets

/**
 * A ticket of a project's board as its tracker last answered (src/core/tickets/;
 * docs/tickets-board.md). No work item is made for it: one exists once a session has the ticket,
 * and `ref` is then the same as work_items.ref.
 */
export const boardTickets = sqliteTable(
  'board_tickets',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** github, gitlab or jira: which source's reading brought it. */
    source: text('source').notNull(),
    /** Its identity, as work_items.ref: PRJ-12, github.com/example/shop#12. */
    ref: text('ref').notNull(),
    key: text('key').notNull(),
    title: text('title'),
    url: text('url'),
    /** Bug, Story, Issue. */
    kind: text('kind'),
    /** The tracker's own word: In Progress, open. */
    state: text('state'),
    /** todo, in_progress, done or null. */
    stateCategory: text('state_category'),
    /** Its labels' names, as JSON; null when the source gives none. */
    labels: text('labels'),
    /** Its place in the tracker's answer, the last changed first. */
    place: integer('place').notNull().default(0),
    /** When it last changed and was closed at the tracker. */
    updatedAt: integer('updated_at'),
    closedAt: integer('closed_at'),
    /** When a reading last had it. */
    readAt: integer('read_at').notNull().default(0),
    /** When a full answer first came without it; null while it is on the board. */
    goneAt: integer('gone_at'),
    /** Its Status in the GitHub Project read; null without one, and for every other source. */
    status: text('status'),
    /** Of a gone one: `archived` in its GitHub Project; null when that is not known. */
    goneWhy: text('gone_why'),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.source, table.ref] }),
    index('board_tickets_ref').on(table.ref),
  ],
);

/** How the last reading of one source of a project's board went. */
export const boardReads = sqliteTable(
  'board_reads',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    /** What was asked (the repository, the key or the filter and its site): another one starts anew. */
    scope: text('scope'),
    /** The last answer, and the last try. */
    readAt: integer('read_at'),
    triedAt: integer('tried_at').notNull().default(0),
    /** Why the last try failed, in words; null when it worked. */
    problem: text('problem'),
    /** How many open tickets the tracker says there are; null when it does not say. */
    total: integer('total'),
    /** 1: there were more open tickets than are read. */
    cut: integer('cut').notNull().default(0),
    /**
     * The names of its statuses as JSON, its columns' order: as first seen, or the options of the
     * GitHub Project's Status.
     */
    statuses: text('statuses'),
    /** GitHub: what the last answer said of its Projects, as JSON (BoardFacts, providers/issues.ts). */
    board: text('board'),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.source] })],
);

/**
 * The ticket a session was started for (src/core/tickets/start-ticket.ts): given to its Claude
 * session as its own once that is known, and not again, so what the owner sets after stays.
 */
export const startTickets = sqliteTable('start_tickets', {
  hostedId: text('hosted_id').primaryKey(),
  key: text('key').notNull(),
  title: text('title'),
  url: text('url'),
  createdAt: integer('created_at').notNull().default(0),
  givenAt: integer('given_at'),
});

/** What a session cannot go on without (src/core/blocked.ts, docs/blocked.md). */
export const blockers = sqliteTable(
  'blockers',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id').notNull().default(''),
    hostedId: text('hosted_id'),
    what: text('what').notNull().default(''),
    /** The refuser's own words; redacted and clipped, as every text here. */
    why: text('why'),
    /** owner, setting, login or other: who or what can lift it. */
    needs: text('needs').notNull().default('owner'),
    /** The exact step that lifts it. */
    step: text('step'),
    /** Words the owner may send the session as they are; a command to copy; a setting's key. */
    say: text('say'),
    command: text('command'),
    setting: text('setting'),
    /** session or vitrine. */
    madeBy: text('made_by').notNull().default('session'),
    /** Who refused, as on blocked_events; null when the session did not say what refused it. */
    refusedBy: text('refused_by'),
    guard: text('guard'),
    /** What was refused, a line per simple command: when all of it later runs, the blocker clears. */
    action: text('action'),
    /** The refused call as the event has it, which `say` and `command` are about; its `whole`. */
    refused: text('refused'),
    refusedWhole: integer('refused_whole').notNull().default(0),
    count: integer('count').notNull().default(1),
    createdAt: integer('created_at').notNull().default(0),
    lastAt: integer('last_at').notNull().default(0),
    clearedAt: integer('cleared_at'),
    /** session, owner or vitrine (the action went through). */
    clearedBy: text('cleared_by'),
    /** What the owner told the session, when they answered it. */
    answer: text('answer'),
    /** Where they answered from (SentFrom as JSON). */
    answerFrom: text('answer_from'),
  },
  (table) => [
    index('blockers_session').on(table.sessionId, table.clearedAt),
    index('blockers_open').on(table.clearedAt, table.lastAt),
  ],
);

/** Each time something a session tried was refused (src/core/blocked.ts). */
export const blockedEvents = sqliteTable(
  'blocked_events',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id').notNull().default(''),
    hostedId: text('hosted_id'),
    at: integer('at').notNull().default(0),
    tool: text('tool').notNull().default(''),
    /** The command, the file, the address; clipped and redacted. */
    target: text('target'),
    /** 1: `target` is all that the call would do, and nothing in it is hidden or cut. */
    whole: integer('whole').notNull().default(0),
    action: text('action'),
    /** Claude Code's id of the call, so that one refusal heard of twice is kept once. */
    callId: text('call_id'),
    /** auto, rule, owner, vitrine, hook or login. */
    refusedBy: text('refused_by').notNull().default('vitrine'),
    /** Which of Vitrine's own guards: never-run, away, slot, long, owner-only. */
    guard: text('guard'),
    reason: text('reason'),
    /** When the same thing went through after all. */
    liftedAt: integer('lifted_at'),
    blockerId: text('blocker_id'),
  },
  (table) => [
    index('blocked_events_session').on(table.sessionId, table.at),
    index('blocked_events_at').on(table.at),
    uniqueIndex('blocked_events_call')
      .on(table.sessionId, table.callId)
      .where(sql`call_id IS NOT NULL`),
  ],
);

/** How far a session's transcript was read for refusals (src/hooks/blocked.ts). */
export const blockedReads = sqliteTable('blocked_reads', {
  sessionId: text('session_id').primaryKey(),
  path: text('path').notNull().default(''),
  /** The byte after the last whole line that was read. */
  readTo: integer('read_to').notNull().default(0),
});
