// The web server's bridge to the session daemon: REST endpoints for hosted sessions and a
// WebSocket per open terminal, relayed to the daemon's socket. The contract is documented in
// src/shared/types.ts (hosted sessions).
//
// Typing into a terminal runs commands as the owner, so every request, past the server's gate
// (src/server/gate.ts: Host names this server; Origin, when sent, is this server), must:
//   - reach a server bound to loopback, or one with a board access token configured (otherwise
//     the feature is off);
//   - come from this server's own pages: Origin, when sent, is this server (always required on
//     the WebSocket), and a browser's Sec-Fetch-Site is same-origin or none;
//   - come from this machine directly (a loopback peer, no proxy headers), or carry the board
//     access token;
//   - carry the per-install terminal token (<data>/terminals/token), which only this server's
//     own pages can read, from GET /api/hosted-sessions/token.
// The helper's endpoints (/api/helper, src/server/helper/) live here too, for the same checks: a
// message spends the owner's usage and can change their settings. So do the master agent's
// (/api/master, src/server/master/), which act on sessions. So do Settings' Jira
// connections (/api/connections, connection-routes.ts), which take an API token.
import { isAbsolute, resolve } from 'node:path';
import { type Context, Hono } from 'hono';
import { refusedRoute } from '../core/blocked-notices.ts';
import { CloneError } from '../core/clone.ts';
import { type Db, storeVersion } from '../core/db.ts';
import { recordDeviceAction, recordDeviceOpening } from '../core/devices.ts';
import { LOOPBACK_NAMES } from '../core/host-names.ts';
import {
  findHosted,
  HostedError,
  hasTerminal,
  listHosted,
  toHosted,
  withSdkStatus,
} from '../core/hosted.ts';
import { boardFactsFiles, withBoardFacts } from '../core/hosted-rows.ts';
import { forgetDraft } from '../core/kept-drafts.ts';
import { dropForRemoved } from '../core/lifecycle.ts';
import { setLimitSwitch } from '../core/limit-wake.ts';
import { checkedPurpose, LongError, makeLong } from '../core/long/memory.ts';
import type { ImapOptions } from '../core/mail/imap.ts';
import { forgetReadMark, listReadMarks } from '../core/read-marks.ts';
import { repliesOf } from '../core/replies.ts';
import { GitHubAccess } from '../core/repositories.ts';
import { resumableList } from '../core/resumable.ts';
import { searchResumable } from '../core/resume-search.ts';
import { secret } from '../core/secrets.ts';
import { noteElsewhere, noteTyped, pressesEnter } from '../core/sent-from.ts';
import { capRefusal, runningNow, sessionCaps } from '../core/session-cap.ts';
import {
  createGroup,
  forgetMember,
  GroupError,
  listGroups,
  removeGroup,
  renameGroup,
  reorderGroups,
  setMembers,
} from '../core/session-groups.ts';
import { OWNER, recordSend } from '../core/session-sends.ts';
import { liveSignature } from '../core/sessions.ts';
import { getSettings } from '../core/settings.ts';
import {
  checkBase,
  createWorktree,
  homeRelative,
  listFolders,
  placeInfo,
  recentFolders,
  startInfo,
  startTickets,
} from '../core/start.ts';
import {
  addStarted,
  forgetTeammate,
  TeamError,
  type TeamForNew,
  teamForNew,
  teamsShown,
} from '../core/teams.ts';
import { TicketSearch } from '../core/ticket-search.ts';
import { newSessionPrompt, ticketOf } from '../core/ticket-start.ts';
import { keepStartTicket } from '../core/tickets/start-ticket.ts';
import { inParts, part, timed } from '../core/timed.ts';
import type { FindSession } from '../core/vault/caller.ts';
import { recordUse } from '../core/vault/uses.ts';
import { Vault } from '../core/vault/vault.ts';
import { Warden } from '../core/vault/warden.ts';
import { whereNow, whereVersion } from '../core/where-running.ts';
import { withLifecycle } from '../daemon/archive.ts';
import {
  call,
  DaemonConnection,
  DaemonError,
  DaemonUnavailable,
  hello,
  promptSender,
} from '../daemon/client.ts';
import { herdrInstalled, herdrPanes, importHerdr, importRowView } from '../daemon/herdr.ts';
import { sameToken, socketPath, terminalToken } from '../daemon/paths.ts';
import {
  MODEL_NAME,
  modelRefusal,
  SDK_FILES_FEATURE,
  SDK_NO_TERMINAL,
  START_OPTIONS_FEATURE,
  startOptionsRefusal,
} from '../daemon/protocol.ts';
import { renameSession } from '../daemon/rename.ts';
import { watchTrust } from '../daemon/trust.ts';
import { installGuard } from '../hooks/guard-install.ts';
import {
  checkStartOptions,
  isDefaultStart,
  remoteStartRefusal,
  StartOptionsError,
  startDefaults,
} from '../shared/start-options.ts';
import type {
  HerdrImportResponse,
  HerdrStatusResponse,
  HostedBaseResponse,
  HostedBranchResponse,
  HostedFoldersResponse,
  HostedFreshResponse,
  HostedPlaceResponse,
  HostedRecentFoldersResponse,
  HostedRepliesResponse,
  HostedResumableResponse,
  HostedResumableSearchResponse,
  HostedRewindResponse,
  HostedSession,
  HostedSessionResponse,
  HostedSessionsResponse,
  HostedStartOptions,
  HostedStartResponse,
  HostedTicketSearchResponse,
  HostedTicketsResponse,
  HostedTokenResponse,
  HostedWorktreeResponse,
  SentFrom,
  SessionAskResponse,
  SessionAsksResponse,
  SessionGroupRemoved,
  SessionGroupResponse,
  SessionGroupsResponse,
  StartOptionsResponse,
} from '../shared/types.ts';
import { ACCESS_PREFIX, accessRoutes } from './access-routes.ts';
import type { AfterSleep } from './after-sleep.ts';
import { afterSleepRoutes } from './after-sleep-routes.ts';
import { answerRoutes } from './answer-routes.ts';
import { listAsks, startAsk, stopAsk, stopAsks } from './ask.ts';
import { type AwayDecline, awayDeclineRoutes } from './away-decline.ts';
import { blockerBridgeRoutes } from './blocked-routes.ts';
import { branchSession } from './branch.ts';
import type { ChatLive } from './chat-live.ts';
import { chatBridgeRoutes, locator, promptSession } from './chat-routes.ts';
import { claudeHere } from './claude-here.ts';
import { CLONES_PATH, cloneRoutes } from './clone-routes.ts';
import { COMPOSIO_AGENT_PREFIX, composioAgentRoutes } from './composio-agent-routes.ts';
import { COMPUTERS_PREFIX, type ComputerRoutesOptions, computerRoutes } from './computer-routes.ts';
import {
  CONNECTIONS_PREFIX,
  type ConnectionOptions,
  connectionRoutes,
} from './connection-routes.ts';
import { DAEMON_PREFIX, type DaemonRestart, daemonRestartRoutes } from './daemon-restart.ts';
import { internalError } from './errors.ts';
import { startFresh } from './fresh.ts';
import {
  boardTokenHeld,
  type Caller,
  callerOf,
  isLoopback,
  type RemoteSwitch,
  refusalFor,
  sameOrigin,
  verdictOf,
} from './gate.ts';
import { releaseHeadBody } from './head.ts';
import { HELPER_PREFIX, HELPER_STREAM, helperRoutes } from './helper/routes.ts';
import type { Helper } from './helper/service.ts';
import type { PromptAudit } from './improve/audit.ts';
import { IMPROVE_PREFIX, improveRoutes } from './improve/routes.ts';
import type { Reviewer } from './improve/service.ts';
import { KeptAnswer } from './kept-answer.ts';
import { lifecycleRoutes } from './lifecycle.ts';
import type { FarTerminal } from './link/far-terminal.ts';
import { AT_PREFIX, atTarget } from './link/paths.ts';
import { LONG_AT_COMPUTER } from './long-routes.ts';
import { MAIL_PREFIX, mailAgentRoutes } from './mail-agent-routes.ts';
import { MAP_PREVIEWS, MapPreviews, mapPreviewRoutes } from './map-previews.ts';
import { MAP_STILLS, MapStills, mapStillRoutes } from './map-stills.ts';
import { MASTER_PREFIX, MASTER_STREAM, masterRoutes } from './master/routes.ts';
import type { Master } from './master/service.ts';
import { masterTalkRoutes, TALK_PREFIX } from './master/talk-routes.ts';
import type { MoveIn } from './move/in.ts';
import type { MoveOut } from './move/out.ts';
import { isMovePath, moveRoutes } from './move/routes.ts';
import { guardRoutes, type OwnerGuard, ownerGuard } from './owner-only.ts';
import { TERMINAL_PATH } from './owner-table.ts';
import { type FitOwner, fitSizeAllowed, PhoneFits } from './phone-fit.ts';
import type { Pairing } from './remote/pairing.ts';
import { isOpenRemotePath, REMOTE_PREFIX, remoteRoutes } from './remote/routes.ts';
import type { RemoteAccess } from './remote/switch.ts';
import { restoreFilesRoutes } from './restore-files.ts';
import { reviewSendRoute } from './review-routes.ts';
import { openRestore, rewindSession } from './rewind.ts';
import { type RegisteredRoute, routesOf } from './route-names.ts';
import { ROUTINES_PREFIX, routineRoutes, TRY_CHECK_PATH } from './routine-routes.ts';
import type { WhenReader } from './routine-when.ts';
import { scheduleRoutes } from './schedule-routes.ts';
import type { Scheduler } from './scheduler.ts';
import { sdkControlRoutes } from './sdk-control-routes.ts';
import { sdkCall } from './sdk-sessions.ts';
import type { SelfControl } from './self-control.ts';
import { selfControlRoutes } from './self-control-routes.ts';
import { sentFrom, sentFromRequest } from './sent-from.ts';
import { type ServerSlot, slotRoutes } from './slot-routes.ts';
import { folderRefusal, sdkRefusal, startKind, switchRefusal } from './start-kind.ts';
import type { TeamPost } from './team-post.ts';
import { TEAMS_PREFIX, teamRoutes } from './team-routes.ts';
import { vaultAgentRoutes } from './vault-agent-routes.ts';
import { VAULT_PREFIX, vaultRoutes } from './vault-routes.ts';

