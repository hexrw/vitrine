// What `vitrine doctor` says of the store beyond its sessions and items: the schema's number, and
// what is kept on the server for the owner and for threads. Counts alone: a draft, a question and
// an answer are never read here (tests/store-doctor.test.ts).
import { count, eq, ne, or } from 'drizzle-orm';
import { type Db, SCHEMA_VERSION } from './db.ts';
import { copiesDir } from './paths.ts';
import * as t from './schema.ts';

const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`;

/** The user_version of the open database: how many migrations it has run. */
const schemaOf = (db: Db): number =>
  (db.sqlite.query('PRAGMA user_version').get() as { user_version: number }).user_version;

function schemaLine(at: number): string {
  if (at === SCHEMA_VERSION) return `${at}, this build's own`;
  if (at > SCHEMA_VERSION) {
    return (
      `warning: the store is at schema ${at}, from a newer Vitrine; this build knows ` +
      `${SCHEMA_VERSION}. It runs, and what the newer version added is not shown. Copies of the ` +
      `database from before updates: ${copiesDir()}`
    );
  }
  return `${at}, this build's own is ${SCHEMA_VERSION}`;
}

function marksLine(db: Db): string {
  const sessions = db.select({ n: count() }).from(t.readMarks).get()?.n ?? 0;
  const home = db.select().from(t.ownerMarks).where(eq(t.ownerMarks.name, 'home')).get();
  if (sessions === 0 && !home) return 'kept on the server, none yet';
  return `kept on the server: ${many(sessions, 'session', 'sessions')}${home ? ' and the home pane' : ''}`;
}

function draftsLine(db: Db): string {
  const n =
    db
      .select({ n: count() })
      .from(t.chatDrafts)
      .where(
        or(
          ne(t.chatDrafts.text, ''),
          ne(t.chatDrafts.files, '[]'),
          ne(t.chatDrafts.prepared, '[]'),
        ),
      )
      .get()?.n ?? 0;
  return n === 0
    ? 'kept on the server, none now'
    : `kept on the server: ${many(n, 'session', 'sessions')}`;
}

function asksLine(db: Db): string {
  const all = db.select({ n: count() }).from(t.sessionAsks).get()?.n ?? 0;
  const running =
    db.select({ n: count() }).from(t.sessionAsks).where(eq(t.sessionAsks.state, 'running')).get()
      ?.n ?? 0;
  return `${many(all, 'question', 'questions')} kept${running > 0 ? `, ${running} running` : ''}`;
}

function linksLine(db: Db): string {
  const of = (kind: string) =>
    db.select({ n: count() }).from(t.sessionLinks).where(eq(t.sessionLinks.kind, kind)).get()?.n ??
    0;
  const all = db.select({ n: count() }).from(t.sessionLinks).get()?.n ?? 0;
  const branches = of('branch');
  const rewinds = of('rewind');
  return [
    many(all, 'link', 'links'),
    `${many(branches, 'branch', 'branches')}, ${many(rewinds, 'rewind', 'rewinds')}, ${all - branches - rewinds} other`,
  ].join(': ');
}

/** Each line's label and its words, in order. */
export function storeDoctor(db: Db): [label: string, words: string][] {
  return [
    ['schema', schemaLine(schemaOf(db))],
    ['read marks', marksLine(db)],
    ['drafts', draftsLine(db)],
    ['asks', asksLine(db)],
    ['links', linksLine(db)],
  ];
}
