// What a session may ask the desktop app to do on this computer, and who lets it (docs/desktop.md,
// "What a session may ask for"): three named actions with typed arguments, checked here, and by name
// one of the actions the owner saved and marked for sessions (saved-actions.ts); a request
// that waits for the owner, or that a rule of the allow list covers; what the owner's presence
// changes; and the work as the app takes it, once. Nothing here opens anything: the app does, in its
// own process, after it checked the same again.
//
// Every request is a row and stays one, the refused ones and those a rule let through included. A
// rule is matched on whole values, never on a prefix, and only the owner's routes write one
// (src/server/system-routes.ts).
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { type AskedRun, askedProposal, askedRun } from '../shared/system-words.ts';
import type {
  DesktopWork,
  PresenceWord,
  SystemAction,
  SystemOutcome,
  SystemPlace,
  SystemReach,
  SystemRequest,
  SystemRule,
} from '../shared/types.ts';
import { atomic, type Db, newId } from './db.ts';
import { clip, redact } from './redact.ts';
import {
  CHANGED,
  checkProposal,
  fixedOf,
  hashOf,
  NOT_OFFERED,
  offeredAs,
  offeredByName,
  ranSaved,
  readValues,
  savedById,
  saveProposal,
  workFor,
} from './saved-actions.ts';
import * as t from './schema.ts';

/** A request nobody decided lapses after this long, or when its session ends. */
export const LAPSES_MS = 12 * 60 * 60_000;
/** A proposed action waits longer, and when its session has ended too: nothing hangs on the answer. */
export const PROPOSAL_LAPSES_MS = 7 * 24 * 60 * 60_000;
/** A rule goes when it was not used for this long. */
export const RULE_UNUSED_MS = 30 * 24 * 60 * 60_000;
/** With the owner at the computer a rule lets one thing a session open in this long. */
export const PACE_MS = 60_000;
/** What the app took and said nothing of for this long has failed; it is never handed out again. */
export const SILENT_MS = 2 * 60_000;
/** How many requests of one session may wait at once. */
export const WAITING_MAX = 5;
/** How many times a minute the rules let one session run saved actions. */
export const RUNS_A_MINUTE = 6;
/** How long the owner's no holds for the same thing asked again. */
export const NO_LASTS_MS = 60 * 60_000;
/** How long their yes to one run of a saved action holds once they left the computer. */
export const YES_LASTS_MS = 10 * 60_000;
/** How many rows of requests that are over are kept, and how many of one session. */
const RECORD_MAX = 2000;
export const RECORD_EACH = 200;
const ADDRESS_MAX = 2000;
const WHY_MAX = 200;
/** What an action answered is cut to this in the record. */
const SAY_MAX = 200;

export const NO_SCREEN =
  'This computer is a server: nobody is at its screen. Give the person the link in your reply.';
export const NO_APP =
  'The Vitrine desktop app is not installed on this computer, so nothing can be opened from here. Give the person the link or the path in your reply.';
export const NO_ACTIONS =
  'Saved actions run in the Vitrine desktop app, on a computer with a screen, and this one has none. Give the person the text in your reply.';
export const APP_CLOSED = 'The desktop app is not open.';
export const TOO_MANY = `${WAITING_MAX} requests of this session wait for the person already. Wait for one, or take one back with vitrine system cancel <id>.`;
export const SAID_NO =
  'The person said no to this a moment ago. Do not ask again: go on without it, or say in your reply why it is needed.';
const NO_ANSWER = 'The desktop app took it and never said what came of it.';
const LAPSED = 'Nobody decided in time.';
const MOVED = 'Another folder or file is there now than the one that was asked about.';

type Row = typeof t.systemRequests.$inferSelect;
type Rule = typeof t.systemRules.$inferSelect;

// ------------------------------------------------------------------ the actions

export const ACTIONS: readonly SystemAction[] = [
  'open-url',
  'open-folder',
  'show-file',
  'run',
  'propose',
];
/** Those with arguments of their own; `run` has the saved action's (`checkRun`). */
type Opens = Exclude<SystemAction, 'run' | 'propose'>;
const PLACES: Readonly<Record<Opens, readonly SystemPlace[]>> = {
  'open-url': [],
  'open-folder': ['editor', 'terminal', 'files'],
  'show-file': ['editor', 'files'],
};

