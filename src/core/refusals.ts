// What Vitrine refused a session by itself (docs/chat.md): a command on the owner's never-run list
// (src/shared/never-run.ts, refused by the hook before it runs), and a permission prompt declined
// while the person was away (src/server/away-decline.ts), which the owner may allow afterwards.
// The Inbox's side of both is refusal-notices.ts.
//
// Each is a row of `auto_accepts`, the record of what Vitrine answered for the owner, told apart by
// `rule`: `never-run:<line>`; or `away:<call>`, then `granted:<until>:<call>` once the owner allowed
// it, then `allowed:<call>` once the session made that call again. `<call>` is a digest of the tool,
// its input and the folder, so what the owner allows is that one call, once, and nothing like it.
// `away-part:<call>` is one of which the Inbox could not show everything: it is not allowed from
// there, and asks again when the session tries it once more.
import { createHash } from 'node:crypto';
import { and, desc, eq, like, or, sql } from 'drizzle-orm';
import type { RefusalRecord } from '../shared/types.ts';
import { type AutoVerdict, ruleOf } from './auto-accept.ts';
import { type Db, newId } from './db.ts';
import { clip, redact } from './redact.ts';
import * as t from './schema.ts';
import { toolAction } from './transcript.ts';

type Obj = Record<string, unknown>;

/** How long the owner's Allow waits for the session to make the call again. */
export const GRANT_MS = 60 * 60_000;
const TARGET_CHARS = 300;
const NEVER_RUN = 'never-run:';
const AWAY = 'away:';
const AWAY_PART = 'away-part:';
const GRANTED = 'granted:';
const ALLOWED = 'allowed:';

/** What a call is about, in a line: the command, the file, the address; without secrets. */
export function targetOf(tool: string, input: Obj): string | null {
  const action = toolAction(tool, input);
  return action ? clip(redact(action.replace(/\s+/g, ' ').trim()), TARGET_CHARS) : null;
}

/** Of a shell command, the words Claude writes about it, which differ each time it is tried. */
const ABOUT = new Set(['description', 'timeout']);

/** A tool's call as the session makes it. */
export interface Call {
  tool: string;
  input: Obj;
  /** The folder it is made in; absent or null: not known. */
  cwd?: string | null;
}

/** One call, as a digest of its tool, its input and its folder. */
export function callDigest({ tool, input, cwd }: Call): string {
  const kept = Object.entries(input)
    .filter(([key]) => !(typeof input.command === 'string' && ABOUT.has(key)))
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return createHash('sha256')
    .update(JSON.stringify([tool, kept, cwd ?? null]))
    .digest('hex')
    .slice(0, 32);
}

export interface Refused extends Call {
  sessionId: string;
  /** The session Vitrine runs, or null. */
  hostedId: string | null;
  /** Claude Code's id of the call, where it is known. */
  callId?: string | null;
}

function keep(db: Db, { sessionId, hostedId, tool, input }: Refused, rule: string, at: number) {
  const id = newId();
  const target = targetOf(tool, input);
  db.insert(t.autoAccepts).values({ id, sessionId, hostedId, at, tool, target, rule }).run();
  return id;
}

/** Keeps a command the never-run list refused. */
export const keepNeverRun = (db: Db, call: Refused, line: string, at = Date.now()): string =>
  keep(db, call, `${NEVER_RUN}${line}`, at);

/**
 * Keeps a prompt declined while the person was away; its id is what Allow takes. `whole`: the Inbox
 * shows all that allowing it means.
 */
export const keepDeclined = (db: Db, call: Refused, whole: boolean, at = Date.now()): string =>
  keep(db, call, `${whole ? AWAY : AWAY_PART}${callDigest(call)}`, at);

/** A session's refusals, newest first (at most `limit`). */
export function refusalsOf(db: Db, sessionId: string, limit = 100): RefusalRecord[] {
  const { rule, at } = t.autoAccepts;
  return db
    .select()
    .from(t.autoAccepts)
    .where(
      and(
        eq(t.autoAccepts.sessionId, sessionId),
        or(...[NEVER_RUN, AWAY, AWAY_PART, GRANTED, ALLOWED].map((kind) => like(rule, `${kind}%`))),
      ),
    )
    .orderBy(desc(at), desc(sql`rowid`))
    .limit(limit)
    .all()
    .map((row) => {
      const line = row.rule.startsWith(NEVER_RUN) ? row.rule.slice(NEVER_RUN.length) : null;
      const by = line === null ? 'away' : 'never-run';
      return { at: row.at, by, tool: row.tool, target: row.target, line };
    });
}

