// The long-running server: HTTP plus change detection.
//
// Change detection costs next to nothing while nobody looks: a file watcher on
// Claude Code's sessions folder and a sweep every 15 s for processes that died.
// Both first take a cheap signature of the live files (names, sizes, times,
// whether each process runs) and of writes by other processes; the sessions
// are read into the store only when it changed.
// Only while a browser holds the event stream open does the server also poll
// SQLite's data_version once a second, to notice writes made by the CLI, read
// live sessions' transcripts as they grow (see src/core/indexer.ts), and
// refresh pull requests and work items from their providers (src/core/sync.ts).

import { existsSync, type FSWatcher, watch } from 'node:fs';
import { join } from 'node:path';
import { watchTurns } from '../core/agent/driver.ts';
import { hostedFor } from '../core/answers.ts';
import { sweepAttachments } from '../core/attachments.ts';
import { policyOf, switchedOn, tellAccepted, verdictFor } from '../core/auto-accept.ts';
import { sweepTemporary } from '../core/backup.ts';
import { tellBlocked } from '../core/blocked-notices.ts';
import { linkedComputers } from '../core/computers.ts';
import { tightenDataFolder } from '../core/data-folder.ts';
import { type Db, dataVersion, open, SCHEMA_VERSION } from '../core/db.ts';
import {
  deviceBook,
  recordDeviceAction,
  recordDeviceOpening,
  sessionOfPath,
} from '../core/devices.ts';
import { pruneHistory } from '../core/history.ts';
import { allowedNames, listenWarning, serverNames } from '../core/host-names.ts';
import { getHosted, listHosted, toHosted } from '../core/hosted.ts';
import { withBoardFacts } from '../core/hosted-rows.ts';
import { IconSource } from '../core/icon-source.ts';
import { foldTogether, sweepInbox } from '../core/inbox.ts';
import { Indexer, locateTranscript } from '../core/indexer.ts';
import { sweepDrafts } from '../core/kept-drafts.ts';
import { claudeDir, homeDir, listenHost, listenPort } from '../core/paths.ts';
import { readPlugins } from '../core/plugins.ts';
import { AUDIT_SWEEP_MS } from '../core/prompt-audit.ts';
import { sweepReadMarks } from '../core/read-marks.ts';
import { allowedCall, grantFor, spendAllow } from '../core/refusals.ts';
import { GitHubAccess, type GitHubAccessOptions } from '../core/repositories.ts';
import { settleReviews } from '../core/reviews.ts';
import { secret } from '../core/secrets.ts';
import { pictureFile } from '../core/session-picture.ts';
import { liveSignature, readLive, syncLive } from '../core/sessions.ts';
import { followNeverRun, getSettings } from '../core/settings.ts';
import { skillPlaces } from '../core/skills.ts';
import { sweepSkillsTrash } from '../core/skills-manage.ts';
import { mayStartByItself, type PlanAsk } from '../core/start-gate.ts';
import { applyVideoRetention } from '../core/storage.ts';
import { purgeExpiredTrash } from '../core/store.ts';
import { fileVitrineSuggestions, proposeRepeatedLessons } from '../core/suggestion-signals.ts';
import { ProviderSync } from '../core/sync.ts';
import { settle } from '../core/system-requests.ts';
import { TicketSearch } from '../core/ticket-search.ts';
import { TicketReader } from '../core/tickets/read.ts';
import { setPartSink, setTaskSink, timed } from '../core/timed.ts';
import { sweepTodo } from '../core/todo.ts';
import { accountBehind, type FindAccount, type FindSession } from '../core/vault/caller.ts';
import { onWhereChange, refreshWhere } from '../core/where-running.ts';
import { withLifecycle } from '../daemon/archive.ts';
import { call, DaemonUnavailable, hello, promptSender } from '../daemon/client.ts';
import { herdrInstalled, herdrPanes, importHerdr } from '../daemon/herdr.ts';
import { guardInstalled } from '../hooks/guard-install.ts';
import type { AutoAcceptRule, NoticeOffer } from '../shared/types.ts';
import { accountCheck, asksAccount } from './account.ts';
import { AfterSleep } from './after-sleep.ts';
import { ChangeHub, createApp } from './app.ts';
import { MacAwake, type MacAwakeOptions } from './awake/keeper.ts';
import { PowerReader } from './awake/power.ts';
import { MacSlept } from './awake/slept.ts';
import { AwayDecline } from './away-decline.ts';
import { ChatLive } from './chat-live.ts';
import { isChatStream, longRequest } from './chat-routes.ts';
import { compressor } from './compress.ts';
import { COMPUTERS_PREFIX } from './computer-routes.ts';
import { DaemonRestart, type RestartDaemon } from './daemon-restart.ts';
import { DesktopLease } from './desktop-lease.ts';
import { type Answer, errorsSaid } from './errors.ts';
import { followsOwner } from './follow-routes.ts';
import {
  answerWhileOn,
  endedAnswer,
  GateLog,
  type GateStep,
  gate,
  outsideRefusal,
  peerAddress,
  type RemoteOn,
  RemoteSwitch,
  sentWhileOn,
  verdictOf,
} from './gate.ts';
import { Helper, type HelperOptions, helperFolder } from './helper/service.ts';
import { PromptAudit } from './improve/audit.ts';
import { Reviewer, type ReviewerOptions } from './improve/service.ts';
import { InboxEvents } from './inbox-events.ts';
import { lifecycleSweep } from './lifecycle.ts';
import { LimitCarryOn } from './limit-carry-on.ts';
import { PlanLimitsService, readAlone, spentReset } from './limits.ts';
import { LinkBoard } from './link/board.ts';
import { LinkClient } from './link/client.ts';
import { LinkDoor } from './link/door.ts';
import { HeldBack } from './link/held-back.ts';
import { LinkMine } from './link/mine.ts';
import { storeLookMs } from './link/modes.ts';
import { LinkNotices } from './link/notices.ts';
import { LinkPairing } from './link/pair.ts';
import { atTarget, relayTarget } from './link/paths.ts';
import { LinkRelay } from './link/relay.ts';
import { isForget, isLinkPath, isLinkStream, linkApp } from './link/routes.ts';
import { Self } from './link/self.ts';
import { LinkShared } from './link/shared.ts';
import { LoadLog } from './load-log.ts';
import { LoadWatch } from './load-watch.ts';
import { LongKeeper } from './long/keeper.ts';
import { MapKeeper } from './map-keeper.ts';
import { serverAnswers } from './master/acts.ts';
import { Master, type MasterOptions, masterFolder } from './master/service.ts';
import { Far } from './move/far.ts';
import { MoveIn } from './move/in.ts';
import { MoveOut } from './move/out.ts';
import { isMovePath } from './move/routes.ts';
import { LINK_MOVES } from './move/words.ts';
import { sendHere } from './notice-sender.ts';
import { SystemNotices } from './notices.ts';
import { onScreen } from './on-screen.ts';
import { Pairing } from './remote/pairing.ts';
import { isOpenRemotePath, openRemoteApp, REMOTE_PREFIX, warnOwner } from './remote/routes.ts';
import { RemoteAccess } from './remote/switch.ts';
import { tailscale } from './remote/tailscale.ts';
import type { WayIn } from './remote/way-in.ts';
import { type RegisteredRoute, routesOf } from './route-names.ts';
import { WhenReader } from './routine-when.ts';
import { Scheduler, testClock } from './scheduler.ts';
import { SdkSessions } from './sdk-sessions.ts';
import { SelfControl } from './self-control.ts';
import { ServerSlot } from './slot-routes.ts';
import { bringsMuch, FILE_QUIET_S, forSlowReader, QUIET_S, UPLOAD_QUIET_S } from './slow-line.ts';
import { ownNames } from './system-routes.ts';
import { TeamPost } from './team-post.ts';
import { type BridgeSocket, TerminalBridge } from './terminals.ts';
import { Unanswered } from './unanswered.ts';
import { WORKTREES_PATH } from './worktree-routes.ts';
import { OverlapWatch } from './worktree-watch.ts';