/** A request with its arguments checked. */
export interface Checked {
  action: SystemAction;
  place: SystemPlace | null;
  target: string;
  folder: string;
  fixed: string;
}

/** This Vitrine's own addresses, which no session may have opened: a page there is the owner's. */
export interface OwnAddress {
  port: number;
  /** Other names it answers to, such as remote access's. */
  names: readonly string[];
}

/** Line ends, control characters and those that hide or turn text around. */
const UNSEEN = /[\p{C}\p{Zl}\p{Zp}]/u;

/** An address's host and port, which a rule fixes: `localhost:5173`, `github.com` for https. */
export const hostOf = (url: URL): string =>
  url.port === '' && url.protocol === 'http:' ? `${url.hostname}:80` : url.host;

/** The address as it will be opened, or why it is not. */
export function checkAddress(text: string, own: OwnAddress): URL | string {
  if (text.length > ADDRESS_MAX) return `An address has at most ${ADDRESS_MAX} characters.`;
  if (UNSEEN.test(text)) return 'The address holds characters that cannot be seen.';
  const url = URL.canParse(text) ? new URL(text) : null;
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) {
    return 'Only a whole http or https address can be opened.';
  }
  if (url.username || url.password)
    return 'An address with a user name or a password is not opened.';
  // Whatever the name: any name can lead to this computer. An address let through may still send the
  // browser on to it, so a page of Vitrine's changes nothing as it loads (docs/sessions.md).
  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
  const name = url.hostname.replace(/\.$/, '').toLowerCase();
  if (port === own.port || own.names.some((one) => one.toLowerCase() === name)) {
    return 'Vitrine’s own address is not opened for a session. End your reply with the view: link instead.';
  }
  return url;
}

/** A file's path from the folder, with every link followed, or null for one that is not inside. */
export function fileInside(folder: string, file: string): string | null {
  try {
    const root = realpathSync(folder);
    const whole = realpathSync(isAbsolute(file) ? file : join(root, file));
    const from = relative(root, whole);
    if (!from || from === '..' || from.startsWith(`..${sep}`) || isAbsolute(from)) return null;
    return statSync(whole).isFile() ? from : null;
  } catch {
    return null;
  }
}

/** A folder with every link in its path followed; null for one that is not there. */
const realFolder = (folder: string): string | null => {
  try {
    return realpathSync(folder);
  } catch {
    return null;
  }
};

/**
 * What is asked for, checked; a text is why it is refused. The folder is part of what a rule fixes:
 * one that is another by now, or that a link leads elsewhere, is another question.
 */
export function check(
  asked: { action: Opens; place?: unknown; target?: unknown },
  itsFolder: string | null,
  own: OwnAddress,
): Checked | string {
  const { action } = asked;
  const target = typeof asked.target === 'string' ? asked.target.trim() : '';
  if (action === 'open-url') {
    const url = checkAddress(target, own);
    if (typeof url === 'string') return url;
    return { action, place: null, target: url.href, folder: '', fixed: hostOf(url) };
  }
  const wanted = asked.place ?? (action === 'show-file' ? 'files' : 'editor');
  const place = PLACES[action].find((one) => one === wanted);
  if (!place) return `${action} opens in one of: ${PLACES[action].join(', ')}.`;
  if (!itsFolder) return 'This session has no folder Vitrine knows of.';
  const folder = realFolder(itsFolder);
  if (!folder) return 'This session’s folder is not there any more.';
  if (UNSEEN.test(folder)) return 'The folder’s name holds characters that cannot be seen.';
  const fixed = `${place}:${folder}`;
  if (action === 'open-folder') {
    if (target) return 'open-folder takes no path: it opens this session’s own folder.';
    return { action, place, target: '', folder, fixed };
  }
  if (!target) return 'show-file needs a file of this session’s folder.';
  const file = fileInside(folder, target);
  if (file === null) return 'That is no file of this session’s folder.';
  if (UNSEEN.test(file)) return 'The file’s name holds characters that cannot be seen.';
  return { action, place, target: file, folder, fixed };
}

