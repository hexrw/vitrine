// The session daemon: a long-lived process, separate from the web server, that owns one
// terminal per hosted session (src/daemon/terminal.ts) and serves them on a private Unix socket
// (src/daemon/protocol.ts). Restarting or rebuilding the web server never touches it.
//
// When it starts (after a reboot, a crash or an update of itself), the sessions that were
// running come back as sleeping: each resumes (`claude --resume <id>`) when it is opened or
// prompted. Only after a forced stop (src/daemon/restart.ts) does it resume a few by itself,
// those whose prompt cache is still alive. Every start goes through one wake queue
// (wake-queue.ts), one at a time with a gap. A session whose Claude session id still runs
// somewhere else (in herdr, another terminal) is never woken: two processes on one session would
// corrupt it.
//
// It also reads Claude Code's live session files (src/core/sessions.ts) for each running
// session's status: to learn its Claude session id when the hook did not report it, to tell
// viewers, and to raise a system notification when a session starts waiting on the owner or
// finishes a turn after working a while.
//
// A terminal runs claude straight, with the environment the owner's login shell builds
// (launch.ts, shell-env.ts). One started through the shell instead may show something that waits
// before Claude is up (a start-up file's question): while the shell is still the terminal's
// process, Claude has no status and the screen has shown text and then rested, the record's
// `dialog` is `shell`, with the screen's last line. Nothing answers it.
//
// A session run through the Agent SDK (backing 'chat') has no terminal: sdk-sessions.ts runs it,
// and every method here that needs one asks for the record's kind first.
import {
  chmodSync,
  existsSync,
  type FSWatcher,
  readFileSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute } from 'node:path';
import { loadSdk } from '../core/agent/driver.ts';
import { sessionCaches } from '../core/cache.ts';
import { sessionNow } from '../core/calls.ts';
import { type Db, open } from '../core/db.ts';
import {
  createHosted,
  deleteHosted,
  findHosted,
  getHosted,
  HostedError,
  type HostedRow,
  type LiveRecord,
  lastScreenLine,
  listHosted,
  liveRecordOf,
  promptDraft,
  readTrustDialog,
  renameHosted,
  reorderHosted,
  showsBeforeClaude,
  statusOf,
  toHosted,
  updateHosted,
} from '../core/hosted.ts';
import { locateTranscript } from '../core/indexer.ts';
import { endsOnReply } from '../core/last-turn.ts';
import { backgroundCommand, parseProcesses } from '../core/lifecycle.ts';
import { wakeRefusal } from '../core/moves.ts';
import { localUrl } from '../core/paths.ts';
import { runCommand } from '../core/run.ts';
import { readScreenDialog, screenRefusal } from '../core/screen-dialog.ts';
import { pidAlive, readLive } from '../core/sessions.ts';
import { getSettings } from '../core/settings.ts';
import {
  checkStartOptions,
  StartOptionsError,
  startDefaults,
  startOptionsRecord,
} from '../shared/start-options.ts';
import { typedWords } from '../shared/typed-words.ts';
import type {
  HostedBacking,
  HostedSession,
  HostedStartOptions,
  SessionStatus,
} from '../shared/types.ts';
import {
  type ClaudeStart,
  claudeCommand,
  type LaunchPlan,
  liveDir,
  loginShell,
  planLaunch,
  planSdk,
  type SdkPlan,
  SHELL_LAUNCH,
  shellStartEnv,
  stableAgent,
} from './launch.ts';
import { Notifier } from './notify.ts';
import {
  agentLink,
  pidPath,
  privateDir,
  screenPath,
  screensDir,
  socketPath,
  terminalsDir,
  writePrivate,
} from './paths.ts';
import {
  type CreateParams,
  encodeFrame,
  FINISHES_TURN,
  FRAME_DATA,
  FRAME_JSON,
  FRAME_SCREEN,
  FrameReader,
  type Hello,
  jsonFrame,
  type Method,
  MODEL_FEATURE,
  MODEL_NAME,
  MOVES_FEATURE,
  PROTOCOL,
  parseMessage,
  type ReadResult,
  SDK_FEATURE,
  SDK_FILES_FEATURE,
  SDK_HOLD_FEATURE,
  SDK_NO_TERMINAL,
  SDK_SWITCH_FEATURE,
  type ServerMessage,
  START_OPTIONS_FEATURE,
} from './protocol.ts';
import {
  CONTINUE_PROMPT,
  clearIntent,
  type DaemonRecord,
  planRestart,
  readIntent,
  readRecord,
  writeRecord,
} from './restart.ts';
import type { RuntimeHost } from './sdk.ts';
import { isSdkCall, SDK_IN_TERMINAL, type SdkListener, SdkSessions } from './sdk-sessions.ts';
import { ShellEnvCache } from './shell-env.ts';
import { KindSwitch, type SwitchFacts } from './switch.ts';
import { clampCols, clampRows, HostedTerminal, type Viewer } from './terminal.ts';
import { WakeQueue } from './wake-queue.ts';

/** What this daemon does beyond protocol 1 (Hello.features). */
export const FEATURES = [
  'wake-queue',
  'restart-resume',
  'draft',
  MODEL_FEATURE,
  START_OPTIONS_FEATURE,
  SDK_FEATURE,
  SDK_SWITCH_FEATURE,
  SDK_HOLD_FEATURE,
  SDK_FILES_FEATURE,
  MOVES_FEATURE,
];

export interface DaemonOptions {
  /** The store; opened from VITRINE_HOME when not given. */
  db?: Db;
  socket?: string;
  /** After one start ends, the next queued wake waits this long (2 s). */
  wakeGapMs?: number;
  /** How often lifecycle.json says the daemon is alive (a minute). */
  aliveMs?: number;
  /** How often Claude's live session files are read besides the file watcher. */
  scanMs?: number;
  /** A turn longer than this raises a notification when it ends. */
  notifyAfterMs?: number;
  /** A sleeping or exited terminal nobody looks at is freed after this long. */
  idleMs?: number;
  /** How often changed screens are saved. */
  saveMs?: number;
  /** How long the login shell's start-up files may take when its environment is read. */
  envTimeoutMs?: number;
  /** Makes the loader of the Agent SDK, called at the first start of a session through it. */
  sdk?: (log: (line: string) => void) => RuntimeHost['load'];
  log?: (line: string) => void;
}

/** A connection's queued bytes past which its output is dropped until it drains. */
const CONN_HIGH = 2 * 1024 * 1024;
/** A turn longer than this raises a notification when it ends. */
const NOTIFY_AFTER_MS = 45_000;
const DEFAULT_COLS = 120;
const DEFAULT_ROWS = 40;
/** After a forced restart: how long a resume waits for the session's last process to end... */
const LAST_ENDS_MS = 20_000;
/** ...for one without a terminal, whose Claude first finishes the turn it was in... */
const LAST_TURN_MS = 2 * 60 * 60_000;
/** ...and how often it looks, in the first wait and after it. */
const LAST_LOOK_MS = 250;
const LAST_TURN_LOOK_MS = 2000;
/** A shell started on the terminal has had this long to become claude before its screen counts. */
const SHELL_WAIT_MS = 3000;
/** ...and its screen has rested this long: what shows there waits. */
const SHELL_REST_MS = 1000;
/** After a prompt's Enter, Claude's own file may still say idle for this long. */
const PROMPTED_MS = 2000;
/** Between a prompt's Enter and the next prompt's text: read together, they are one paste. */
const ENTER_REST_MS = 150;

const minutes = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return m < 1 ? `${Math.round(ms / 1000)} s` : `${m} min`;
};

/** One client of the socket: makes calls, or watches one session as a Viewer (or SdkListener). */
class Conn implements Viewer, SdkListener {
  readOnly = false;
  session: string | null = null;
  /** Attached with `view: 'sdk'`: JSON frames of a session through the Agent SDK. */
  sdk = false;
  readonly #reader = new FrameReader();
  readonly #queue: Uint8Array[] = [];
  #queued = 0;
  #behind = false;
  #closed = false;

  constructor(
    readonly socket: Bun.Socket<undefined>,
    private readonly daemon: SessionDaemon,
  ) {}

