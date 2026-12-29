// What the web server notices for the Inbox (docs/inbox.md, "Kinds"): events it already sees,
// raised through raiseNotification. Each takes plain facts and the store, so a test hands it
// what the server would have read.
//
//   store         at start: the store's schema moved on since this server last ran
//   daemon        at start and every life cycle sweep: the session daemon started anew
//   resumed       the same times: the daemon resumed a session after a forced restart
//   slept         the life cycle sweep put idle sessions to sleep (off by default)
//   archived      the life cycle sweep archived sessions nobody touched, or whose folder is gone
//   plugin-update at start and hourly: an installed plugin is behind its marketplace
//   cache         every minute while a page is open: a session waiting on the owner has less than
//                 ten minutes of prompt cache left (off by default; one a day per session)
//   heavy-use     every minute while a page is open: a session working now, or one of its
//                 subagents, costs far more than usual (src/core/heavy.ts; once per step)
//   herdr         at start and hourly: herdr runs Claude sessions that could be imported, the first
//                 time Vitrine sees them and never again (`inboxHerdrOffered`)
//
//   work-finished every 15 seconds: a session worked long since its last prompt, ended its turn, and
//                 nobody looked at it for two minutes; one row per session (FinishedWatch)
//
// Every five seconds, when the store changed since: the notices whose matter is over are marked read
// (settleInbox in src/core/inbox.ts).
//
// The answer kind is raised where an answer fails (src/core/answers.ts), the helper's limit in
// the helper (src/server/helper/service.ts).
import { and, eq, gte, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { sessionCaches } from '../core/cache.ts';
import { type Db, storeVersion } from '../core/db.ts';
import { givenTitles } from '../core/given-titles.ts';
import { Baselines, checkHeavy, DEFAULT_FLOOR_USD } from '../core/heavy.ts';
import { hasTerminal, withSdkStatus } from '../core/hosted.ts';
import {
  dayKey,
  isMuted,
  lookedAt,
  oneLine,
  type RaiseResult,
  raiseNotification,
  raiseTogether,
  settleInbox,
} from '../core/inbox.ts';
import { keptDraft } from '../core/kept-drafts.ts';
import { redact } from '../core/redact.ts';
import { hostedReplies, resultLine } from '../core/replies.ts';
import * as t from '../core/schema.ts';
import { isVitrineFolder } from '../core/sessions.ts';
import { getSettings } from '../core/settings.ts';
import { timed } from '../core/timed.ts';
import { openOf } from '../core/todo.ts';
import { waitsOnOwner } from '../shared/late-answer.ts';
import { sessionTitle, titleGiven } from '../shared/session-title.ts';
import type {
  ArchivedWhy,
  ChatRequest,
  HostedSession,
  ItemKind,
  PluginSummary,
} from '../shared/types.ts';

const DAY_MS = 86_400_000;
const MINUTE = 60_000;
/** A cache with less than this left, on a session waiting on the owner, is about to expire. */
export const CACHE_SOON_MS = 10 * 60_000;
/** The plugins' files are read again for an unread update's notice at most this often. */
const PLUGINS_EVERY_MS = 60_000;
/** Sessions named in a body at most; the rest are counted. */
const NAMED = 8;

/** Rows of `settings` that are not settings: what this server saw last. */
const SEEN = {
  schema: 'inboxSchemaSeen',
  daemon: 'inboxDaemonSeen',
  herdr: 'inboxHerdrOffered',
} as const;

function seen(db: Db, key: string): number | null {
  const row = db
    .select({ value: t.settings.value })
    .from(t.settings)
    .where(eq(t.settings.key, key))
    .get();
  const value = row ? Number(row.value) : Number.NaN;
  return Number.isFinite(value) ? value : null;
}

function see(db: Db, key: string, value: number, now: number): void {
  db.insert(t.settings)
    .values({ key, value: String(value), updatedAt: now })
    .onConflictDoUpdate({ target: t.settings.key, set: { value: String(value), updatedAt: now } })
    .run();
}

const raised = (r: RaiseResult | null) =>
  r !== null && (r.outcome === 'added' || r.outcome === 'folded');

/** Raises one; a failure is logged and the server goes on. */
function raise(...args: Parameters<typeof raiseNotification>): RaiseResult | null {
  try {
    return raiseNotification(...args);
  } catch (error) {
    console.error('vitrine: a notification could not be raised:', error);
    return null;
  }
}

/** The store's schema since this server last ran; the first run only remembers it. */
export function noteSchema(db: Db, version: number, now = Date.now()): boolean {
  const before = seen(db, SEEN.schema);
  see(db, SEEN.schema, version, now);
  if (before === null || before >= version) return false;
  return raised(
    raise(
      db,
      {
        kind: 'store',
        title: `The store moved to schema ${version}`,
        body: `An update changed the store from schema ${before} to ${version}. A backup taken before it still opens with the earlier build.`,
        about: { type: 'page', id: 'storage' },
        key: `store:${version}`,
      },
      { now, once: true },
    ),
  );
}

/** The session daemon started anew since this server last saw it (its start time). */
export function noteDaemon(db: Db, startedAt: number | null, now = Date.now()): boolean {
  if (startedAt === null) return false;
  const before = seen(db, SEEN.daemon);
  if (before === startedAt) return false;
  see(db, SEEN.daemon, startedAt, now);
  if (before === null) return false;
  return raised(
    raise(
      db,
      {
        kind: 'daemon',
        title: 'The session daemon restarted',
        body: 'The sessions it ran stopped with it: they sleep until opened, except those it resumed after a forced restart.',
        about: { type: 'page', id: 'sessions' },
        key: `daemon:${startedAt}`,
      },
      { now, once: true },
    ),
  );
}

/** A hosted session's name: its title, else its folder. */

/**
 * Sessions the daemon resumed by itself after a forced restart (`restart_resumed_at`) in the last
 * day, each once; a warning when the restart cut off a turn. Several at once are one notice, which
 * those the same daemon resumes later join.
 */
export function noteResumed(db: Db, now = Date.now()): string[] {
  const restart = seen(db, SEEN.daemon) ?? dayKey(now);
  return raiseTogether(db, `daemon-${restart}`, now, () => resumedNotices(db, now));
}

function resumedNotices(db: Db, now: number): string[] {
  const rows = db
    .select({
      id: t.hostedSessions.id,
      title: t.hostedSessions.title,
      cwd: t.hostedSessions.cwd,
      claudeSessionId: t.hostedSessions.claudeSessionId,
      startedAt: t.hostedSessions.startedAt,
      resumedAt: t.hostedSessions.restartResumedAt,
      cutBusy: t.hostedSessions.cutBusy,
    })
    .from(t.hostedSessions)
    .where(
      and(
        isNotNull(t.hostedSessions.restartResumedAt),
        gte(t.hostedSessions.restartResumedAt, now - DAY_MS),
      ),
    )
    .all();
  const board = new Set(
    db
      .select({ id: t.sessions.id })
      .from(t.sessions)
      .where(
        inArray(
          t.sessions.id,
          rows.flatMap((r) => (r.claudeSessionId ? [r.claudeSessionId] : [])),
        ),
      )
      .all()
      .map((r) => r.id),
  );
  const out: string[] = [];
  for (const r of rows) {
    if (r.resumedAt === null || (r.startedAt !== null && r.resumedAt < r.startedAt)) continue;
    const cut = r.cutBusy === 1;
    const name = namesOf(db, [r.id])[0] ?? 'A session';
    const sid = r.claudeSessionId && board.has(r.claudeSessionId) ? r.claudeSessionId : null;
    const result = raise(
      db,
      {
        kind: 'resumed',
        title: cut ? `Interrupted while working: ${name}` : `Resumed after a restart: ${name}`,
        body: cut
          ? 'A restart of the computer or of Vitrine cut off its last turn. Continue on its row asks Claude to go on where it stopped.'
          : 'A restart of the computer or of Vitrine stopped it, and Vitrine resumed it.',
        severity: cut ? 'warning' : 'notice',
        about: sid ? { type: 'session', id: sid } : { type: 'page', id: 'sessions' },
        key: `resumed:${r.id}:${r.resumedAt}`,
      },
      { now, once: true },
    );
    if (raised(result)) out.push(sid ?? r.id);
  }
  return out;
}

/**
 * Names of sessions by hosted or Claude session id, as every page names them
 * (src/shared/session-title.ts): the title given, else Claude's, else the folder.
 */
function namesOf(db: Db, ids: readonly string[]): string[] {
  if (ids.length === 0) return [];
  const hosted = new Map(
    db
      .select({
        id: t.hostedSessions.id,
        title: t.hostedSessions.title,
        cwd: t.hostedSessions.cwd,
        origin: t.hostedSessions.origin,
        claudeTitle: t.sessions.name,
        named: t.sessions.givenTitle,
      })
      .from(t.hostedSessions)
      .leftJoin(t.sessions, eq(t.sessions.id, t.hostedSessions.claudeSessionId))
      .where(inArray(t.hostedSessions.id, [...ids]))
      .all()
      .map((r) => [
        r.id,
        sessionTitle({
          id: r.id,
          givenTitle: titleGiven(r, r.named, r.claudeTitle),
          name: r.claudeTitle,
          cwd: r.cwd,
        }),
      ]),
  );
  const given = givenTitles(db, ids);
  const board = new Map(
    db
      .select({ id: t.sessions.id, name: t.sessions.name, cwd: t.sessions.cwd })
      .from(t.sessions)
      .where(inArray(t.sessions.id, [...ids]))
      .all()
      .map((r) => [r.id, sessionTitle({ ...r, givenTitle: given.get(r.id) })]),
  );
  return ids.map((id) => hosted.get(id) ?? board.get(id) ?? id.slice(0, 8));
}

function listed(names: readonly string[]): string {
  const shown = names.slice(0, NAMED).join(', ');
  return names.length > NAMED ? `${shown} and ${names.length - NAMED} more` : shown;
}

const sessions = (n: number) => `${n} ${n === 1 ? 'session' : 'sessions'}`;

/** What one life cycle sweep did: one notification for those slept, one for those archived. */
export function noteLifecycle(
  db: Db,
  swept: { slept: readonly string[]; archived: readonly { id: string; why: ArchivedWhy }[] },
  limits: { sleepHours: number; archiveDays: number },
  now = Date.now(),
): number {
  let n = 0;
  if (swept.slept.length > 0) {
    const names = namesOf(db, swept.slept);
    if (
      raised(
        raise(
          db,
          {
            kind: 'slept',
            title: `Put ${sessions(names.length)} to sleep after ${limits.sleepHours} h idle`,
            body: `${listed(names)}. Opening one wakes it.`,
            about: { type: 'page', id: 'sessions' },
          },
          { now },
        ),
      )
    ) {
      n++;
    }
  }
  const untouched = swept.archived.filter((a) => a.why === 'untouched').map((a) => a.id);
  const gone = swept.archived.filter((a) => a.why === 'gone').map((a) => a.id);
  if (untouched.length + gone.length > 0) {
    const parts = [
      untouched.length > 0
        ? `${sessions(untouched.length)} nobody touched for ${limits.archiveDays} days`
        : '',
      gone.length > 0 ? `${sessions(gone.length)} whose temporary folder is gone` : '',
    ].filter(Boolean);
    const body = [
      untouched.length > 0 ? `Untouched: ${listed(namesOf(db, untouched))}.` : '',
      gone.length > 0 ? `Folder gone: ${listed(namesOf(db, gone))}.` : '',
      'Nothing is deleted: Bring back, or a prompt sent to one, brings it back.',
    ]
      .filter(Boolean)
      .join('\n');
    if (
      raised(
        raise(
          db,
          {
            kind: 'archived',
            title: `Archived ${parts.join(' and ')}`,
            body,
            about: { type: 'page', id: 'sessions' },
          },
          { now },
        ),
      )
    ) {
      n++;
    }
  }
  return n;
}

/** A session archived itself (src/server/self-control.ts): one notification, with its why. */
export function noteSelfArchived(
  db: Db,
  hostedId: string,
  sessionId: string,
  why: string | null,
  now = Date.now(),
): boolean {
  return raised(
    raise(
      db,
      {
        kind: 'archived',
        title: `${namesOf(db, [hostedId])[0] ?? 'A session'} archived itself`,
        body: `${why ? `${why}\n` : ''}Nothing is deleted: Bring back is on its page.`,
        about: { type: 'session', id: sessionId },
      },
      { now },
    ),
  );
}

type PluginFacts = Pick<
  PluginSummary,
  'id' | 'name' | 'displayName' | 'version' | 'update' | 'installs'
>;

/**
 * Installed plugins behind their marketplace, each plugin and version offered once; several new
 * ones at once are one notification.
 */
export function notePluginUpdates(
  db: Db,
  plugins: readonly PluginFacts[],
  now = Date.now(),
): number {
  return raiseTogether(db, `day-${dayKey(now)}`, now, () => pluginNotices(db, plugins, now));
}

function pluginNotices(db: Db, plugins: readonly PluginFacts[], now: number): number {
  let n = 0;
  for (const p of plugins) {
    if (!p.update) continue;
    const installed = [
      ...new Set(p.installs.filter((i) => i.update).map((i) => i.version ?? 'unknown')),
    ];
    const name = p.displayName?.trim() || p.name;
    const result = raise(
      db,
      {
        kind: 'plugin-update',
        title: p.version ? `${name} ${p.version} is available` : `${name} has an update`,
        body: `Installed: ${installed.join(', ')}. The Plugins page updates it.`,
        about: { type: 'plugin', id: p.id },
        key: `plugin-update:${p.id}:${p.version ?? 'newer'}`,
      },
      { now, once: true },
    );
    if (raised(result)) n++;
  }
  return n;
}

/** A herdr pane as the import plans it: its title and what importing it would do. */
export interface HerdrOffer {
  title: string;
  action: string;
}

/**
 * herdr's Claude sessions that the import would bring over, said once: the first time herdr
 * answers with at least one, unless a session was imported from herdr already. Once raised, or
 * once one was imported, `inboxHerdrOffered` remembers it and nothing is raised again, dismissed
 * or not. `panes` is null where herdr is not on the machine or did not answer: nothing then.
 */
export function noteHerdr(db: Db, panes: readonly HerdrOffer[] | null, now = Date.now()): boolean {
  if (panes === null || seen(db, SEEN.herdr) !== null) return false;
  const imported = db
    .select({ id: t.hostedSessions.id })
    .from(t.hostedSessions)
    .where(eq(t.hostedSessions.origin, 'herdr'))
    .get();
  if (imported) {
    see(db, SEEN.herdr, now, now);
    return false;
  }
  const offered = panes.filter((p) => p.action === 'add');
  if (offered.length === 0) return false;
  const n = offered.length;
  const names = offered.slice(0, NAMED).map((p) => p.title);
  const more = n > NAMED ? `, and ${n - NAMED} more` : '';
  const result = raise(
    db,
    {
      kind: 'import',
      title:
        n === 1
          ? 'herdr runs a Claude session you can bring over'
          : `herdr runs ${n} Claude sessions you can bring over`,
      body: `${names.join(', ')}${more}. Import from herdr in Settings makes each one a sleeping session here; herdr is only read.`,
      about: { type: 'page', id: 'herdr-import' },
      key: 'herdr-import',
    },
    { now, once: true },
  );
  see(db, SEEN.herdr, now, now);
  return raised(result);
}

/**
 * Sessions waiting on the owner whose prompt cache runs out within CACHE_SOON_MS: one
 * notification a day per session, folded, and each expiry noted once (the server remembers
 * which it raised since it started).
 */
export class CacheWatch {
  readonly #noted = new Set<string>();

  check(db: Db, now = Date.now()): string[] {
    const waiting = db
      .select({ id: t.sessions.id })
      .from(t.sessions)
      .where(and(eq(t.sessions.status, 'waiting'), eq(t.sessions.archived, 0)))
      .all()
      .map((r) => r.id);
    if (waiting.length === 0) return [];
    const out: string[] = [];
    for (const [id, cache] of sessionCaches(db, waiting, [], now)) {
      const left = cache.expiresAt - now;
      if (left <= 0 || left > CACHE_SOON_MS) continue;
      const once = `${id}:${cache.expiresAt}`;
      if (this.#noted.has(once)) continue;
      this.#noted.add(once);
      const minutes = Math.max(1, Math.round(left / 60_000));
      const result = raise(
        db,
        {
          kind: 'cache',
          title: `Its prompt cache runs out in ${minutes} min`,
          body: 'It waits on you. Answering before then keeps its context cached; after, the next prompt reads it all again.',
          about: { type: 'session', id },
          key: `cache:${id}:${dayKey(now)}`,
        },
        { now },
      );
      if (raised(result)) out.push(id);
    }
    if (this.#noted.size > 1000) this.#noted.clear();
    return out;
  }
}

// ------------------------------------------------------------------ finished work

/** After a turn ends this long passes before it is told: the owner may be there and prompt again. */
export const FINISHED_WAIT_MS = 2 * MINUTE;

/**
 * When a running session's turn ended, by Claude Code's own status: idle since then (0 when that
 * is not known); null while it works, waits on the owner or does not run. The master's check-ins
 * read it too.
 */
export const turnEndedAt = (
  h: Pick<HostedSession, 'state' | 'status' | 'statusAt'>,
): number | null => (h.state === 'running' && h.status === 'idle' ? (h.statusAt ?? 0) : null);

/** The work since a session's last prompt, as the looks saw it. */
interface Turn {
  startedAt: number;
  /** Time worked, not counting time waiting on the owner. */
  workedMs: number;
  busySince: number | null;
  endedAt: number | null;
}

/** What a look reads besides the sessions and the store. */
export interface FinishedFacts {
  /** The requests held for the owner now (permissions, plans, question dialogs). */
  requests: readonly ChatRequest[];
}

/** A hosted session's newest reply, from its transcript. */
export type LastReply = (db: Db, hostedId: string) => { at: number | null; text: string } | null;

/** "34 min", "2 h", "2 h 5 min". */
/** Whether the session waits on an answer: an open question, unless it went on without one. */
const asksOwner = (db: Db, sessionId: string): boolean =>
  openOf(db, sessionId).some((r) => r.kind === 'question' && waitsOnOwner(r));

function workedFor(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / MINUTE));
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest > 0 ? ` ${rest} min` : ''}`;
}

/** What a session's page got, as a notice counts it: one word for several kinds of file. */
const MADE: readonly (readonly [string, readonly ItemKind[]])[] = [
  ['picture', ['image']],
  ['video', ['video']],
  ['diagram', ['diagram']],
  ['file', ['pdf', 'html', 'text', 'file']],
  ['link', ['link']],
  ['note', ['note']],
];

/** "3 pictures, 1 video, PR #12": what a session published and opened since `since`; '' for none. */
export function madeSince(db: Db, sessionId: string, since: number): string {
  const kinds = db
    .select({ kind: t.items.kind })
    .from(t.items)
    .where(
      and(
        eq(t.items.sessionId, sessionId),
        isNull(t.items.trashedAt),
        gte(t.items.createdAt, since),
      ),
    )
    .all()
    .map((r) => r.kind);
  const counted = MADE.flatMap(([word, of]) => {
    const n = kinds.filter((k) => (of as readonly string[]).includes(k)).length;
    return n > 0 ? [`${n} ${word}${n === 1 ? '' : 's'}`] : [];
  });
  const opened = db
    .select({ forge: t.pullRequests.forge, number: t.pullRequests.number })
    .from(t.sessionPullRequests)
    .innerJoin(t.pullRequests, eq(t.pullRequests.id, t.sessionPullRequests.pullRequestId))
    .where(
      and(
        eq(t.sessionPullRequests.sessionId, sessionId),
        eq(t.sessionPullRequests.created, true),
        gte(t.sessionPullRequests.createdAt, since),
      ),
    )
    .orderBy(t.pullRequests.number)
    .all()
    .map((p) => (p.forge === 'gitlab' ? `MR !${p.number}` : `PR #${p.number}`));
  return [...counted, ...opened].join(', ');
}

