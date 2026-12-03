import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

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
    sessionId: text('session_id').notNull(),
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
});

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