/** How long after a start several notices of one kind are one (src/core/inbox.ts foldTogether). */
const START_NOTICES_MS = 60_000;
/** How often a move that nobody finished, or that a computer still has to hear of, is looked at; the
 * environment's VITRINE_MOVES_SWEEP_MS is for tests. */
const MOVES_SWEEP_MS = 60_000;
/** Between two steps of the hourly purge. */
const PURGE_PAUSE_MS = 100;
/** How often what sessions asked the desktop app to do is looked through for what lapsed. */
const LAPSING_MS = 60_000;

export interface WatchOptions {
  db: Db;
  hub: ChangeHub;
  /** Told about connected browsers and nudged when live sessions change. */
  indexer?: Indexer;
  /** Told about connected browsers: it refreshes providers only while there are some. */
  sync?: ProviderSync;
  /** How often to check for writes by other processes while a client listens. */
  pollMs?: number;
  /**
   * How often to read the live sessions folder whatever its watch said: a session whose process
   * died without a file change, and a change the watch missed.
   */
  sweepMs?: number;
  /** How long the sessions folder must be quiet before it is read. */
  debounceMs?: number;
  /** However often the folder changes, it is read at most this long after a change. */
  maxWaitMs?: number;
  /** The heavy slot: asked on every poll whether what the pages show of it changed. */
  slot?: { changed(): boolean };
  /** The sessions' mirror changed (a session's state among it): Keep this Mac awake evaluates. */
  sessionsChanged?: () => void;
}

/** Starts change detection; returns a function that stops it. */
export function watchChanges({
  db,
  hub,
  pollMs = 1000,
  sweepMs = 2000,
  debounceMs = 250,
  maxWaitMs = 1000,
  indexer,
  sync: providers,
  slot,
  sessionsChanged,
}: WatchOptions): () => void {
  let synced: string | null = null;
  const sync = () => {
    try {
      const signature = `${dataVersion(db)}\n${liveSignature()}`;
      if (signature === synced) return;
      const changed = timed('sessions mirror', () => syncLive(db));
      // Read only once it worked: a read that failed (the store locked by another process past
      // its wait) is made again by the next sweep, where the files no longer change.
      synced = signature;
      if (changed) {
        hub.notify();
        sessionsChanged?.();
      }
      // Where each live session's process runs, read once per process; the pages hear when read.
      void refreshWhere(readLive().values());
    } catch (error) {
      console.error('vitrine: session sync failed:', error);
    }
    indexer?.refreshLive();
  };

  let watcher: FSWatcher | null = null;
  let pending: ReturnType<typeof setTimeout> | null = null;
  // When the changes being folded began: another session's file that changes all the time must
  // not hold back this one's status (a fold that waited for quiet alone left it to the sweep).
  let since = 0;
  const watchSessions = () => {
    const dir = join(claudeDir(), 'sessions');
    if (watcher || !existsSync(dir)) return;
    try {
      watcher = watch(dir, () => {
        const now = Date.now();
        if (pending) clearTimeout(pending);
        else since = now;
        pending = setTimeout(
          () => {
            pending = null;
            timed('sessions sweep', sync);
          },
          Math.max(0, Math.min(debounceMs, since + maxWaitMs - now)),
        );
      });
      watcher.on('error', () => {
        watcher?.close();
        watcher = null; // the next sweep tries again
      });
    } catch {
      watcher = null;
    }
  };

  const sweep = setInterval(() => {
    watchSessions();
    timed('sessions sweep', sync);
  }, sweepMs);
  watchSessions();
  sync();

  let poll: ReturnType<typeof setInterval> | null = null;
  let pollEvery: number | null = null;
  let seen = dataVersion(db);
  const check = () => {
    const version = dataVersion(db);
    // The heavy slot keeps its own file, which the hook and `vitrine slot` write: a change
    // there alone has the pages ask the slot again, not everything they show.
    const slotChanged = slot?.changed() ?? false;
    if (version !== seen) {
      seen = version;
      hub.notify();
    } else if (slotChanged) {
      hub.notify(undefined, ['slot']);
    }
  };
  const onClients = (clients: number, pages: number, quiet: number) => {
    indexer?.setClients(clients);
    // A linked computer shows nothing the providers know.
    providers?.setClients(pages);
    // One with no page open has the store looked at seldom (src/server/link/modes.ts).
    const every = storeLookMs({ clients, quiet }, pollMs);
    if (every === pollEvery) return;
    if (pollEvery === null) seen = dataVersion(db);
    if (poll) clearInterval(poll);
    poll = every === null ? null : setInterval(() => timed('change poll', check), every);
    pollEvery = every;
  };
  const stopWatchingClients = hub.onClients(onClients);
  onClients(hub.clients, hub.pages, hub.quiet);
  const stopWhere = onWhereChange(() => hub.notify());

  return () => {
    clearInterval(sweep);
    if (pending) clearTimeout(pending);
    if (poll) clearInterval(poll);
    poll = null;
    stopWatchingClients();
    stopWhere();
    watcher?.close();
    watcher = null;
  };
}