  get closed(): boolean {
    return this.#closed;
  }

  receive(chunk: Uint8Array): void {
    let frames: ReturnType<FrameReader['push']>;
    try {
      frames = this.#reader.push(chunk);
    } catch (error) {
      this.fail(error instanceof Error ? error.message : String(error));
      return;
    }
    for (const frame of frames) this.daemon.handle(this, frame.type, frame.payload);
  }

  send(message: ServerMessage): void {
    this.#write(jsonFrame(message), false);
  }

  /** Sends an error and closes the connection. */
  fail(message: string): void {
    this.send({ t: 'error', message });
    this.end();
  }

  end(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.socket.end();
  }

  // Viewer
  output(bytes: Uint8Array): void {
    this.#write(encodeFrame(FRAME_DATA, bytes), true);
  }

  // SdkListener
  relay(frame: Uint8Array): void {
    this.#write(frame, true);
  }

  size(cols: number, rows: number): void {
    this.send({ t: 'size', cols, rows });
  }

  snapshot(screen: string): void {
    this.#write(encodeFrame(FRAME_SCREEN, screen), false);
  }

  exit(code: number | null, signal: string | null, stopped?: boolean): void {
    this.send({ t: 'exit', code, signal, stopped: stopped === true });
  }

  closedBySocket(): void {
    this.#closed = true;
    this.#queue.length = 0;
    this.#queued = 0;
  }

  drain(): void {
    while (this.#queue.length > 0) {
      const head = this.#queue[0];
      if (!head) break;
      const n = this.socket.write(head);
      if (n < 0) return;
      this.#queued -= Math.max(0, n);
      if (n < head.byteLength) {
        this.#queue[0] = head.subarray(n);
        return;
      }
      this.#queue.shift();
    }
    if (this.#behind) {
      this.#behind = false;
      this.daemon.resync(this);
    }
  }

  #write(frame: Uint8Array, droppable: boolean): void {
    if (this.#closed) return;
    if (droppable && (this.#behind || this.#queued > CONN_HIGH)) {
      this.#behind = true;
      return;
    }
    if (this.#queue.length === 0) {
      const n = this.socket.write(frame);
      if (n < 0) return;
      if (n >= frame.byteLength) return;
      this.#queue.push(frame.subarray(n));
      this.#queued += frame.byteLength - n;
      return;
    }
    this.#queue.push(frame);
    this.#queued += frame.byteLength;
  }
}

interface Runtime {
  term: HostedTerminal;
  /** When a viewer last left or the process last ended: freed after idleMs with no viewers. */
  idleSince: number;
  /** How its current process was started through the login shell; null when claude runs straight. */
  shell: ShellStart | null;
}

interface WakeOptions {
  cols?: number;
  rows?: number;
  sshAuthSock?: string | null;
  prompt?: string | null;
  model?: string | null;
}

interface ShellStart {
  pid: number;
  /** The shell has been seen replaced (by claude): its screen is Claude's from then on. */
  replaced: boolean;
  /** A look at which program the process runs is under way. */
  looking: boolean;
}

interface Watched {
  status: SessionStatus | null;
  since: number;
}

export class SessionDaemon {
  readonly db: Db;
  readonly socket: string;
  readonly startedAt = Date.now();
  readonly #options: DaemonOptions;
  readonly #log: (line: string) => void;
  readonly #runtimes = new Map<string, Runtime>();
  readonly #conns = new Set<Conn>();
  readonly #sockets = new WeakMap<Bun.Socket<undefined>, Conn>();
  readonly #watched = new Map<string, Watched>();
  /** Sessions whose screen showed Claude Code's folder trust dialog at the last scan. */
  readonly #asking = new Set<string>();
  /** Sessions whose login shell waits on the owner before Claude is up: the screen's last line. */
  readonly #shellWaits = new Map<string, string>();
  readonly #shellEnv: ShellEnvCache;
  readonly #notifier: Notifier;
  readonly #timers: ReturnType<typeof setTimeout>[] = [];
  #listener: Bun.UnixSocketListener<undefined> | null = null;
  #watcher: FSWatcher | null = null;
  #scanPending: ReturnType<typeof setTimeout> | null = null;
  #stopping = false;
  #live: Map<string, LiveRecord> = new Map();
  readonly #queue: WakeQueue<HostedSession>;
  /** Why a queued wake could not start the session, until it next starts. */
  readonly #wakeErrors = new Map<string, string>();
  /** Those without a terminal whose Claude of before this daemon still finishes its turn. */
  readonly #finishing = new Set<string>();
  /** The sessions through the Agent SDK. */
  readonly #sdk: SdkSessions;
  /** The model named for each session's running process; none: Claude Code's own default. */
  readonly #models = new Map<string, string>();
  /** Moves a session from one kind to the other; what starts or stops one waits for it. */
  readonly #switch: KindSwitch;
  /** The prompt being typed into each terminal, and the rest after it: the next waits for both. */
  readonly #typing = new Map<string, Promise<void>>();