export type DeclinedRow = typeof t.autoAccepts.$inferSelect;

/** Declined, and not allowed since. */
const isDeclined = ({ rule }: DeclinedRow) => rule.startsWith(AWAY) || rule.startsWith(AWAY_PART);

/** Whether the owner may allow a declined call from the Inbox, which shows all of it. */
export const mayAllow = ({ rule }: DeclinedRow): boolean => rule.startsWith(AWAY);

/** The newest decline of one call in a session, while the owner has not allowed it; null when none. */
export function declinedCall(db: Db, sessionId: string, digest: string): DeclinedRow | null {
  const row = db
    .select()
    .from(t.autoAccepts)
    .where(and(eq(t.autoAccepts.sessionId, sessionId), like(t.autoAccepts.rule, `%:${digest}`)))
    .orderBy(desc(t.autoAccepts.at), desc(sql`rowid`))
    .limit(1)
    .get();
  return row && isDeclined(row) ? row : null;
}

/** A decline by its id that the owner has not allowed; null when there is none. */
export function declinedById(db: Db, id: string): DeclinedRow | null {
  const row = db.select().from(t.autoAccepts).where(eq(t.autoAccepts.id, id)).get();
  return row && isDeclined(row) ? row : null;
}

const setRule = (db: Db, id: string, rule: string) =>
  db.update(t.autoAccepts).set({ rule }).where(eq(t.autoAccepts.id, id)).run();

/** The owner allows a declined call: the session's next call that is the same runs, once. */
export function grantDeclined(db: Db, row: DeclinedRow, now = Date.now()): void {
  setRule(db, row.id, `${GRANTED}${now + GRANT_MS}:${row.rule.slice(AWAY.length)}`);
}

/** Takes the owner's Allow back: the session could not be told. */
export const ungrant = (db: Db, row: DeclinedRow): void => void setRule(db, row.id, row.rule);

/** The owner's Allow a call of a session's falls under now, by its id; null when none does. */
export function grantFor(db: Db, sessionId: string, call: Call, now = Date.now()): string | null {
  const digest = callDigest(call);
  const rows = db
    .select({ id: t.autoAccepts.id, rule: t.autoAccepts.rule })
    .from(t.autoAccepts)
    .where(
      and(
        eq(t.autoAccepts.sessionId, sessionId),
        like(t.autoAccepts.rule, `${GRANTED}%:${digest}`),
      ),
    )
    .all();
  return rows.find((row) => Number(row.rule.split(':')[1]) > now)?.id ?? null;
}

const obj = (v: unknown): Obj =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {};

/** A hook's PermissionRequest as the call it is about; null without a session or a tool. */
const hookCall = (hook: Obj) =>
  typeof hook.session_id === 'string' && typeof hook.tool_name === 'string'
    ? {
        sessionId: hook.session_id,
        tool: hook.tool_name,
        input: obj(hook.tool_input),
        cwd: typeof hook.cwd === 'string' ? hook.cwd : null,
      }
    : null;

/** Accepted at once: the owner allowed this very call after it was declined. Else null. */
export function allowedCall(db: Db, hook: Obj, now = Date.now()): AutoVerdict | null {
  const call = hookCall(hook);
  if (!call || !grantFor(db, call.sessionId, call, now)) return null;
  return { accept: true, rule: ruleOf(call.tool), waitMs: 0 };
}

/** An accepted call was the owner's Allow, now used up; false when it was not. */
export function spendAllow(db: Db, hook: Obj, now = Date.now()): boolean {
  const call = hookCall(hook);
  const id = call && grantFor(db, call.sessionId, call, now);
  if (!call || !id) return false;
  // The call was made and ran: the Allow is used up.
  setRule(db, id, `${ALLOWED}${callDigest(call)}`);
  return true;
}