/** Whether what was asked about is still what its path leads to; the app looks once more itself. */
const stillThere = ({ action, folder, target }: Row): boolean =>
  !(action === 'open-folder' || action === 'show-file') ||
  (realFolder(folder) === folder &&
    (action === 'open-folder' || fileInside(folder, target) === target));

/** The saved action a session names, with its values, checked; a text is why it is refused. */
export function checkRun(db: Db, asked: { target?: unknown; values?: unknown }): Checked | string {
  const action = offeredByName(db, typeof asked.target === 'string' ? asked.target : '');
  if (!action) return NOT_OFFERED;
  const values = readValues(action, asked.values, { seen: true });
  if (typeof values === 'string') return values;
  // The same text is what the owner reads and what the app is handed: nothing can differ.
  const target = JSON.stringify({ name: action.name, values } satisfies AskedRun);
  return { action: 'run', place: null, target, folder: '', fixed: fixedOf(action) };
}

/** An action the session wrote, for the owner to read and save; a text is why it is refused. */
function checkProposed(asked: Parameters<typeof checkProposal>[0]): Checked | string {
  const proposal = checkProposal(asked);
  if (typeof proposal === 'string') return proposal;
  // What the owner reads is what is saved: the same text, from here.
  return {
    action: 'propose',
    place: null,
    target: JSON.stringify(proposal),
    folder: '',
    fixed: hashOf(proposal),
  };
}

// ----------------------------------------------------------------- the presence

/**
 * What an action does, as far as presence cares: it opens something; it reads the screen or another
 * program; it runs an action the owner saved.
 */
export type ActionClass = 'opens' | 'reads' | 'saved';
/**
 * do: at once, without the keyboard. pace: as do, so many a minute for a session. ask: the owner
 * decides, however long that takes. refuse: nobody is there to see it.
 */
export type Presence = 'do' | 'pace' | 'ask' | 'refuse';

/** What presence makes of a request as it is asked, and again as the app takes it. */
function presenceOf(
  db: Db,
  word: PresenceWord,
  { action, fixed }: Pick<Checked, 'action' | 'fixed'>,
  covered: boolean,
): Presence {
  if (action === 'propose') return mayDo(word, 'saved');
  if (action !== 'run') return mayDo(word, 'opens', { covered });
  return mayDo(word, 'saved', { covered, whileAway: offeredAs(db, fixed)?.whileAway });
}

/**
 * What the owner's presence makes of a request. `covered`: a rule of the allow list covers it.
 * `whileAway`: the owner lets this saved action run while they are away.
 */
export function mayDo(
  word: PresenceWord,
  what: ActionClass,
  { covered = false, whileAway = false }: { covered?: boolean; whileAway?: boolean } = {},
): Presence {
  if (word === 'nobody') return 'refuse';
  // Asked each time, and never done unseen.
  if (what === 'reads' || !covered) return 'ask';
  if (word === 'away') return what === 'opens' ? 'do' : whileAway ? 'pace' : 'ask';
  return 'pace';
}

// ------------------------------------------------------------------- the record

/** The sessions of these that run on: a request of any other has lapsed. */
const notEnded = (db: Db) =>
  db.select({ id: t.sessions.id }).from(t.sessions).where(ne(t.sessions.status, 'ended'));

/**
 * Still to be decided or done: young enough, and its session has not ended. A proposal outlives its
 * session's end, though not the session's page.
 */
const alive = (db: Db, now: number) =>
  and(
    isNull(t.systemRequests.claimedAt),
    or(
      and(
        ne(t.systemRequests.action, 'propose'),
        gt(t.systemRequests.createdAt, now - LAPSES_MS),
        inArray(t.systemRequests.sessionId, notEnded(db)),
      ),
      and(
        eq(t.systemRequests.action, 'propose'),
        gt(t.systemRequests.createdAt, now - PROPOSAL_LAPSES_MS),
        inArray(t.systemRequests.sessionId, db.select({ id: t.sessions.id }).from(t.sessions)),
      ),
    ),
  );