export const HOSTED_PREFIX = '/api/hosted-sessions';

/** A browser's buffered bytes past which it gets no output until it drains. */
const BROWSER_HIGH = 1024 * 1024;

export interface BridgeSocket {
  session: string;
  cols?: number;
  rows?: number;
  wake: boolean;
  conn: DaemonConnection | null;
  /** Frames from the browser before the daemon connection opened. */
  early: (string | Uint8Array)[];
  /** Output was dropped; a snapshot has been or will be asked for. */
  behind: boolean;
  asked: boolean;
  /** The paired device that opened it (the gate's verdict); none from this machine. */
  device?: string;
  /** Where its owner types from (src/server/sent-from.ts); null when nothing says. */
  from?: SentFrom | null;
  /** The linked computer that opened it, by its key (link/relay.ts). */
  computer?: { id: string; direct: boolean };
  /** Its viewer never sizes the terminal: a paired device, here or with the linked computer. */
  unsized?: boolean;
  /** A terminal on a linked computer: the frames go on to it (link/far-terminal.ts). */
  far?: FarTerminal;
  /** Lets go of the remote switch's hold on it (check 10, src/server/gate.ts). */
  release?: () => void;
  /** The terminal's size as the daemon last told this socket. */
  drawn?: { cols: number; rows: number };
  /** A paired device's side of Fit to this phone (phone-fit.ts), made when it first asks. */
  fit?: FitOwner;
}

export interface TerminalBridgeOptions {
  db: Db;
  /** The address the server listens on. */
  host: string;
  socket?: string;
  /** The board access token, when one is configured. */
  boardToken?: () => string | undefined;
  /** The terminal token. */
  token?: () => string;
  /** The pages' change stream (/api/events): told when a starting session's dialog comes or goes. */
  hub?: ChangeStream;
  /** For tests: whether Claude Code is on this computer. */
  claudeHere?: () => Promise<boolean | null>;
  /** How often the list is read while a session starts up and pages listen (StartupWatch). */
  startupPollMs?: number;
  /** GitHub for the New session dialog's clones (src/core/repositories.ts); one is made when not given. */
  github?: GitHubAccess;
  /** The heavy slot (src/server/slot-routes.ts); its routes are left out when not given. */
  slot?: ServerSlot;
  /** The helper (src/server/helper/); its routes, under /api/helper, are left out when not given. */
  helper?: Helper;
  /** The master agent (src/server/master/); its routes, under /api/master, are left out when not given. */
  master?: Master;
  /** The improvements' reviewer (src/server/improve/); its route, under /api/improve, is left out when not given. */
  improve?: Reviewer;
  /** The monthly prompt audit (src/server/improve/audit.ts), on the reviewer's routes. */
  audit?: PromptAudit;
  /** The chat view's live state (src/server/chat-live.ts); its writes are left out when not given. */
  chat?: ChatLive;
  /** Remote access (src/server/gate.ts): a device's WebSocket closes when it goes off (check 10). */
  remote?: RemoteSwitch;
  /** Remote access's switch (src/server/remote/); its Mac-only routes are left out when not given. */
  remoteAccess?: RemoteAccess;
  /** The pairing code the Mac shows (src/server/remote/pairing.ts), with remoteAccess. */
  pairing?: Pairing;
  /** The scheduler (src/server/scheduler.ts); the wake-up routes are left out when not given. */
  scheduler?: Scheduler;
  /** Types the messages of teams: told when the owner wrote one (src/server/team-routes.ts). */
  teamPost?: Pick<TeamPost, 'press'>;
  /** Carrying on after the Mac slept (src/server/after-sleep.ts); its Carry on route is left out when not given. */
  afterSleep?: Pick<AfterSleep, 'carryOn'>;
  /** Prompts declined while the person was away: the owner's Allow (src/server/away-decline.ts). */
  awayDecline?: Pick<AwayDecline, 'allow'>;
  /** What sessions asked for themselves: the owner's Cancel (src/server/self-control.ts). */
  selfControl?: Pick<SelfControl, 'cancel'>;
  /** The session daemon's restart at a quiet moment (src/server/daemon-restart.ts). */
  daemonRestart?: Pick<DaemonRestart, 'view' | 'refusal'>;
  /** The When box's small-model reader (src/server/routine-when.ts); unavailable when not given. */
  whenReader?: WhenReader;
  /** The Ticket field's search (src/core/ticket-search.ts); one is made when not given. */
  tickets?: TicketSearch;
  /** The linked computers (src/server/link/); their page's routes are not there without. */
  computers?: ComputerRoutesOptions;
  /** Moving a session to one of them, or from one (src/server/move/). */
  moves?: { out: MoveOut; in: MoveIn };
  /**
   * How Settings' Jira connections check a login (tests hand their own fetch, DNS and log), and
   * where gh's and glab's logins are asked (Connections and `vitrine access`; tests hand their own).
   */
  connections?: ConnectionOptions;
  /** The vault (src/core/vault/, src/server/vault-routes.ts); one on `<data>/vault` when not given. */
  vault?: Vault;
  /** The vault's Vaultwarden accesses (src/core/vault/warden.ts); one on `vault` when not given. */
  warden?: Warden;
  /**
   * How `vitrine vault`'s routes, remote access's and the owner's own (owner-only.ts) find the
   * session behind a connection (tests hand their own).
   */
  vaultFindSession?: FindSession;
  /** What this build's session daemon announces (FEATURES in daemon.ts); tests hand their own. */
  ownFeatures?: readonly string[];
  /** The mail reader's options for `vitrine mail`'s routes and the Vault page's Test: tests hand their server's certificate. */
  mailImap?: ImapOptions;
}

/** What the bridge needs of the server's ChangeHub. */
export interface ChangeStream {
  readonly clients: number;
  /** With `only`, just these kinds of answers (the heavy slot's `slot`). */
  notify(sessions?: readonly string[], only?: readonly string[]): void;
  /** One small thing by an event of its own (a read mark, whose draft changed). */
  tell?(name: string, data: unknown): void;
}

/**
 * A session starting up (running, Claude has no status yet) may show Claude Code's folder trust
 * dialog, or a login shell that waits on the owner. The daemon tells only that session's own
 * viewers and writes nothing, so no change event reports it to a page whose terminal is not open.
 * While such a session runs and pages listen, the list is read again every `everyMs` and the pages
 * are told when a dialog comes, goes or changes its words. Everything else a row shows reaches
 * them already: the daemon's writes to the store and Claude's live files are watched by the
 * server (serve.ts).
 */
export class StartupWatch {
  #dialogs = new Map<string, string | null>();
  #timer: ReturnType<typeof setInterval> | null = null;
  #reading = false;

  constructor(
    private readonly list: () => Promise<HostedSession[]>,
    private readonly hub: ChangeStream | undefined,
    private readonly everyMs = 1000,
  ) {}