/**
 * Sessions that worked long and ended their turn with nobody looking: one notice per session, the
 * newest text on it. A look compares each session with the look before, so a turn that ended before
 * the first look is never told; the turns and the wait after one are kept in memory only.
 */
export class FinishedWatch {
  readonly #turns = new Map<string, Turn>();

  constructor(
    readonly lastReply: LastReply = (db, id) => hostedReplies(db, id, 1).replies[0] ?? null,
  ) {}

  /** Whether finished work is told at all: `inboxFinishedAfterMinutes` over 0, the kind not muted. */
  on(db: Db): boolean {
    const on = this.#afterMs(db) > 0 && !isMuted(db, 'work-finished');
    if (!on) this.#turns.clear();
    return on;
  }

  #afterMs(db: Db): number {
    return (getSettings(db).inboxFinishedAfterMinutes ?? 10) * MINUTE;
  }

  /** One look at the hosted sessions; returns the Claude sessions told of. */
  look(db: Db, hosted: readonly HostedSession[], facts: FinishedFacts, now = Date.now()): string[] {
    if (!this.on(db)) return [];
    const mirrored = this.#statuses(db, hosted);
    const out: string[] = [];
    for (const raw of hosted) {
      const h = withSdkStatus(raw);
      const mirror = h.claudeSessionId ? mirrored.get(h.claudeSessionId) : undefined;
      // The board's time is of the status it mirrors: another one's says nothing of this.
      const known = mirror && mirror.status === h.status ? mirror.statusAt : null;
      const since = known !== null && known <= now ? known : null;
      const turn = this.#follow(h, since, now);
      if (!turn || turn.endedAt === null || now - turn.endedAt < FINISHED_WAIT_MS) continue;
      // Decided once, whatever comes of it.
      this.#turns.delete(h.id);
      if (this.#tell(db, h, turn, facts, now) && h.claudeSessionId) out.push(h.claudeSessionId);
    }
    const there = new Set(hosted.map((h) => h.id));
    for (const id of this.#turns.keys()) if (!there.has(id)) this.#turns.delete(id);
    return out;
  }

  #statuses(db: Db, hosted: readonly HostedSession[]) {
    const ids = hosted.flatMap((h) => (h.claudeSessionId ? [h.claudeSessionId] : []));
    return new Map(
      db
        .select({ id: t.sessions.id, status: t.sessions.status, statusAt: t.sessions.statusAt })
        .from(t.sessions)
        .where(inArray(t.sessions.id, ids))
        .all()
        .map((r) => [r.id, r]),
    );
  }

  /** The session's turn after this look; undefined when none is known. */
  #follow(h: HostedSession, since: number | null, now: number): Turn | undefined {
    if (h.state !== 'running') {
      this.#turns.delete(h.id);
      return undefined;
    }
    const turn = this.#turns.get(h.id);
    // A time from before what is known of the turn is an earlier status's: now is nearer.
    const known = turn ? (turn.busySince ?? turn.endedAt ?? turn.startedAt) : 0;
    const at = since !== null && since >= known ? since : now;
    const pause = () => {
      if (!turn || turn.busySince === null) return;
      turn.workedMs += Math.max(0, at - turn.busySince);
      turn.busySince = null;
    };
    if (h.status === 'busy') {
      // Working again after its turn ended: a new prompt.
      if (!turn || turn.endedAt !== null) {
        this.#turns.set(h.id, { startedAt: at, workedMs: 0, busySince: at, endedAt: null });
      } else turn.busySince ??= at;
    } else if (h.status === 'waiting') {
      pause();
      if (turn) turn.endedAt = null;
    } else if (turn && turnEndedAt(h) !== null) {
      if (turn.endedAt === null) {
        pause();
        turn.endedAt = at;
      } else if (since !== null && since > turn.endedAt) {
        // A whole turn between two looks: the owner was there.
        this.#turns.delete(h.id);
      }
    }
    return this.#turns.get(h.id);
  }

  /** Raises a turn's notice when every condition holds. */
  #tell(db: Db, h: HostedSession, turn: Turn, facts: FinishedFacts, now: number): boolean {
    const sid = h.claudeSessionId;
    const ended = turn.endedAt ?? now;
    if (!sid || turn.workedMs < this.#afterMs(db)) return false;
    if (h.archivedAt != null || isVitrineFolder(h.cwd)) return false;
    const attached = hasTerminal(h) ? (h.lastAttachedAt ?? 0) : 0;
    if (Math.max(lookedAt(db, sid), attached, h.inputAt ?? 0) >= ended) return false;
    if (facts.requests.some((r) => r.sessionId === sid)) return false;
    if (keptDraft(db, h.id) || asksOwner(db, sid)) return false;
    if (ofRoutine(db, h.id, turn.startedAt) || isBranch(db, sid)) return false;
    if (!sessionKnown(db, sid)) return false;
    const reply = this.lastReply(db, h.id);
    const said = reply && (reply.at ?? 0) >= turn.startedAt ? resultLine(redact(reply.text)) : null;
    const result = raise(
      db,
      {
        kind: 'work-finished',
        title: `${oneLine(namesOf(db, [h.id])[0] ?? 'A session', 80)} finished, ${workedFor(turn.workedMs)}`,
        body: [said, madeSince(db, sid, turn.startedAt)].filter(Boolean).join('\n'),
        about: { type: 'session', id: sid },
        key: `work-finished:${sid}`,
      },
      { now },
    );
    return raised(result);
  }
}