const isWaiting = (db: Db, now: number) =>
  and(eq(t.systemRequests.state, 'waiting'), alive(db, now));
const isWork = (db: Db, now: number) => and(eq(t.systemRequests.state, 'allowed'), alive(db, now));

/** Those that wait for the owner, the oldest first. */
export const waitingRequests = (db: Db, now = Date.now()): SystemRequest[] =>
  db
    .select()
    .from(t.systemRequests)
    .where(isWaiting(db, now))
    .orderBy(asc(t.systemRequests.createdAt), asc(t.systemRequests.id))
    .all()
    .map(requestOf);

/** How many wait, by session. */
export function systemAskCounts(db: Db, now = Date.now()): Map<string, number> {
  const rows = db
    .select({ id: t.systemRequests.sessionId, n: sql<number>`count(*)` })
    .from(t.systemRequests)
    .where(isWaiting(db, now))
    .groupBy(t.systemRequests.sessionId)
    .all();
  return new Map(rows.map((row) => [row.id, row.n]));
}

/** How many allowed ones the app has not taken. */
export const workCount = (db: Db, now = Date.now()): number =>
  db.select({ n: sql<number>`count(*)` }).from(t.systemRequests).where(isWork(db, now)).get()?.n ??
  0;

/** The newest requests, of one session or of all; `over`: without those that wait. */
export const latestRequests = (
  db: Db,
  { session, over = false, limit }: { session?: string; over?: boolean; limit: number },
): SystemRequest[] =>
  db
    .select()
    .from(t.systemRequests)
    .where(
      and(
        session === undefined ? undefined : eq(t.systemRequests.sessionId, session),
        over ? ne(t.systemRequests.state, 'waiting') : undefined,
      ),
    )
    .orderBy(desc(t.systemRequests.createdAt), desc(t.systemRequests.id))
    .limit(limit)
    .all()
    .map(requestOf);

const rowOf = (db: Db, id: string): Row | undefined =>
  db.select().from(t.systemRequests).where(eq(t.systemRequests.id, id)).get();

export function requestById(db: Db, id: string): SystemRequest | null {
  const row = rowOf(db, id);
  return row ? requestOf(row) : null;
}

const requestOf = (row: Row): SystemRequest => ({
  id: row.id,
  sessionId: row.sessionId,
  projectId: row.projectId,
  action: row.action as SystemAction,
  place: row.place as SystemPlace | null,
  target: row.target,
  folder: row.folder,
  fixed: row.fixed,
  why: row.why,
  state: row.state as SystemRequest['state'],
  ready: row.ready === 1,
  decidedBy: row.decidedBy as SystemRequest['decidedBy'],
  reach: row.reach as SystemReach | null,
  outcome: row.outcome as SystemOutcome | null,
  say: row.say,
  createdAt: row.createdAt,
  decidedAt: row.decidedAt,
  endedAt: row.endedAt,
  lapsesAt: row.createdAt + (row.action === 'propose' ? PROPOSAL_LAPSES_MS : LAPSES_MS),
});

const set = (db: Db, id: string, fields: Partial<Row>): void =>
  void db.update(t.systemRequests).set(fields).where(eq(t.systemRequests.id, id)).run();

/**
 * Writes down what time has decided: requests that lapsed, work the app took and said nothing of,
 * rules not used for long, and the oldest rows over the limit. True when a page shows it. Reads do
 * without it (`alive`), so a GET changes nothing.
 */