/** How long a stop waits for the connections it ends. */
const STOP_MS = 500;

export interface ServeOptions {
  host?: string;
  port?: number;
  /** How the New session dialog reaches GitHub (tests hand it their own answers). */
  github?: GitHubAccessOptions;
  /** The helper's Agent SDK and claude (tests hand it a fake). */
  helper?: Pick<HelperOptions, 'sdk' | 'claude'>;
  /** The master agent's Agent SDK and claude (tests hand it a fake). */
  master?: Pick<MasterOptions, 'sdk' | 'claude'>;
  /** The Agent SDK and claude of the improvements' reviewer and the prompt audit (tests: a fake). */
  improve?: Pick<ReviewerOptions, 'sdk' | 'claude'>;
  /**
   * Test only: remote access on, under this name and login, so the gate's checks 3 to 8 and 10 can
   * be proved before pairing exists. No setting, variable or route passes it: `vitrine serve`
   * starts with remote access off, and nothing turns it on (src/server/gate.ts).
   */
  remote?: RemoteOn;
  /** Test only: the gate's checks switched off, one at a time, to prove each test red. */
  gateSkip?: ReadonlySet<GateStep>;
  /** The way in remote access's switch uses (src/server/remote/); tests hand a fake. */
  way?: WayIn;
  /** How the Claude Code session behind a connection is found; tests hand their own. */
  findSession?: FindSession;
  /** How the account behind a connection is found; tests hand their own. */
  findAccount?: FindAccount;
  /** Keep this Mac awake's hold, power source and working sessions (tests hand fakes). */
  awake?: Pick<MacAwakeOptions, 'hold' | 'power' | 'working'>;
  /** What restarts the session daemon when nothing works (tests hand one that restarts nothing). */
  restartDaemon?: RestartDaemon;
}

export interface Running {
  server: ReturnType<typeof Bun.serve>;
  url: string;
  /** Every route the server answers, the app's and the bridge's (tests/gate.test.ts requests each). */
  routes: readonly RegisteredRoute[];
  /** Remote access: off, unless a test turned it on (ServeOptions.remote); off() is check 10. */
  remote: RemoteSwitch;
  stop(): Promise<void>;
}