const sessionKnown = (db: Db, id: string): boolean =>
  db.select({ id: t.sessions.id }).from(t.sessions).where(eq(t.sessions.id, id)).get() !==
  undefined;

/** Whether a routine's run was under way in the session since then: the routine tells of its runs. */
const ofRoutine = (db: Db, hostedId: string, since: number): boolean =>
  db
    .select({ id: t.routineRuns.id })
    .from(t.routineRuns)
    .where(
      and(
        eq(t.routineRuns.hostedId, hostedId),
        or(isNull(t.routineRuns.endedAt), gte(t.routineRuns.endedAt, since)),
      ),
    )
    .get() !== undefined;

/** Whether the session is a copy made beside another; a rewind carries the session itself on. */
const isBranch = (db: Db, sessionId: string): boolean =>
  db
    .select({ id: t.sessionLinks.sessionId })
    .from(t.sessionLinks)
    .where(
      and(
        eq(t.sessionLinks.sessionId, sessionId),
        inArray(t.sessionLinks.kind, ['branch', 'wake', 'base-run']),
      ),
    )
    .get() !== undefined;

// ------------------------------------------------------------------ in the server

export interface InboxEventsOptions {
  /** The plugins Claude Code knows, read when the hourly check runs. */
  plugins: () => readonly PluginSummary[];
  /** When the session daemon started; null when it does not answer. */
  daemonStart: () => Promise<number | null>;
  /** The store's schema version this build migrates to. */
  schema: number;
  /** Tells the pages that something changed. */
  notify: () => void;
  /** Called with the number of pages listening whenever it changes; returns how to stop. */
  onClients: (fn: (clients: number) => void) => () => void;
  clients: () => number;
  /** How often the cache is looked at while a page is open. */
  cacheMs?: number;
  /** The sessions the daemon holds, as it lists them; throws when it does not answer. Absent: finished work is not told. */
  hosted?: () => Promise<readonly HostedSession[]>;
  /** The requests held for the owner now. */
  requests?: () => readonly ChatRequest[];
  /** How often the sessions are looked at for finished work. */
  finishedMs?: number;
  /** How often the store is asked whether it changed, to mark what is settled read. */
  settleMs?: number;
  /**
   * herdr's Claude panes as the import plans them, read with the hourly check; null where herdr is
   * not on the machine or did not answer. Absent: herdr is never asked.
   */
  herdr?: () => Promise<readonly HerdrOffer[] | null>;
}