export function settle(db: Db, now = Date.now()): boolean {
  return atomic(db, () => {
    const over = db
      .update(t.systemRequests)
      .set({ state: 'lapsed', say: LAPSED, decidedBy: 'vitrine', ready: 0, endedAt: now })
      .where(
        and(
          inArray(t.systemRequests.state, ['waiting', 'allowed']),
          isNull(t.systemRequests.claimedAt),
          sql`NOT (${alive(db, now)})`,
        ),
      )
      .run().changes;
    const silent = db
      .update(t.systemRequests)
      .set({ outcome: 'failed', say: NO_ANSWER, endedAt: now })
      .where(
        and(
          isNotNull(t.systemRequests.claimedAt),
          isNull(t.systemRequests.outcome),
          sql`${t.systemRequests.claimedAt} <= ${now - SILENT_MS}`,
        ),
      )
      .run().changes;
    const unused = db
      .delete(t.systemRules)
      .where(
        sql`coalesce(${t.systemRules.usedAt}, ${t.systemRules.createdAt}) <= ${now - RULE_UNUSED_MS}`,
      )
      .run().changes;
    // The newest of each session first, so that one's many push nobody else's off the record.
    db.run(sql`DELETE FROM system_requests WHERE ended_at IS NOT NULL AND (
      id IN (SELECT id FROM (SELECT id, row_number() OVER
        (PARTITION BY session_id ORDER BY created_at DESC, id DESC) AS n FROM system_requests)
        WHERE n > ${RECORD_EACH})
      OR id NOT IN
      (SELECT id FROM system_requests ORDER BY created_at DESC, id DESC LIMIT ${RECORD_MAX}))`);
    return over + silent + unused > 0;
  });
}

// --------------------------------------------------------------- the allow list

/**
 * Whom a request is from, for a rule: its session, the project it started in when it has one, and
 * that project's checkout. As the server wrote them down (session-starts.ts), never as the session's
 * row has them now: a session can change that row.
 */
interface From {
  sessionId: string;
  projectId: string | null;
  root: string;
}

/** The rule that covers this action on exactly this for this session; the session's own first. */
export function ruleFor(
  db: Db,
  { sessionId, projectId, root }: From,
  { action, fixed }: Pick<Checked, 'action' | 'fixed'>,
  now = Date.now(),
): Rule | null {
  const found = db
    .select()
    .from(t.systemRules)
    .where(
      and(
        eq(t.systemRules.action, action),
        eq(t.systemRules.fixed, fixed),
        eq(t.systemRules.root, root),
        or(
          eq(t.systemRules.sessionId, sessionId),
          projectId === null ? undefined : eq(t.systemRules.projectId, projectId),
        ),
        sql`coalesce(${t.systemRules.usedAt}, ${t.systemRules.createdAt}) > ${now - RULE_UNUSED_MS}`,
      ),
    )
    .all();
  return found.find((rule) => rule.sessionId === sessionId) ?? found[0] ?? null;
}

const reachOf = (rule: Rule): 'session' | 'project' => (rule.sessionId ? 'session' : 'project');

/** The allow list, the newest first, without what has expired. */
export const listRules = (
  db: Db,
  nameOf: (rule: { sessionId: string | null; projectId: string | null }) => string | null,
  now = Date.now(),
): SystemRule[] =>
  db
    .select()
    .from(t.systemRules)
    .orderBy(desc(t.systemRules.createdAt), desc(t.systemRules.id))
    .all()
    .map((rule) => ({
      id: rule.id,
      action: rule.action as SystemAction,
      fixed: rule.fixed,
      ...(rule.action === 'run' ? { runs: offeredAs(db, rule.fixed)?.name ?? null } : {}),
      reach: reachOf(rule),
      name: nameOf(rule),
      sessionId: rule.sessionId,
      root: rule.root,
      createdAt: rule.createdAt,
      usedAt: rule.usedAt,
      uses: rule.uses,
      expiresAt: (rule.usedAt ?? rule.createdAt) + RULE_UNUSED_MS,
    }))
    .filter((rule) => rule.expiresAt > now);

/** Takes a rule off the list; false when it was not there. What it let through stays on record. */
export const revokeRule = (db: Db, id: string): boolean =>
  db.delete(t.systemRules).where(eq(t.systemRules.id, id)).run().changes > 0;

const used = (db: Db, rule: Rule, now: number): void =>
  void db
    .update(t.systemRules)
    .set({ uses: sql`${t.systemRules.uses} + 1`, usedAt: now })
    .where(eq(t.systemRules.id, rule.id))
    .run();

/**
 * Whether the rules had as much of this done for the session within a minute as they may: one thing
 * opened, or a few saved actions run. `taken`: only what the app took counts, not what it is still
 * to take.
 */