  constructor(options: DaemonOptions = {}) {
    this.#options = options;
    this.db = options.db ?? open();
    this.socket = options.socket ?? socketPath();
    this.#log = options.log ?? ((line) => console.log(`${new Date().toISOString()} ${line}`));
    this.#shellEnv = new ShellEnvCache({ timeoutMs: options.envTimeoutMs });
    this.#notifier = new Notifier(() => getSettings(this.db).sessionNotifications !== false);
    this.#queue = new WakeQueue<HostedSession>({
      gapMs: options.wakeGapMs ?? 2000,
      // Viewers of each session whose place changed hear it (waking, 2 ahead).
      onChange: (ids) => {
        for (const id of ids) {
          const row = getHosted(this.db, id);
          if (row) this.#announce(row);
        }
      },
    });
    this.#sdk = new SdkSessions({
      db: this.db,
      load: options.sdk?.(this.#log) ?? loadSdk,
      place: (row, sshAuthSock) => this.#planSdk(row, sshAuthSock),
      wake: (id) => this.wake(id),
      refuseDuplicate: (claudeSessionId, own) => this.#refuseDuplicate(claudeSessionId, own),
      stopping: () => this.#stopping,
      // Once it stops, lifecycle.json says how: nothing may write over that.
      record: () => {
        if (!this.#stopping) this.#record();
      },
      announce: (row) => {
        if (!this.#stopping) this.#announce(row);
      },
      notify: (notice) => this.#notifier.notify(notice),
      notifyAfterMs: options.notifyAfterMs ?? NOTIFY_AFTER_MS,
      log: this.#log,
    });
    this.#switch = new KindSwitch({
      db: this.db,
      stopping: () => this.#stopping,
      facts: (row) => this.#switchFacts(row),
      startOptions: (row) => {
        if (!isDir(row.cwd)) throw new HostedError(`the folder ${row.cwd} is gone`, 409);
        return storedStartOptions(row);
      },
      refuseDuplicate: (claudeSessionId, own) => this.#refuseDuplicate(claudeSessionId, own),
      background: (row) => this.#backgroundOf(row),
      end: async (row) => {
        if (row.backing !== 'chat') {
          await this.#runtimes.get(row.id)?.term.stop(3000);
          return null;
        }
        await this.#sdk.stop(row.id);
        return this.#sdk.left(row.id);
      },
      moved: (row) => {
        // What a wake failed with was the other kind's.
        this.#wakeErrors.delete(row.id);
        if (!this.#stopping) this.#announce(row);
      },
      // A wake starts with the default model again; the other kind goes on with the one it had.
      start: (id) =>
        this.#enqueue(id, { model: this.#models.get(id) ?? null }).catch((error: unknown) =>
          this.#wakeFailed(id, error),
        ),
      log: this.#log,
    });
  }

  // ------------------------------------------------------------ lifecycle

  /** Takes the socket (refusing when another daemon has it), restores sessions, listens. */
  async start(): Promise<void> {
    privateDir(terminalsDir());
    privateDir(screensDir());
    // The fallback folder for a long data path (src/daemon/paths.ts); a socket given by hand
    // lives where it was put.
    if (this.socket === socketPath() && !process.env.VITRINE_SESSIONS_SOCKET) {
      privateDir(dirname(this.socket));
    }
    await this.#claimSocket();
    const restored = this.#restore();
    const old = process.umask(0o077);
    try {
      this.#listener = Bun.listen({
        unix: this.socket,
        socket: {
          binaryType: 'uint8array',
          open: (socket) => {
            const conn = new Conn(socket, this);
            this.#sockets.set(socket, conn);
            this.#conns.add(conn);
          },
          data: (socket, data) => this.#sockets.get(socket)?.receive(data),
          drain: (socket) => this.#sockets.get(socket)?.drain(),
          close: (socket) => this.#closeConn(socket),
          error: (socket) => this.#closeConn(socket),
        },
      });
    } finally {
      process.umask(old);
    }
    try {
      chmodSync(this.socket, 0o600);
    } catch {
      // the umask made it 0600 already
    }
    writeFileSync(pidPath(), `${process.pid}\n`, { mode: 0o600 });
    this.#watchClaude();
    this.#every(this.#options.saveMs ?? 60_000, () => this.#saveScreens(false));
    this.#every(60_000, () => this.#freeIdle());
    this.#every(this.#options.aliveMs ?? 60_000, () => this.#record());
    this.#log(
      `vitrine session daemon (protocol ${PROTOCOL}, pid ${process.pid}) on ${this.socket}: ` +
        `${listHosted(this.db).length} sessions, ${restored} were running and now sleep`,
    );
  }

  /**
   * Ends every terminal (they come back sleeping at the next start), saves screens, closes. The
   * stop is on purpose when a fresh stop intent was written for it, or `onPurpose` says so (Ctrl+C
   * on a daemon run by hand); otherwise it was forced (the machine shutting down, a kill), and the
   * next daemon may resume what ran (restart.ts).
   */
  async stop(onPurpose: string | null = null): Promise<void> {
    if (this.#stopping) return;
    // What ran, and how it stops, before the terminals end.
    const intent = readIntent();
    const by = intent?.by ?? onPurpose;
    this.#record({ at: Date.now(), onPurpose: by !== null, by });
    clearIntent();
    this.#stopping = true;
    this.#queue.close(new HostedError('the daemon is stopping', 409));
    for (const timer of this.#timers) clearTimeout(timer);
    if (this.#scanPending) clearTimeout(this.#scanPending);
    this.#watcher?.close();
    this.#listener?.stop(true);
    this.#listener = null;
    await Promise.all([...this.#runtimes.values()].map((rt) => rt.term.stop(3000)));
    this.#saveScreens(true);
    try {
      await this.#sdk.closeAll();
    } catch (error) {
      this.#log(`closing the sessions through the Agent SDK: ${error}`);
    }
    for (const conn of this.#conns) conn.end();
    for (const rt of this.#runtimes.values()) rt.term.dispose();
    this.#runtimes.clear();
    rmSync(this.socket, { force: true });
    try {
      if (readFileSync(pidPath(), 'utf8').trim() === String(process.pid)) rmSync(pidPath());
    } catch {
      // gone already
    }
    this.#log(`vitrine session daemon stopped (${by !== null ? `on purpose: ${by}` : 'forced'})`);
  }

  async #claimSocket(): Promise<void> {
    if (!existsSync(this.socket)) return;
    let other = false;
    try {
      const probe = await Bun.connect({ unix: this.socket, socket: { data: () => {} } });
      probe.end();
      other = true;
    } catch {
      other = false; // a socket file nothing listens on: left by a daemon that died
    }
    if (other) {
      let pid = '?';
      try {
        pid = readFileSync(pidPath(), 'utf8').trim();
      } catch {}
      throw new Error(`another session daemon (pid ${pid}) listens on ${this.socket}`);
    }
    rmSync(this.socket, { force: true });
  }

  /**
   * Sessions a daemon left running (it crashed, or the machine went down without stopping it)
   * sleep now, like those it stopped itself. After a forced stop, a few of those that ran resume
   * by themselves through the wake queue (planRestart). Returns how many were left running.
   */
  #restore(): number {
    const previous = readRecord();
    // An intent left from before this start is about nothing any more.
    clearIntent();
    const rows = listHosted(this.db);
    const was = rows.filter((row) => row.state === 'running');
    for (const row of was) updateHosted(this.db, row.id, { state: 'sleeping', pid: null });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const claudeIds = (previous?.running ?? []).flatMap((r) => {
      const id = byId.get(r.id)?.claudeSessionId;
      return id ? [id] : [];
    });
    const now = Date.now();
    const caches = claudeIds.length > 0 ? sessionCaches(this.db, claudeIds, claudeIds, now) : null;
    const settings = getSettings(this.db);
    const plan = planRestart(
      previous,
      (id) => {
        const row = byId.get(id);
        const state = !row ? 'gone' : row.state === 'exited' ? 'exited' : 'sleeping';
        return {
          id,
          state,
          archived: row?.archivedAt != null,
          cache: row?.claudeSessionId ? (caches?.get(row.claudeSessionId) ?? null) : null,
        };
      },
      {
        limit: settings.sessionEagerResume ?? 3,
        withinMs: (settings.sessionRestartWithinHours ?? 12) * 3_600_000,
      },
      now,
    );
    if (previous) {
      const how = previous.stop
        ? previous.stop.onPurpose
          ? `stopped on purpose (${previous.stop.by ?? 'unknown'})`
          : 'stopped without an intent (forced)'
        : 'cut off without stopping (forced)';
      const skipped = plan.skipped.map((s) => `${s.id.slice(0, 8)} ${s.why}`).join(', ');
      this.#log(
        `the last daemon was ${how}; resuming ${plan.resume.length}` +
          (plan.resume.length > 0
            ? ` (${plan.resume.map((r) => `${r.id.slice(0, 8)}${r.busy ? ' busy' : ''}`).join(', ')})`
            : '') +
          (skipped ? `; not resumed: ${skipped}` : ''),
      );
    }
    const continueAfter = settings.sessionContinueAfterRestart === true;
    for (const { id, busy } of plan.resume) {
      updateHosted(this.db, id, { cutBusy: busy ? 1 : 0 });
      // Asked at once but for one whose last process is still there, which a wake would refuse.
      const woken = this.#lastRuns(id)
        ? this.#lastEnds(id).then(() => this.#resume(id))
        : this.#resume(id);
      woken
        .then(async (session) => {
          if (!session) return;
          const started = getHosted(this.db, id)?.startedAt ?? Date.now();
          const row = updateHosted(this.db, id, { restartResumedAt: started });
          if (row) this.#announce(row);
          if (busy && continueAfter && row?.cutBusy === 1) {
            await this.#ready(id, 90_000);
            await this.prompt(id, CONTINUE_PROMPT, false);
          }
        })
        .catch((error) =>
          this.#log(
            `resume of ${id} after the restart refused: ${error instanceof Error ? error.message : error}`,
          ),
        );
    }
    this.#record();
    return was.length;
  }

  /** Whether the session's Claude still runs in a process of before this daemon. */
  #lastRuns(id: string): boolean {
    const claudeId = getHosted(this.db, id)?.claudeSessionId;
    const live = claudeId ? readLive().get(claudeId) : undefined;
    return live !== undefined && pidAlive(live.pid);
  }

  /**
   * A daemon that was cut off takes its sessions' processes with it, each a moment later: once its
   * terminal or its input has closed. Waits for that one, and not for good: one that goes on runs
   * elsewhere, and the wake says so. Without a terminal it ends only once the turn it was in has
   * come to its end, however long that takes.
   */
  async #lastEnds(id: string): Promise<void> {
    const began = Date.now();
    const until = began + (this.#isSdk(id) ? LAST_TURN_MS : LAST_ENDS_MS);
    if (this.#isSdk(id)) this.#finishing.add(id);
    try {
      while (!this.#stopping && Date.now() < until && this.#lastRuns(id)) {
        await Bun.sleep(Date.now() - began < LAST_ENDS_MS ? LAST_LOOK_MS : LAST_TURN_LOOK_MS);
      }
    } finally {
      this.#finishing.delete(id);
    }
  }

  /**
   * The wake of one that ran when the daemon was cut off; null when it was put away, removed or
   * started since. Without a terminal its turn may have come to its end without the daemon: then it
   * was not cut off, and nothing of it is left to continue.
   */
  async #resume(id: string): Promise<HostedSession | null> {
    const row = getHosted(this.db, id);
    if (row?.state !== 'sleeping' || row.archivedAt !== null) return null;
    const { claudeSessionId, cwd } = row;
    const path =
      row.backing === 'chat' && claudeSessionId ? locateTranscript(claudeSessionId, cwd) : null;
    if (path && endsOnReply(path)) updateHosted(this.db, id, { cutBusy: 0 });
    return this.wake(id);
  }

  /** Writes lifecycle.json: alive now, what runs, and how it stops when `stop` is given. */
  #record(stop?: DaemonRecord['stop']): void {
    const running = [...this.#runtimes.entries()]
      .filter(([, rt]) => rt.term.running)
      .map(([id]) => ({ id, busy: this.#watched.get(id)?.status === 'busy' }))
      .concat(this.#sdk.running());
    try {
      writeRecord({
        pid: process.pid,
        startedAt: this.startedAt,
        aliveAt: Date.now(),
        running,
        ...(stop ? { stop } : {}),
      });
    } catch (error) {
      this.#log(
        `could not write lifecycle.json: ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  #every(ms: number, fn: () => void): void {
    const timer = setInterval(fn, ms);
    this.#timers.push(timer);
  }

  #closeConn(socket: Bun.Socket<undefined>): void {
    const conn = this.#sockets.get(socket);
    if (!conn) return;
    conn.closedBySocket();
    this.#conns.delete(conn);
    this.#sockets.delete(socket);
    this.#sdk.closed(conn);
    if (conn.session && conn.sdk) this.#sdk.detach(conn.session, conn);
    else if (conn.session) {
      const rt = this.#runtimes.get(conn.session);
      if (rt) {
        rt.term.detach(conn);
        if (rt.term.viewers === 0) rt.idleSince = Date.now();
      }
    }
  }

  // ------------------------------------------------------------- messages

  handle(conn: Conn, type: number, payload: Uint8Array): void {
    if (type === FRAME_DATA) {
      if (conn.sdk) {
        conn.fail(SDK_NO_TERMINAL);
        return;
      }
      const rt = conn.session ? this.#runtimes.get(conn.session) : undefined;
      rt?.term.input(conn, payload);
      return;
    }
    if (type !== FRAME_JSON) return;
    const message = parseMessage(payload);
    if (!message) {
      conn.fail('expected a JSON object with a string t');
      return;
    }
    const rt = conn.session ? this.#runtimes.get(conn.session) : undefined;
    switch (message.t) {
      case 'call': {
        const id = typeof message.id === 'number' ? message.id : -1;
        const method = typeof message.method === 'string' ? message.method : '';
        this.#call(method, message.params, conn).then(
          (value) => conn.send({ t: 'result', id, ok: true, value }),
          (error: unknown) =>
            conn.send({
              t: 'result',
              id,
              ok: false,
              error: error instanceof Error ? error.message : String(error),
              status: error instanceof HostedError ? error.status : 500,
            }),
        );
        return;
      }
      case 'attach':
        this.#attach(conn, message).catch((error: unknown) =>
          conn.fail(error instanceof Error ? error.message : String(error)),
        );
        return;
      case 'resize': {
        if (conn.sdk) {
          conn.fail(SDK_NO_TERMINAL);
          return;
        }
        const cols = Number(message.cols);
        const rows = Number(message.rows);
        if (rt && cols > 0 && rows > 0) rt.term.resize(conn, cols, rows);
        return;
      }
      case 'snapshot':
        rt?.term.requestSnapshot(conn);
        return;
      case 'detach':
        conn.end();
        return;
      default:
        conn.fail(`unknown message ${message.t}`);
    }
  }

  /** A connection drained after falling behind: it gets a fresh snapshot, or hears of the gap. */
  resync(conn: Conn): void {
    if (conn.sdk) {
      conn.send({ t: 'sdk-gap' });
      return;
    }
    const rt = conn.session ? this.#runtimes.get(conn.session) : undefined;
    rt?.term.requestSnapshot(conn);
  }

  async #attach(conn: Conn, message: Record<string, unknown>): Promise<void> {
    if (conn.session) throw new Error('this connection is attached already');
    const ref = typeof message.session === 'string' ? message.session : '';
    let row = findHosted(this.db, ref);
    const sdk = message.view === 'sdk';
    // Before the wake below: a refused attach starts nothing.
    if (sdk !== (row.backing === 'chat')) throw new Error(sdk ? SDK_IN_TERMINAL : SDK_NO_TERMINAL);
    const cols = Number(message.cols) || undefined;
    const rows = Number(message.rows) || undefined;
    const wake = message.wake;
    if ((row.state === 'sleeping' && wake) || (row.state === 'exited' && wake === 'any')) {
      await this.wake(row.id, { cols, rows });
      row = getHosted(this.db, row.id) ?? row;
      // The wake waited for a switch, and the session is of the other kind now.
      if (sdk !== (row.backing === 'chat')) {
        throw new Error(sdk ? SDK_IN_TERMINAL : SDK_NO_TERMINAL);
      }
    }
    if (conn.closed) return;
    const rt = sdk ? null : this.#runtime(row);
    conn.sdk = sdk;
    conn.session = row.id;
    conn.readOnly = message.readOnly === true;
    // The view `sdk` is a server's own subscription, there while nobody looks: no opening of it.
    if (!conn.readOnly && !sdk) {
      row = updateHosted(this.db, row.id, { lastAttachedAt: Date.now() }) ?? row;
    }
    conn.send({ t: 'attached', session: this.#view(row) });
    if (rt) rt.term.attach(conn, cols, rows);
    else this.#sdk.attach(row.id, conn, typeof message.since === 'number' ? message.since : null);
  }

  // ---------------------------------------------------------------- calls

  async #call(method: string, raw: unknown, conn: Conn): Promise<unknown> {
    const p: Record<string, unknown> =
      raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const str = (key: string): string | undefined =>
      typeof p[key] === 'string' ? (p[key] as string) : undefined;
    const num = (key: string): number | undefined =>
      typeof p[key] === 'number' && Number.isFinite(p[key]) ? (p[key] as number) : undefined;
    const id = () => {
      const ref = str('id');
      if (!ref) throw new HostedError('give a session id');
      return findHosted(this.db, ref).id;
    };
    if (isSdkCall(method)) {
      const to = id();
      const said = await this.#sdk.call(method, to, p, conn);
      if (method === 'sdkControl' && p.method === 'setModel' && 'ok' in said && said.ok) {
        this.#named(to, Array.isArray(p.args) ? p.args[0] : null);
      }
      return said;
    }
    switch (method as Method) {
      case 'hello':
        return this.hello();
      case 'list':
        return this.list();
      case 'get':
        return this.view(id());
      case 'create':
        return this.create({
          cwd: str('cwd') ?? '',
          title: str('title') ?? null,
          prompt: str('prompt') ?? null,
          resume: str('resume') ?? null,
          model: str('model') ?? null,
          // Checked in create, whatever its form: absent stays absent (the defaults).
          ...('startOptions' in p ? { startOptions: p.startOptions as HostedStartOptions } : {}),
          // Likewise.
          ...('backing' in p ? { backing: p.backing as HostedBacking } : {}),
          cols: num('cols'),
          rows: num('rows'),
          sshAuthSock: str('sshAuthSock') ?? null,
        });
      case 'wake':
        return this.wake(id(), {
          cols: num('cols'),
          rows: num('rows'),
          sshAuthSock: str('sshAuthSock') ?? null,
        });
      case 'queueWake':
        return this.queueWake(id(), { cols: num('cols'), rows: num('rows') });
      case 'stop':
        return this.stopSession(id());
      case 'remove':
        await this.remove(id());
        return { removed: true };
      case 'rename':
        return this.#view(renameHosted(this.db, id(), str('title') ?? null));
      case 'reorder': {
        const ids = Array.isArray(p.ids)
          ? p.ids.filter((x): x is string => typeof x === 'string')
          : [];
        return reorderHosted(this.db, ids).map((row) => this.#view(row));
      }
      case 'send': {
        const to = id();
        if (this.#isSdk(to)) return this.#sdk.send(to, str('data') ?? '');
        return { sent: this.#runningTerm(to).write(str('data') ?? '') };
      }
      case 'prompt':
        return this.prompt(id(), str('text') ?? '', p.force === true);
      case 'read':
        return this.read(id(), num('lines'));
      case 'switchBacking': {
        const to = str('to');
        if (to !== 'terminal' && to !== 'chat') throw new HostedError('to: terminal or chat');
        return this.#switch.to(id(), to);
      }
      default:
        throw new HostedError(`unknown method ${method}`);
    }
  }

  hello(): Hello {
    const rows = listHosted(this.db);
    return {
      protocol: PROTOCOL,
      pid: process.pid,
      startedAt: this.startedAt,
      bun: Bun.version,
      socket: this.socket,
      running: rows.filter((r) => r.state === 'running').length,
      sessions: rows.length,
      features: FEATURES,
    };
  }

  list(): HostedSession[] {
    this.#live = readLive();
    return listHosted(this.db).map((row) => this.#view(row));
  }

  view(id: string): HostedSession {
    const row = getHosted(this.db, id);
    if (!row) throw new HostedError(`no session ${id}`, 404);
    this.#live = readLive();
    return this.#view(row);
  }

  async create(params: CreateParams): Promise<HostedSession> {
    const cwd = params.cwd;
    if (!cwd || !isAbsolute(cwd)) throw new HostedError('the folder must be an absolute path');
    if (!isDir(cwd)) throw new HostedError(`no such folder: ${cwd}`);
    const resume = params.resume?.trim() || null;
    const model = params.model?.trim() || null;
    if (model !== null && !MODEL_NAME.test(model)) {
      throw new HostedError(`not a model name: ${model}`);
    }
    const backing = params.backing ?? 'terminal';
    if (backing !== 'terminal' && backing !== 'chat') {
      throw new HostedError('backing: terminal or chat');
    }
    // The caller's options, checked here (the socket's caller is trusted no further), or the
    // defaults as the settings say now; kept with the session, so a later change of the defaults
    // leaves it as it was.
    const startOptions = startOptionsOrRefuse(() =>
      params.startOptions === undefined
        ? startDefaults(getSettings(this.db))
        : checkStartOptions(params.startOptions, isDir),
    );
    if (resume !== null) {
      if (!/^[\w.-]+$/.test(resume)) throw new HostedError(`not a Claude session id: ${resume}`);
      const hosted = listHosted(this.db).find((r) => r.claudeSessionId === resume);
      if (hosted) {
        throw new HostedError(`Claude session ${resume} is hosted already as ${hosted.id}`, 409);
      }
      this.#refuseDuplicate(resume, null);
    }
    const row = createHosted(this.db, {
      cwd,
      title: params.title?.trim() || basename(cwd),
      claudeSessionId: resume,
      state: 'exited',
      origin: resume ? 'resume' : 'new',
      backing,
      cols: params.cols ? clampCols(params.cols) : DEFAULT_COLS,
      rows: params.rows ? clampRows(params.rows) : DEFAULT_ROWS,
      startOptions: startOptionsRecord(startOptions),
    });
    try {
      return await this.wake(row.id, {
        cols: params.cols,
        rows: params.rows,
        sshAuthSock: params.sshAuthSock,
        prompt: params.prompt ?? null,
        model,
      });
    } catch (error) {
      if (error instanceof HostedError) {
        deleteHosted(this.db, row.id);
        this.#sdk.forget(row.id);
      }
      throw error;
    }
  }

  /**
   * Starts a sleeping or exited session (`claude --resume <id>`, or a new claude without one) in
   * its turn in the wake queue, and answers once it runs. A session already running is answered
   * at once; one already waiting or starting is not started twice.
   */
  async wake(id: string, opts: WakeOptions = {}): Promise<HostedSession> {
    const switched = this.#switch.under(id);
    if (switched) await switched;
    return this.#enqueue(id, opts);
  }

  /** wake, also in the middle of a switch: the switch's own start. */
  async #enqueue(id: string, opts: WakeOptions = {}): Promise<HostedSession> {
    if (this.#stopping) throw new HostedError('the daemon is stopping', 409);
    const row = getHosted(this.db, id);
    if (!row) throw new HostedError(`no session ${id}`, 404);
    if (this.#runs(id)) return this.view(id);
    this.#refuseMoved(row);
    return this.#queue.enqueue(id, () => this.#start(id, opts));
  }

  /** Every start comes by here: a session never runs on two computers (src/core/moves.ts). */
  #refuseMoved(row: HostedRow): void {
    const why = wakeRefusal(this.db, row.claudeSessionId);
    if (why !== null) throw new HostedError(why, 409);
  }

  /** Keeps why a queued wake could not start the session, and tells its viewers; throws it on. */
  #wakeFailed(id: string, error: unknown): never {
    if (!this.#stopping) {
      this.#wakeErrors.set(id, error instanceof Error ? error.message : String(error));
      const now = getHosted(this.db, id);
      if (now) this.#announce(now);
    }
    throw error;
  }

  /**
   * Puts a wake in the queue and answers at once: the session's view says how many go first
   * (`wakeAhead`). Its viewers hear each move and the start. A wake that cannot start it leaves
   * `wakeError` until it next starts.
   */
  queueWake(id: string, opts: { cols?: number; rows?: number } = {}): HostedSession {
    if (this.#stopping) throw new HostedError('the daemon is stopping', 409);
    const row = getHosted(this.db, id);
    if (!row) throw new HostedError(`no session ${id}`, 404);
    if (this.#runs(id)) return this.view(id);
    this.#refuseMoved(row);
    this.#wakeErrors.delete(id);
    this.wake(id, opts)
      .catch((error: unknown) => this.#wakeFailed(id, error))
      .catch(() => {});
    return this.view(id);
  }

  async #start(id: string, opts: WakeOptions): Promise<HostedSession> {
    if (this.#stopping) throw new HostedError('the daemon is stopping', 409);
    const row = getHosted(this.db, id);
    if (!row) throw new HostedError(`no session ${id}`, 404);
    // Again: a move may have begun while it waited for its turn.
    this.#refuseMoved(row);
    if (row.backing === 'chat') return this.#startSdk(row, opts);
    const rt = this.#runtime(row);
    if (rt.term.running) return this.view(id);
    // Found before the wait below (asking launchd and reading the login shell's environment run
    // child processes), so nothing else runs between the checks after it and the start.
    const agent = await stableAgent(agentLink(), opts.sshAuthSock);
    // The options kept with it, checked again at each start: a folder gone since refuses it.
    const startOptions = storedStartOptions(row);
    const plan = await this.#plan(row, agent, {
      resume: row.claudeSessionId,
      prompt: opts.prompt,
      model: opts.model,
      startOptions,
    });
    await rt.term.ended();
    // The screen it had is parsed: what the new process writes begins below it.
    await rt.term.flushed();
    // Another wake started it meanwhile.
    if (rt.term.running) return this.view(id);
    if (row.claudeSessionId) this.#refuseDuplicate(row.claudeSessionId, row.id);
    if (!isDir(row.cwd)) throw new HostedError(`the folder ${row.cwd} is gone`, 409);
    if (opts.cols && opts.rows) rt.term.resize(RESIZER, opts.cols, opts.rows);
    const { argv, env } = plan;
    let pid: number;
    try {
      pid = rt.term.start(argv, { cwd: row.cwd, env });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new HostedError(`could not start ${argv[0]}: ${message}`, 409);
    }
    rt.shell = plan.how === 'shell' ? { pid, replaced: false, looking: false } : null;
    const now = Date.now();
    this.#named(row.id, opts.model);
    this.#wakeErrors.delete(row.id);
    this.#watched.delete(row.id);
    this.#asking.delete(row.id);
    this.#shellWaits.delete(row.id);
    const next =
      updateHosted(this.db, row.id, {
        state: 'running',
        pid,
        startedAt: now,
        exitCode: null,
        exitedAt: null,
        exitReason: null,
        cols: rt.term.cols,
        rows: rt.term.rows,
      }) ?? row;
    this.#log(
      `started ${row.id} (pid ${pid}) in ${row.cwd}${row.claudeSessionId ? `, resuming ${row.claudeSessionId}` : ''}` +
        (plan.why ? `, through the login shell: ${plan.why}` : ''),
    );
    this.#record();
    this.#announce(next);
    return this.#view(next);
  }

  /** Starts a session through the Agent SDK, in its turn in the wake queue as a terminal's. */
  async #startSdk(
    row: HostedRow,
    opts: { sshAuthSock?: string | null; prompt?: string | null; model?: string | null },
  ): Promise<HostedSession> {
    const startOptions = storedStartOptions(row);
    if (!isDir(row.cwd)) throw new HostedError(`the folder ${row.cwd} is gone`, 409);
    const next = await this.#sdk.start(row, { ...opts, startOptions });
    this.#named(row.id, opts.model);
    this.#wakeErrors.delete(row.id);
    this.#record();
    this.#announce(next);
    return this.#view(next);
  }

  /** The claude and the environment of a session through the Agent SDK, found as #plan does. */
  async #planSdk(row: HostedRow, sshAuthSock: string | null): Promise<SdkPlan> {
    const shell = loginShell();
    const command = claudeCommand();
    const agent = await stableAgent(agentLink(), sshAuthSock);
    const base = shellStartEnv(row.cwd, process.env, agent);
    const { result } = await this.#shellEnv.get(shell, row.cwd, base, command);
    return planSdk({ id: row.id, cwd: row.cwd, shell, command, shellEnv: result });
  }

  /**
   * How a terminal starts: claude straight with the login shell's environment (read without a
   * terminal, kept a while per folder), or the shell as before when that cannot be had. A read
   * that fails is logged once, with why; the environment itself never is.
   */
  async #plan(row: HostedRow, agent: string | null, start: ClaudeStart): Promise<LaunchPlan> {
    const shell = loginShell();
    const command = claudeCommand();
    const base = shellStartEnv(row.cwd, process.env, agent);
    const plan = (shellEnv: Parameters<typeof planLaunch>[0]['shellEnv']) =>
      planLaunch({ id: row.id, cwd: row.cwd, start, shell, command, base, shellEnv });
    // The way it always was, when the owner asks for it.
    if (process.env.VITRINE_SESSION_LAUNCH === 'shell') {
      return plan({ ok: false, reason: 'VITRINE_SESSION_LAUNCH is shell' });
    }
    const { result, read } = await this.#shellEnv.get(shell, row.cwd, base, command);
    const planned = plan(result);
    if (read && !result.ok) {
      this.#log(`could not read the environment ${shell} sets up in ${row.cwd}: ${result.reason}`);
    }
    if (read && planned.note) this.#log(planned.note);
    return planned;
  }

  async stopSession(id: string): Promise<HostedSession> {
    const switched = this.#switch.under(id);
    if (switched) await switched;
    const rt = this.#runtimes.get(id);
    if (rt?.term.running) await rt.term.stop(3000);
    await this.#sdk.stop(id);
    const row = getHosted(this.db, id);
    if (!row) throw new HostedError(`no session ${id}`, 404);
    if (row.state === 'sleeping')
      return this.#view(updateHosted(this.db, id, { state: 'exited' }) ?? row);
    return this.#view(row);
  }

  async remove(id: string): Promise<void> {
    const switched = this.#switch.under(id);
    if (switched) await switched;
    const rt = this.#runtimes.get(id);
    if (rt?.term.running) await rt.term.stop(3000);
    await this.#sdk.stop(id);
    deleteHosted(this.db, id);
    rmSync(screenPath(id), { force: true });
    for (const conn of this.#conns) {
      if (conn.session !== id) continue;
      conn.send({ t: 'removed' });
      conn.end();
    }
    rt?.term.dispose();
    this.#sdk.forget(id);
    this.#runtimes.delete(id);
    this.#models.delete(id);
    this.#watched.delete(id);
    this.#asking.delete(id);
    this.#shellWaits.delete(id);
    this.#log(`removed ${id}`);
  }

  /**
   * Types a prompt and presses Enter; one through the Agent SDK gets it as a message. A sleeping
   * session wakes first, and the prompt waits until Claude is ready. Refused while Claude waits on
   * the owner (it would answer that question) unless forced. Prompts to one terminal are typed one
   * after another, the next also when one failed: the text of one would else land between another's
   * text and its Enter, and Claude would read both as one.
   */
  async prompt(id: string, text: string, force: boolean): Promise<HostedSession> {
    if (!text.trim()) throw new HostedError('the prompt is empty');
    // Sent while the session is switched, it goes to the kind that comes out of it.
    const switched = this.#switch.under(id);
    if (switched) await switched;
    if (this.#isSdk(id)) {
      if (!this.#sdk.runs(id)) await this.wake(id);
      this.#sdk.prompt(id, text, force);
      return this.view(id);
    }
    const typed = (this.#typing.get(id) ?? Promise.resolve()).then(() =>
      this.#type(id, text, force),
    );
    const rested = typed.then(
      () => Bun.sleep(ENTER_REST_MS),
      () => {},
    );
    this.#typing.set(id, rested);
    void rested.then(() => {
      if (this.#typing.get(id) === rested) this.#typing.delete(id);
    });
    return typed;
  }

  async #type(id: string, prompt: string, force: boolean): Promise<HostedSession> {
    const text = typedWords(prompt);
    if (!text.trim()) throw new HostedError('the prompt is empty');
    let row = getHosted(this.db, id);
    if (!row) throw new HostedError(`no session ${id}`, 404);
    if (row.state !== 'running') {
      await this.wake(id);
      await this.#ready(id, 90_000);
      row = getHosted(this.db, id) ?? row;
    }
    this.#live = readLive();
    let status = statusOf(this.#liveOf(row));
    if (status === null) {
      // Just started: Claude has not said it is ready yet.
      await this.#ready(id, 90_000);
      status = statusOf(this.#liveOf(getHosted(this.db, id) ?? row));
    }
    const term = this.#runningTerm(id);
    if (status === 'waiting' && !force) {
      throw new HostedError(
        'Claude is waiting on a question in this session: answer it there, or force the prompt',
        409,
      );
    }
    // Claude Code can show a screen of its own while it says it is idle, such as an offer after a
    // turn: the text would be lost in it, and Enter would take whatever it has chosen.
    await term.flushed();
    const shows = force ? null : readScreenDialog(term.text());
    if (shows) throw new HostedError(screenRefusal(shows), 409);
    const multiline = text.includes('\n');
    if (multiline && term.bracketedPaste) term.write(`\x1b[200~${text}\x1b[201~`);
    else term.write(text.replace(/[\n\t]/g, ' '));
    await Bun.sleep(Math.min(1500, 150 + Math.floor(text.length / 50)));
    updateHosted(this.db, id, { promptedAt: Date.now() });
    term.write('\r');
    return this.#view(getHosted(this.db, id) ?? row);
  }

  async read(id: string, lines?: number): Promise<ReadResult> {
    const row = getHosted(this.db, id);
    if (!row) throw new HostedError(`no session ${id}`, 404);
    if (row.backing === 'chat') {
      return this.#sdk.read(row, {
        cols: row.cols ?? DEFAULT_COLS,
        rows: row.rows ?? DEFAULT_ROWS,
      });
    }
    const rt = this.#runtime(row);
    await rt.term.flushed();
    return {
      text: rt.term.text(lines),
      cols: rt.term.cols,
      rows: rt.term.rows,
      state: toHosted(row).state,
      draft: rt.term.running ? promptDraft(rt.term.visibleRows()) : null,
    };
  }

  // -------------------------------------------------------------- helpers

  /** Refuses when another process runs this Claude session (two would corrupt it). */
  #refuseDuplicate(claudeSessionId: string, own: string | null): void {
    const live = readLive().get(claudeSessionId);
    if (!live || !pidAlive(live.pid)) return;
    const ownPid = own ? (this.#runtimes.get(own)?.term.pid ?? this.#sdk.pid(own)) : null;
    if (live.pid === ownPid) return;
    if (own && this.#finishing.has(own)) throw new HostedError(FINISHES_TURN, 409);
    throw new HostedError(
      `Claude session ${claudeSessionId} is still running (pid ${live.pid}${live.cwd ? ` in ${live.cwd}` : ''}): ` +
        'close it where it runs first, then wake it here',
      409,
    );
  }

  #isSdk(id: string): boolean {
    return getHosted(this.db, id)?.backing === 'chat';
  }

  /** Keeps the model its process was started with, or set to, by name. */
  #named(id: string, model: unknown): void {
    if (typeof model === 'string' && model) this.#models.set(id, model);
    else this.#models.delete(id);
  }

  /** Whether the session runs, in a terminal or through the Agent SDK. */
  #runs(id: string): boolean {
    return this.#runtimes.get(id)?.term.running === true || this.#sdk.runs(id);
  }

  #runningTerm(id: string): HostedTerminal {
    const rt = this.#runtimes.get(id);
    if (!rt?.term.running) throw new HostedError('the session is not running (wake it first)', 409);
    return rt.term;
  }

  /** What a switch asks of a session (switch.ts): the idle-sleep rule's own signs, read now. */
  #switchFacts(row: HostedRow): SwitchFacts {
    const queued = this.#queue.ahead(row.id) !== null;
    if (row.backing === 'chat') {
      const { background: _, ...facts } = this.#sdk.facts(row.id);
      return { ...facts, starting: facts.starting || queued, draft: undefined };
    }
    const term = this.#runtimes.get(row.id)?.term;
    if (!term?.running) {
      return {
        starting: queued,
        ending: false,
        waits: false,
        works: false,
        queued: false,
        left: null,
        draft: undefined,
      };
    }
    this.#live = readLive();
    const status = statusOf(this.#liveOf(row));
    const asks = status === null && (this.#shellWaits.has(row.id) || asksTrust(row, term));
    return {
      starting: queued || (status === null && !asks),
      ending: term.stopping,
      waits: asks || status === 'waiting',
      works: status === 'busy' || Date.now() - (row.promptedAt ?? 0) < PROMPTED_MS,
      queued: this.#typing.has(row.id),
      left: null,
      draft: promptDraft(term.visibleRows()),
    };
  }

  /**
   * What a running session does in the background and a switch would end, as the idle-sleep rule
   * finds it (sleepIdle, src/server/lifecycle.ts): what the Agent SDK said, the tasks, subagents
   * and scheduled prompts in its transcript, and the shell commands under its process.
   */
  async #backgroundOf(row: HostedRow): Promise<string | null> {
    const { claudeSessionId, cwd, pid } = row;
    const said = row.backing === 'chat' ? this.#sdk.facts(row.id).background : 0;
    if (said > 0) return `${said} background tasks`;
    if (claudeSessionId) {
      const marks = sessionNow(claudeSessionId, () => locateTranscript(claudeSessionId, cwd), {
        cwd,
      })?.marks;
      const tasks = marks ? marks.background + marks.scheduled : 0;
      if (tasks > 0) return `${tasks} background tasks`;
    }
    // What it wrote last is to be on the screen when its input box is read.
    await this.#runtimes.get(row.id)?.term.flushed();
    if (pid === null) return null;
    const ps = await runCommand(['ps', '-A', '-o', 'pid=,ppid=,args='], {
      timeoutMs: 10_000,
      stderr: 'ignore',
    });
    return ps.code === 0 ? backgroundCommand(parseProcesses(ps.out), pid) : null;
  }

  /** The runtime of a record: its terminal, made from the saved screen when there is none. */
  #runtime(row: HostedRow): Runtime {
    const known = this.#runtimes.get(row.id);
    if (known) return known;
    let screen: string | null = null;
    try {
      screen = readFileSync(screenPath(row.id), 'utf8');
    } catch {
      screen = null;
    }
    const id = row.id;
    const term = new HostedTerminal({
      cols: row.cols ?? DEFAULT_COLS,
      rows: row.rows ?? DEFAULT_ROWS,
      screen,
      onResize: (cols, rows) => {
        if (getHosted(this.db, id)) updateHosted(this.db, id, { cols, rows });
      },
      onExit: (code, signal, stopped) => this.#exited(id, code, signal, stopped),
    });
    const rt: Runtime = { term, idleSince: Date.now(), shell: null };
    this.#runtimes.set(id, rt);
    return rt;
  }

  #exited(id: string, code: number | null, signal: string | null, stopped: boolean): void {
    const rt = this.#runtimes.get(id);
    if (rt) {
      rt.idleSince = Date.now();
      rt.shell = null;
    }
    // Claude had a status of its own this run: it was past its start-up dialogs.
    const wasUp = (this.#watched.get(id)?.status ?? null) !== null;
    this.#watched.delete(id);
    this.#asking.delete(id);
    this.#shellWaits.delete(id);
    const row = getHosted(this.db, id);
    if (!row) return;
    // An end someone asked for is a stop, whatever code the process ended with (Claude Code
    // answers SIGHUP with 129); one nobody asked for keeps its code. Claude Code ends with 1 when
    // its folder trust dialog is answered No: the dialog is then still on the last screen.
    const asked = stopped || this.#stopping;
    const untrusted =
      !asked &&
      !wasUp &&
      code === 1 &&
      rt !== undefined &&
      readTrustDialog(rt.term.text(rt.term.rows * 2)) !== null;
    const exitReason = asked
      ? 'stopped'
      : untrusted
        ? 'untrusted'
        : signal || code !== 0
          ? 'crashed'
          : 'exited';
    // Stopped with the daemon: it sleeps until the next one wakes it.
    const next = updateHosted(this.db, id, {
      state: this.#stopping ? 'sleeping' : 'exited',
      pid: null,
      exitCode: code,
      exitedAt: Date.now(),
      exitReason,
    });
    if (rt) this.#saveScreen(id, rt.term);
    if (!this.#stopping) this.#record();
    this.#log(
      `${id} ${asked ? 'stopped' : signal ? `ended by ${signal}` : `exited with code ${code}`}`,
    );
    if (next && !this.#stopping) this.#announce(next);
  }

  /** Tells the session's viewers its new state. */
  #announce(row: HostedRow): void {
    const view = this.#view(row);
    for (const conn of this.#conns) {
      if (conn.session === row.id) conn.send({ t: 'state', session: view });
    }
  }

  #view(row: HostedRow): HostedSession {
    if (row.backing === 'chat') {
      return toHosted(row, {
        ...this.#sdk.look(row),
        wakeAhead: this.#queue.ahead(row.id),
        wakeError: this.#wakeErrors.get(row.id) ?? null,
      });
    }
    const live = this.#liveOf(row);
    const status = statusOf(live);
    const term = this.#runtimes.get(row.id)?.term;
    const trust = status === null && term !== undefined && asksTrust(row, term);
    const shellLine =
      status === null && !trust && row.state === 'running'
        ? (this.#shellWaits.get(row.id) ?? null)
        : null;
    return toHosted(row, {
      status,
      waitingFor: live?.waitingFor ?? null,
      viewers: term?.viewers ?? 0,
      dialog: trust ? 'trust' : shellLine !== null ? 'shell' : null,
      dialogText: shellLine || null,
      wakeAhead: this.#queue.ahead(row.id),
      wakeError: this.#wakeErrors.get(row.id) ?? null,
      inputAt: term?.lastInputAt || null,
    });
  }

  #liveOf(row: HostedRow): LiveRecord | undefined {
    return liveRecordOf(row, this.#live);
  }

  /** Waits until the session's claude reports idle or waiting. */
  async #ready(id: string, timeoutMs: number): Promise<void> {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      const row = getHosted(this.db, id);
      if (row?.state !== 'running') throw new HostedError('the session exited while starting', 409);
      // One through the Agent SDK takes a prompt as soon as it runs.
      if (row.backing === 'chat') return;
      this.#live = readLive();
      const status = statusOf(this.#liveOf(row));
      if (status === 'idle' || status === 'waiting') return;
      await Bun.sleep(250);
    }
    throw new HostedError('Claude did not get ready in time', 409);
  }

  #saveScreen(id: string, term: HostedTerminal): void {
    try {
      writePrivate(screenPath(id), term.screen());
    } catch (error) {
      this.#log(
        `could not save the screen of ${id}: ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  #saveScreens(all: boolean): void {
    for (const [id, rt] of this.#runtimes) {
      if ((all || rt.term.dirty) && getHosted(this.db, id)) this.#saveScreen(id, rt.term);
    }
  }

  /** Frees the terminals of sessions that do not run and nobody watches. */
  #freeIdle(): void {
    const idle = this.#options.idleMs ?? 10 * 60_000;
    this.#sdk.freeIdle(idle);
    for (const [id, rt] of this.#runtimes) {
      if (rt.term.running || rt.term.viewers > 0 || Date.now() - rt.idleSince < idle) continue;
      if (rt.term.dirty) this.#saveScreen(id, rt.term);
      rt.term.dispose();
      this.#runtimes.delete(id);
    }
  }

  // ------------------------------------------------- Claude's live sessions

  #watchClaude(): void {
    const scan = () => {
      if (this.#scanPending) return;
      this.#scanPending = setTimeout(() => {
        this.#scanPending = null;
        this.#scan();
      }, 150);
    };
    const attach = () => {
      if (this.#watcher || !existsSync(liveDir())) return;
      try {
        this.#watcher = watch(liveDir(), scan);
        this.#watcher.on('error', () => {
          this.#watcher?.close();
          this.#watcher = null;
        });
      } catch {
        this.#watcher = null;
      }
    };
    attach();
    this.#every(Math.max(200, this.#options.scanMs ?? 3000), () => {
      attach();
      this.#scan();
    });
  }

  #scan(): void {
    if (this.#stopping) return;
    const running = [...this.#runtimes.entries()].filter(([, rt]) => rt.term.running);
    if (running.length === 0) return;
    this.#live = readLive();
    const now = Date.now();
    for (const [id, rt] of running) {
      const row = getHosted(this.db, id);
      if (row?.state !== 'running') continue;
      const live = this.#liveOf(row);
      // The hook may not have said: Claude's own file for this process names the session.
      if (live && live.pid === row.pid && live.sessionId !== row.claudeSessionId) {
        updateHosted(this.db, id, { claudeSessionId: live.sessionId });
      }
      const status = statusOf(live);
      // The folder trust dialog came up or went: viewers hear it (the list reads it with them).
      const asks = status === null && asksTrust(row, rt.term);
      if (asks !== this.#asking.has(id)) {
        if (asks) this.#asking.add(id);
        else this.#asking.delete(id);
        this.#announce(row);
      }
      this.#watchShell(id, rt, status === null && !asks);
      const seen = this.#watched.get(id);
      if (!seen) {
        this.#watched.set(id, { status, since: now });
        continue;
      }
      if (status === seen.status) continue;
      this.#watched.set(id, { status, since: now });
      // Whether it is in the middle of a turn is what a forced restart needs to know.
      if ((status === 'busy') !== (seen.status === 'busy')) this.#record();
      // Cut off in the middle of a turn by a forced restart: working again ends that.
      if (status === 'busy' && row.cutBusy === 1) {
        const next = updateHosted(this.db, id, { cutBusy: 0 });
        if (next) this.#announce(next);
      }
      if (now - rt.term.lastInputAt < 10_000) continue;
      const title = row.title ?? basename(row.cwd);
      // Opened on this machine, from its notification: its own address (paths.ts, localUrl).
      const url = live ? `${localUrl()}/s/${live.sessionId}` : undefined;
      if (status === 'waiting') {
        this.#notifier.notify({
          session: id,
          title: `${title} needs you`,
          body: live?.waitingFor ?? 'Claude is waiting for an answer',
          url,
        });
      } else if (status === 'idle' && seen.status === 'busy') {
        const worked = now - seen.since;
        if (worked >= (this.#options.notifyAfterMs ?? NOTIFY_AFTER_MS)) {
          this.#notifier.notify({
            session: id,
            title: `${title} finished`,
            body: `after ${minutes(worked)}`,
            url,
          });
        }
      }
    }
  }

  /**
   * A terminal started through the login shell, before Claude has a status (`starting`): once the
   * shell has had SHELL_WAIT_MS, has written something that is not Claude's and the screen has
   * rested, ps tells whether the shell is still the process (its argv still holds SHELL_LAUNCH;
   * claude's does not). If it is, it waits on the owner: the record says so, with the screen's last
   * line, until claude replaces it. Once replaced, the screen is Claude's and is not looked at here.
   */
  #watchShell(id: string, rt: Runtime, starting: boolean): void {
    const shell = rt.shell;
    const term = rt.term;
    const known = this.#shellWaits.has(id);
    if (!starting || !shell || shell.replaced || term.pid !== shell.pid) {
      if (known) this.#shellWait(id, null);
      return;
    }
    if (shell.looking || term.written === 0 || Date.now() - term.startedAt < SHELL_WAIT_MS) return;
    // Reported already, it stays while the owner types the answer (the screen moves then).
    if (!known) {
      if (Date.now() - term.lastOutputAt < SHELL_REST_MS) return;
      if (!showsBeforeClaude(term.textSinceStart())) return;
    }
    shell.looking = true;
    void argsOf(shell.pid).then((args) => {
      shell.looking = false;
      if (args === null || rt.shell !== shell || term.pid !== shell.pid) return;
      if (!args.includes(SHELL_LAUNCH)) {
        shell.replaced = true;
        this.#shellWait(id, null);
        return;
      }
      this.#shellWait(id, lastScreenLine(term.textSinceStart()) ?? this.#shellWaits.get(id) ?? '');
    });
  }

  /** Records what the session's shell waits with (null: nothing) and tells its viewers of a change. */
  #shellWait(id: string, line: string | null): void {
    if ((this.#shellWaits.get(id) ?? null) === line) return;
    if (line === null) this.#shellWaits.delete(id);
    else this.#shellWaits.set(id, line);
    const row = getHosted(this.db, id);
    if (row) this.#announce(row);
  }
}

