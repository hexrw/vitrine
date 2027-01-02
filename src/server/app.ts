// The web app: a small JSON API, the stored files and the built UI.
import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, extname, join, resolve, sep } from 'node:path';
import { type Context, Hono, type MiddlewareHandler } from 'hono';
import { getActivity, type IndexStatus } from '../core/activity.ts';
import { carryOnViews } from '../core/after-sleep-store.ts';
import { backupName, backupStream } from '../core/backup.ts';
import { refusedRoute } from '../core/blocked-notices.ts';
import { briefCard } from '../core/board-brief.ts';
import * as browse from '../core/browse.ts';
import { sessionCaches } from '../core/cache.ts';
import { dayOf, daysBetween } from '../core/calendar.ts';
import { sessionContext } from '../core/compact.ts';
import { compactionsOf } from '../core/compactions.ts';
import { lastCheck } from '../core/connections.ts';
import {
  checkStatement,
  DataError,
  type DataSource,
  pageOf,
  parseRowsQuery,
  QUERY_ROWS_DEFAULT,
  QUERY_ROWS_MAX,
  queryInChild,
} from '../core/data.ts';
import { SqliteData } from '../core/data-sqlite.ts';
import { dayView, MAX_RANGE_DAYS } from '../core/days.ts';
import { atomic, type Db, storeVersion } from '../core/db.ts';
import { needsYou, sessionDecisions } from '../core/decisions.ts';
import { waitingDialogs } from '../core/dialogs.ts';
import { sessionDiff, sessionFileDiff } from '../core/diff.ts';
import { freshFacts } from '../core/fresh.ts';
import { getHosted } from '../core/hosted.ts';
import { IconSource } from '../core/icon-source.ts';
import { inboxSummary, TOAST_WINDOW_MS } from '../core/inbox.ts';
import { Indexer, locateTranscript } from '../core/indexer.ts';
import { MachineReader } from '../core/machine-reads.ts';
import { movedOf } from '../core/moves.ts';
import { claudeDir, HOST, homeDir, webDir } from '../core/paths.ts';
import { sessionPlan } from '../core/plan.ts';
import { sessionSections } from '../core/project-sections.ts';
import { type Credentials, jiraSites, machineCredentials } from '../core/providers/credentials.ts';
import {
  closeRecord,
  createRecord,
  listVersions,
  RecordError,
  updateRecord,
  type WriteOptions,
} from '../core/records.ts';
import { allProjectRefs } from '../core/refs.ts';
import { removeWorkItem } from '../core/removal.ts';
import { sessionReport } from '../core/reports.ts';
import { diffSince, fileDiffSince } from '../core/reviews.ts';
import { openWakesOf, wakeForecast, wakeView } from '../core/schedule-store.ts';
import { searchEngine } from '../core/search.ts';
import { secret } from '../core/secrets.ts';
import { openSelfOf, selfView } from '../core/self-control.ts';
import { threadFacts } from '../core/session-links.ts';
import { readLive } from '../core/sessions.ts';
import { getSettings } from '../core/settings.ts';
import type { SkillPlaces } from '../core/skills.ts';
import { patchConfig, readConfig, SlotConfigError, writeConfig } from '../core/slot-config.ts';
import { lastMeasured, slotCount } from '../core/slot-count.ts';
import { configView } from '../core/slot-view.ts';
import { heavyMarks } from '../core/spend.ts';
import { storageReport } from '../core/storage.ts';
import * as store from '../core/store.ts';
import { ProviderSync } from '../core/sync.ts';
import {
  type ForgeLoginKnown,
  parseSources,
  saveSources,
  sourcePlan,
  storedSources,
} from '../core/ticket-sources.ts';
import { TicketReader } from '../core/tickets/read.ts';
import { inParts, part } from '../core/timed.ts';
import {
  bringBackTodo,
  closeOlder,
  closeTodo,
  DAY_MS,
  leaveAutomation,
  listTodo,
  putOffTodo,
  reopenTodo,
  todoCounts,
} from '../core/todo.ts';
import { sessionUsage, USAGE_ROWS_MAX, usageRollup } from '../core/usage.ts';
import { type FindSession, traceOverAt } from '../core/vault/caller.ts';
import { whereSoon } from '../core/where-running.ts';
import { overlapsWith } from '../core/worktree-overlaps.ts';
import { archiveSessions } from '../daemon/archive.ts';
import { DaemonError } from '../daemon/client.ts';
import { renameSession } from '../daemon/rename.ts';
import { hookSecret } from '../hooks/chat-hooks.ts';
import { followSlot } from '../hooks/follow-settings.ts';
import { slotHookStatus } from '../hooks/settings.ts';
import { HEARTBEAT_MS, heartbeat } from '../shared/heartbeat.ts';
import type {
  ActivityResponse,
  BoardResponse,
  ChangeEvent,
  DataQueryResponse,
  DataRowResponse,
  DataRowsResponse,
  DataTablesResponse,
  DaysResponse,
  DecisionsResponse,
  DiffResponse,
  FileDiffResponse,
  GateResponse,
  ItemMove,
  ItemPatch,
  MissedEvent,
  PlanResponse,
  ProjectResponse,
  ProjectsResponse,
  ProjectTicketSourcesResponse,
  ProviderSyncRequest,
  ProviderSyncResponse,
  ProvidersResponse,
  PullRequestResponse,
  PullRequestsResponse,
  RecordResponse,
  RecordVersionsResponse,
  ReportResponse,
  SearchKind,
  SearchResponse,
  Session,
  SessionMovedAnswer,
  SessionPatch,
  SessionResponse,
  SessionTitleResponse,
  SessionUsageResponse,
  SessionWorkResponse,
  SlotConfigResponse,
  StorageResponse,
  TodoBackResponse,
  TodoCloseResponse,
  TodoLaterResponse,
  TodoLeaveResponse,
  TodoReopenResponse,
  TodoResponse,
  TrashResponse,
  UsageGroupBy,
  UsageRollupResponse,
  ViewedResponse,
  WorkItemRemovalResponse,
  WorkItemResponse,
  WorkItemsResponse,
} from '../shared/types.ts';
import { blockedRoutes } from './blocked-routes.ts';
import { callRoutes } from './call-routes.ts';
import { ChatLive } from './chat-live.ts';
import { chatRoutes } from './chat-routes.ts';
import { DesktopLease } from './desktop-lease.ts';
import { desktopRoutes } from './desktop-routes.ts';
import { internalError } from './errors.ts';
import { GateLog, sameOrigin } from './gate.ts';
import { guideRoutes } from './guide-routes.ts';
import { releaseHeadBody } from './head.ts';
import { iconRoutes } from './icon-routes.ts';
import { inboxRoutes } from './inbox-routes.ts';
import { KeptAnswer } from './kept-answer.ts';
import type { PlanLimitsService } from './limits.ts';
import type { LoadLog } from './load-log.ts';
import { LoadWatch, loadRoutes } from './load-watch.ts';
import { longModeOf, longRoutes } from './long-routes.ts';
import { machineRoutes } from './machine-routes.ts';
import { MapKeeper } from './map-keeper.ts';
import { mapRoutes } from './map-routes.ts';
import { neverRunRoutes } from './never-run-routes.ts';
import { noticeRoutes } from './notice-routes.ts';
import type { SystemNotices } from './notices.ts';
import { ownerOnlyRoutes } from './owner-only.ts';
import { reminderRoutes } from './reminder-routes.ts';
import { reviewAnswer, reviewRoutes } from './review-routes.ts';
import { savedRoutes } from './saved-routes.ts';
import { SavedRuns } from './saved-runs.ts';
import { sectionRoutes } from './section-routes.ts';
import { sentFrom } from './sent-from.ts';
import { type SettingsRouteOptions, settingsRoutes, writeRefused } from './settings-routes.ts';
import { skillRoutes } from './skill-routes.ts';
import { suggestionRoutes } from './suggestion-routes.ts';
import { appInstalled, type SystemRouteOptions, systemRoutes } from './system-routes.ts';
import { ticketBoardRoutes } from './ticket-board-routes.ts';
import { usageRoutes } from './usage-routes.ts';
import { type WorktreeRouteOptions, worktreeRoutes } from './worktree-routes.ts';