export function serve({
  host = listenHost(),
  port = listenPort(),
  github,
  helper: helperOptions,
  master: masterOptions,
  improve: improveOptions,
  remote: remoteOn,
  gateSkip,
  way,
  findSession,
  findAccount = accountBehind,
  awake: awakeOptions,
  restartDaemon,
}: ServeOptions = {}): Running {
  const db = open();
  const loose = tightenDataFolder();
  if (loose)
    console.warn(
      `vitrine: the data folder was open to other accounts (mode ${loose.from.toString(8)}): now 700`,
    );
  // What this start finds to tell: at most one notice of each kind in the Inbox.
  const started = Date.now();
  foldTogether(db, `start-${started}`, started + START_NOTICES_MS);
  const remote = new RemoteSwitch(remoteOn ?? null, { keepOpen: gateSkip?.has('off') ?? false });
  // A backup's snapshot or a restore's staging left by a process stopped midway: a copy of the store.
  for (const name of sweepTemporary(homeDir()))
    console.warn(`vitrine: removed ${name}, left by a stopped backup or restore`);
  const hub = new ChangeHub();
  // Keep this Mac awake (src/server/awake/, docs/remote.md "While the Mac sleeps"): the machine's
  // idle sleep held off by one child of this server while the setting's condition holds;
  // evaluated on the scheduler's tick and at once on a setting's, remote access's or a session's
  // change. Off by default: then no child starts.
  const awake = new MacAwake({
    db,
    remoteOn: () => remote.on !== null,
    notify: () => hub.notify(),
    ...awakeOptions,
  });
  const indexer = new Indexer({ db, onChange: (ids) => hub.notify(ids) });
  const sync = new ProviderSync(db, { onChange: (ids) => hub.notify(ids) });
  // A prompt was accepted by itself: by the owner's Allow for that very call, declined while they
  // were away (src/core/refusals.ts), which is then used up; else by the setting, which says so.
  const accepted = (input: Record<string, unknown>, rule: AutoAcceptRule) => {
    if (!spendAllow(db, input)) tellAccepted(db, input, rule, (ids) => hub.notify(ids));
  };
  // What sessions do now, from their hooks; a held request's session status from its live file.
  const chat = new ChatLive({
    notify: (ids) => hub.notify(ids),
    status: (id) => readLive().get(id)?.status ?? null,
    // Prompts accepted by themselves, by the setting; each kept and told (src/core/auto-accept.ts).
    auto: (input) => allowedCall(db, input) ?? verdictFor(db, input),
    onAuto: accepted,
    onDenied: (sessionId, { tool, input }, message) => {
      const hostedId = hostedFor(db, sessionId)?.id ?? null;
      tellBlocked(db, { sessionId, hostedId, tool, input, by: 'owner', reason: message });
    },
  });
  // The sessions the daemon runs through the Agent SDK, read into the same live state.
  const sdkSessions = new SdkSessions({
    db,
    chat,
    notify: (ids) => hub.notify(ids),
    auto: ({ id, cwd }) => ({
      policy: policyOf(db),
      session: { hosted: true, on: switchedOn(db, [id]).has(id) },
      cwd,
      granted: (tool, input) => {
        const of = getHosted(db, id)?.claudeSessionId;
        return Boolean(of && grantFor(db, of, { tool, input, cwd }));
      },
    }),
    onAuto: accepted,
    onLimit: (limit, at) => planLimits.heard(limit, at),
  });
  sdkSessions.start();
  // The gate's refusals: a line each in the log, within its caps, and a count for the doctor.
  const gateLog = new GateLog();
  // Slow requests, the event loop running late and slow runs of periodic tasks: lines in the log,
  // within their caps, and counts for the doctor; and what each route and task took in all
  // (src/server/load-log.ts).
  const loadLog = new LoadLog();
  setTaskSink((name, ms) => loadLog.task(name, ms));
  setPartSink((name, ms) => loadLog.part(name, ms));
  const stopLoopWatch = loadLog.watchLoop();
  // The plan's limits (src/server/limits.ts): asked of every turn's open Query through the
  // driver's watcher; a Query of their own on the owner's Read now, or every 10 minutes while a
  // page is open when planLimitsRefresh is on.
  const planLimits = new PlanLimitsService({
    db,
    notify: () => hub.notify(),
    onClients: (fn) => hub.onClients((_, pages) => fn(pages)),
    clients: () => hub.pages,
    readAlone: () => readAlone({ ...helperOptions, folder: helperFolder() }),
  });
  watchTurns(planLimits.watcher());
  // What the plan's limits say to the gate every start nobody pressed passes (src/core/start-gate.ts).
  const plan: PlanAsk = (kind, now) => {
    planLimits.look();
    return planLimits.held(kind, now);
  };
  // Who sends the system notifications (desktop-lease.ts): right from the start, whatever a server
  // that was cut off left in the store.
  const lease = new DesktopLease(db, Date.now, true);
  lease.settle();
  // The system notifications (notices.ts): found here, and sent by the app, a page or from here. The
  // daemon, which sent them, is silent meanwhile.
  const icons = new IconSource({ allowed: () => getSettings(db).iconFetch !== false });
  const notices = new SystemNotices({
    db,
    hosted: () => call('list', {}, { timeoutMs: 5000 }),
    live: chat,
    lease,
    pages: () => hub.pages,
    offer: (id) => hub.tell('notice', { id } satisfies NoticeOffer),
    phones: (one) => hub.tell('phone-notice', one),
    send: (notice, session) =>
      sendHere(notice, async () => (session ? pictureFile(db, icons, session, 256) : null)),
    notify: (ids) => hub.notify(ids),
  });
  notices.start();
  // Told within moments of a change that reached the server, such as a prompt a hook holds.
  const stopNotices = hub.onChange(() => notices.soon());
  // How loaded this machine is, read every 15 s (src/server/load-watch.ts).
  const load = new LoadWatch({ db, notify: () => hub.notify(undefined, ['machine-load']) });
  load.start();
  // The never-run list as the setting has it, in the file the hook before each command reads.
  try {
    followNeverRun(db);
  } catch (error) {
    console.error('vitrine: the never-run list could not be written:', error);
  }
  const app = createApp({
    db,
    hub,
    indexer,
    sync,
    chat,
    lease,
    notices,
    icons,
    own: () => ({
      port: server.port ?? port,
      names: [...ownNames(), ...(remote.on ? [remote.on.name] : [])],
    }),
    gateLog,
    loadLog,
    load,
    planLimits,
    findSession,
    awake: { state: () => awake.state(), changed: () => void awake.evaluate() },
    worktrees: { heavy: () => slot.get(false)?.state().holds ?? [] },
    map: () => map,
    ...(github?.credentials ? { credentials: github.credentials } : {}),
    tickets: new TicketReader({ credentials: github?.credentials, githubFetch: github?.fetch }),
  });
  // Hosted sessions' terminals: REST and a WebSocket relayed to the session daemon. The pages
  // hear through the hub when a starting session's dialog comes or goes.
  // The heavy slot: its routes on the bridge, its reaper on a timer (src/server/slot-routes.ts).
  const slot = new ServerSlot();
  slot.start(() => hub.notify(undefined, ['slot']));
  // The helper: a small Claude conversation of the app's own, behind the bridge's checks
  // (src/server/helper/). It sees the hosted sessions as the Sessions page does.
  const helper = new Helper({
    db,
    notify: () => hub.notify(),
    hosted: async () => {
      try {
        return withBoardFacts(db, await call('list', {}, { timeoutMs: 5000 }));
      } catch (error) {
        if (!(error instanceof DaemonUnavailable)) throw error;
        return withBoardFacts(
          db,
          listHosted(db).map((row) => toHosted(row)),
        );
      }
    },
    folder: helperFolder(),
    ...helperOptions,
    log: (line) => {
      if (process.env.VITRINE_HELPER_DEBUG) console.error(`helper: ${line.trimEnd()}`);
    },
  });
  // The master agent: one chat that knows every session and manages them, behind the bridge's
  // checks (src/server/master/). It sees the hosted sessions with their life-cycle marks.
  const master = new Master({
    db,
    notify: (ids) => hub.notify(ids),
    hosted: async () => {
      try {
        return withBoardFacts(db, withLifecycle(db, await call('list', {}, { timeoutMs: 5000 })));
      } catch (error) {
        if (!(error instanceof DaemonUnavailable)) throw error;
        return withBoardFacts(
          db,
          listHosted(db).map((row) => toHosted(row)),
        );
      }
    },
    folder: masterFolder(),
    // A check-in holds two hours after the helper met the usage limits, as the reviewer does.
    limitSeen: () => helper.limitWarnedAt(),
    plan,
    // Answer cards go through To do's own functions: the held requests, the answers' delivery.
    answers: serverAnswers(db, chat, (ids) => hub.notify(ids)),
    ...masterOptions,
    log: (line) => {
      if (process.env.VITRINE_MASTER_DEBUG) console.error(`master: ${line.trimEnd()}`);
    },
  });
  // The improvements' reviewer (src/server/improve/): a batch of suggestions judged by one fresh
  // agent run, started by the owner or the hourly sweep; it closes runs a stopped server left open
  // as it starts. A rate-limit warning the helper or the master saw holds its sweep two hours.
  const improving = {
    db,
    notify: () => hub.notify(),
    limitSeen: () => {
      const seen = [helper.limitWarnedAt(), master.limitWarnedAt()].filter(
        (at): at is number => at !== null,
      );
      return seen.length > 0 ? Math.max(...seen) : null;
    },
    ...improveOptions,
    log: (line: string) => {
      if (process.env.VITRINE_IMPROVE_DEBUG) console.error(`improve: ${line.trimEnd()}`);
    },
  };
  const improve = new Reviewer(improving);
  // The monthly prompt audit (src/server/improve/audit.ts): asked every ten minutes, so the first
  // time is ten minutes after the start; it closes an audit a stopped server left open.
  // Comments the server before this one was sending when it stopped (reviews.ts).
  settleReviews(db);
  const audit = new PromptAudit(improving);
  const auditing = setInterval(() => {
    try {
      audit.sweep();
    } catch (error) {
      console.error(error);
    }
  }, AUDIT_SWEEP_MS);
  // What sessions asked the desktop app to do and nobody decided lapses (system-requests.ts).
  const lapsing = setInterval(() => {
    try {
      if (settle(db)) hub.notify();
    } catch (error) {
      console.error(error);
    }
  }, LAPSING_MS);
  // The scheduler's clock (src/server/scheduler.ts): sessions' wake-ups, delivered through the
  // session daemon's calls; every 15 s (VITRINE_SCHEDULER_TICK_MS for tests) and once at start.
  // Carrying on a session the Mac's sleep stopped mid-response (src/server/after-sleep.ts), on the
  // scheduler's tick, sharing its caps and the day's spend of scheduled work.
  // afterSleep and scheduler name each other, so each is typed rather than inferred.
  const afterSleep: AfterSleep = new AfterSleep({
    db,
    notify: (ids) => hub.notify(ids),
    plan,
    others: {
      daySpent: (now) => scheduler.scheduledSpentToday(now),
      routinesRunning: () => scheduler.routines.running(),
    },
  });
  // Sessions that asked to sleep or be archived once their turn ends, on the same tick.
  const selfControl = new SelfControl({ db, notify: (ids) => hub.notify(ids) });
  // Long-living sessions going on by themselves (docs/long-living.md), on the same tick.
  const power = new PowerReader();
  const longKeeper = new LongKeeper({
    db,
    notify: (ids) => hub.notify(ids),
    index: (sid, cwd) => void indexer.request(sid, cwd),
    limits: () => planLimits.active(),
    plan,
    readLimits: () => planLimits.whileGoing(),
    power: () => power.read(),
    guarded: guardInstalled,
  });
  // What the sessions of a team and their owner write to one another, on the same tick, and at once
  // after the owner's press (docs/teams.md).
  const teamPost = new TeamPost({
    db,
    notify: (ids) => hub.notify(ids),
    index: (sid, cwd) => void indexer.request(sid, cwd),
    plan,
  });
  // The session daemon restarted when nothing works, once that was asked for, on the same tick.
  const daemonRestart = new DaemonRestart({
    db,
    notify: () => hub.notify(),
    now: testClock(),
    ...(restartDaemon ? { daemon: restartDaemon } : {}),
  });
  const scheduler: Scheduler = new Scheduler({
    db,
    notify: (ids) => hub.notify(ids),
    index: (sid, cwd) => void indexer.request(sid, cwd),
    onScreen: (sid, now) => onScreen(db, (id) => chat.watched(id), sid, now),
    afterSleep,
    longKeeper,
    selfControl,
    teamPost,
    daemonRestart,
    plan,
    limitCarryOn: new LimitCarryOn({
      db,
      stopped: (stop) => planLimits.stopped(stop),
      said: (id) => sdkSessions.limitStop(id),
      resetKnown: (stop, now) => spentReset(db, stop.window, now),
    }),
    // The master's scheduled check-ins ride on this clock (docs/master.md, "Check-ins").
    // So do messages waiting for a session's turn to end (send_when_idle).
    checkIns: async (now, settled) => {
      await master.pendingTick(now).catch((error: unknown) => {
        console.warn('vitrine: master send when idle:', error);
      });
      // And the master's answers to sessions whose command no longer waits for them.
      await master.talks.tick(now).catch((error: unknown) => {
        console.warn('vitrine: master answer to a session:', error);
      });
      return master.checkInTick(now, settled);
    },
    everyTick: () => void awake.evaluate(),
    // This Mac slept while sessions were working: the Inbox says so, once per sleep.
    slept: new MacSlept({
      db,
      state: () => awake.state(),
      working: awakeOptions?.working,
      notify: () => hub.notify(),
    }),
  });
  // The New routine form's When box: words its reader refused, read by the helper's small model
  // (src/server/routine-when.ts), through the helper's SDK and claude (tests hand a fake).
  const whenReader = new WhenReader({
    db,
    now: () => Date.now(),
    folder: helperFolder(),
    ...helperOptions,
    log: (line) => {
      if (process.env.VITRINE_HELPER_DEBUG) console.error(`routine when: ${line.trimEnd()}`);
    },
    logCall: (line) => console.log(`vitrine: ${line}`),
  });
  // Remote access's switch (src/server/remote/switch.ts): off until the owner turns it on in
  // Settings; a stored On is checked against the way in before the gate believes it.
  // Pairing's code lives in memory only, and goes when remote access goes off.
  const pairing = new Pairing();
  // remoteAccess reads the server's port and the server's bridge holds remoteAccess: typed.
  const wayIn = way ?? tailscale();
  const remoteAccess: RemoteAccess = new RemoteAccess({
    way: wayIn,
    gate: remote,
    port: () => Number(server.port ?? port),
    changed: (on) => {
      if (!on) {
        pairing.forget();
        linking.code.forget();
      }
      void awake.evaluate();
    },
    wentOff: (reason) =>
      warnOwner(db, 'Remote access went off by itself', reason, () => hub.notify()),
  });
  // Pairing, "who am I" and forgetting itself: a remote caller's, past the bridge (routes.ts).
  const openRemote = openRemoteApp({
    db,
    gate: remote,
    pairing,
    way: wayIn.label,
    notify: () => hub.notify(),
  });
  // Linked computers (src/server/link/, docs/computers.md): linking by a code of its own, and what
  // a linked one asks of this one; and this computer's own lines to the others, quiet while no
  // page is open. Nothing runs for it while none is linked.
  const self = new Self({ db, gate: remote, port: () => Number(server.port ?? port) });
  const linkClient = new LinkClient({ db, hub });
  // The person's arrangements, the same on each (src/core/shared-rows.ts).
  const linkShared = new LinkShared({ db, hub, client: linkClient });
  // What begins to wait on another one, told here when the person is here.
  const linkNotices = new LinkNotices({
    db,
    self,
    client: linkClient,
    tell: (facts) => notices.tell(facts),
  });
  // And what waits here, told there alone while the person is there.
  const heldBack = new HeldBack({ db, self, lease });
  linkClient.hears({
    mine: (id, before, after) =>
      void linkNotices
        .heard(id, before, after)
        .catch((error: unknown) => console.error('vitrine: a notification:', error)),
    live: (id) => void linkShared.exchange(id),
    shared: (id, to) => linkShared.heard(id, to),
    tells: (id, on) =>
      void heldBack
        .said(id, on)
        .catch((error: unknown) => console.error('vitrine: who notifies:', error)),
  });
  linkClient.start();
  linkShared.follow();
  // Everybody's place on the map (docs/map.md), the linked computers' sessions too.
  const map: MapKeeper = new MapKeeper({
    db,
    notify: () => hub.notify(undefined, ['map']),
    linked: () =>
      linkedComputers(db).map(({ id }) => ({
        computer: id,
        sessions: linkClient.view(id).sessions,
      })),
  });
  map.start();
  const stopMap = hub.onChange(() => map.changed());
  // What nobody answered, told again (unanswered.ts), by the way the first notification came.
  const unanswered = new Unanswered({
    db,
    presence: () => self.presence(),
    watched: (id) => chat.watched(id),
    lease,
    tell: (facts, options) => notices.tell(facts, options),
    notify: (ids) => hub.notify(ids),
  });
  unanswered.start();
  // Prompts nobody answers, declined while the person is away (away-decline.ts). Off by default.
  const awayDecline = new AwayDecline({
    db,
    chat,
    presence: () => self.presence(),
    sender: promptSender(),
    notify: (ids) => hub.notify(ids),
  });
  awayDecline.start();
  const linking: LinkPairing = new LinkPairing({
    db,
    self,
    gate: remote,
    way: wayIn.label,
    changed: () => {
      linkClient.changed();
      linkShared.follow();
    },
    ended: (id) => {
      linkClient.forget(id);
      linkShared.forget(id);
    },
    notify: () => hub.notify(),
  });
  // Sessions moved to a linked computer, and from one (src/server/move/): each goes on where its row
  // in the store says, after a restart too.
  const moving = { db, notify: (ids?: readonly string[]) => hub.notify(ids) };
  const moves = { out: new MoveOut({ ...moving, far: new Far(db) }), in: new MoveIn(moving) };
  const movesLeft = setInterval(() => {
    moves.in.sweep();
    moves.out.sweep().catch((error: unknown) => console.error('vitrine: moves:', error));
  }, Number(process.env.VITRINE_MOVES_SWEEP_MS) || MOVES_SWEEP_MS);
  const links = linkApp({
    db,
    hub,
    board: new LinkBoard({ db, self }),
    mine: new LinkMine({ db, self }),
    shared: linkShared,
    self,
    pairing: linking,
    moves: moves.in,
    arrived: (id) => linkClient.arrived(id),
    tells: (id) => linkNotices.tells(id),
    heldFor: (id) => heldBack.heldFor(id),
  });
  const terminals: TerminalBridge = new TerminalBridge({
    db,
    host,
    hub,
    scheduler,
    teamPost,
    afterSleep,
    awayDecline,
    selfControl,
    daemonRestart,
    whenReader,
    github: new GitHubAccess(github),
    // The Ticket field's search reads GitHub as the dialog's clones do (tests hand their answers).
    tickets: new TicketSearch({ credentials: github?.credentials, githubFetch: github?.fetch }),
    slot,
    helper,
    master,
    improve,
    audit,
    chat,
    remote,
    remoteAccess,
    pairing,
    computers: {
      db,
      self,
      linking,
      client: linkClient,
      door: new LinkDoor({ db, gate: remote, client: linkClient }),
    },
    moves,
    vaultFindSession: findSession,
  });
  // The names Host may give, read once as the server starts: a change to config.json or the
  // environment takes a restart, as the address and port do.
  const names = allowedNames(serverNames(host));
  const gateContext = {
    names,
    log: gateLog,
    remote,
    devices: deviceBook(db),
    computers: linking.book(),
    bridge: {
      needsToken: (path: string) => terminals.needsToken(path),
      token: () => terminals.token(),
    },
    skip: gateSkip,
  };
  /**
   * A paired device's answer: each write recorded with the device and its status, a chat it opens
   * too (a terminal's is recorded as its socket opens, terminals.ts), and the body
   * held, so that turning remote access off or revoking the device ends it (check 10); one still
   * waited for is answered 401 then.
   */
  const forDevice = async (
    device: string,
    req: Request,
    answer: Response | undefined | Promise<Response | undefined>,
  ) => {
    let res: Response | undefined;
    try {
      // Forget this device ends the device before it answers; that answer, which removes the
      // cookie, is the one a device gets afterwards (a revoked device's later ones end at once).
      if (req.method === 'POST' && new URL(req.url).pathname === `${REMOTE_PREFIX}/forget`) {
        res = await answer;
        return res;
      }
      const first = await answerWhileOn(remote, device, answer);
      if (first === null) return endedAnswer();
      res = first;
      return res && (await sentWhileOn(remote, device, res));
    } finally {
      const { pathname } = new URL(req.url);
      const opened = isChatStream(pathname) && res?.ok ? sessionOfPath(pathname) : null;
      if (opened !== null && req.method === 'GET') {
        try {
          recordDeviceOpening(db, { deviceId: device, sessionId: opened, view: 'chat' });
        } catch (error) {
          console.error(error);
        }
      }
      // Recorded also when the route failed or was cut off: the attempt, without a status.
      if (
        !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase()) &&
        !followsOwner(atTarget(pathname)?.path ?? pathname)
      ) {
        try {
          recordDeviceAction(db, {
            deviceId: device,
            at: Date.now(),
            method: req.method.toUpperCase().slice(0, 16),
            path: pathname.slice(0, 500),
            sessionId: sessionOfPath(pathname),
            status: res?.status ?? null,
          });
        } catch (error) {
          console.error(error);
        }
      }
    }
  };
  /** A linked computer's answer, ended with its link, or with remote access when it came that way. */
  const forComputer = async (
    { computer, direct }: { computer: string; direct: boolean },
    req: Request,
    answer: Response | undefined | Promise<Response | undefined>,
  ) => {
    // The answer to the request that ends the link is the last one it gets.
    if (isForget(new URL(req.url).pathname)) return answer;
    const res = await answerWhileOn(remote, computer, answer, { direct });
    if (res === null) return endedAnswer();
    return res && sentWhileOn(remote, computer, res, { direct });
  };
  const compress = compressor();
  // Another account of this machine is no owner (src/server/account.ts).
  const checkAccount = accountCheck({ find: findAccount, serverPort: () => server.port ?? port });
  const server: Bun.Server<BridgeSocket> = Bun.serve({
    hostname: host,
    port,
    websocket: terminals.websocket,
    // For an answer whose body is a file Bun takes this time and not the request's own. Every
    // request is given the short one first, so the long one is the files' alone (slow-line.ts).
    idleTimeout: FILE_QUIET_S,
    fetch(req, srv) {
      srv.timeout(req, QUIET_S);
      // Every request meets the gate first, whatever it asks for (src/server/gate.ts); it keeps
      // who is asking for the routes behind it (callerOf).
      const peer = peerAddress(req, srv);
      const refused = gate(req, gateContext, peer?.address ?? null);
      if (refused) return refused;
      if (peer && asksAccount(req, (path) => terminals.handles(path)))
        return checkAccount(req, peer).then(() => answerTo(req, srv));
      return answerTo(req, srv);
    },
  });
  /** The answer to a request the gate let in, once it is known who asks. */
  function answerTo(req: Request, srv: typeof server) {
    const caller = verdictOf(req, () => null);
    // From outside, a write without the board access token goes no further, whatever its route.
    const said = errorsSaid(outsideRefusal(req, () => secret('boardToken')) ?? route(req, srv));
    const answer = forSlowReader(srv, req, said);
    // A WebSocket upgrade answers nothing here; the bridge holds the socket (terminals.ts).
    if (caller.kind === 'local' || answer === undefined) return answer;
    // Beyond this machine what is sent is made smaller first, so that forDevice still holds the
    // body that goes out.
    const sent = compress(req, answer);
    if (caller.kind === 'computer') return forComputer(caller, req, sent);
    return caller.kind === 'device' ? forDevice(caller.device, req, sent) : sent;
  }
  /** Where a request the gate let in goes. */
  function route(req: Request, srv: typeof server): Answer {
    // The event stream is quiet between changes; keep Bun from closing it.
    // A provider sync of every record can take a minute before it answers.
    const path = new URL(req.url).pathname;
    // An upload over a slow line; the time a route sets below counts over this one.
    if (bringsMuch(req)) srv.timeout(req, UPLOAD_QUIET_S);
    // Each answer is timed, but those that wait by design (the event streams, a sync of every
    // record, a model's read): a slow one is a line in the log (src/server/load-log.ts).
    if (isOpenRemotePath(path))
      return loadLog.request(req.method, path, () => openRemote.fetch(req, srv));
    if (isLinkStream(path)) {
      srv.timeout(req, 0);
      return links.fetch(req, srv);
    }
    // A route here that a linked computer asks for comes back as a request of its own.
    if (relayTarget(path) !== null) return relay.answer(req, srv);
    if (isLinkPath(path)) {
      // Linking waits while the other computer's address is tried; a move looks at a repository.
      srv.timeout(req, path.startsWith(LINK_MOVES) ? 120 : 30);
      return loadLog.request(req.method, path, () => links.fetch(req, srv));
    }
    // The other computer may take its time over the code (PAIR_MS, src/server/link/pair.ts).
    if (path === COMPUTERS_PREFIX && req.method === 'POST') srv.timeout(req, 60);
    // Both computers look at what a move would do.
    if (isMovePath(path)) srv.timeout(req, 120);
    if (terminals.handles(path))
      return loadLog.request(req.method, path, () => terminals.fetch(req, srv));
    if (path === '/api/events' || longRequest(path)) srv.timeout(req, 0);
    else if (path === '/api/providers/sync') srv.timeout(req, 600);
    // A large file of the page over a slow line: its reader takes the next piece when it can, which
    // may be longer than Bun's 10 s after the last one, and a file cut off is a page that fails.
    else if (path.startsWith('/assets/')) srv.timeout(req, FILE_QUIET_S);
    // A folder of many files is counted, and removed, slowly (worktree-routes.ts).
    else if (path.startsWith(`${WORKTREES_PATH}/`)) srv.timeout(req, 0);
    else if (path === WORKTREES_PATH) srv.timeout(req, 120);
    // The When box's model read may take its whole 20 s timeout (routine-when.ts).
    else if (path === '/api/routines/read-when') srv.timeout(req, 30);
    // The server goes along as the app's env: the Skills page's changes check the peer's address.
    else return loadLog.request(req.method, path, () => app.fetch(req, srv));
    return app.fetch(req, srv);
  }
  const relay = new LinkRelay<typeof server>({
    db,
    gate: (inner, peer) => gate(inner, gateContext, peer),
    route: (inner, srv) => route(inner, srv),
  });
  const routes = [
    ...routesOf(app),
    ...terminals.routes,
    ...routesOf(openRemote),
    ...routesOf(links),
    ...relay.routes,
  ];
  loadLog.nameRoutes(routes);
  // VITRINE_PROVIDER_SYNC=off: no background refresh (tests, demos); a manual sync still runs.
  const background = process.env.VITRINE_PROVIDER_SYNC !== 'off';
  // Who else is changing the same files (docs/worktrees.md).
  const overlaps = new OverlapWatch(db, () => hub.notify());
  overlaps.start();
  const stopWatching = watchChanges({
    db,
    hub,
    indexer,
    sync: background ? sync : undefined,
    slot,
    sessionsChanged: () => {
      void awake.evaluate();
      overlaps.sessionsChanged();
    },
  });
  // What the Inbox hears from the server itself (src/server/inbox-events.ts): a new schema, the
  // daemon started anew, sessions it resumed, plugins behind, caches about to run out.
  const inbox = new InboxEvents(db, {
    schema: SCHEMA_VERSION,
    plugins: () => readPlugins(skillPlaces(db)).plugins,
    daemonStart: async () => (await hello())?.startedAt ?? null,
    notify: () => hub.notify(),
    onClients: (fn) => hub.onClients((_, pages) => fn(pages)),
    clients: () => hub.pages,
    // For work that finished with nobody looking: as the daemon lists them.
    hosted: () => call('list', {}, { timeoutMs: 5000 }),
    requests: () => chat.requests(),
    // herdr's Claude panes, read-only, for the first notice that some could be imported; only
    // where herdr is on the machine and the terminals are on.
    herdr: async () =>
      herdrInstalled() && !terminals.disabled()
        ? importHerdr(db, await herdrPanes(), { dryRun: true })
        : null,
  });
  // The hourly purge, a step at a time: each fails and is timed by itself, so the log and the
  // doctor name the one that takes long.
  const purges: readonly (readonly [string, () => void])[] = [
    // Videos past the owner's video retention go to the trash; items trashed longer ago than the
    // trash retention go for good.
    [
      'trash',
      () => {
        const moved = applyVideoRetention(db);
        if (purgeExpiredTrash(db) + moved > 0) hub.notify();
      },
    ],
    // Open action items and questions nobody changed for the expiry setting expire, and closed
    // ones go for good after the trash's retention.
    [
      'to do',
      () => {
        const swept = sweepTodo(db);
        if (swept.sessions.length > 0) hub.notify(swept.sessions);
      },
    ],
    // Deleted skills past skillsTrashDays leave Vitrine's skills trash for good.
    ['skills trash', () => void sweepSkillsTrash(getSettings(db).skillsTrashDays ?? 30)],
    // The helper's conversations and transcripts past helperKeepDays go.
    ['helper', () => void helper.sweep()],
    // The master's earlier conversations and transcripts past masterKeepDays go.
    ['master', () => void master.sweep()],
    // Usage per session past usageSessionKeepDays goes; day totals past usageDayKeepDays.
    ['usage history', () => void pruneHistory(db)],
    // Files attached in the chat 30 days ago that no conversation shows any more go.
    [
      'attachments',
      () =>
        void sweepAttachments((id) => {
          const row = getHosted(db, id);
          const path = row?.claudeSessionId ? locateTranscript(row.claudeSessionId, row.cwd) : null;
          return path ? [path] : [];
        }),
    ],
    // Drafts not touched for 30 days go, and the drafts and read marks of sessions no longer here.
    [
      'drafts and read marks',
      () => {
        sweepDrafts(db);
        sweepReadMarks(db);
      },
    ],
    // Notifications last raised longer ago than inboxKeepDays go.
    [
      'inbox',
      () => {
        if (sweepInbox(db) > 0) hub.notify();
      },
    ],
    // Plugins behind are noted.
    ['plugin updates', () => inbox.hourly()],
    // Vitrine's own improvement suggestions from its signals (src/core/suggestion-signals.ts).
    [
      'suggestions',
      () => {
        if (fileVitrineSuggestions(db, Date.now()).length > 0) hub.notify();
      },
    ],
    // A long-living session's lesson seen a third time: asked whether the project gets it.
    [
      'repeated lessons',
      () => {
        if (proposeRepeatedLessons(db, Date.now()) > 0) hub.notify();
      },
    ],
    // The improvements' reviewer: one batch when enough suggestions wait and nothing holds it,
    // not waited for; otherwise why is kept for its status (src/core/review-schedule.ts).
    // Held while this machine is under load: the next sweep tries again.
    ['reviewer', () => (mayStartByItself('review') ? undefined : void improve.sweep())],
  ];
  const purge = ([name, step]: (typeof purges)[number]) => {
    try {
      timed(`hourly purge: ${name}`, step);
    } catch (error) {
      console.error(error);
    }
  };
  for (const step of purges) purge(step);
  // Later runs leave the event loop to others between two steps.
  let purgeOver = false;
  const purging = setInterval(async () => {
    for (const step of purges) {
      if (purgeOver) return;
      purge(step);
      await Bun.sleep(PURGE_PAUSE_MS);
    }
  }, 3_600_000);
  // The sessions' life cycle (src/server/lifecycle.ts): long idle hosted sessions go to sleep,
  // untouched ones and those whose temporary folder is gone are archived. Every 10 minutes; the
  // environment's VITRINE_LIFECYCLE_SWEEP_MS and VITRINE_SESSIONS_SLEEP_AFTER_MS (instead of
  // sessionSleepAfterHours) are for tests and checks.
  let sweeping = false;
  const lifecycle = async () => {
    if (sweeping) return;
    sweeping = true;
    try {
      const sleepAfter = Number(process.env.VITRINE_SESSIONS_SLEEP_AFTER_MS);
      const swept = await lifecycleSweep(db, {
        ...(sleepAfter > 0 ? { limitMs: sleepAfter } : {}),
      });
      if (swept.slept.length + swept.archived.length > 0) hub.notify();
      const settings = getSettings(db);
      await inbox.lifecycle(swept, {
        sleepHours:
          sleepAfter > 0 ? sleepAfter / 3_600_000 : (settings.sessionSleepAfterHours ?? 6),
        archiveDays: settings.sessionArchiveAfterDays ?? 30,
      });
    } catch (error) {
      console.error(error);
    } finally {
      sweeping = false;
    }
  };
  const lifecycling = setInterval(
    () => void timed('lifecycle sweep', lifecycle),
    Number(process.env.VITRINE_LIFECYCLE_SWEEP_MS) || 10 * 60_000,
  );
  scheduler.start();
  moves.in.resume();
  moves.out.resume();
  remoteAccess.start().catch((error: unknown) => console.error('vitrine: remote access:', error));
  remoteAccess.watch();
  const url = `http://${host}:${server.port}`;
  console.log(`vitrine on ${url}  data: ${homeDir()}`);
  const beyond = listenWarning(host);
  if (beyond) console.warn(`vitrine: WARNING: ${beyond}`);
  return {
    server,
    url,
    routes,
    remote,
    async stop() {
      // First: the hold's child goes whatever fails below (it would go with this process anyway).
      awake.stop();
      stopNotices();
      notices.stop();
      // The daemon runs on: it has the owner's own switch again, whatever fails below.
      lease.stop();
      remoteAccess.stop();
      clearInterval(purging);
      clearInterval(auditing);
      clearInterval(movesLeft);
      overlaps.stop();
      moves.in.stop();
      await moves.out.stop();
      clearInterval(lapsing);
      purgeOver = true;
      stopLoopWatch();
      setTaskSink(null);
      setPartSink(null);
      chat.close();
      sdkSessions.close();
      await helper.close();
      await master.close();
      clearInterval(lifecycling);
      await scheduler.stop();
      await afterSleep.settle();
      await longKeeper.settle();
      await teamPost.settle();
      inbox.stop();
      unanswered.stop();
      awayDecline.stop();
      watchTurns(null);
      planLimits.stop();
      stopMap();
      map.stop();
      linkShared.stop();
      linkClient.stop();
      load.stop();
      slot.close();
      terminals.close();
      stopWatching();
      indexer.stop();
      sync.stop();
      hub.close();
      // The port closes at once. Bun 1.3.14 goes on counting each WebSocket the server closed itself
      // (terminals.close, above), and then this promise never resolves: waited for a moment only.
      await Promise.race([server.stop(true), Bun.sleep(STOP_MS)]);
      db.sqlite.close();
    },
  };
}

if (import.meta.main) {
  const running = serve();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      running.stop().finally(() => process.exit(0));
    });
  }
}