const paceSpent = (
  db: Db,
  sessionId: string,
  action: SystemAction,
  now: number,
  taken = false,
): boolean =>
  db
    .select({ id: t.systemRequests.id })
    .from(t.systemRequests)
    .where(
      and(
        eq(t.systemRequests.sessionId, sessionId),
        action === 'run' ? eq(t.systemRequests.action, 'run') : ne(t.systemRequests.action, 'run'),
        eq(t.systemRequests.decidedBy, 'rule'),
        eq(t.systemRequests.state, 'allowed'),
        or(
          gt(t.systemRequests.claimedAt, now - PACE_MS),
          taken
            ? undefined
            : and(
                isNull(t.systemRequests.claimedAt),
                gt(t.systemRequests.decidedAt, now - PACE_MS),
              ),
        ),
      ),
    )
    .limit(RUNS_A_MINUTE)
    .all().length >= (action === 'run' ? RUNS_A_MINUTE : 1);

// -------------------------------------------------------------------- a request

/** Words that came from outside, for a line of the record: no secret, nothing unseen, cut. */
const said = (words: unknown, max: number): string =>
  typeof words === 'string'
    ? clip(redact(words.slice(0, max * 4).replace(/[\p{C}\p{Z}]+/gu, ' ')).trim(), max)
    : '';

/** Whether the owner said no to exactly this, for this session, not long ago. */
const saidNo = (db: Db, sessionId: string, it: Checked, now: number): boolean =>
  db
    .select({ id: t.systemRequests.id })
    .from(t.systemRequests)
    .where(
      and(
        eq(t.systemRequests.sessionId, sessionId),
        eq(t.systemRequests.state, 'denied'),
        gt(t.systemRequests.decidedAt, now - NO_LASTS_MS),
        eq(t.systemRequests.action, it.action),
        eq(t.systemRequests.target, it.target),
        eq(t.systemRequests.fixed, it.fixed),
      ),
    )
    .get() !== undefined;

export interface AskContext {
  word: PresenceWord;
  /** Whether the desktop app is on this computer. */
  installed: boolean;
  own: OwnAddress;
  folder: string | null;
  now?: number;
}

/**
 * A session's request: refused, let through by a rule, or waiting. The same thing asked while it
 * waits, for the owner or for the app, is that request again. Null when too many of the session's wait.
 */
export function askSystem(
  db: Db,
  from: From,
  asked: {
    action: SystemAction;
    place?: unknown;
    target?: unknown;
    values?: unknown;
    /** Of a proposal, whose name is the target. */
    kind?: unknown;
    text?: unknown;
    args?: unknown;
    why?: unknown;
  },
  { word, installed, own, folder, now = Date.now() }: AskContext,
): SystemRequest | null {
  const { action } = asked;
  return atomic(db, () => {
    const checked =
      action === 'run'
        ? checkRun(db, asked)
        : action === 'propose'
          ? checkProposed(asked)
          : check({ ...asked, action }, folder, own);
    const add = (fields: Partial<Row>): SystemRequest => {
      const row = {
        id: newId(),
        ...from,
        action,
        why: said(asked.why, WHY_MAX),
        createdAt: now,
        ...fields,
      };
      db.insert(t.systemRequests).values(row).run();
      return requestById(db, row.id) as SystemRequest;
    };
    const refuse = (say: string, fields: Partial<Row> = {}) =>
      add({ ...fields, state: 'refused', decidedBy: 'vitrine', say, decidedAt: now, endedAt: now });
    if (typeof checked === 'string') {
      return refuse(checked, { target: said(asked.target, SAY_MAX) });
    }
    if (action === 'propose' && (word === 'nobody' || !installed)) {
      return refuse(NO_ACTIONS, checked);
    }
    if (word === 'nobody') return refuse(NO_SCREEN, checked);
    if (!installed) return refuse(NO_APP, checked);
    const mine = db
      .select()
      .from(t.systemRequests)
      .where(
        and(
          inArray(t.systemRequests.state, ['waiting', 'allowed']),
          alive(db, now),
          eq(t.systemRequests.sessionId, from.sessionId),
        ),
      )
      .all();
    const same = mine.find(
      (row) =>
        row.action === checked.action &&
        row.place === checked.place &&
        row.target === checked.target &&
        row.folder === checked.folder &&
        row.fixed === checked.fixed,
    );
    if (same) return requestOf(same);
    if (saidNo(db, from.sessionId, checked, now)) return refuse(SAID_NO, checked);
    const rule = ruleFor(db, from, checked, now);
    const verdict = presenceOf(db, word, checked, rule !== null);
    if (
      rule &&
      (verdict === 'do' || (verdict === 'pace' && !paceSpent(db, from.sessionId, action, now)))
    ) {
      used(db, rule, now);
      return add({
        ...checked,
        state: 'allowed',
        decidedBy: 'rule',
        reach: reachOf(rule),
        ruleId: rule.id,
        decidedAt: now,
      });
    }
    if (mine.filter((row) => row.state === 'waiting').length >= WAITING_MAX) return null;
    return add({ ...checked, ready: rule ? 1 : 0 });
  });
}