  /** What a list says; `fresh` when the watch read it itself, so the pages may not know it yet. */
  saw(sessions: readonly HostedSession[], fresh: boolean): void {
    const next = new Map<string, string | null>();
    let changed = false;
    for (const s of sessions) {
      if (s.state !== 'running' || s.status !== null) continue;
      const dialog = s.dialog ? `${s.dialog}\n${s.dialogText ?? ''}` : null;
      if ((this.#dialogs.get(s.id) ?? null) !== dialog) changed = true;
      next.set(s.id, dialog);
    }
    this.#dialogs = next;
    if (fresh && changed) this.hub?.notify();
    if (next.size > 0 && this.hub) {
      this.#timer ??= setInterval(
        () => void timed('dialog watch', () => this.#read()),
        this.everyMs,
      );
    } else this.stop();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  async #read(): Promise<void> {
    if (this.#reading || !this.hub || this.hub.clients === 0) return;
    this.#reading = true;
    try {
      this.saw(await this.list(), true);
    } catch {
      // No daemon: nothing starts; the pages hear of it when they ask.
      this.saw([], false);
    } finally {
      this.#reading = false;
    }
  }
}

function statusOf(error: unknown): 400 | 403 | 404 | 409 | 500 | 503 {
  if (error instanceof DaemonUnavailable) return 503;
  const status =
    error instanceof DaemonError ||
    error instanceof HostedError ||
    error instanceof CloneError ||
    error instanceof LongError ||
    error instanceof TeamError
      ? error.status
      : 500;
  return status === 400 || status === 403 || status === 404 || status === 409 || status === 503
    ? status
    : 500;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function positive(text: string | null | undefined): number | undefined {
  const n = Number(text);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
}

export class TerminalBridge {
  readonly websocket: Bun.WebSocketHandler<BridgeSocket>;
  readonly #options: TerminalBridgeOptions;
  readonly #app = new Hono();
  readonly #sockets = new Set<Bun.ServerWebSocket<BridgeSocket>>();
  /** Fit to this phone: a paired device's explicit resize, until given back (phone-fit.ts). */
  readonly #fits = new PhoneFits(() => this.#options.socket ?? socketPath());
  readonly #startup: StartupWatch;
  readonly #github: GitHubAccess;
  readonly #vault: Vault;
  readonly #warden: Warden;
  /** What only the owner does (owner-only.ts): asked before each route and each terminal. */
  readonly #owners: OwnerGuard;

  constructor(options: TerminalBridgeOptions) {
    this.#options = options;
    this.#owners = ownerGuard(options.vaultFindSession, undefined, (from, asked, why) =>
      refusedRoute(options.db, from, asked, why, (ids) => options.hub?.notify(ids)),
    );
    this.#github = options.github ?? new GitHubAccess();
    // Locked until the owner unlocks it on its page; its record goes to the store.
    this.#vault =
      options.vault ??
      new Vault({
        idleMs: () => (getSettings(options.db).vaultLockMinutes ?? 60) * 60_000,
        record: (use) => recordUse(options.db, use),
      });
    // Its Vaultwarden accesses, read through the `bw` the setting names or PATH finds.
    this.#warden =
      options.warden ??
      new Warden(this.#vault, { bw: () => getSettings(options.db).vaultBw ?? '' });
    const socket = options.socket ?? socketPath();
    this.#startup = new StartupWatch(
      () => call('list', {}, { socket }),
      options.hub,
      options.startupPollMs,
    );
    this.websocket = {
      open: (ws) => this.#open(ws),
      message: (ws, data) => (ws.data.far ? ws.data.far.message(data) : this.#message(ws, data)),
      drain: (ws) => (ws.data.far ? ws.data.far.drain(ws) : this.#drain(ws)),
      close: (ws) => this.#close(ws),
    };
    this.#routes();
    const off = this.disabled();
    if (off) console.warn(`vitrine: ${off}`);
  }

  /** Every route the bridge answers, its terminal WebSocket included (the gate's inventory test). */
  get routes(): RegisteredRoute[] {
    return [...routesOf(this.#app), { method: 'GET', path: TERMINAL_PATH, before: false }];
  }

  handles(path: string): boolean {
    if (path === HOSTED_PREFIX || path.startsWith(`${HOSTED_PREFIX}/`)) return true;
    if (path === CONNECTIONS_PREFIX || path.startsWith(`${CONNECTIONS_PREFIX}/`)) return true;
    if (path === VAULT_PREFIX || path.startsWith(`${VAULT_PREFIX}/`)) return true;
    if (path === ACCESS_PREFIX) return true;
    if (path === MAP_PREVIEWS) return this.#options.chat !== undefined;
    if (path === MAP_STILLS) return true;
    if (path === TEAMS_PREFIX || path.startsWith(`${TEAMS_PREFIX}/`)) return true;
    if (path === DAEMON_PREFIX || path.startsWith(`${DAEMON_PREFIX}/`)) {
      return this.#options.daemonRestart !== undefined;
    }
    if (
      this.#options.computers !== undefined &&
      (path === COMPUTERS_PREFIX ||
        path.startsWith(`${COMPUTERS_PREFIX}/`) ||
        path.startsWith(`${AT_PREFIX}/`) ||
        isMovePath(path))
    ) {
      return true;
    }
    if (path === COMPOSIO_AGENT_PREFIX || path.startsWith(`${COMPOSIO_AGENT_PREFIX}/`)) return true;
    if (path === MAIL_PREFIX || path.startsWith(`${MAIL_PREFIX}/`)) return true;
    if (
      this.#options.scheduler !== undefined &&
      (path === ROUTINES_PREFIX || path.startsWith(`${ROUTINES_PREFIX}/`))
    ) {
      return true;
    }
    if (
      this.#options.master !== undefined &&
      (path === MASTER_PREFIX ||
        path.startsWith(`${MASTER_PREFIX}/`) ||
        path.startsWith(`${TALK_PREFIX}/`))
    ) {
      return true;
    }
    if (
      this.#options.improve !== undefined &&
      (path === IMPROVE_PREFIX || path.startsWith(`${IMPROVE_PREFIX}/`))
    ) {
      return true;
    }
    // Remote access's switch, pairing codes and devices; pairing itself is not the bridge's.
    if (
      this.#options.remoteAccess !== undefined &&
      (path === REMOTE_PREFIX || path.startsWith(`${REMOTE_PREFIX}/`)) &&
      !isOpenRemotePath(path)
    ) {
      return true;
    }
    return (
      this.#options.helper !== undefined &&
      (path === HELPER_PREFIX || path.startsWith(`${HELPER_PREFIX}/`))
    );
  }

  /**
   * Whether a path of the bridge's needs the terminal token: all but the one that hands it out. What
   * a page asks of a linked computer needs it where the same route here does: a picture's address
   * and an event stream carry no header.
   */
  needsToken(path: string): boolean {
    const there = atTarget(path);
    if (there !== null) return this.needsToken(there.path);
    return this.handles(path) && path !== `${HOSTED_PREFIX}/token`;
  }

  /** The per-install terminal token, for the gate's check 9. */
  token(): string {
    return this.#token();
  }

  /** Why the feature is off, or null when it is on. */
  disabled(): string | null {
    const host = this.#options.host;
    if (isLoopback(host) || LOOPBACK_NAMES.has(host.replace(/^\[|\]$/g, ''))) return null;
    if (this.#boardToken()) return null;
    return (
      `terminals are off: the server listens on ${host}, beyond this machine, and no board ` +
      'access token (VITRINE_BOARD_TOKEN) is configured'
    );
  }

  fetch(
    req: Request,
    server: Bun.Server<BridgeSocket>,
  ): Response | undefined | Promise<Response | undefined> {
    const url = new URL(req.url);
    const refused = this.#refuse(req, server, url);
    if (refused) return Response.json({ error: refused }, { status: 403, headers: NO_STORE });
    // A clone's stream is quiet while git works out a large repository: its own timeouts stop it.
    if (req.method === 'POST' && url.pathname === CLONES_PATH) server.timeout(req, 0);
    // A check tried from the routine's form has a deadline of its own.
    if (url.pathname === TRY_CHECK_PATH) server.timeout(req, 0);
    // The helper's stream is quiet between answers, and an answer's tools may take a while.
    if (url.pathname === HELPER_STREAM || url.pathname === MASTER_STREAM) server.timeout(req, 0);
    // So are the map's previews, of sessions that all rest.
    if (url.pathname === MAP_PREVIEWS) server.timeout(req, 0);
    const terminal = /^\/api\/hosted-sessions\/([^/]+)\/terminal$/.exec(url.pathname);
    if (terminal?.[1]) {
      const named = terminal[1];
      const caller = verdictOf(req, () => server.requestIP(req)?.address ?? null);
      const open = () => this.#openTerminal(req, server, url, named, caller);
      // A paired device and a linked computer are no process here: their own rules hold them
      // (mac-only.ts, computer-may.ts).
      if (caller.kind === 'device' || caller.kind === 'computer') return open();
      // The terminal is no route, so the guard before the routes never meets it. Asked as a GET
      // whatever the method says: what would open is the same.
      return this.#owners(req, server, { method: 'GET', path: TERMINAL_PATH }).then((refused) =>
        refused
          ? Response.json({ error: refused.error }, { status: refused.status, headers: NO_STORE })
          : open(),
      );
    }
    const there = atTarget(url.pathname);
    if (there !== null && req.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      return this.#openFar(req, server, url.pathname, there.path);
    }
    // The server goes along as the app's env: the vault's routes check the peer's address.
    return this.#app.fetch(req, server);
  }

  /** A terminal on a linked computer: the owner's, or a paired device's, as one here is. */
  async #openFar(
    req: Request,
    server: Bun.Server<BridgeSocket>,
    path: string,
    there: string,
  ): Promise<Response | undefined> {
    const door = this.#options.computers?.door;
    if (!door || !/^\/api\/hosted-sessions\/[^/]+\/terminal$/.test(there)) {
      return Response.json({ error: 'not found' }, { status: 404, headers: NO_STORE });
    }
    const caller = verdictOf(req, () => server.requestIP(req)?.address ?? null);
    // Asked as for a terminal here: each time, whatever is known of the connection's port.
    const refused = await this.#owners(req, server, { method: 'GET', path: TERMINAL_PATH });
    if (refused) {
      return Response.json({ error: refused.error }, { status: refused.status, headers: NO_STORE });
    }
    const far = door.terminal(req, caller);
    if (far instanceof Response) return far;
    const data: BridgeSocket = {
      session: path,
      wake: false,
      conn: null,
      early: [],
      behind: false,
      asked: false,
      far,
      ...(caller.kind === 'device' ? { device: caller.device } : {}),
    };
    if (server.upgrade(req, { data })) return undefined;
    return Response.json({ error: 'WebSocket upgrade failed' }, { status: 400, headers: NO_STORE });
  }

  /** The terminal's WebSocket, once it is known who asks; undefined when the socket is open. */
  #openTerminal(
    req: Request,
    server: Bun.Server<BridgeSocket>,
    url: URL,
    named: string,
    caller: Caller,
  ): Response | undefined {
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return Response.json({ error: 'expected a WebSocket' }, { status: 400, headers: NO_STORE });
    }
    let id: string;
    try {
      const row = findHosted(this.#options.db, decodeURIComponent(named));
      if (!hasTerminal(row)) {
        return Response.json({ error: SDK_NO_TERMINAL }, { status: 409, headers: NO_STORE });
      }
      id = row.id;
    } catch (error) {
      return Response.json({ error: message(error) }, { status: 404, headers: NO_STORE });
    }
    const data: BridgeSocket = {
      session: id,
      cols: positive(url.searchParams.get('cols')),
      rows: positive(url.searchParams.get('rows')),
      wake: url.searchParams.get('wake') === '1',
      conn: null,
      early: [],
      behind: false,
      asked: false,
    };
    data.from = sentFromRequest(req, this.#options.db, caller);
    if (caller.kind === 'device') data.device = caller.device;
    if (caller.kind === 'computer') data.computer = { id: caller.computer, direct: caller.direct };
    if (caller.kind === 'device' || (caller.kind === 'computer' && caller.device)) {
      // A paired device never sizes the Mac's terminal: it attaches without a size and its
      // resizes are dropped (#forward), so the phone never shrinks the Mac's view.
      data.unsized = true;
      data.cols = undefined;
      data.rows = undefined;
    }
    if (server.upgrade(req, { data })) return undefined;
    return Response.json({ error: 'WebSocket upgrade failed' }, { status: 400, headers: NO_STORE });
  }

  /** Closes every terminal WebSocket (the server is stopping). */
  close(): void {
    this.#startup.stop();
    void stopAsks();
    this.#github.clones.cancelAll();
    this.#vault.lock('stop');
    this.#fits.close();
    for (const ws of this.#sockets) ws.close(1001, 'server stopping');
    this.#sockets.clear();
  }

  // ------------------------------------------------------------ the checks

  #boardToken(): string | undefined {
    return (this.#options.boardToken ?? (() => secret('boardToken')))();
  }

  #token(): string {
    return (this.#options.token ?? terminalToken)();
  }

  /** Why a request is refused, or null. */
  #refuse(req: Request, server: Bun.Server<BridgeSocket>, url: URL): string | null {
    const off = this.disabled();
    if (off) return off;
    // This machine or a paired device, as the gate decided; outside it, the board access token.
    const caller = verdictOf(req, () => server.requestIP(req)?.address ?? null);
    // A linked computer's: the gate read its key and asked its table for this route. It sends
    // nothing a page does, and has no terminal token.
    if (caller.kind === 'computer') return null;
    // Host names this server: the gate checked it before this (src/server/gate.ts).
    const host = req.headers.get('host') ?? url.host;
    const websocket = req.headers.get('upgrade')?.toLowerCase() === 'websocket';
    const origin = req.headers.get('origin');
    if (origin === null ? websocket : !sameOrigin(origin, host)) {
      return 'only this board may open terminals (cross-origin request refused)';
    }
    const site = req.headers.get('sec-fetch-site');
    if (site !== null && site !== 'same-origin' && site !== 'none') {
      return 'only this board may open terminals (cross-site request refused)';
    }
    const allowed =
      caller.kind === 'local' ||
      caller.kind === 'device' ||
      (caller.kind === 'outside' && boardTokenHeld(req, this.#boardToken()));
    if (!allowed) {
      return refusalFor(
        caller,
        'terminals open only from this machine, or with the board access token',
      );
    }
    if (!this.needsToken(url.pathname)) return null;
    const token =
      req.headers.get('x-vitrine-token') ?? (websocket ? url.searchParams.get('token') : null);
    if (!sameToken(token, this.#token())) return 'missing or wrong terminal token';
    return null;
  }

  // ------------------------------------------------------------------ REST

  #routes(): void {
    const app = this.#app;
    const db = this.#options.db;
    const socket = this.#options.socket ?? socketPath();
    const opts = { socket };
    // The helper's stream holds a subscription and a timer until it is cancelled (head.ts).
    app.use('*', releaseHeadBody);
    app.use('*', async (c, next) => {
      await next();
      c.res.headers.set('Cache-Control', 'no-store');
    });
    // What the daemon and the records refuse says why in words; anything else is unexpected and
    // answers with an id the log carries, never its message (errors.ts).
    app.onError((error, c) => {
      const status = statusOf(error);
      const known =
        error instanceof DaemonError ||
        error instanceof HostedError ||
        error instanceof CloneError ||
        error instanceof LongError ||
        error instanceof TeamError;
      if (status === 500 && !known) return internalError(c, error);
      return c.json({ error: message(error) }, status);
    });

    app.get(`${HOSTED_PREFIX}/token`, (c) =>
      c.json({ token: this.#token() } satisfies HostedTokenResponse),
    );
    // Before every other route: what changes something here is the owner's, not a session's.
    guardRoutes(app, this.#owners);

    // Every record goes out with what the board knows of it (src/core/hosted-rows.ts).
    const facts = (session: HostedSession) =>
      withBoardFacts(db, withLifecycle(db, [session]))[0] ?? session;

    // The daemon is asked each time (it alone knows its viewers, its dialogs and what an Agent SDK
    // session does, and has no counter of them); the rest is built again only when its list, the
    // store, Claude Code's live files or a transcript changed (kept-answer.ts).
    const listed = new KeptAnswer();
    app.get(HOSTED_PREFIX, async (c) => {
      let given: HostedSession[] | null = null;
      try {
        given = await inParts('hosted-sessions', () =>
          part("the daemon's list", () => call('list', {}, opts)),
        );
        this.#startup.saw(given, false);
      } catch (error) {
        if (!(error instanceof DaemonUnavailable)) throw error;
      }
      const sessions = () =>
        given ? withLifecycle(db, given) : listHosted(db).map((row) => toHosted(row));
      const list = given ? JSON.stringify(given) : 'no daemon';
      // The first screen says it before anything is started; a session's own page says it after.
      const claudeFound =
        given?.length === 0
          ? await inParts('hosted-sessions', () =>
              part('claude looked for', () => (this.#options.claudeHere ?? claudeHere)()),
            )
          : undefined;
      // Asked only while a session it is about runs: whether its files can be put back.
      const restoresFiles = given?.some((s) => !hasTerminal(s) && s.state === 'running')
        ? ((await hello(socket))?.features ?? []).includes(SDK_FILES_FEATURE)
        : undefined;
      return inParts('hosted-sessions', () =>
        listed.respond(c, {
          key: [
            storeVersion(db),
            whereVersion(),
            part('live files looked at', liveSignature),
            list,
            String(claudeFound),
            String(restoresFiles),
          ].join('\n'),
          files: () => boardFactsFiles(db, sessions()),
          build: () => ({
            answer: {
              sessions: part('rows', () => withBoardFacts(db, sessions())),
              daemon: given !== null,
              groups: listGroups(db),
              ...teamsShown(db, getSettings(db)),
              readMarks: listReadMarks(db),
              ...(claudeFound === undefined ? {} : { claudeFound }),
              ...(restoresFiles === undefined ? {} : { restoresFiles }),
            } satisfies HostedSessionsResponse,
          }),
        }),
      );
    });

    app.post(HOSTED_PREFIX, async (c) => {
      const body = await jsonBody(c.req.raw);
      const typed = homeRelative(typeof body.cwd === 'string' ? body.cwd.trim() : '');
      const cwd = isAbsolute(typed) ? resolve(typed) : typed;
      const text = (key: string) => (typeof body[key] === 'string' ? (body[key] as string) : null);
      const size = (key: string) =>
        typeof body[key] === 'number' ? (body[key] as number) : undefined;
      const given = body.backing;
      if (given !== undefined && given !== 'terminal' && given !== 'chat') {
        return c.json({ error: 'backing: terminal or chat' }, 400);
      }
      const askedKind = given === 'chat' || given === 'terminal' ? given : null;
      const model = text('model')?.trim() || null;
      if (model) {
        // An older daemon ignores the model and would start the default one: asked first.
        const refused = modelRefusal(model, await hello(socket));
        if (refused) return c.json({ error: refused }, MODEL_NAME.test(model) ? 409 : 400);
      }
      // The start options asked for (the whole record; absent: the defaults), checked for their
      // form here and by the daemon again (folders that exist too).
      let asked: HostedStartOptions | undefined;
      try {
        asked = body.startOptions === undefined ? undefined : checkStartOptions(body.startOptions);
      } catch (error) {
        if (!(error instanceof StartOptionsError)) throw error;
        return c.json({ error: `start options: ${error.message}` }, 400);
      }
      const settings = getSettings(db);
      const defaults = startDefaults(settings);
      const byDefault = settings.longDefault === true;
      const long = typeof body.long === 'boolean' ? body.long : byDefault;
      if (long && !byDefault && callerOf(c).kind !== 'local') {
        return c.json({ error: LONG_AT_COMPUTER }, 403);
      }
      // Its charter is refused before anything starts, not after.
      const purpose = long ? checkedPurpose(text('purpose')) : null;
      // Away from the Mac (a paired device, the board token): the defaults, or a mode that asks more.
      if (asked !== undefined && callerOf(c).kind !== 'local') {
        const refused = remoteStartRefusal(asked, defaults);
        if (refused) return c.json({ error: refused }, 403);
      }
      // A daemon that would start claude without them is not asked: refused in words instead.
      const effective = asked ?? defaults;
      if (!isDefaultStart(effective)) {
        const refused = startOptionsRefusal(effective, await hello(socket));
        if (refused) return c.json({ error: refused }, 409);
      }
      // What it runs in: as asked, else the setting's kind where that can run (start-kind.ts).
      const { backing, refused: notSdk } = await startKind({
        asked: askedKind,
        cwd,
        options: effective,
        settings,
        hello: () => hello(socket),
        own: this.#options.ownFeatures,
      });
      if (notSdk) return c.json({ error: notSdk }, 409);
      // The team it starts in, or a new one's name: refused before anything starts.
      const team: TeamForNew | null = teamForNew(db, body.team, settings);
      // The owner's own cap, off until they set one: they started it, so nothing else holds it.
      const caps = sessionCaps(settings);
      if (caps.all > 0) {
        const over = capRefusal(caps, runningNow(db, await call('list', {}, opts)), 'owner');
        if (over) return c.json({ error: over }, 409);
      }
      // A ticket named and no prompt: the ticket's first prompt is made here (ticket-start.ts),
      // passed as `prompt`, which every daemon's `create` takes.
      const resume = text('resume');
      const prompt = newSessionPrompt(db, {
        typed: text('prompt'),
        resume,
        ticket: body.ticket,
        start: typeof body.startWork === 'boolean' ? body.startWork : null,
        cwd,
      });
      const askedAt = Date.now();
      const session = await call(
        'create',
        {
          cwd,
          title: text('title'),
          prompt,
          resume,
          ...(model ? { model } : {}),
          ...(asked !== undefined ? { startOptions: asked } : {}),
          ...(backing === 'chat' ? { backing } : {}),
          cols: size('cols'),
          rows: size('rows'),
        },
        opts,
      );
      // The owner's own first words, with where they wrote them: its chat and its hook find them.
      if (text('prompt')?.trim() && prompt) {
        const words = { via: 'new' as const, text: prompt, from: sentFrom(c, db) };
        recordSend(db, session, OWNER, words, askedAt);
      }
      // The ticket named is the session's own from here on, whatever its name or folder read as.
      keepStartTicket(db, session.id, ticketOf(db, body.ticket, cwd));
      if (team) addStarted(db, team, session.id, prompt, settings);
      if (typeof body.limitCarryOn === 'boolean') {
        setLimitSwitch(db, session.id, body.limitCarryOn);
      }
      // Its memory, before Claude is up and asks for it (src/hooks/long.ts).
      if (long) {
        makeLong(db, { sessionId: resume, hostedId: session.id }, purpose);
        installGuard();
      }
      // As `vitrine session new --trust`: answers the folder trust dialog once it shows, also
      // after a login shell kept Claude waiting. It runs on after the answer; a session that never
      // shows the dialog is left alone.
      if (body.trust === true && backing === 'terminal') {
        watchTrust(db, session.id, true, opts).catch((error: unknown) =>
          console.warn(`vitrine: trust check of ${session.id}: ${message(error)}`),
        );
      }
      return c.json({ session: facts(session) } satisfies HostedSessionResponse, 201);
    });

    // Whether the running daemon applies start options (null: none answers), the defaults a new
    // session gets, and whether one can run through the Agent SDK (in the folder `cwd`, when
    // named): for the New session dialog's Start options and the Settings rows.
    app.get(`${HOSTED_PREFIX}/start-options`, async (c) => {
      const said = await hello(socket);
      const settings = getSettings(db);
      const why = sdkRefusal(settings, said, this.#options.ownFeatures);
      const cwd = c.req.query('cwd');
      const folderWhy = why === null && cwd ? folderRefusal(cwd) : null;
      return c.json({
        applies: said ? (said.features ?? []).includes(START_OPTIONS_FEATURE) : null,
        defaults: startDefaults(settings),
        sdk: {
          applies: why === null,
          ...(why === null ? {} : { why }),
          startBacking: settings.startBacking ?? 'terminal',
          ...(folderWhy === null ? {} : { folderWhy }),
        },
      } satisfies StartOptionsResponse);
    });

    // herdr's Claude panes, as `vitrine session import-herdr` plans them (read-only on herdr).
    app.get(`${HOSTED_PREFIX}/herdr`, async (c) => c.json(await herdrPlan(db, null)));
    // Whether to offer the import at all: herdr's command is there (nothing is run).
    app.get(`${HOSTED_PREFIX}/herdr/installed`, (c) =>
      c.json({ installed: herdrInstalled() } satisfies HerdrStatusResponse),
    );

    app.post(`${HOSTED_PREFIX}/herdr`, async (c) => {
      const body = await jsonBody(c.req.raw);
      const panes = Array.isArray(body.panes)
        ? body.panes.filter((x): x is string => typeof x === 'string')
        : null;
      if (!panes) return c.json({ error: 'expected { panes: string[] }' }, 400);
      return c.json(await herdrPlan(db, new Set(panes)));
    });

    // The New session dialog: a project's folders, worktrees, recent first prompts and tickets; a
    // new worktree as `claude --worktree` makes one; folders while a path is typed (and the recent
    // ones before), what the server finds of a folder and a base typed, and the ended sessions
    // that can be resumed here (src/core/start.ts).
    app.get(`${HOSTED_PREFIX}/start/:project`, async (c) => {
      const info = await startInfo(db, c.req.param('project'));
      if (!info) return c.json({ error: 'No such project.' }, 404);
      return c.json(info satisfies HostedStartResponse);
    });

    // The Ticket field: the project's own tickets with the sources it searches, and one source
    // searched for what is typed (src/core/ticket-search.ts).
    const tickets = this.#options.tickets ?? new TicketSearch();
    app.get(`${HOSTED_PREFIX}/start/:project/tickets`, (c) => {
      const project = c.req.param('project');
      const found = startTickets(db, project);
      if (!found) return c.json({ error: 'No such project.' }, 404);
      const sources = tickets.sources(db, project) ?? [];
      return c.json({ ...found, sources } satisfies HostedTicketsResponse);
    });

    app.get(`${HOSTED_PREFIX}/start/:project/tickets/search`, async (c) => {
      const source = c.req.query('source');
      if (source !== 'github' && source !== 'gitlab' && source !== 'jira') {
        return c.json({ error: 'expected source=github or source=jira' }, 400);
      }
      const found = await tickets.search(
        db,
        c.req.param('project'),
        source,
        c.req.query('q') ?? '',
        c.req.raw.signal,
      );
      if (!found) return c.json({ error: 'No such project.' }, 404);
      return c.json(found satisfies HostedTicketSearchResponse);
    });

    app.get(`${HOSTED_PREFIX}/place`, async (c) =>
      c.json((await placeInfo(db, c.req.query('path') ?? '')) satisfies HostedPlaceResponse),
    );

    app.get(`${HOSTED_PREFIX}/base`, async (c) =>
      c.json(
        (await checkBase(
          c.req.query('folder') ?? '',
          c.req.query('base') ?? '',
        )) satisfies HostedBaseResponse,
      ),
    );

    app.post(`${HOSTED_PREFIX}/worktrees`, async (c) => {
      const body = await jsonBody(c.req.raw);
      const text = (key: string) => (typeof body[key] === 'string' ? (body[key] as string) : '');
      if (!text('folder') || !text('name')) {
        return c.json({ error: 'expected { project, folder, name, base? }' }, 400);
      }
      const made = await createWorktree(db, {
        project: text('project'),
        folder: text('folder'),
        name: text('name'),
        base: text('base') || null,
        branch: text('branch') || null,
      });
      return c.json(made satisfies HostedWorktreeResponse, 201);
    });

    app.get(`${HOSTED_PREFIX}/folders`, (c) =>
      c.json(
        listFolders(c.req.query('path') ?? '', {
          files: c.req.query('files') === '1',
        }) satisfies HostedFoldersResponse,
      ),
    );

    app.get(`${HOSTED_PREFIX}/recent-folders`, (c) =>
      c.json(recentFolders(db) satisfies HostedRecentFoldersResponse),
    );

    app.get(`${HOSTED_PREFIX}/resumable`, async (c) =>
      c.json((await resumableList(db)) satisfies HostedResumableResponse),
    );

    app.get(`${HOSTED_PREFIX}/resumable/search`, async (c) =>
      c.json(
        (await searchResumable(
          db,
          c.req.query('q') ?? '',
          Number(c.req.query('limit')) || undefined,
        )) satisfies HostedResumableSearchResponse,
      ),
    );

    // From GitHub: the account, its repositories, a repository typed, a folder to clone into, and
    // the clone, streamed (src/server/clone-routes.ts).
    cloneRoutes(app, db, this.#github, jsonBody);
    answerRoutes(
      app,
      db,
      {
        sender: promptSender(socket),
        socket,
        notify: (ids) => this.#options.hub?.notify(ids),
      },
      jsonBody,
    );
    reviewSendRoute(app, db, jsonBody, {
      socket,
      notify: (ids) => this.#options.hub?.notify(ids),
    });
    const chat = this.#options.chat; // the chat view: prompt, Esc, draft, held requests answered
    if (chat) {
      chatBridgeRoutes(
        app,
        db,
        chat,
        {
          socket,
          notify: (ids) => this.#options.hub?.notify(ids),
          tell: (name, data) => this.#options.hub?.tell?.(name, data),
        },
        jsonBody,
      );
      // What the sessions nearest on the map show, while a page looks (docs/map.md).
      mapPreviewRoutes(
        app,
        new MapPreviews({
          db,
          live: chat,
          read: (id) => call('read', { id }, opts),
          locate: (session) => locator(db, session)(),
        }),
      );
    }
    // And what all the others showed last, when all screens show.
    mapStillRoutes(
      app,
      new MapStills({
        db,
        read: (id) => call('read', { id }, { ...opts, timeoutMs: 10_000 }),
        locate: (session) => locator(db, session)(),
      }),
    );
    sdkControlRoutes(
      app,
      db,
      { socket, notify: (ids) => this.#options.hub?.notify(ids) },
      jsonBody,
    );
    restoreFilesRoutes(
      app,
      db,
      { socket, notify: (ids) => this.#options.hub?.notify(ids) },
      jsonBody,
    );
    if (this.#options.slot) {
      slotRoutes(app, db, this.#options.slot, jsonBody, () =>
        this.#options.hub?.notify(undefined, ['slot']),
      );
    }
    // The helper: its conversation, answers streamed, its changes undone (src/server/helper/).
    // Where the owner wrote last, though it went to no session.
    const wrote = (c: Context) => noteElsewhere(db, sentFrom(c, db));
    if (this.#options.helper) helperRoutes(app, this.#options.helper, jsonBody, wrote);
    // The master agent: its chat, cards pressed, Send as mine (src/server/master/).
    if (this.#options.master) {
      masterRoutes(app, this.#options.master, jsonBody, wrote);
      // `vitrine master tell` and `ask`: what a session writes to it; a command only.
      masterTalkRoutes(app, this.#options.master.talks, jsonBody, {
        findSession: this.#options.vaultFindSession,
      });
    }
    // The improvements' reviewer: a batch started by the owner (src/server/improve/).
    if (this.#options.improve) improveRoutes(app, this.#options.improve, this.#options.audit);
    // Settings' Jira connections: they take an API token, so they sit behind these checks.
    connectionRoutes(app, this.#options.connections ?? {}, jsonBody, db);
    // Remote access's switch: owner-only on top of these checks (src/server/remote/routes.ts).
    const { remoteAccess, pairing, remote } = this.#options;
    if (remoteAccess && pairing && remote) {
      remoteRoutes(app, {
        access: remoteAccess,
        db,
        gate: remote,
        pairing,
        notify: () => this.#options.hub?.notify(),
      });
    }
    // The linked computers for this computer's page (src/server/computer-routes.ts).
    if (this.#options.computers) computerRoutes(app, this.#options.computers);
    if (this.#options.moves) moveRoutes(app, { db, ...this.#options.moves });
    // The vault's page routes: owner-only on top of these checks (src/server/vault-routes.ts).
    vaultRoutes(app, db, this.#vault, { imap: this.#options.mailImap, warden: this.#warden });
    // The vault's routes for `vitrine vault`: a command on this machine, never a page.
    vaultAgentRoutes(app, db, this.#vault, {
      warden: this.#warden,
      findSession: this.#options.vaultFindSession,
      notify: (ids) => this.#options.hub?.notify(ids),
    });
    // `vitrine mail`: the mailboxes in the vault, read-only (docs/mail.md); a command only.
    mailAgentRoutes(app, db, this.#vault, {
      findSession: this.#options.vaultFindSession,
      notify: (ids) => this.#options.hub?.notify(ids),
      imap: this.#options.mailImap,
    });
    // `vitrine access`: does Vitrine have what a session needs (docs/access.md); a command only.
    accessRoutes(app, db, this.#vault, {
      warden: this.#warden,
      findSession: this.#options.vaultFindSession,
      notify: (ids) => this.#options.hub?.notify(ids),
      credentials: this.#options.connections?.credentials,
    });
    // Composio's relay for `vitrine mcp`: the apps' tools for hosted sessions (docs/composio.md).
    composioAgentRoutes(app, db, { findSession: this.#options.vaultFindSession });
    // Open (wake on open), Keep awake, Continue, archive and what it leaves open (lifecycle.ts).
    lifecycleRoutes(
      app,
      db,
      opts,
      jsonBody,
      (sessions) => withBoardFacts(db, sessions),
      (ids) => this.#options.hub?.notify(ids),
    );
    // A session's wake-ups: the owner's Wake now and Cancel (src/server/schedule-routes.ts).
    if (this.#options.scheduler) scheduleRoutes(app, db, this.#options.scheduler, facts);
    // A held carry-on after the Mac slept: the owner's Carry on (src/server/after-sleep-routes.ts).
    if (this.#options.afterSleep) afterSleepRoutes(app, this.#options.afterSleep, facts);
    // What was declined while the owner was away: their Allow.
    if (this.#options.awayDecline) awayDeclineRoutes(app, this.#options.awayDecline);
    // What a session cannot go on without: the owner's answer, typed into it, and Dismiss.
    const tell = (ids: string[]) => this.#options.hub?.notify(ids);
    const typed = (id: string, text: string) => promptSession(db, id, text, { socket });
    blockerBridgeRoutes(app, db, { prompt: typed, notify: tell }, jsonBody);
    // A session's sleep or archive of its own, still to come: the owner's Cancel.
    if (this.#options.selfControl) selfControlRoutes(app, this.#options.selfControl);

    // The session daemon restarted when nothing works: asked for, called off, and what it waits for.
    if (this.#options.daemonRestart) {
      daemonRestartRoutes(app, db, this.#options.daemonRestart, jsonBody, () =>
        this.#options.hub?.notify(),
      );
    }
    // Routines: the page's list, one with its runs, making, Run now, pause and the rest
    // (src/server/routine-routes.ts); behind these checks, as the routes that start sessions.
    if (this.#options.scheduler) {
      routineRoutes(
        app,
        db,
        this.#options.scheduler,
        () => this.#options.hub?.notify(),
        this.#options.scheduler.clock,
        this.#options.whenReader ?? null,
      );
    }

    app.put(`${HOSTED_PREFIX}/order`, async (c) => {
      const body = await jsonBody(c.req.raw);
      const ids = Array.isArray(body.ids)
        ? body.ids.filter((x): x is string => typeof x === 'string')
        : null;
      if (!ids) return c.json({ error: 'expected { ids: string[] }' }, 400);
      const sessions = await call('reorder', { ids }, opts);
      return c.json({
        sessions: withBoardFacts(db, sessions),
        daemon: true,
        groups: listGroups(db),
        ...teamsShown(db, getSettings(db)),
        readMarks: listReadMarks(db),
      } satisfies HostedSessionsResponse);
    });

    // Teams: a team's page, making one, who is in it (src/server/team-routes.ts).
    teamRoutes(app, db, jsonBody, {
      notify: () => this.#options.hub?.notify(),
      press: () => void this.#options.teamPost?.press().catch((error) => console.error(error)),
      interrupt: async (ids) => {
        const works = (await call('list', {}, opts)).map(withSdkStatus);
        const now = works.filter((s) => ids.includes(s.id) && s.status === 'busy');
        await Promise.allSettled(now.map((s) => call('send', { id: s.id, data: '\x1b' }, opts)));
      },
    });

    // Groups inside a project on the Sessions list (src/core/session-groups.ts): made, renamed,
    // ordered, given sessions and removed in the store alone; the daemon knows nothing of them.
    const groups = async (
      c: Context,
      run: (body: Record<string, unknown>) => unknown,
      status: 200 | 201 = 200,
    ) => {
      const body = c.req.method === 'DELETE' ? {} : await jsonBody(c.req.raw);
      try {
        const answer = run(body);
        this.#options.hub?.notify();
        return c.json(answer, status);
      } catch (error) {
        if (error instanceof GroupError) return c.json({ error: error.message }, error.status);
        throw error;
      }
    };
    app.post(`${HOSTED_PREFIX}/groups`, (c) =>
      groups(
        c,
        (body) =>
          ({
            group: createGroup(db, {
              projectKey: body.projectKey,
              name: body.name,
              sessions: body.sessions,
              id: body.id,
              position: body.position,
            }),
          }) satisfies SessionGroupResponse,
        201,
      ),
    );
    app.put(`${HOSTED_PREFIX}/groups/order`, (c) =>
      groups(
        c,
        (body) =>
          ({
            groups: reorderGroups(db, body.projectKey, Array.isArray(body.ids) ? body.ids : []),
          }) satisfies SessionGroupsResponse,
      ),
    );
    app.put(`${HOSTED_PREFIX}/groups/members`, (c) =>
      groups(c, (body) => {
        if (
          !Array.isArray(body.sessions) ||
          (body.group !== null && typeof body.group !== 'string')
        ) {
          throw new GroupError('expected { sessions: string[], group: string | null }');
        }
        setMembers(db, body.sessions, body.group);
        return { groups: listGroups(db) } satisfies SessionGroupsResponse;
      }),
    );
    app.patch(`${HOSTED_PREFIX}/groups/:group`, (c) =>
      groups(
        c,
        (body) =>
          ({
            group: renameGroup(db, c.req.param('group'), body.name),
          }) satisfies SessionGroupResponse,
      ),
    );
    app.delete(`${HOSTED_PREFIX}/groups/:group`, (c) =>
      groups(c, () => removeGroup(db, c.req.param('group')) satisfies SessionGroupRemoved),
    );

    // What Claude wrote lately in the session, from the end of its transcript (src/core/replies.ts);
    // a session that is gone is an answer (`gone`), not a 404.
    app.get(`${HOSTED_PREFIX}/:id/replies`, (c) =>
      c.json(
        repliesOf(
          db,
          c.req.param('id'),
          Number(c.req.query('limit')) || undefined,
        ) satisfies HostedRepliesResponse,
      ),
    );

    app.patch(`${HOSTED_PREFIX}/:id`, async (c) => {
      const body = await jsonBody(c.req.raw);
      const title = body.title;
      if (title !== null && typeof title !== 'string') {
        return c.json({ error: 'expected { title: string | null }' }, 400);
      }
      // Its Claude session is named with it (src/daemon/rename.ts): the board says the same.
      const done = await renameSession(db, c.req.param('id'), title, opts);
      const session = done?.hosted[0];
      if (!done || !session) return c.json({ error: 'no such session' }, 404);
      if (done.sessionId) this.#options.hub?.notify([done.sessionId]);
      return c.json({ session: facts(session) } satisfies HostedSessionResponse);
    });

    app.post(`${HOSTED_PREFIX}/:id/stop`, async (c) => {
      const session = await call('stop', { id: c.req.param('id') }, opts);
      return c.json({ session: facts(session) } satisfies HostedSessionResponse);
    });

    app.post(`${HOSTED_PREFIX}/:id/wake`, async (c) => {
      const session = await call('wake', { id: c.req.param('id') }, opts);
      return c.json({ session: facts(session) } satisfies HostedSessionResponse);
    });

    // Between a terminal and the Agent SDK (docs/sessions.md, "Switching between the kinds").
    app.post(`${HOSTED_PREFIX}/:id/backing`, async (c) => {
      const { to } = await jsonBody(c.req.raw);
      if (to !== 'terminal' && to !== 'chat') {
        return c.json({ error: 'to: terminal or chat' }, 400);
      }
      const { id, cwd } = findHosted(db, c.req.param('id'));
      const refused = await switchRefusal({
        to,
        cwd,
        settings: getSettings(db),
        hello: () => hello(socket),
      });
      if (refused) return c.json({ error: refused }, 409);
      const done = await sdkCall(call('switchBacking', { id, to }, opts));
      if (!done.ok) return c.json({ error: done.why }, 409);
      const session = await call('get', { id }, opts);
      return c.json({ session: facts(session) } satisfies HostedSessionResponse);
    });

    // A copy of the conversation as a session of its own (branch.ts; docs/sessions.md, "Branch").
    app.post(`${HOSTED_PREFIX}/:id/branch`, async (c) => {
      const body = await jsonBody(c.req.raw);
      const text = (key: string): string | null => {
        const value = body[key];
        if (value === undefined || value === null) return null;
        if (typeof value !== 'string') throw new HostedError(`${key}: text`, 400);
        return value;
      };
      const askedAt = Date.now();
      const done = await branchSession(
        {
          db,
          socket,
          remote: callerOf(c).kind !== 'local',
          own: this.#options.ownFeatures,
        },
        {
          ref: c.req.param('id'),
          at: text('at'),
          name: text('name'),
          prompt: text('prompt'),
        },
      );
      const words = text('prompt')?.trim() ? text('prompt') : null;
      if (words) {
        const first = { via: 'new' as const, text: words, from: sentFrom(c, db) };
        recordSend(db, done.session, OWNER, first, askedAt);
      }
      // The original's page and row say it has a branch now.
      this.#options.hub?.notify([done.parentId]);
      return c.json({ ...done, session: facts(done.session) } satisfies HostedBranchResponse, 201);
    });

    // A new session that reads this one's handoff (fresh.ts; docs/compaction.md, "Start fresh").
    app.post(`${HOSTED_PREFIX}/:id/fresh`, async (c) => {
      const remote = callerOf(c).kind !== 'local';
      const own = this.#options.ownFeatures;
      const done = await startFresh({ db, socket, remote, own }, c.req.param('id'));
      // The page and the row of the one it goes on from name it now.
      this.#options.hub?.notify([done.from]);
      return c.json({ ...done, session: facts(done.session) } satisfies HostedFreshResponse, 201);
    });

    // A question answered by a copy of the session that is never saved (ask.ts; docs/sessions.md,
    // "Ask"). It may take minutes: the answer is read from the list, never waited for here.
    app.post(`${HOSTED_PREFIX}/:id/ask`, async (c) => {
      const { question } = await jsonBody(c.req.raw);
      if (typeof question !== 'string') throw new HostedError('question: text', 400);
      const { ask } = startAsk({ db }, { ref: c.req.param('id'), question });
      return c.json({ ask } satisfies SessionAskResponse, 202);
    });
    app.post(`${HOSTED_PREFIX}/:id/ask/stop`, async (c) =>
      c.json({ ask: await stopAsk(db, c.req.param('id')) } satisfies SessionAskResponse),
    );
    app.get(`${HOSTED_PREFIX}/:id/asks`, (c) =>
      c.json(listAsks(db, c.req.param('id')) satisfies SessionAsksResponse),
    );

    // Back to just before a prompt, in a copy the session goes on in (rewind.ts; docs/sessions.md,
    // "Rewind to before this"), and Claude Code's own menu that restores files.
    app.post(`${HOSTED_PREFIX}/:id/rewind`, async (c) => {
      const { at } = await jsonBody(c.req.raw);
      if (typeof at !== 'string') return c.json({ error: 'expected { at: string }' }, 400);
      const done = await rewindSession({ db, socket }, { ref: c.req.param('id'), at });
      const { claudeSessionId } = done.session;
      this.#options.hub?.notify([done.parentId, ...(claudeSessionId ? [claudeSessionId] : [])]);
      return c.json({ ...done, session: facts(done.session) } satisfies HostedRewindResponse, 201);
    });
    app.post(`${HOSTED_PREFIX}/:id/restore-files`, async (c) => {
      const session = await openRestore({ db, socket }, c.req.param('id'));
      return c.json({ session: facts(session) } satisfies HostedSessionResponse);
    });

    app.delete(`${HOSTED_PREFIX}/:id`, async (c) => {
      const claude = listHosted(db).find((r) => r.id === c.req.param('id'))?.claudeSessionId;
      await call('remove', { id: c.req.param('id') }, opts);
      forgetMember(db, c.req.param('id'));
      forgetTeammate(db, c.req.param('id'));
      forgetReadMark(db, c.req.param('id'));
      forgetDraft(db, c.req.param('id'));
      // Removed for good: its open questions and action items are dropped, with why.
      const dropped = dropForRemoved(db, claude ?? null);
      if (dropped.length > 0) this.#options.hub?.notify(dropped);
      return c.json({ ok: true });
    });

    app.all('*', (c) => c.json({ error: 'not found' }, 404));
  }

  // ------------------------------------------------------------- WebSocket

  #open(ws: Bun.ServerWebSocket<BridgeSocket>): void {
    this.#sockets.add(ws);
    const { device, computer, far } = ws.data;
    if (far) {
      if (device !== undefined) this.#recordFar(device, ws.data.session);
      far.open(ws);
      return;
    }
    if (computer !== undefined) {
      const { direct } = computer;
      const end = () => ws.close(1008, 'the link was ended');
      ws.data.release = this.#options.remote?.hold(computer.id, end, { direct });
    }
    if (device !== undefined && this.#options.remote) {
      ws.data.release = this.#options.remote.hold(device, () =>
        ws.close(1008, 'remote access ended'),
      );
      // A device's terminal, its most powerful write, is in its record as it opens (serve.ts
      // records its other writes, which answer there; an upgrade answers nothing).
      try {
        recordDeviceOpening(this.#options.db, {
          deviceId: device,
          sessionId: ws.data.session,
          view: 'terminal',
        });
      } catch (error) {
        console.error(error);
      }
    }
    const { session, cols, rows, wake } = ws.data;
    DaemonConnection.open(
      {
        message: (m) => {
          if (m.t === 'size') ws.data.drawn = { cols: m.cols, rows: m.rows };
          if (ws.readyState !== 1) return;
          ws.send(JSON.stringify(m));
        },
        output: (bytes) => this.#send(ws, 2, bytes, true),
        screen: (bytes) => {
          ws.data.behind = false;
          ws.data.asked = false;
          this.#send(ws, 3, bytes, false);
        },
        close: () => {
          if (ws.readyState === 1) ws.close(1012, 'the session daemon closed the terminal');
        },
      },
      this.#options.socket ?? socketPath(),
    ).then(
      (conn) => {
        if (ws.readyState !== 1) {
          conn.close();
          return;
        }
        ws.data.conn = conn;
        conn.send({ t: 'attach', session, cols, rows, wake });
        for (const early of ws.data.early.splice(0)) this.#forward(ws, conn, early);
      },
      (error: unknown) => {
        if (ws.readyState !== 1) return;
        ws.send(JSON.stringify({ t: 'error', message: message(error) }));
        ws.close(1011, 'no session daemon');
      },
    );
  }

  #message(ws: Bun.ServerWebSocket<BridgeSocket>, data: string | Uint8Array): void {
    const conn = ws.data.conn;
    if (!conn) {
      if (ws.data.early.length < 100) ws.data.early.push(data);
      return;
    }
    this.#forward(ws, conn, data);
  }

  #forward(
    ws: Bun.ServerWebSocket<BridgeSocket>,
    conn: DaemonConnection,
    data: string | Uint8Array,
  ): void {
    if (typeof data !== 'string') {
      if (data[0] !== 2) return;
      const keys = data.subarray(1);
      // Kept before the keys go: the session's prompt hook asks who pressed Enter last.
      if (pressesEnter(keys)) this.#typed(ws.data);
      conn.input(keys);
      return;
    }
    let msg: unknown;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    const m = msg as Record<string, unknown>;
    const { cols, rows } = m;
    if (m.t === 'resize' && typeof cols === 'number' && typeof rows === 'number') {
      if (!ws.data.unsized) {
        // This machine's viewer: its size. `fit` is a paired device's word; a give-back has none.
        if (m.fit !== false) conn.send({ t: 'resize', cols, rows });
      } else if (m.fit === true) {
        // Fit to this phone: the one resize a device's is taken for, asked in so many words, and
        // only at a size a phone or a tablet has (phone-fit.ts).
        const owner = this.#fitOwner(ws);
        const allowed = fitSizeAllowed(cols, rows);
        if (allowed) this.#fits.ask(owner, { cols, rows }, ws.data.drawn ?? null);
        else owner.tell(false);
        this.#recordFit(ws, 'fit', allowed ? 202 : 400);
      } else if (m.fit === false) {
        this.#recordFit(ws, 'end', this.#fits.back(this.#fitOwner(ws)) ? 200 : 409);
      }
      // Any other resize of a device's is dropped: the phone never shrinks the Mac's view.
    } else if (m.t === 'snapshot') {
      conn.send({ t: 'snapshot' });
    } else if (m.t === 'detach') {
      conn.close();
      ws.close(1000, 'detached');
    }
  }

  /** Enter was pressed in this view: where its owner types from (src/core/sent-from.ts). */
  #typed({ session, from = null }: BridgeSocket): void {
    try {
      noteTyped(this.#options.db, session, from);
    } catch (error) {
      console.error(error);
    }
  }

  #send(
    ws: Bun.ServerWebSocket<BridgeSocket>,
    type: number,
    bytes: Uint8Array,
    droppable: boolean,
  ): void {
    if (ws.readyState !== 1) return;
    if (droppable && (ws.data.behind || ws.getBufferedAmount() > BROWSER_HIGH)) {
      ws.data.behind = true;
      this.#drain(ws);
      return;
    }
    const frame = new Uint8Array(bytes.byteLength + 1);
    frame[0] = type;
    frame.set(bytes, 1);
    if (ws.sendBinary(frame) === 0) ws.data.behind = true;
  }

  #drain(ws: Bun.ServerWebSocket<BridgeSocket>): void {
    const { conn } = ws.data;
    if (!conn || !ws.data.behind || ws.data.asked) return;
    if (ws.getBufferedAmount() > BROWSER_HIGH / 4) return;
    ws.data.asked = true;
    conn.send({ t: 'snapshot' });
  }

  /** A terminal a device opened on a linked computer, in its record as one here is. */
  #recordFar(deviceId: string, path: string): void {
    try {
      recordDeviceAction(this.#options.db, {
        deviceId,
        at: Date.now(),
        method: 'WS',
        path: path.slice(0, 500),
        sessionId: null,
        status: 101,
      });
    } catch (error) {
      console.error(error);
    }
  }

  /**
   * A fit and its end are a device's writes, in its record as its others are (serve.ts): `fit`
   * as asked (202 taken, 400 a size no phone has), `end` as it gives the size back (200, or 409
   * when it held no fit), by Back or by its connection ending.
   */
  #recordFit(ws: Bun.ServerWebSocket<BridgeSocket>, what: 'fit' | 'end', status: number): void {
    const { device, session } = ws.data;
    if (device === undefined) return;
    try {
      recordDeviceAction(this.#options.db, {
        deviceId: device,
        at: Date.now(),
        method: 'WS',
        path: `${HOSTED_PREFIX}/${session}/terminal/${what === 'fit' ? 'fit' : 'fit/end'}`,
        sessionId: session,
        status,
      });
    } catch (error) {
      console.error(error);
    }
  }

  /** The device's side of its fit, told through its socket. */
  #fitOwner(ws: Bun.ServerWebSocket<BridgeSocket>): FitOwner {
    ws.data.fit ??= {
      session: ws.data.session,
      tell: (fitted) => {
        if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'fit', fitted }));
      },
    };
    return ws.data.fit;
  }

  #close(ws: Bun.ServerWebSocket<BridgeSocket>): void {
    this.#sockets.delete(ws);
    ws.data.far?.close();
    // The phone's connection ended (hidden, closed, revoked, remote access off): its fit, if it
    // held one, gives the size from before back.
    if (ws.data.fit && this.#fits.ended(ws.data.fit)) this.#recordFit(ws, 'end', 200);
    ws.data.release?.();
    ws.data.conn?.close();
    ws.data.conn = null;
  }
}

const NO_STORE = { 'Cache-Control': 'no-store' };

/** The import plan of herdr's panes; with `only`, those panes are imported first. */
async function herdrPlan(db: Db, only: ReadonlySet<string> | null): Promise<HerdrImportResponse> {
  let panes: Awaited<ReturnType<typeof herdrPanes>>;
  try {
    panes = await herdrPanes();
  } catch (error) {
    return { available: false, error: message(error), rows: [] };
  }
  const rows = only ? importHerdr(db, panes, { only }) : importHerdr(db, panes, { dryRun: true });
  // Where a pane's Claude session runs now, which may no longer be herdr (src/core/where-running.ts).
  await whereNow(rows.flatMap((r) => (r.process ? [r.process] : [])));
  return { available: true, error: null, rows: rows.map(importRowView) };
}

async function jsonBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const data: unknown = await req.json();
    if (data && typeof data === 'object' && !Array.isArray(data))
      return data as Record<string, unknown>;
  } catch {
    // not JSON
  }
  throw new HostedError('expected a JSON object', 400);
}
