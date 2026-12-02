import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import { dbPath, filesDir } from './paths.ts';
import * as schema from './schema.ts';

// Each entry runs once, in order; PRAGMA user_version records how far a
// database has got. Never edit an entry that has shipped: add a new one.
const MIGRATIONS: string[] = [
  `CREATE TABLE IF NOT EXISTS sessions (
     id TEXT PRIMARY KEY, name TEXT, cwd TEXT, project TEXT, ticket TEXT, status TEXT,
     waiting_for TEXT, pid INTEGER, host TEXT, branch TEXT, pr_url TEXT, summary TEXT,
     started_at INTEGER, updated_at INTEGER, ended_at INTEGER, archived INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE IF NOT EXISTS objects (
     key TEXT PRIMARY KEY, sha256 TEXT, size INTEGER, mime TEXT, created_at INTEGER);
   CREATE TABLE IF NOT EXISTS items (
     id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, kind TEXT NOT NULL,
     title TEXT, caption TEXT, object_key TEXT, poster_key TEXT, url TEXT, body TEXT, meta TEXT,
     created_at INTEGER);
   CREATE INDEX IF NOT EXISTS items_session ON items (session_id, created_at);
   CREATE TABLE IF NOT EXISTS history_files (path TEXT PRIMARY KEY, mtime INTEGER, size INTEGER);`,
  `ALTER TABLE items ADD COLUMN section TEXT;
   ALTER TABLE items ADD COLUMN thumb_key TEXT;
   ALTER TABLE items ADD COLUMN width INTEGER;
   ALTER TABLE items ADD COLUMN height INTEGER;`,
];

export type Db = ReturnType<typeof open>;

export function open(path = dbPath()) {
  mkdirSync(filesDir(), { recursive: true });
  const sqlite = new Database(path, { create: true });
  sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 15000;');
  migrate(sqlite);
  return Object.assign(drizzle(sqlite, { schema }), { sqlite });
}

function migrate(sqlite: Database) {
  const row = sqlite.query('PRAGMA user_version').get() as { user_version: number };
  for (let version = row.user_version; version < MIGRATIONS.length; version++) {
    sqlite.transaction(() => {
      sqlite.exec(MIGRATIONS[version]!);
      sqlite.exec(`PRAGMA user_version = ${version + 1}`);
    })();
  }
}

/** Changes whenever another process writes to the database. */
export function dataVersion(db: Db): number {
  return (db.sqlite.query('PRAGMA data_version').get() as { data_version: number }).data_version;
}