/** Why an answer was not taken; `full`: there are as many saved actions as Vitrine keeps. */
export type NotTaken = 'gone' | 'no-project' | 'full';

/** The owner's answer to one that waits; only their routes come here. */
export function answerRequest(
  db: Db,
  id: string,
  { allow, remember = 'once' }: { allow: boolean; remember?: SystemReach },
  now = Date.now(),
): SystemRequest | NotTaken {
  return atomic(db, () => {
    const row = db
      .select()
      .from(t.systemRequests)
      .where(and(eq(t.systemRequests.id, id), isWaiting(db, now)))
      .get();
    if (!row) return 'gone';
    if (!allow) {
      set(db, id, { state: 'denied', decidedBy: 'owner', ready: 0, decidedAt: now, endedAt: now });
      return requestById(db, id) as SystemRequest;
    }
    if (row.action === 'propose') return keepProposal(db, row, now);
    if (remember === 'project' && row.projectId === null) return 'no-project';
    const ruleId = remember === 'once' ? null : keepRule(db, row, remember, now);
    set(db, id, {
      state: 'allowed',
      decidedBy: 'owner',
      reach: remember,
      ruleId,
      ready: 0,
      decidedAt: now,
    });
    return requestById(db, id) as SystemRequest;
  });
}

/** Saved, and with that over: there is no work in it for the app, and no rule comes of it. */
function keepProposal(db: Db, row: Row, now: number): SystemRequest | NotTaken {
  const proposal = askedProposal(row.target);
  const saved = proposal ? saveProposal(db, proposal, now) : null;
  if (saved === null || typeof saved === 'string') return 'full';
  set(db, row.id, {
    state: 'allowed',
    decidedBy: 'owner',
    reach: 'once',
    outcome: 'done',
    say: `Saved as “${saved.name}”`,
    claimedAt: now,
    decidedAt: now,
    endedAt: now,
  });
  return requestById(db, row.id) as SystemRequest;
}

/** The rule a yes leaves behind; one that says the same already is used once more. */
function keepRule(db: Db, row: Row, reach: 'session' | 'project', now: number): string {
  const whom =
    reach === 'session'
      ? { sessionId: row.sessionId, projectId: null }
      : { sessionId: null, projectId: row.projectId };
  const same = db
    .select()
    .from(t.systemRules)
    .where(
      and(
        eq(t.systemRules.action, row.action),
        eq(t.systemRules.fixed, row.fixed),
        eq(t.systemRules.root, row.root),
        reach === 'session'
          ? eq(t.systemRules.sessionId, row.sessionId)
          : eq(t.systemRules.projectId, row.projectId ?? ''),
      ),
    )
    .get();
  if (same) {
    used(db, same, now);
    return same.id;
  }
  const id = newId();
  db.insert(t.systemRules)
    .values({
      id,
      action: row.action,
      fixed: row.fixed,
      root: row.root,
      ...whom,
      uses: 1,
      createdAt: now,
      usedAt: now,
    })
    .run();
  return id;
}

