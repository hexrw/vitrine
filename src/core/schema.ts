import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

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