/**
 * `sessions`: the sessions that changed, or null when it may be anything. `only`: the kinds of
 * answers that alone changed (ChangeEvent.only), else null.
 */
type Listener = (at: number, sessions: string[] | null, only: string[] | null) => void;
/** An event of its own beside `change` (`tell`): its name and its data. */
type Told = (name: string, data: unknown) => void;

/**
 * Tells connected browsers that something changed. Bursts of notifications
 * within `delayMs` reach listeners as one, naming every session they named
 * (null when any of them did not say). A burst of notifications that each
 * named only kinds of answers (the heavy slot's) names those kinds alone.
 */
export class ChangeHub {
  readonly #listeners = new Set<Listener>();
  /** Those of them that are no page here but a linked computer's (src/server/link/routes.ts). */
  readonly #linked = new Set<Listener>();
  /** Those of the linked ones with no page open (src/server/link/modes.ts). */
  readonly #quiet = new Set<Listener>();
  readonly #told = new Set<Told>();
  readonly #changes = new Set<() => void>();
  readonly #watchers = new Set<(clients: number, pages: number, quiet: number) => void>();
  /** When something last changed, whoever listened; null while nothing has. */
  #last: number | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  /** The sessions of the notifications waiting; null once one named none. */
  #pending: Set<string> | null = new Set();
  /** The kinds the waiting notifications named alone; null once one was of another sort. */
  #only: Set<string> | null = null;
  /** Whether a notification of another sort than `only` waits. */
  #general = false;

  constructor(readonly delayMs = 200) {}

  /** Who listens: the open pages, and the linked computers that show this one's sessions. */
  get clients(): number {
    return this.#listeners.size - this.#quiet.size;
  }

  /** Linked computers that only wait to hear that something waits: no reason to look each second. */
  get quiet(): number {
    return this.#quiet.size;
  }

  /** The pages alone: what goes out to others, or is fetched for a person who looks, asks this. */
  get pages(): number {
    return this.#listeners.size - this.#linked.size;
  }