/** The argv a process runs now, as ps shows it; null when that cannot be read. */
async function argsOf(pid: number): Promise<string | null> {
  const out = await runCommand(['ps', '-ww', '-o', 'args=', '-p', String(pid)], {
    timeoutMs: 3000,
    stderr: 'ignore',
  });
  return out.code === 0 ? out.out : null;
}

/** A stand-in viewer for resizes the daemon makes itself (a wake with a size). */
const RESIZER: Viewer = {
  readOnly: false,
  output: () => {},
  size: () => {},
  snapshot: () => {},
  exit: () => {},
};

/**
 * Whether a running session's screen shows Claude Code's folder trust dialog (its visible rows:
 * a few dozen lines, read only while Claude has no status yet).
 */
function asksTrust(row: HostedRow, term: HostedTerminal): boolean {
  return row.state === 'running' && term.running && readTrustDialog(term.text()) !== null;
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Start options checked by `check`; what it refuses is refused to the caller in its words. */
function startOptionsOrRefuse(check: () => HostedStartOptions): HostedStartOptions {
  try {
    return check();
  } catch (error) {
    if (error instanceof StartOptionsError) {
      throw new HostedError(`start options: ${error.message}`);
    }
    throw error;
  }
}

/**
 * The start options kept with a record, checked as a create's are (folders that exist included):
 * none when it has none; a record that no longer passes refuses the start (409).
 */
function storedStartOptions(row: HostedRow): HostedStartOptions {
  if (!row.startOptions) return {};
  try {
    return checkStartOptions(JSON.parse(row.startOptions), isDir);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    throw new HostedError(`its start options cannot be applied: ${why}`, 409);
  }
}