/** The session takes back what still waits; null when it is not its own or no longer waits. */
export function cancelRequest(
  db: Db,
  id: string,
  sessionId: string,
  now = Date.now(),
): SystemRequest | null {
  return atomic(db, () => {
    const changed = db
      .update(t.systemRequests)
      .set({ state: 'cancelled', ready: 0, endedAt: now })
      .where(
        and(
          eq(t.systemRequests.id, id),
          eq(t.systemRequests.sessionId, sessionId),
          isWaiting(db, now),
        ),
      )
      .run().changes;
    return changed > 0 ? requestById(db, id) : null;
  });
}

// --------------------------------------------------------------------- the work

/**
 * The oldest allowed request, taken: it is never handed out again. One a rule let through is held
 * against the rule and the owner's presence once more, since it may have waited for the app: it
 * goes back to waiting when the rule is gone or the session had something opened just now.
 */
export function claimWork(
  db: Db,
  word: PresenceWord,
  programs: { editor: string; terminal: string },
  now = Date.now(),
): DesktopWork | null {
  return atomic(db, () => {
    const rows = db
      .select()
      .from(t.systemRequests)
      .where(isWork(db, now))
      .orderBy(asc(t.systemRequests.decidedAt), asc(t.systemRequests.id))
      .all();
    for (const row of rows) {
      if (word === 'nobody') {
        set(db, row.id, { state: 'refused', decidedBy: 'vitrine', say: NO_SCREEN, endedAt: now });
        continue;
      }
      const { action, fixed } = row as Checked;
      // The text that was allowed, and no other.
      if (action === 'run' && !offeredAs(db, fixed)) {
        set(db, row.id, { state: 'refused', decidedBy: 'vitrine', say: CHANGED, endedAt: now });
        continue;
      }
      if (!stillThere(row)) {
        set(db, row.id, { state: 'refused', decidedBy: 'vitrine', say: MOVED, endedAt: now });
        continue;
      }
      const again = { decidedBy: null, reach: null, ruleId: null, decidedAt: null } as const;
      if (row.decidedBy === 'rule') {
        const rule = ruleFor(db, row, { action, fixed }, now);
        const verdict = presenceOf(db, word, { action, fixed }, rule !== null);
        const waits =
          verdict === 'ask' ||
          (verdict === 'pace' && paceSpent(db, row.sessionId, action, now, true));
        if (waits) {
          set(db, row.id, { state: 'waiting', ready: rule ? 1 : 0, ...again });
          continue;
        }
      } else if (
        // Their own yes, while they were there: hours later, and gone, it is another question.
        action === 'run' &&
        (row.decidedAt ?? 0) <= now - YES_LASTS_MS &&
        presenceOf(db, word, { action, fixed }, true) === 'ask'
      ) {
        set(db, row.id, { state: 'waiting', ready: 0, ...again });
        continue;
      }
      set(db, row.id, { claimedAt: now });
      return workOf(db, row, programs);
    }
    return null;
  });
}

function workOf(db: Db, row: Row, programs: { editor: string; terminal: string }): DesktopWork {
  const { id, target, folder } = row;
  const saved = row.action === 'run' ? offeredAs(db, row.fixed) : null;
  if (saved) {
    return { id, action: 'run', ...workFor(saved, askedRun(target)?.values ?? [], true) };
  }
  if (row.action === 'open-url') return { id, action: 'open-url', address: target };
  const place = row.place as SystemPlace;
  if (row.action === 'show-file' && place !== 'terminal') {
    return { id, action: 'show-file', place, file: target, folder, ...programs };
  }
  return { id, action: 'open-folder', place, folder, ...programs };
}

/** What the app says came of the work it took; false for one it did not take, or said already. */
export function endWork(
  db: Db,
  id: string,
  { outcome, say, output }: { outcome: SystemOutcome; say?: string | null; output?: string | null },
  now = Date.now(),
): boolean {
  return atomic(db, () => {
    const row = rowOf(db, id);
    if (!row?.claimedAt || row.outcome !== null) return false;
    // What a saved action answered goes to the session whole and is on record cut.
    const words = said(outcome === 'done' ? output : say, SAY_MAX) || null;
    set(db, id, { outcome, say: words, endedAt: now });
    const saved = row.action === 'run' ? savedById(db, row.fixed.split(':')[0] ?? '') : null;
    if (saved) ranSaved(db, saved.id, { outcome, say: words }, now);
    return true;
  });
}