/** The checks the server runs for the Inbox: at start, hourly, after each life cycle sweep. */
export class InboxEvents {
  readonly #cache = new CacheWatch();
  readonly #finished = new FinishedWatch();
  readonly #finishing: ReturnType<typeof setInterval>;
  #looking = false;
  #baselines: Baselines | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;
  readonly #settling: ReturnType<typeof setInterval>;
  /** The store as the last pass over what is settled left it. */
  #settledAt = '';
  /** The plugins with an update, as last read; never older than their newest notice. */
  #behind: { at: number; ids: ReadonlySet<string> } | null = null;
  readonly #stopWatching: () => void;

  constructor(
    readonly db: Db,
    readonly options: InboxEventsOptions,
  ) {
    this.#guard(() => noteSchema(db, options.schema));
    void this.sessions();
    // The cache and heavy use only matter while someone looks: the checks run only while a page
    // is open, when the indexer also keeps working sessions read.
    const onClients = (clients: number) => {
      if (clients > 0 && !this.#timer) {
        this.#timer = setInterval(() => {
          timed('inbox checks', () => {
            this.#guard(() => this.#cache.check(db).length > 0);
            this.#guard(() => this.heavy() > 0);
          });
        }, options.cacheMs ?? 60_000);
      } else if (clients === 0 && this.#timer) {
        clearInterval(this.#timer);
        this.#timer = null;
      }
    };
    this.#stopWatching = options.onClients(onClients);
    onClients(options.clients());
    this.#settling = setInterval(() => {
      timed('inbox settle', () => this.settle());
    }, options.settleMs ?? 5000);
    this.#finishing = setInterval(() => void this.finished(), options.finishedMs ?? 15_000);
  }

  /** Sessions that finished their work with nobody looking. */
  async finished(): Promise<void> {
    const { hosted, requests } = this.options;
    if (!hosted || this.#looking || !this.#finished.on(this.db)) return;
    this.#looking = true;
    try {
      const sessions = await hosted();
      this.#guard(
        () => this.#finished.look(this.db, sessions, { requests: requests?.() ?? [] }).length,
      );
    } catch {
      // The daemon does not answer: the next look asks again.
    } finally {
      this.#looking = false;
    }
  }

  /** Marks read what is settled, when the store changed since the last time. */
  settle(now = Date.now()): void {
    if (storeVersion(this.db) === this.#settledAt) return;
    this.#guard(() => settleInbox(this.db, now, () => this.#updates(now)).changed > 0);
    this.#settledAt = storeVersion(this.db);
  }

  /** The plugins with an update now, read again once the last reading is a minute old. */
  #updates(now: number): ReadonlySet<string> {
    if (!this.#behind || now - this.#behind.at >= PLUGINS_EVERY_MS) this.#read(now);
    return this.#behind?.ids ?? new Set();
  }

  #read(now: number): readonly PluginSummary[] {
    const plugins = this.options.plugins();
    const ids = new Set(plugins.filter((p) => p.update).map((p) => p.id));
    this.#behind = { at: now, ids };
    return plugins;
  }

  #guard(fn: () => boolean | number): void {
    try {
      if (fn()) this.options.notify();
    } catch (error) {
      console.error('vitrine: inbox check failed:', error);
    }
  }

  /**
   * Sessions working now that cost far more than usual (src/core/heavy.ts), their transcripts'
   * unread ends included; returns how many were flagged at a new step.
   */
  heavy(now = Date.now()): number {
    const floor = getSettings(this.db).usageFlagFloorUsd ?? DEFAULT_FLOOR_USD;
    const known = this.#baselines;
    const baselines = known && known.floor === floor ? known : new Baselines(this.db, floor);
    this.#baselines = baselines;
    return checkHeavy(this.db, baselines, { now, tail: true }).length;
  }

  /** Plugins behind their marketplace and herdr's sessions: hourly, and at start. */
  hourly(): void {
    this.#guard(() => notePluginUpdates(this.db, this.#read(Date.now())));
    void this.herdr();
  }

  /** herdr's sessions to import, the first time there are any (noteHerdr). */
  async herdr(): Promise<void> {
    const read = this.options.herdr;
    if (!read || seen(this.db, SEEN.herdr) !== null) return;
    let panes: readonly HerdrOffer[] | null = null;
    try {
      panes = await read();
    } catch {
      panes = null;
    }
    this.#guard(() => noteHerdr(this.db, panes));
  }

  /** The daemon started anew, and the sessions it resumed by itself. */
  async sessions(): Promise<void> {
    let started: number | null = null;
    try {
      started = await this.options.daemonStart();
    } catch {
      started = null;
    }
    this.#guard(() => noteDaemon(this.db, started));
    this.#guard(() => noteResumed(this.db).length);
  }

  /** What a life cycle sweep did, then the daemon and its resumed sessions. */
  async lifecycle(
    swept: { slept: readonly string[]; archived: readonly { id: string; why: ArchivedWhy }[] },
    limits: { sleepHours: number; archiveDays: number },
  ): Promise<void> {
    this.#guard(() => noteLifecycle(this.db, swept, limits));
    await this.sessions();
  }

  stop(): void {
    clearInterval(this.#settling);
    clearInterval(this.#finishing);
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.#stopWatching();
  }
}