  /**
   * Something changed: for these sessions, or (no argument) anything; with `only`, just these
   * kinds of answers (the heavy slot's `slot`), whatever `sessions` says.
   */
  notify(sessions?: readonly string[], only?: readonly string[]): void {
    this.#last = Date.now();
    if (!only) for (const fn of this.#changes) fn();
    if (this.#listeners.size === 0) return;
    if (only) {
      this.#only ??= new Set();
      for (const kind of only) this.#only.add(kind);
    } else {
      this.#general = true;
      if (sessions === undefined) this.#pending = null;
      else if (this.#pending) for (const id of sessions) this.#pending.add(id);
    }
    if (this.#timer) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      const at = Date.now();
      // Kinds alone: said as anything too, which a page older than `only` reads. Kinds with
      // something else: anything, so the kinds are asked again with the rest.
      const kinds = this.#only && !this.#general ? [...this.#only].sort() : null;
      const named = this.#only || !this.#pending ? null : [...this.#pending].sort();
      this.#pending = new Set();
      this.#only = null;
      this.#general = false;
      for (const listener of this.#listeners) listener(at, named, kinds);
    }, this.delayMs);
  }

  /** How long ago something last changed, in milliseconds; null while nothing has. */
  get quietFor(): number | null {
    return this.#last === null ? null : Math.max(0, Date.now() - this.#last);
  }

  /** `linked`: it is a linked computer that listens, not a page; `quiet`: with no page open there. */
  subscribe(
    listener: Listener,
    { linked = false, quiet = false }: { linked?: boolean; quiet?: boolean } = {},
  ): () => void {
    this.#listeners.add(listener);
    if (linked || quiet) this.#linked.add(listener);
    if (quiet) this.#quiet.add(listener);
    this.#announce();
    return () => {
      this.#linked.delete(listener);
      this.#quiet.delete(listener);
      if (this.#listeners.delete(listener)) this.#announce();
    };
  }

  /**
   * Tells the connected browsers one small thing by an event of its own, at once: a read mark, whose
   * draft changed. It is no `change`, so no page asks its answers again for it.
   */
  tell(name: string, data: unknown): void {
    for (const told of this.#told) told(name, data);
  }

  /** Calls `fn` at each `notify` but of `only`, whoever listens; it does not count as a client. */
  onChange(fn: () => void): () => void {
    this.#changes.add(fn);
    return () => this.#changes.delete(fn);
  }

  /** Calls `fn` with what `tell` is given; it does not count as a client. */
  onTold(fn: Told): () => void {
    this.#told.add(fn);
    return () => this.#told.delete(fn);
  }

  /**
   * Calls `fn` with the number of listeners, of pages among them, and of the quiet ones beside
   * them, whenever it changes.
   */
  onClients(fn: (clients: number, pages: number, quiet: number) => void): () => void {
    this.#watchers.add(fn);
    return () => this.#watchers.delete(fn);
  }

  close(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  #announce(): void {
    for (const fn of this.#watchers) fn(this.clients, this.pages, this.quiet);
  }
}

export interface AppOptions {
  db: Db;
  hub: ChangeHub;
  /** Where GitHub's login is found for a project's ticket sources; the machine's by default. */
  credentials?: Credentials;
  /** Reads a project's tickets from GitHub and Jira (src/core/tickets/read.ts); one is made when not given. */
  tickets?: TicketReader;
  /** How the session behind a connection is found (the Inbox's marks); tests hand their own. */
  findSession?: FindSession;
  /** The built UI; defaults to web/dist. */
  webRoot?: string;
  heartbeatMs?: number;
  /** Reads transcripts for /api/sessions/:id/activity; one is made when not given. */
  indexer?: Indexer;
  /** Reads pull requests and work items from their providers; one is made when not given. */
  sync?: ProviderSync;
  /** Where the Skills page looks for skills (src/core/skills.ts); this machine's when not given. */
  skillPlaces?: () => SkillPlaces;
  /** The token the Skills page's changes must carry; the per-install terminal token when not given. */
  skillToken?: () => string;
  /** What sessions do now, from their hooks (src/server/chat-live.ts); one is made when not given. */
  chat?: ChatLive;
  /** The board access token, which opens the data and the backup from elsewhere; the secrets'. */
  boardToken?: () => string | undefined;
  /** The gate's refusals (src/server/gate.ts), for GET /api/gate; the server passes its own. */
  gateLog?: GateLog;
  /** Slow requests, loop lags and slow tasks (src/server/load-log.ts), on GET /api/gate's `load`. */
  loadLog?: LoadLog;
  /** The plan's limits (src/server/limits.ts), for GET /api/usage/limits; none when not given. */
  planLimits?: PlanLimitsService;
  /** Keep this Mac awake's keeper, for the settings' routes (src/server/awake/keeper.ts). */
  awake?: SettingsRouteOptions['awake'];
  /** Whether the desktop app sends the system notifications (desktop-lease.ts). */
  lease?: DesktopLease;
  /** Finds and sends the system notifications (notices.ts); absent: none are. */
  notices?: SystemNotices;
  /** What reads this computer for GET /api/machine; the system's when not given (tests). */
  machine?: MachineReader;
  /** This machine's load (load-watch.ts); one that never reads when not given. */
  load?: LoadWatch;
  /** The worktrees' routes: what the heavy slot's holders run, and git's stand-ins (tests). */
  worktrees?: Partial<Pick<WorktreeRouteOptions, 'heavy' | 'git'>>;
  /** Whether the desktop app is on this computer; its settings' folder tells when not given. */
  desktopInstalled?: () => boolean;
  /** Where this Vitrine answers itself, remote access's name too (system-routes.ts). */
  own?: SystemRouteOptions['own'];
  /** Where icons' drawings come from (src/core/icon-source.ts); one is made when not given. */
  icons?: IconSource;
  /** Who keeps the places on the map (map-keeper.ts); one that knows no linked computer if not given. */
  map?: () => MapKeeper;
}

const SESSION_ID = /^[\w.-]+$/;
const ITEM_ID = /^\d{1,15}$/;
/** Ids of projects, work items, pull requests and records (UUIDv7). */
const RECORD_ID = /^[\w-]{1,64}$/;
const TASK_TYPE = /^[a-z][a-z0-9-]{0,31}$/;
const NOT_BUILT = 'The Vitrine UI is not built yet: run `bun run build:web` and reload.\n';

type Body = Record<string, unknown>;

async function readBody(c: Context): Promise<Body | null> {
  try {
    const data: unknown = await c.req.json();
    return data && typeof data === 'object' && !Array.isArray(data) ? (data as Body) : null;
  } catch {
    return null;
  }
}

/** Whether the request's Origin, when it sends one, is this server ("null" never is). */
function fromOwnPage(req: Request): boolean {
  const origin = req.headers.get('Origin');
  return !origin || sameOrigin(origin, req.headers.get('Host') ?? new URL(req.url).host);
}

/** A ProviderSyncRequest from a request body, or null when it is not one. */
function parseSyncRequest(body: unknown): ProviderSyncRequest | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const request: ProviderSyncRequest = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === 'all' && typeof value === 'boolean') request.all = value;
    else if (
      (key === 'pullRequestIds' || key === 'workItemIds') &&
      Array.isArray(value) &&
      value.length <= 1000 &&
      value.every((v) => typeof v === 'string' && RECORD_ID.test(v))
    ) {
      request[key] = value;
    } else return null;
  }
  return request;
}

function contentType(path: string): string {
  const mime = store.guessMime(path);
  const textual = mime.startsWith('text/') || mime === 'application/json';
  return textual ? `${mime}; charset=utf-8` : mime;
}

function decodePath(pathname: string): string | null {
  try {
    const path = decodeURIComponent(pathname);
    return path.includes('\0') ? null : path;
  } catch {
    return null;
  }
}

type Range = { start: number; end: number } | 'unsatisfiable' | null;

/** One byte range from a Range header; null when absent or not something we honour. */
function parseRange(header: string | null, size: number): Range {
  const match = header ? /^bytes=(\d*)-(\d*)$/.exec(header.trim()) : null;
  if (!match) return null;
  const [, first = '', last = ''] = match;
  if (first === '' && last === '') return null;
  if (first === '') {
    const suffix = Number(last);
    if (suffix === 0 || size === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(first);
  if (last !== '' && Number(last) < start) return null; // invalid, so ignored
  if (start >= size) return 'unsatisfiable';
  return { start, end: last === '' ? size - 1 : Math.min(Number(last), size - 1) };
}

/** What a browser shows itself, whatever the file holds: a picture that is no drawing, sound, a PDF. */
const SHOWN = /^(?:image\/(?!svg)|video\/|audio\/|application\/pdf\b)/;

/** What a stored file may do once it is opened as a page of its own: never act as this site. */
function storedPolicy(mime: string): string | null {
  // A stored page may run its own scripts.
  if (mime.startsWith('text/html') || mime.startsWith('image/svg')) return 'sandbox allow-scripts';
  // Any other kind of document (XML is one) runs nothing. A PDF's viewer does not open in a sandbox.
  return SHOWN.test(mime) ? null : "default-src 'none'; sandbox";
}

/** A stored file, with Range support. */
function sendStored(c: Context, path: string, download: boolean): Response {
  const size = statSync(path).size;
  const mime = contentType(path);
  const headers = new Headers({
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  });
  const policy = storedPolicy(mime);
  if (policy) headers.set('Content-Security-Policy', policy);
  if (download) {
    const name = basename(path).replace(/["\\\r\n]/g, '_');
    headers.set('Content-Disposition', `attachment; filename="${name}"`);
  }
  const range = parseRange(c.req.header('Range') ?? null, size);
  if (range === 'unsatisfiable') {
    headers.set('Content-Range', `bytes */${size}`);
    headers.set('Content-Length', '0');
    return new Response(null, { status: 416, headers });
  }
  const file = Bun.file(path);
  if (!range) {
    headers.set('Content-Length', String(size));
    return new Response(file, { status: 200, headers });
  }
  headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
  headers.set('Content-Length', String(range.end - range.start + 1));
  return new Response(file.slice(range.start, range.end + 1), { status: 206, headers });
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * What the page may load and who may frame it. Pictures: this server's own (stored files, chat
 * attachments, the icons), `blob:` (a picture just attached, before it is sent) and `data:` (the
 * icons drawn as masks); so nothing a session wrote is fetched from elsewhere as its words are
 * read. Frames: no other site puts the page in one and lures a click onto Allow. Scripts, styles,
 * workers and connections are not named: the page's inline theme script, the terminal's own style
 * elements and the colours' worker would each need an exception.
 */
export const PAGE_POLICY = "img-src 'self' data: blob:; frame-ancestors 'self'";

/** The built files sent so far, by their real path: a name with a hash never changes its content. */
type BuiltFiles = Map<string, Promise<Blob>>;

/** A built file's bytes, read once. A blob's are shared by all answers, where an array is copied for each. */
function builtFile(built: BuiltFiles, path: string): Promise<Blob> {
  let file = built.get(path);
  if (!file) {
    file = Bun.file(path)
      .bytes()
      .then((bytes) => new Blob([bytes]));
    built.set(path, file);
    file.catch(() => built.delete(path));
  }
  return file;
}

/** A file of the built UI; extension-less paths fall back to index.html. */
async function sendUi(c: Context, webRoot: string, built: BuiltFiles): Promise<Response> {
  if (!existsSync(webRoot)) {
    return c.text(NOT_BUILT, 503, { 'Cache-Control': 'no-store' });
  }
  const notFound = () => c.json({ error: 'not found' }, 404);
  const path = decodePath(new URL(c.req.url).pathname);
  if (path === null) return notFound();
  const root = realpathSync(webRoot);
  let target = resolve(root, `.${path}`);
  if (target !== root && !target.startsWith(root + sep)) return notFound();
  if (!isFile(target)) {
    if (extname(path) !== '') return notFound();
    target = resolve(root, 'index.html');
    if (!isFile(target)) return notFound();
  }
  const real = realpathSync(target);
  if (!real.startsWith(root + sep)) return notFound();
  const immutable = path.startsWith('/assets/') && target !== resolve(root, 'index.html');
  const type = contentType(target);
  // A built file goes out as bytes: the time set for the request (serve.ts, route) counts for them,
  // and a line that is to close does so at the end. Given the file itself, Bun 1.3.14 takes the
  // server's own time and leaves such a line open until it is over (slow-line.ts).
  const body = immutable ? await builtFile(built, real) : Bun.file(target);
  return new Response(body, {
    headers: {
      ...(type.startsWith('text/html') ? { 'Content-Security-Policy': PAGE_POLICY } : {}),
      'Content-Type': type,
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/** Answers whose clock (`now`) a page reads (the Activity panel, the now line): always whole. */
const READS_NOW = /^\/api\/(calls\/now|sessions\/[^/]+\/calls)(\/|$)/;
const NOW_FIELD = /"now":\d+/g;

/**
 * A GET's JSON answer carries its version (an ETag over the answer without its clock fields), and
 * a page that already holds that version gets 304 and no body: a look at a busy session's page asks
 * again on every change event, and most answers have not changed. The page keeps what it read in
 * memory (web/src/api/client.ts); `no-store` keeps it out of the browser's cache.
 */
export async function versioned(c: Context): Promise<void> {
  if (c.req.method !== 'GET' || c.res.status !== 200 || READS_NOW.test(c.req.path)) return;
  if (!(c.res.headers.get('Content-Type') ?? '').startsWith('application/json')) return;
  // One kept in memory came with its version (kept-answer.ts).
  if (c.res.headers.has('ETag')) return;
  const text = await c.res.text();
  const etag = `"${Bun.hash(text.replace(NOW_FIELD, '')).toString(36)}"`;
  const headers = new Headers(c.res.headers);
  headers.set('ETag', etag);
  headers.delete('Content-Length');
  c.res =
    // Compressed on its way, an answer's version comes back marked weak (compress.ts).
    c.req.header('If-None-Match')?.replace(/^W\//, '') === etag
      ? new Response(null, { status: 304, headers })
      : new Response(text, { status: 200, headers });
}

/** A page opens its stream well within this of its first answers, on a slow machine too. */
const MISSED_MS = 30_000;

/**
 * Server-Sent Events: `change` when the board should reload, `read` and `draft` for what follows the
 * owner (follow-routes.ts), the heartbeat, and as it opens `missed` when something changed shortly
 * before.
 */
function events(c: Context, hub: ChangeHub, heartbeatMs: number): Response {
  const encoder = new TextEncoder();
  let stop = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const send = (text: string) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          stop();
        }
      };
      const unsubscribe = hub.subscribe((at, sessions, only) =>
        send(
          `event: change\ndata: ${JSON.stringify((only ? { at, sessions, only } : { at, sessions }) satisfies ChangeEvent)}\n\n`,
        ),
      );
      const untold = hub.onTold((name, data) =>
        send(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`),
      );
      const beat = setInterval(() => send(heartbeat(heartbeatMs)), heartbeatMs);
      stop = () => {
        if (!open) return;
        open = false;
        clearInterval(beat);
        unsubscribe();
        untold();
      };
      c.req.raw.signal.addEventListener('abort', () => {
        stop();
        try {
          controller.close();
        } catch {}
      });
      send(`retry: 3000\n: connected\n\n${heartbeat(heartbeatMs)}`);
      // The page asked for its answers before this stream was open: a change in between reached
      // nobody, so the page hears how long ago the last one was.
      const ago = hub.quietFor;
      if (ago !== null && ago <= MISSED_MS) {
        send(`event: missed\ndata: ${JSON.stringify({ ago } satisfies MissedEvent)}\n\n`);
      }
    },
    cancel() {
      stop();
    },
  });
  return new Response(body, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    },
  });
}

export function createApp({
  db,
  hub,
  webRoot = webDir(),
  heartbeatMs = HEARTBEAT_MS,
  indexer = new Indexer({ db, onChange: (ids) => hub.notify(ids) }),
  sync = new ProviderSync(db, { onChange: (ids) => hub.notify(ids) }),
  skillPlaces,
  skillToken,
  worktrees,
  chat = new ChatLive(),
  boardToken = () => secret('boardToken'),
  gateLog = new GateLog(),
  findSession,
  loadLog,
  icons = new IconSource({ allowed: () => getSettings(db).iconFetch !== false }),
  credentials,
  tickets = new TicketReader(credentials ? { credentials } : {}),
  planLimits,
  awake,
  machine = new MachineReader(),
  load,
  lease = new DesktopLease(db),
  notices,
  desktopInstalled = appInstalled,
  own,
  map,
}: AppOptions) {
  const app = new Hono();
  let githubCredentials: Credentials | undefined = credentials;
  app.use('*', releaseHeadBody);

  /** Tells the pages of the item's session. */
  const notifyItem = (itemId: number) => {
    const sessionId = store.itemSessionId(db, itemId);
    hub.notify(sessionId ? [sessionId] : undefined);
  };

  app.use('*', async (c, next) => {
    const { method } = c.req;
    if (method !== 'GET' && method !== 'HEAD' && !fromOwnPage(c.req.raw)) {
      return c.json({ error: 'cross-origin write refused' }, 403);
    }
    await next();
  });

  app.use('/api/*', async (c, next) => {
    await next();
    // An answer that never changes (the icons' drawings, icon-routes.ts) keeps its own caching.
    if (!c.res.headers.get('Cache-Control')?.includes('immutable')) {
      c.res.headers.set('Cache-Control', 'no-store');
    }
    await versioned(c);
  });

  // Before every route: what changes something here is the owner's, not a session's.
  ownerOnlyRoutes(app, findSession, (from, asked, why) =>
    refusedRoute(db, from, asked, why, (ids) => hub.notify(ids)),
  );

  // A session that has moved to another computer is read and changed there: each of its routes here
  // says where, and the way (docs/computers.md, "Moving a session").
  const elsewhere: MiddlewareHandler = async (c, next) => {
    const id = c.req.param('id') ?? '';
    const moved = SESSION_ID.test(id) ? movedOf(db, id) : null;
    if (moved === null) return next();
    return c.json({ error: moved.words, moved } satisfies SessionMovedAnswer, 410);
  };
  app.use('/api/sessions/:id', elsewhere);
  app.use('/api/sessions/:id/*', elsewhere);

  // `?brief=1`: the cards cut to what a phone shows first (src/core/board-brief.ts).
  // Every change event has each page ask again: unchanged, it comes from memory (kept-answer.ts).
  const boards = { whole: new KeptAnswer(), brief: new KeptAnswer() };
  app.get('/api/sessions', (c) => {
    const brief = c.req.query('brief') === '1';
    return inParts('sessions', () =>
      (brief ? boards.brief : boards.whole).respond(c, {
        key: storeVersion(db),
        files: () => store.listSessionsFiles(db),
        clock: true,
        build: () => {
          const cards = store.listSessions(db);
          const inbox = part('inbox', () => inboxSummary(db));
          return {
            answer: {
              host: HOST,
              sessions: brief ? cards.map(briefCard) : cards,
              projects: part('projects', () => allProjectRefs(db)),
              inbox,
              todo: part('to do', () => todoCounts(db)),
            } satisfies Omit<BoardResponse, 'now'>,
            // A notification leaves the recent ones with time alone.
            until: Math.min(...inbox.recent.map((n) => n.latestAt + TOAST_WINDOW_MS)),
          };
        },
      }),
    );
  });

  app.get('/api/events', (c) => events(c, hub, heartbeatMs));

  app.get('/api/sessions/:id', (c) => {
    const id = c.req.param('id');
    const session = SESSION_ID.test(id) ? store.getSession(db, id) : null;
    if (!session) return c.json({ error: 'no such session' }, 404);
    const items = store.sessionItems(db, id);
    const cache = sessionCaches(db, [id]).get(id) ?? null;
    // The wake-ups it asked for, pending, for the Scheduled block (docs/scheduling.md).
    const wakes = openWakesOf(db, id).filter((w) => w.action === 'wake');
    const hosted = wakes[0]?.targetId ? getHosted(db, wakes[0].targetId) : null;
    const asked = openSelfOf(db, id);
    const context =
      wakes.length > 0 ? sessionContext(id, locateTranscript(id, session.cwd), session.cwd) : null;
    const compactions = compactionsOf(db, id);
    return c.json({
      session: {
        ...session,
        cache,
        heavy: heavyMarks(db, [id]).get(id) ?? null,
      },
      items,
      now: Date.now(),
      work: browse.sessionWork(db, id),
      overlaps: overlapsWith(id),
      liveWhere: session.status === 'ended' ? null : whereSoon(readLive().get(id)),
      sections: sessionSections(db, id, items),
      wakeUps: wakes.map((w) => ({
        ...wakeView(w, (other) => getHosted(db, other)?.title ?? null),
        forecast: wakeForecast(w, { state: hosted?.state ?? 'sleeping', cache, context }),
      })),
      selfControl: asked ? selfView(asked) : null,
      carryOns: carryOnViews(db, id, Date.now()),
      long: longModeOf(db, id),
      ...threadFacts(db, id),
      ...freshFacts(db, id),
      ...(compactions ? { compactions } : {}),
    } satisfies SessionResponse);
  });

  app.get('/api/sessions/:id/work', (c) => {
    const id = c.req.param('id');
    const session = SESSION_ID.test(id) ? store.getSession(db, id) : null;
    if (!session) return c.json({ error: 'no such session' }, 404);
    return c.json({
      sessionId: id,
      ...browse.sessionWork(db, id),
      now: Date.now(),
    } satisfies SessionWorkResponse);
  });

  app.get('/api/sessions/:id/activity', (c) => {
    const id = c.req.param('id');
    const session = SESSION_ID.test(id) ? store.getSession(db, id) : null;
    if (!session) return c.json({ error: 'no such session' }, 404);
    const status = indexer.request(id, session.cwd);
    return c.json(getActivity(db, id, status) satisfies ActivityResponse);
  });

  app.patch('/api/sessions/:id', async (c) => {
    const id = c.req.param('id');
    if (!SESSION_ID.test(id)) return c.json({ error: 'no such session' }, 404);
    const body = await readBody(c);
    const patch: SessionPatch = {};
    let valid = body !== null;
    for (const key of ['summary', 'ticket', 'prUrl', 'name'] as const) {
      const value = body?.[key];
      if (typeof value === 'string') patch[key] = value;
      else if (value !== undefined) valid = false;
    }
    for (const key of ['archived', 'pinned'] as const) {
      const value = body?.[key];
      if (typeof value === 'boolean') patch[key] = value;
      else if (value !== undefined) valid = false;
    }
    const cover = body?.coverItemId;
    if (cover === null || (typeof cover === 'number' && Number.isSafeInteger(cover))) {
      patch.coverItemId = cover;
    } else if (cover !== undefined) valid = false;
    const taskType = body?.taskType;
    if (taskType === null || (typeof taskType === 'string' && TASK_TYPE.test(taskType))) {
      patch.taskType = taskType;
    } else if (taskType !== undefined) valid = false;
    if (!valid) return c.json({ error: 'expected a JSON object of session fields' }, 400);
    const { pinned, coverItemId, taskType: type, archived, ...fields } = patch;
    const result = atomic(db, () => {
      if (!store.getSession(db, id)) return 'no-session';
      if (coverItemId !== undefined) {
        const cover = store.setCover(db, id, coverItemId);
        if (cover !== 'ok') return cover;
      }
      store.setSession(db, id, fields);
      if (pinned !== undefined) store.setPinned(db, id, pinned);
      if (type !== undefined) store.setTaskType(db, id, type, 'owner');
      return 'ok';
    });
    if (result === 'no-session') return c.json({ error: 'no such session' }, 404);
    if (result === 'not-a-picture') {
      return c.json({ error: 'coverItemId: an image or video of this session' }, 400);
    }
    // Archived with the Vitrine terminal that runs it, which goes to sleep (src/server/lifecycle.ts).
    if (archived !== undefined) await archiveSessions(db, [id], archived);
    hub.notify([id]);
    return c.json({ ok: true });
  });

  app.post('/api/sessions/:id/viewed', (c) => {
    const id = c.req.param('id');
    const viewedAt = SESSION_ID.test(id) ? store.markViewed(db, id) : null;
    if (viewedAt === null) return c.json({ error: 'no such session' }, 404);
    hub.notify([id]);
    return c.json({ ok: true, viewedAt } satisfies ViewedResponse);
  });

  app.put('/api/sessions/:id/order', async (c) => {
    const id = c.req.param('id');
    if (!SESSION_ID.test(id)) return c.json({ error: 'no such session' }, 404);
    const ids = (await readBody(c))?.itemIds;
    if (
      !Array.isArray(ids) ||
      !ids.every((n) => typeof n === 'number' && Number.isSafeInteger(n))
    ) {
      return c.json({ error: 'expected { itemIds: [ids] }' }, 400);
    }
    const result = store.reorderItems(db, id, ids);
    if (result === 'no-session') return c.json({ error: 'no such session' }, 404);
    if (result === 'stale') {
      return c.json({ error: "itemIds must name each of the session's items once" }, 409);
    }
    hub.notify([id]);
    return c.json({ ok: true });
  });

  // Rename, for a session Vitrine runs and one only on the board (src/daemon/rename.ts).
  app.put('/api/sessions/:id/title', async (c) => {
    const id = c.req.param('id');
    if (!SESSION_ID.test(id)) return c.json({ error: 'no such session' }, 404);
    const title = (await readBody(c))?.title;
    if (title !== null && typeof title !== 'string') {
      return c.json({ error: 'expected { title: string | null }' }, 400);
    }
    let done: SessionTitleResponse | null;
    try {
      done = await renameSession(db, id, title);
    } catch (error) {
      // The daemon's refusal says why in words, as the Sessions page's own endpoints answer it.
      const status = error instanceof DaemonError ? error.status : 500;
      if (status !== 400 && status !== 404 && status !== 409 && status !== 503) throw error;
      return c.json({ error: (error as Error).message }, status);
    }
    if (!done) return c.json({ error: 'no such session' }, 404);
    hub.notify(done.sessionId ? [done.sessionId] : undefined);
    return c.json(done satisfies SessionTitleResponse);
  });

  app.patch('/api/items/:id', async (c) => {
    const id = c.req.param('id');
    if (!ITEM_ID.test(id)) return c.json({ error: 'no such item' }, 404);
    const body = await readBody(c);
    const patch: ItemPatch = {};
    let valid = body !== null;
    for (const key of ['title', 'caption'] as const) {
      const value = body?.[key];
      if (typeof value === 'string') patch[key] = value;
      else if (value !== undefined) valid = false;
    }
    const section = body?.section;
    if (typeof section === 'string' || section === null) patch.section = section;
    else if (section !== undefined) valid = false;
    if (!valid) return c.json({ error: 'expected a JSON object of item fields' }, 400);
    if (!store.patchItem(db, Number(id), patch)) return c.json({ error: 'no such item' }, 404);
    notifyItem(Number(id));
    return c.json({ ok: true });
  });

  app.post('/api/items/:id/move', async (c) => {
    const id = c.req.param('id');
    if (!ITEM_ID.test(id)) return c.json({ error: 'no such item' }, 404);
    const body = await readBody(c);
    const move: ItemMove = {};
    let valid = body !== null && Object.keys(body).length > 0;
    for (const key of Object.keys(body ?? {})) {
      if (key !== 'section' && key !== 'beforeId') valid = false;
    }
    const section = body?.section;
    if (typeof section === 'string' || section === null) move.section = section;
    else if (section !== undefined) valid = false;
    const before = body?.beforeId;
    if (before === null || (typeof before === 'number' && Number.isSafeInteger(before))) {
      move.beforeId = before;
    } else if (before !== undefined) valid = false;
    if (!valid) return c.json({ error: 'expected { section?, beforeId? }' }, 400);
    const result = store.moveItem(db, Number(id), move);
    if (result === 'no-item') return c.json({ error: 'no such item' }, 404);
    if (result === 'bad-before') {
      return c.json({ error: 'beforeId: another item on the same page' }, 400);
    }
    notifyItem(Number(id));
    return c.json({ ok: true });
  });

  // Removing an item moves it to the trash; its files stay until a purge.
  app.delete('/api/items/:id', (c) => {
    const id = c.req.param('id');
    const ok = ITEM_ID.test(id) && store.trashItem(db, Number(id));
    if (ok) notifyItem(Number(id));
    return c.json({ ok });
  });

  app.post('/api/items/:id/restore', (c) => {
    const id = c.req.param('id');
    if (!ITEM_ID.test(id) || !store.restoreItem(db, Number(id))) {
      return c.json({ error: 'no such item in the trash' }, 404);
    }
    notifyItem(Number(id));
    return c.json({ ok: true });
  });

  app.get('/api/trash', (c) =>
    c.json({
      items: store.trashedItems(db),
      retentionDays: getSettings(db).trashRetentionDays,
      now: Date.now(),
    } satisfies TrashResponse),
  );

  app.delete('/api/trash/:id', (c) => {
    const id = c.req.param('id');
    const sessionId = ITEM_ID.test(id) ? store.itemSessionId(db, Number(id)) : null;
    if (!ITEM_ID.test(id) || !store.purgeItem(db, Number(id))) {
      return c.json({ error: 'no such item in the trash' }, 404);
    }
    hub.notify(sessionId ? [sessionId] : undefined);
    return c.json({ ok: true });
  });

  app.delete('/api/trash', (c) => {
    const purged = store.purgeTrash(db);
    hub.notify();
    return c.json({ ok: true, purged });
  });

  // ---------------------------------------------------------------- settings

  settingsRoutes(app, db, {
    notify: () => {
      lease.settle(); // who notifies follows its settings at once
      hub.notify();
    },
    ...(awake ? { awake } : {}),
  });
  inboxRoutes(app, db, { notify: (sessions) => hub.notify(sessions) });
  reminderRoutes(app, db, { notify: () => hub.notify() });
  suggestionRoutes(app, db, { notify: (sessions) => hub.notify(sessions) });
  blockedRoutes(app, db); // what was refused, and what blocks (blocked-routes.ts)
  neverRunRoutes(app); // whether the never-run list's hook is in place (never-run-routes.ts)
  longRoutes(app, db, { notify: (sessions) => hub.notify(sessions) }); // a long-living session's memory
  usageRoutes(app, db, { indexer, ...(planLimits ? { limits: planLimits } : {}) });
  iconRoutes(app, db, icons, { notify: (sessions) => hub.notify(sessions) });

  // -------------------------------------------------- heavy slot: what is heavy

  /** The configuration, and whether Claude Code's settings hold the slot's hook. */
  const slotConfig = () => {
    const config = readConfig();
    return configView(
      config,
      slotHookStatus(join(claudeDir(), 'settings.json')),
      slotCount(config.count, lastMeasured()),
    ) satisfies SlotConfigResponse;
  };

  app.get('/api/slot/config', (c) => c.json(slotConfig()));

  app.patch('/api/slot/config', async (c) => {
    try {
      const before = readConfig();
      const after = patchConfig(before, await readBody(c));
      writeConfig(after);
      // The instructions' line about the slot follows its switch (src/hooks/follow-settings.ts).
      if (before.enabled !== after.enabled) {
        for (const line of followSlot(after.enabled, getSettings(db)))
          console.log(`vitrine: ${line}`);
      }
    } catch (error) {
      if (error instanceof SlotConfigError) return c.json({ error: error.message }, 400);
      throw error;
    }
    hub.notify();
    return c.json(slotConfig());
  });

  // ------------------------------------------------------------ work records

  /** Runs a record write: 400 on bad input, 404 when `fn` finds nothing. */
  const recordWrite = (
    c: Context,
    fn: () => ReturnType<typeof updateRecord>,
    status: 200 | 201,
  ) => {
    try {
      const record = fn();
      if (!record) return c.json({ error: 'not found' }, 404);
      hub.notify([record.sessionId]);
      return c.json({ record } satisfies RecordResponse, status);
    } catch (error) {
      if (error instanceof RecordError) return c.json({ error: error.message }, 400);
      throw error;
    }
  };

  app.post('/api/sessions/:id/records', async (c) => {
    const id = c.req.param('id');
    if (!SESSION_ID.test(id)) return c.json({ error: 'no such session' }, 404);
    const body = await readBody(c);
    return recordWrite(c, () => createRecord(db, id, body, 'owner'), 201);
  });

  /** The owner's word on a record (its state, an answer, "Looks right"), with where they gave it. */
  const fromHere = (c: Context, body?: Record<string, unknown> | null): WriteOptions =>
    body && !['state', 'answer', 'ownerWord'].some((key) => key in body)
      ? {}
      : { internal: { sentFrom: sentFrom(c, db) } };

  app.patch('/api/records/:id', async (c) => {
    const id = c.req.param('id');
    if (!RECORD_ID.test(id)) return c.json({ error: 'not found' }, 404);
    const body = await readBody(c);
    return recordWrite(c, () => updateRecord(db, id, body, 'owner', fromHere(c, body)), 200);
  });

  app.post('/api/records/:id/close', async (c) => {
    const id = c.req.param('id');
    if (!RECORD_ID.test(id)) return c.json({ error: 'not found' }, 404);
    const body = await readBody(c);
    return recordWrite(c, () => closeRecord(db, id, body, 'owner', fromHere(c)), 200);
  });

  app.get('/api/records/:id/versions', (c) => {
    const id = c.req.param('id');
    const versions = RECORD_ID.test(id) ? listVersions(db, id) : null;
    if (!versions) return c.json({ error: 'not found' }, 404);
    return c.json({ recordId: id, versions } satisfies RecordVersionsResponse);
  });

  // ------------------------------------------------------------------- to do

  app.get('/api/todo', (c) => {
    const view = c.req.query('view') ?? 'open';
    if (view !== 'open' && view !== 'closed') {
      return c.json({ error: 'view: open or closed' }, 400);
    }
    return c.json({
      ...listTodo(db, view),
      ...(view === 'open' ? { dialogs: waitingDialogs(db) } : {}),
    } satisfies TodoResponse);
  });

  /** The record ids a To do write names, 1 to 1,000 of them; null for anything else. */
  const todoIds = (ids: unknown): string[] | null =>
    Array.isArray(ids) &&
    ids.length > 0 &&
    ids.length <= 1000 &&
    ids.every((id): id is string => typeof id === 'string' && RECORD_ID.test(id))
      ? ids
      : null;

  app.post('/api/todo/close', async (c) => {
    const body = await readBody(c);
    const ids = todoIds(body?.ids);
    const state = body?.state;
    if (
      !ids ||
      (state !== 'done' && state !== 'dropped') ||
      Object.keys(body ?? {}).some((key) => key !== 'ids' && key !== 'state')
    ) {
      return c.json({ error: 'expected { ids: [record ids], state: done or dropped }' }, 400);
    }
    const result = closeTodo(db, ids, state, 'owner', fromHere(c));
    if (result.sessions.length > 0) hub.notify(result.sessions);
    return c.json({ closed: result.closed, ids: result.ids } satisfies TodoCloseResponse);
  });

  app.post('/api/todo/reopen', async (c) => {
    const body = await readBody(c);
    const ids = todoIds(body?.ids);
    if (!ids || Object.keys(body ?? {}).some((key) => key !== 'ids')) {
      return c.json({ error: 'expected { ids: [record ids] }' }, 400);
    }
    const result = reopenTodo(db, ids);
    if (result.sessions.length > 0) hub.notify(result.sessions);
    return c.json(result satisfies TodoReopenResponse);
  });

  // Later: the owner puts items off until a time, and brings them back before it.
  app.post('/api/todo/later', async (c) => {
    const body = await readBody(c);
    const ids = todoIds(body?.ids);
    const until = body?.until;
    if (
      !ids ||
      typeof until !== 'number' ||
      !Number.isInteger(until) ||
      Object.keys(body ?? {}).some((key) => key !== 'ids' && key !== 'until')
    ) {
      return c.json({ error: 'expected { ids: [record ids], until: epoch ms }' }, 400);
    }
    const now = Date.now();
    if (until <= now || until > now + 366 * DAY_MS) {
      return c.json({ error: 'until: a time ahead, at most a year' }, 400);
    }
    const moved = putOffTodo(db, ids, until, now);
    if (moved.sessions.length > 0) hub.notify(moved.sessions);
    return c.json({ later: moved.ids.length, ...moved } satisfies TodoLaterResponse);
  });

  app.post('/api/todo/back', async (c) => {
    const body = await readBody(c);
    const ids = todoIds(body?.ids);
    if (!ids || Object.keys(body ?? {}).some((key) => key !== 'ids')) {
      return c.json({ error: 'expected { ids: [record ids] }' }, 400);
    }
    const moved = bringBackTodo(db, ids);
    if (moved.sessions.length > 0) hub.notify(moved.sessions);
    return c.json({ back: moved.ids.length, ...moved } satisfies TodoBackResponse);
  });

  // The owner's Leave it for what Vitrine did not do by itself: a missed run, a held carry-on.
  app.post('/api/todo/leave', async (c) => {
    const body = await readBody(c);
    const key = body?.key;
    if (typeof key !== 'string' || !/^[\w-]{1,20}:[\w-]{1,64}$/.test(key)) {
      return c.json({ error: 'expected { key: the entry’s key }' }, 400);
    }
    if (!leaveAutomation(db, key)) {
      return c.json({ error: 'nothing of that key waits to be left' }, 404);
    }
    hub.notify();
    return c.json({ ok: true } satisfies TodoLeaveResponse);
  });

  app.post('/api/todo/close-older', async (c) => {
    const body = await readBody(c);
    const days = body?.days;
    if (
      typeof days !== 'number' ||
      !Number.isInteger(days) ||
      days < 1 ||
      days > 3650 ||
      Object.keys(body ?? {}).some((key) => key !== 'days')
    ) {
      return c.json({ error: 'days: a whole number of days from 1 to 3650' }, 400);
    }
    const result = closeOlder(db, days);
    if (result.sessions.length > 0) hub.notify(result.sessions);
    return c.json({ closed: result.closed, ids: result.ids } satisfies TodoCloseResponse);
  });

  // -------------------------------------------------------------- work model

  const projectFilter = (c: Context) => {
    const project = c.req.query('project');
    return project && RECORD_ID.test(project) ? { projectId: project } : {};
  };

  app.get('/api/projects', (c) =>
    c.json({ projects: browse.listProjects(db), now: Date.now() } satisfies ProjectsResponse),
  );

  app.get('/api/projects/:id', (c) => {
    const id = c.req.param('id');
    const found = RECORD_ID.test(id) ? browse.getProject(db, id) : null;
    if (!found) return c.json({ error: 'no such project' }, 404);
    return c.json({ ...found, now: Date.now() } satisfies ProjectResponse);
  });

  // Where the New session dialog's Ticket field searches for the project (ticket-sources.ts),
  // with whether its repository's host has a login (the command's asked through the cached helper)
  // and as whom.
  const loginKnown = async (id: string): Promise<ForgeLoginKnown | null> => {
    const plan = sourcePlan(db, id, []);
    const forge = plan?.github.host ? 'github' : 'gitlab';
    const host = plan?.[forge].host;
    if (!host) return null;
    githubCredentials ??= machineCredentials();
    const found = await githubCredentials[forge](host);
    return {
      found: found !== null,
      account: found?.account ?? lastCheck(forge, host)?.account ?? null,
    };
  };
  const ticketSources = async (id: string) =>
    RECORD_ID.test(id)
      ? (sourcePlan(db, id, jiraSites(), await loginKnown(id))?.view ?? null)
      : null;
  app.get('/api/projects/:id/ticket-sources', async (c) => {
    const view = await ticketSources(c.req.param('id'));
    if (!view) return c.json({ error: 'no such project' }, 404);
    return c.json(view satisfies ProjectTicketSourcesResponse);
  });

  app.put('/api/projects/:id/ticket-sources', async (c) => {
    const id = c.req.param('id');
    if (!RECORD_ID.test(id) || !sourcePlan(db, id, [])) {
      return c.json({ error: 'no such project' }, 404);
    }
    const settings = parseSources((await readBody(c)) ?? {}, storedSources(db, c.req.param('id')));
    if (typeof settings === 'string') return c.json({ error: settings }, 400);
    saveSources(db, id, settings);
    return c.json((await ticketSources(id)) satisfies ProjectTicketSourcesResponse | null);
  });

  // Its tickets by status, as last read and read anew (ticket-board-routes.ts).
  ticketBoardRoutes(app, db, { reader: tickets, notify: () => hub.notify() });

  app.get('/api/work-items', (c) =>
    c.json({
      workItems: browse.listWorkItems(db, projectFilter(c)),
      now: Date.now(),
    } satisfies WorkItemsResponse),
  );

  app.get('/api/work-items/:id', (c) => {
    const id = c.req.param('id');
    const found = RECORD_ID.test(id) ? browse.getWorkItem(db, id) : null;
    if (!found) return c.json({ error: 'no such work item' }, 404);
    return c.json({ ...found, now: Date.now() } satisfies WorkItemResponse);
  });

  // Remove a work item for good from its page (Mac-only): its links go, the sessions and pull
  // requests stay, and a mention does not make it again (src/core/removal.ts).
  app.delete('/api/work-items/:id', (c) => {
    const id = c.req.param('id');
    const removed = RECORD_ID.test(id) ? removeWorkItem(db, id) : null;
    if (!removed) return c.json({ error: 'no such work item' }, 404);
    hub.notify();
    return c.json({ removed } satisfies WorkItemRemovalResponse);
  });

  app.get('/api/pull-requests', (c) =>
    c.json({
      pullRequests: browse.listPullRequests(db, projectFilter(c)),
      now: Date.now(),
    } satisfies PullRequestsResponse),
  );

  app.get('/api/pull-requests/:id', (c) => {
    const id = c.req.param('id');
    const found = RECORD_ID.test(id) ? browse.getPullRequest(db, id) : null;
    if (!found) return c.json({ error: 'no such pull request' }, 404);
    return c.json({ ...found, now: Date.now() } satisfies PullRequestResponse);
  });

  // ------------------------------------------------------------ provider sync

  app.get('/api/providers', async (c) => c.json((await sync.status()) satisfies ProvidersResponse));

  app.post('/api/providers/sync', async (c) => {
    const text = await c.req.text();
    let body: unknown = {};
    try {
      body = text.trim() ? JSON.parse(text) : {};
    } catch {
      body = null;
    }
    const request = parseSyncRequest(body);
    if (!request) {
      return c.json(
        { error: 'expected { all?: boolean, pullRequestIds?: [], workItemIds?: [] }' },
        400,
      );
    }
    if (sync.running) return c.json({ error: 'a sync is running; try again shortly' }, 409);
    const run = await sync.run(request, 'manual');
    return c.json({ run } satisfies ProviderSyncResponse);
  });

  // ------------------------------------------------------------ data browser

  const data: DataSource = new SqliteData(db.sqlite.filename);

  // The whole store, every row of it: never for a page of another site, and only from this
  // machine (a loopback peer without proxy headers) or with the board access token.
  for (const path of ['/api/data/*', '/api/backup']) {
    app.use(path, async (c, next) => {
      const no = writeRefused(c, boardToken, 'the data and the backup open');
      if (no) return c.json({ error: no }, 403);
      await next();
    });
  }

  app.get('/api/data/tables', (c) => {
    const files = data.files();
    return c.json({
      dialect: data.dialect,
      bytes: files.total,
      files: { main: files.main, wal: files.wal, shm: files.shm },
      tables: data.tables(),
      now: Date.now(),
    } satisfies DataTablesResponse);
  });

  app.get('/api/data/tables/:table/rows', (c) => {
    const name = c.req.param('table');
    const table = data.table(name);
    if (!table) return c.json({ error: 'no such table' }, 404);
    try {
      const query = parseRowsQuery(new URL(c.req.url).searchParams, table);
      let found = data.rows(name, query) ?? { rows: [], total: 0 };
      // Past the last row: the last page, and say so.
      const page = pageOf(query.offset, query.limit, found.total);
      if (page.offset !== query.offset) {
        found = data.rows(name, { ...query, offset: page.offset }) ?? found;
      }
      return c.json({
        table: name,
        columns: table.columns,
        rows: found.rows,
        total: found.total,
        limit: query.limit,
        offset: page.offset,
        sort: query.sort,
        dir: query.dir,
        page: page.page,
        pages: page.pages,
        now: Date.now(),
      } satisfies DataRowsResponse);
    } catch (error) {
      if (error instanceof DataError) return c.json({ error: error.message }, 400);
      throw error;
    }
  });

  app.get('/api/data/tables/:table/row', (c) => {
    const name = c.req.param('table');
    const table = data.table(name);
    if (!table) return c.json({ error: 'no such table' }, 404);
    const key = Object.fromEntries(new URL(c.req.url).searchParams);
    const found = data.row(name, key);
    if (!found) return c.json({ error: 'no such row' }, 404);
    return c.json({
      table: name,
      columns: table.columns,
      ...found,
      now: Date.now(),
    } satisfies DataRowResponse);
  });

  app.post('/api/data/query', async (c) => {
    const body = await readBody(c);
    const sql = body?.sql;
    const limit = body?.limit ?? QUERY_ROWS_DEFAULT;
    if (
      typeof sql !== 'string' ||
      typeof limit !== 'number' ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > QUERY_ROWS_MAX
    ) {
      return c.json({ error: `expected { sql, limit?: 1-${QUERY_ROWS_MAX} }` }, 400);
    }
    const checked = checkStatement(sql, (statement) => data.syntaxError(statement));
    if ('error' in checked) return c.json({ error: checked.error }, 400);
    const outcome = await queryInChild(sql, limit, { db: db.sqlite.filename });
    if (!outcome.ok) return c.json({ error: outcome.error }, outcome.status);
    const { ok: _, ...answer } = outcome;
    return c.json({ ...answer, now: Date.now() } satisfies DataQueryResponse);
  });

  // -------------------------------------------------------- storage and backup

  // What the gate refused since the server started, by name (`vitrine doctor`).
  app.get('/api/gate', (c) =>
    c.json({
      ...gateLog.summary(),
      ...(loadLog ? { load: loadLog.summary() } : {}),
      traceOverAt: traceOverAt() ?? undefined,
    } satisfies GateResponse),
  );

  app.get('/api/storage', (c) => c.json(storageReport(db) satisfies StorageResponse));

  app.get('/api/backup', (c) => {
    const headers = (at: number) => ({
      'Content-Type': 'application/x-tar',
      'Content-Disposition': `attachment; filename="${backupName(at)}"`,
      'X-Content-Type-Options': 'nosniff',
    });
    // A HEAD gets the headers alone (its length is known only once a snapshot is taken), and a
    // request already given up gets nothing: neither takes a snapshot.
    const { signal } = c.req.raw;
    if (c.req.method === 'HEAD' || signal.aborted)
      return new Response(null, { headers: headers(Date.now()) });
    const { snap, stream } = backupStream(db, homeDir(), signal);
    return new Response(stream, {
      headers: { ...headers(snap.manifest.createdAt), 'Content-Length': String(snap.size) },
    });
  });

  // ------------------------------------------------------------ native state

  /** The session named in the path, its transcript read a step further. */
  const indexed = (c: Context): { session: Session; status: IndexStatus } | null => {
    const id = c.req.param('id') ?? '';
    const session = SESSION_ID.test(id) ? store.getSession(db, id) : null;
    if (!session) return null;
    return { session, status: indexer.request(id, session.cwd) };
  };
  const noSession = (c: Context) => c.json({ error: 'no such session' }, 404);

  app.get('/api/sessions/:id/plan', (c) => {
    const found = indexed(c);
    if (!found) return noSession(c);
    return c.json(sessionPlan(db, found.session, found.status.state) satisfies PlanResponse);
  });

  app.get('/api/sessions/:id/decisions', (c) => {
    const found = indexed(c);
    if (!found) return noSession(c);
    const { session, status } = found;
    return c.json({
      sessionId: session.id,
      state: status.state,
      needs: needsYou(db, session),
      decisions: sessionDecisions(db, session),
      now: Date.now(),
    } satisfies DecisionsResponse);
  });

  app.get('/api/sessions/:id/report', (c) => {
    const found = indexed(c);
    if (!found) return noSession(c);
    return c.json(sessionReport(db, found.session.id, found.status.state) satisfies ReportResponse);
  });

  app.get('/api/sessions/:id/usage', (c) => {
    const found = indexed(c);
    if (!found) return noSession(c);
    return c.json(
      sessionUsage(db, found.session.id, found.status.state) satisfies SessionUsageResponse,
    );
  });

  app.get('/api/sessions/:id/diff', async (c) => {
    const found = indexed(c);
    if (!found) return noSession(c);
    const since = c.req.query('since');
    if (since) return reviewAnswer(c, () => diffSince(db, found.session.id, since));
    return c.json((await sessionDiff(db, found.session.id)) satisfies DiffResponse);
  });

  app.get('/api/sessions/:id/diff/file', async (c) => {
    const found = indexed(c);
    if (!found) return noSession(c);
    const path = c.req.query('path');
    if (!path) return c.json({ error: 'expected ?path=' }, 400);
    const uncommitted = c.req.query('uncommitted') === '1';
    const repository = c.req.query('repository') || null;
    const since = c.req.query('since');
    if (since) {
      return reviewAnswer(c, () => fileDiffSince(db, found.session.id, since, path, repository));
    }
    return c.json(
      (await sessionFileDiff(
        db,
        found.session.id,
        path,
        uncommitted,
        repository,
      )) satisfies FileDiffResponse,
    );
  });

  reviewRoutes(app, db, { notify: (id) => hub.notify([id]) });

  /** ?from=&to= as local days: today by default, `to` defaulting to `from`. */
  const dayRange = (c: Context): { from: string; to: string } | null => {
    const from = c.req.query('from') || dayOf(Date.now());
    const to = c.req.query('to') || from;
    const days = daysBetween(from, to, MAX_RANGE_DAYS);
    return days && days.length <= MAX_RANGE_DAYS ? { from, to } : null;
  };
  const badRange = (c: Context) =>
    c.json({ error: `from and to: YYYY-MM-DD, from first, at most ${MAX_RANGE_DAYS} days` }, 400);

  app.get('/api/usage', (c) => {
    const range = dayRange(c);
    if (!range) return badRange(c);
    const by = c.req.query('by') ?? 'day';
    if (by !== 'day' && by !== 'project' && by !== 'workItem') {
      return c.json({ error: 'by: day, project or workItem' }, 400);
    }
    const whole = (name: string, min: number, max: number): number | null | undefined => {
      const raw = c.req.query(name);
      if (raw === undefined || raw === '') return null;
      const n = Number(raw);
      return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
    };
    const limit = whole('limit', 1, USAGE_ROWS_MAX);
    const offset = whole('offset', 0, Number.MAX_SAFE_INTEGER);
    if (limit === undefined || offset === undefined) {
      return c.json({ error: `limit: 1 to ${USAGE_ROWS_MAX}; offset: 0 or more` }, 400);
    }
    return c.json(
      usageRollup(db, range.from, range.to, by satisfies UsageGroupBy, {
        limit,
        offset: offset ?? 0,
      }) satisfies UsageRollupResponse,
    );
  });

  app.get('/api/days', (c) => {
    const range = dayRange(c);
    if (!range) return badRange(c);
    return c.json(dayView(db, range.from, range.to) satisfies DaysResponse);
  });

  const SEARCH_KINDS = new Set<string>([
    'session',
    'prompt',
    'report',
    'workItem',
    'item',
    'note',
    'file',
    'record',
  ]);

  app.get('/api/search', (c) => {
    const query = (c.req.query('q') ?? '').slice(0, 500);
    const kind = c.req.query('kind');
    if (kind !== undefined && !SEARCH_KINDS.has(kind))
      return c.json({ error: 'unknown kind' }, 400);
    const limit = Number(c.req.query('limit') ?? 30);
    const engine = searchEngine(db);
    return c.json({
      query,
      hits: engine.search(query, {
        kind: kind as SearchKind | undefined,
        limit: Number.isFinite(limit) ? limit : 30,
      }),
      engine: engine.engine,
      now: Date.now(),
    } satisfies SearchResponse);
  });

  // ------------------------------------------------------------ tool calls

  callRoutes(app, db);
  guideRoutes(app); // the Guide page
  machineRoutes(app, db, { reader: machine, awake });
  const ownMap = new MapKeeper({ db, notify: () => hub.notify(undefined, ['map']) });
  mapRoutes(app, db, map ?? (() => ownMap)); // where each session stands on the map
  loadRoutes(app, load ?? new LoadWatch({ db }));
  // What a session asks the desktop app to do, and the owner's answer.
  const runs = new SavedRuns();
  const desktop = { open: () => lease.open(), installed: desktopInstalled };
  systemRoutes(app, db, {
    findSession,
    machine,
    app: desktop,
    own,
    notify: (sessions) => hub.notify(sessions),
    runs,
  });
  // The owner's saved actions, which the desktop app runs.
  savedRoutes(app, db, {
    machine,
    app: desktop,
    runs,
    notify: (sessions) => hub.notify(sessions),
  });
  // What the desktop app asks for its window, its menu bar item and its notifications.
  desktopRoutes(app, db, {
    live: chat,
    lease,
    machine,
    runs,
    notices,
    notify: (sessions) => hub.notify(sessions),
  });
  if (notices) noticeRoutes(app, db, notices);
  chatRoutes(app, db, chat, { secret: hookSecret }); // the chat view and its hooks (chat-routes.ts)

  // ------------------------------------------------------------------ skills

  skillRoutes(app, db, skillPlaces, { token: skillToken });

  // ------------------------------------------------------- project sections

  sectionRoutes(app, db, { token: skillToken, notify: () => hub.notify() });
  // A project's worktrees: what may go, how large, who else changes the same files.
  worktreeRoutes(app, db, { token: skillToken, notify: () => hub.notify(), ...worktrees });

  app.all('/api/*', (c) => c.json({ error: 'not found' }, 404));

  app.get('/files/*', (c) => {
    const path = decodePath(new URL(c.req.url).pathname);
    const key = path?.startsWith('/files/') ? path.slice('/files/'.length) : null;
    const target = key ? store.objectPath(key) : null;
    if (!target || !isFile(target)) return c.json({ error: 'not found' }, 404);
    return sendStored(c, target, c.req.query('download') === '1');
  });

  const built: BuiltFiles = new Map();
  app.get('*', (c) => sendUi(c, webRoot, built));

  app.notFound((c) => c.json({ error: 'not found' }, 404));
  app.onError((error, c) => internalError(c, error));

  return app;
}
