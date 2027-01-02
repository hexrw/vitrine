// The master agent, owned by the web server: one long-lived chat per install, shown alike in every
// tab. Each owner message is one turn of the Agent SDK (src/core/agent/driver.ts, shared with the
// helper) in its own claude process, resumed by the conversation's Claude session id and closed
// when the answer ends, so nothing runs while the owner is away. One answer at a time.
//
// Besides answers: cards pressed (the server runs the act, no model), Undo of a reversible act,
// "Send as mine" (the owner's own words typed into a session, no model), the watch that posts a
// session's reply, and the stop switch (Master acts off). Limits per message (model turns, tool
// calls, tool output read, cost, time) and per day (masterDailyBudgetUsd); an answer a restart cut
// off is marked so and the next message resumes.
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { type ClaudeCheck, checkClaude, loginTrouble } from '../../core/agent/claude.ts';
import {
  type AgentSdk,
  agentEnv,
  loadSdk,
  startTurn,
  ToolRefusal,
  type Turn,
  type TurnEvent,
} from '../../core/agent/driver.ts';
import type { Db } from '../../core/db.ts';
import { HostedError } from '../../core/hosted.ts';
import { dayKey, raiseQuietly } from '../../core/inbox.ts';
import { encodeCwd } from '../../core/indexer.ts';
import { claudeDir, homeDir } from '../../core/paths.ts';
import { timePrefs } from '../../core/reminders.ts';
import { LIMIT_HOLD_MS, gatherFacts as reviewFacts } from '../../core/review-schedule.ts';
import { gapAround } from '../../core/schedule-store.ts';
import { secret, secretsFile } from '../../core/secrets.ts';
import { MASTER_FOLDER } from '../../core/sessions.ts';
import { getSettings } from '../../core/settings.ts';
import { mayStartByItself, type PlanAsk, type StartHold } from '../../core/start-gate.ts';
import { tellHeld } from '../../core/start-held.ts';
import { dissolveTeam, TeamError } from '../../core/teams.ts';
import { timed } from '../../core/timed.ts';
import { APART_MS, checkInTimes, dueSlot, nextSlot } from '../../shared/check-ins.ts';
import { remoteAnswerRefusal } from '../../shared/sdk-control.ts';
import { clockText } from '../../shared/time-format.ts';
import type {
  HelperModel,
  HostedSession,
  MasterActs as MasterActsSetting,
  MasterCheckInHold,
  MasterCheckInOutcome,
  MasterEarlierConversation,
  MasterEarlierList,
  MasterEvent,
  MasterMemoryEdit,
  MasterMemoryState,
  MasterMemoryVersion,
  MasterMessage,
  MasterNote,
  MasterPress,
  MasterState,
  MasterTarget,
} from '../../shared/types.ts';
import type { Caller } from '../gate.ts';
import { knownSessions, revertChanges } from '../helper/tools.ts';
import { MAC_ONLY_TOOLS } from '../mac-only.ts';
import { storedPlan } from '../plan-gate.ts';
import { daemonActs, type MasterActs, type MasterAnswers } from './acts.ts';
import { type CardDeps, runCard, startUndoStale } from './cards.ts';
import {
  checkInStatus,
  checkInsOn,
  decidedSlot,
  endCheckIn,
  HOLD_WHY,
  lastCheckIn,
  recordCheckIn,
} from './checkin-log.ts';
import {
  type CheckInFacts,
  checkInFacts,
  checkInPrompt,
  FIRST_SINCE_MS,
  factsHash,
  factsText,
  hasNews,
  isEmpty,
  noticeBody,
} from './checkins.ts';
import { boardNote, digestable, refreshDigests } from './digests.ts';
import { EVENT_WHY, EVENTS_EVERY_MS, type EventEntry, MasterEvents } from './events.ts';
import {
  addMemory,
  deleteMemory,
  editMemory,
  forgetProjectMemories,
  getMemory,
  keepRule,
  keptRules,
  listMemories,
  MEMORY_OFF,
  memoryIndex,
  memoryOn,
  memoryRefusal,
  RULES_MAX,
  restoreVersion,
  ruleRefusal,
  sessionKey,
  undoRule,
  versionsOf,
} from './memory.ts';
import { closedUnread, closingPass } from './memory-pass.ts';
import { FRESH_NOTE, FRESH_TOLD, nowLine, ownerPrompt, sinceNote, systemPrompt } from './prompt.ts';
import { promptsSince } from './reads.ts';
import { confirmOf, type StartedBy, sendCap, type TurnFacts } from './rules.ts';
import {
  addAction,
  addCard,
  addMessage,
  answersCost,
  cardsOfMessage,
  claudeSessionsKept,
  continueConversation,
  createConversation,
  currentConversation,
  deleteConversation,
  earlierConversations,
  earlierOf,
  forgetConversations,
  getAction,
  getCard,
  getConversation,
  getMessage,
  type Keep,
  listedSince,
  markCut,
  markUndone,
  markUndoStale,
  messagesOf,
  messagesSince,
  openWatches,
  pendingCards,
  reopenDeciding,
  saveMessage,
  spentSince,
  staleOpenCards,
  takeCard,
  toConversation,
  touchConversation,
  type Undo,
  updateCard,
  updateConversation,
} from './store.ts';
import { OFF_WHY, switchActs } from './switch.ts';
import { MasterTalks, talkBlock } from './talk.ts';
import { helperView, type MasterTool, masterTools } from './tools.ts';
import { Watches } from './watches.ts';

export class MasterError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 | 429 | 503,
  ) {
    super(message);
  }
}

const DAY_MS = 86_400_000;

/** Where the master works: <data>/vitrine-master, a name kept off the board (isVitrineFolder). */
export function masterFolder(): string {
  return join(homeDir(), MASTER_FOLDER);
}

/** The longest owner message to the master. */
export const TEXT_MAX = 4000;
/** The longest text "Send as mine" types into a session. */
export const DIRECT_MAX = 20_000;
/** The most sessions one message picks with @. */
export const PICKS_MAX = 10;

export interface MasterLimits {
  /** Model turns (calls) in one answer. */
  turns: number;
  /** Tool calls in one answer. */
  toolCalls: number;
  /** What one answer may cost, list price. */
  messageUsd: number;
  /** How long one answer may take. */
  deadlineMs: number;
  /** How long an answer told to stop may take to end before its claude is closed. */
  stopGraceMs: number;
  /** Tool output read in one answer, in tokens (about four characters each). */
  readTokens: number;
}

export const LIMITS: MasterLimits = {
  turns: 12,
  toolCalls: 20,
  messageUsd: 0.3,
  deadlineMs: 180_000,
  stopGraceMs: 10_000,
  readTokens: 40_000,
};

export interface MasterOptions {
  db: Db;
  /** Tells every open page that something changed. */
  notify: (sessions?: readonly string[]) => void;
  /** The hosted sessions as the Sessions page lists them. */
  hosted: () => Promise<HostedSession[]>;
  /** What acts on sessions; the daemon's own calls unless a test hands a fake. */
  acts?: MasterActs;
  /** How answer cards reach a session (To do's functions); without it they fail and say so. */
  answers?: MasterAnswers;
  sdk?: () => Promise<AgentSdk>;
  claude?: () => Promise<ClaudeCheck>;
  now?: () => number;
  folder?: string;
  limits?: Partial<MasterLimits>;
  log?: (line: string) => void;
  /** How long Undo brings back a conversation deleted now (tests). */
  undoMs?: number;
  /** The watch: how often it reads, and the reply it finds (tests). */
  watchEveryMs?: number;
  reply?: (hostedId: string, since: number) => { text: string; at: number } | null;
  /** How often the sessions are read for events (events.ts); 0: never by itself (tests tick). */
  eventsEveryMs?: number;
  /** The helper's newest usage-limit warning: a check-in holds two hours after one, as the reviewer. */
  limitSeen?: () => number | null;
  /** What the plan's limits say to the gate (src/server/plan-gate.ts); default from those kept. */
  plan?: PlanAsk;
}

const startOfDay = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);

const LIMIT_WAIT_MS = 5 * 60_000;
/** Undo of Delete now: a little longer than the page's toast offers it (web/src/lib/swipe.ts). */
const UNDO_MS = 15_000;
/** Why a card a check-in carries waits for a press. */
export const CHECKIN_WHY = 'proposed in a check-in: nothing happens until you press it';
const SAVE_EVERY_MS = 1000;

/** Where the owner changes the daily limit, in the words of the Settings page. */
const DAILY_WHERE = 'Settings, Master, Master daily limit';
const ACTS_WHERE = 'the switch in the Master page’s header, or Settings, Master, Master acts';

interface Running {
  message: MasterMessage;
  /** The owner's message this answer is for. */
  ownerId: string;
  conversationId: string;
  turn: Turn | null;
  why: 'stopped' | 'deadline' | 'tools' | 'closed' | 'off' | null;
  savedAt: number;
  hardStop: ReturnType<typeof setTimeout> | null;
}

function paragraphAfter(before: string, text: string): string {
  if (before.trim() === '' || /\n\s*\n\s*$/.test(before) || /^\s*\n\s*\n/.test(text)) return text;
  const end = before.endsWith('\n') ? '\n' : '\n\n';
  return `${end}${text.replace(/^[ \t]+/, '')}`;
}

export class Master {
  readonly #o: MasterOptions;
  readonly #limits: MasterLimits;
  readonly #acts: MasterActs;
  readonly #watches: Watches;
  readonly #events: MasterEvents;
  /** What sessions write to the master, and the answers they get (talk.ts). */
  readonly talks: MasterTalks;
  #eventsTimer: ReturnType<typeof setInterval> | null = null;
  readonly #listeners = new Set<(event: MasterEvent) => void>();
  #running: Running | null = null;
  #done: Promise<void> = Promise.resolve();
  /** Closing passes under way, one after another. */
  #passes: Promise<void> = Promise.resolve();
  #limit: MasterState['limit'] = null;
  #limitAt = 0;
  /** When a rate-limit event last warned or said the limit was reached. */
  #warnedAt: number | null = null;
  #problem: string | null = null;
  #checked = false;
  /** When a server with the list of earlier conversations first ran on this store. */
  readonly #listedSince: number;
  /** Earlier conversations deleted a moment ago, which Undo still brings back. */
  readonly #going = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(options: MasterOptions) {
    this.#o = options;
    this.#limits = { ...LIMITS, ...options.limits };
    this.#acts = options.acts ?? daemonActs(options.db, options.notify);
    this.#listedSince = listedSince(options.db, this.#now());
    const cut = markCut(options.db, this.#now());
    if (cut > 0) console.warn(`vitrine: ${cut} master answer(s) were cut off by a restart`);
    reopenDeciding(options.db);
    this.#watches = new Watches({
      db: options.db,
      now: () => this.#now(),
      hosted: options.hosted,
      reply: options.reply,
      post: (note) => this.#post(note),
      everyMs: options.watchEveryMs,
    });
    this.#watches.resume();
    // Events (events.ts): read every few seconds whatever the setting, so an Off that came another
    // way (the command, Settings) also stops the answer; the rules run only on "Also on events".
    this.#events = new MasterEvents({
      db: options.db,
      now: () => this.#now(),
      hosted: options.hosted,
      requests: () => options.answers?.requests() ?? [],
      watched: () => new Set(openWatches(options.db).map((w) => w.hostedId)),
      own: () => ({
        folder: this.folder(),
        claudeSession: currentConversation(options.db)?.claudeSessionId ?? null,
      }),
      post: (target, entry) => this.#postEvent(target, entry),
    });
    this.talks = new MasterTalks({
      db: options.db,
      now: () => this.#now(),
      hosted: options.hosted,
      acts: this.#acts,
      sdk: options.sdk ?? loadSdk,
      claude: options.claude ?? checkClaude,
      folder: () => this.folder(),
      conversationId: () => this.#conversationId(),
      settings: () => this.#settings(),
      limitNear: (now) => this.#limitNear(now),
      limited: (event) => this.#limited(event),
      posted: (message) => {
        this.#emit({ t: 'message', message });
        this.#emitState();
        const session = message.note?.talk?.session;
        options.notify(session ? [session] : undefined);
      },
      log: options.log,
    });
    const every = options.eventsEveryMs ?? EVENTS_EVERY_MS;
    if (every > 0) {
      this.#eventsTimer = setInterval(() => {
        timed('master events', () => this.eventsTick()).catch((error: unknown) => {
          console.warn('vitrine: master events:', error);
        });
      }, every);
      // Events never keep the process alive by themselves.
      this.#eventsTimer.unref?.();
    }
  }

  #now(): number {
    return (this.#o.now ?? Date.now)();
  }

  folder(): string {
    return this.#o.folder ?? masterFolder();
  }

  enabled(): boolean {
    return getSettings(this.#o.db).master !== false;
  }

  #settings() {
    const s = getSettings(this.#o.db);
    return {
      model: (s.masterModel ?? 'sonnet') as HelperModel,
      acts: (s.masterActs ?? 'spoken') as MasterActsSetting,
      cap: s.masterDailyBudgetUsd ?? 3,
      keepDays: s.masterKeepDays ?? 7,
      sendsPerHour: s.masterSendsPerSessionHour ?? 3,
      confirm: confirmOf(s),
      ownRules: s.masterOwnRules !== false,
    };
  }

  subscribe(listener: (event: MasterEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #emit(event: MasterEvent): void {
    for (const listener of this.#listeners) {
      try {
        listener(event);
      } catch {
        // a closed stream
      }
    }
  }

  #emitState(): void {
    if (this.#listeners.size > 0) this.#emit({ t: 'state', state: this.state() });
  }

  async check(): Promise<void> {
    if (this.#checked && this.#problem === null) return;
    const found = await (this.#o.claude ?? checkClaude)();
    this.#checked = true;
    this.#problem = found.ok ? null : found.why;
  }

  /** A clock time in a message, by the Clock setting. */
  #clockText(at: number): string {
    return clockText(at, timePrefs(getSettings(this.#o.db)));
  }

  #limitNow(): MasterState['limit'] {
    const limit = this.#limit;
    if (!limit) return null;
    const until = limit.resetsAt ?? this.#limitAt + LIMIT_WAIT_MS;
    if (limit.status === 'reached' && until <= this.#now()) return null;
    return limit;
  }

  /**
   * When its conversation last met the usage limits or a warning near them, or null: the
   * improvements' reviewer holds its batches for two hours after (src/core/review-schedule.ts).
   */
  limitWarnedAt(): number | null {
    return this.#warnedAt;
  }

  /** A rate-limit event of a turn: what it says of the owner's usage limit now. */
  #limited(event: Extract<TurnEvent, { t: 'limit' }>): void {
    this.#limitAt = this.#now();
    this.#limit =
      event.status === 'allowed'
        ? null
        : {
            status: event.status === 'rejected' ? 'reached' : 'warning',
            resetsAt: event.resetsAt,
          };
    if (this.#limit) this.#warnedAt = this.#limitAt;
  }

  /** The running answer as it stands, with its cards. */
  #live(message: MasterMessage): MasterMessage {
    return { ...message, cards: cardsOfMessage(this.#o.db, message.id) };
  }

  state(): MasterState {
    const { db } = this.#o;
    const s = this.#settings();
    const row = currentConversation(db);
    const conversation = row ? toConversation(db, row) : null;
    const running = this.#running;
    if (conversation && running?.conversationId === conversation.id) {
      conversation.messages = conversation.messages.map((m) =>
        m.id === running.message.id ? this.#live(running.message) : m,
      );
    }
    const spent = spentSince(db, startOfDay(this.#now()));
    return {
      enabled: this.enabled(),
      acts: s.acts,
      conversation,
      answering: running?.message.id ?? null,
      model: s.model,
      today: { costUsd: spent.costUsd, capUsd: s.cap, messages: spent.messages },
      limit: this.#limitNow(),
      problem: this.#problem,
      watching: this.#watches.watching(),
      checkIns: checkInStatus(db, this.#now()),
      confirm: s.confirm,
    };
  }

  #refuseIfOff(): void {
    if (!this.enabled()) {
      throw new MasterError('The master is off; turn it on in Settings, under Master.', 403);
    }
  }

  #refuseIfBusy(): void {
    if (this.#running) throw new MasterError('The master is answering; wait, or stop it.', 409);
  }

  /** The sessions picked with @, as targets; refused when one is not a session Vitrine runs. */
  async #picks(ids: readonly string[]): Promise<MasterTarget[]> {
    if (ids.length > PICKS_MAX) {
      throw new MasterError(`A message picks at most ${PICKS_MAX} sessions.`, 400);
    }
    if (ids.length === 0) return [];
    const found = await knownSessions({ db: this.#o.db, hosted: this.#o.hosted });
    const out: MasterTarget[] = [];
    for (const id of ids) {
      const f = found.find((x) => x.hosted?.id === id);
      if (!f?.hosted) throw new MasterError(`No session ${id} to pick.`, 400);
      if (!out.some((t) => t.hosted === id)) {
        out.push({ hosted: id, title: f.row.title, project: f.project });
      }
    }
    return out;
  }

  #conversationId(): string {
    const { db } = this.#o;
    return (currentConversation(db) ?? createConversation(db, this.#now(), this.#settings().model))
      .id;
  }

  /** Takes an owner message and starts the answer; the state comes back at once. */
  /** `caller`: who sent the words, as the gate decided (the route passes it); its tools heed it. */
  async send(
    text: string,
    pickIds: readonly string[] = [],
    caller: Caller = { kind: 'local' },
  ): Promise<MasterState> {
    this.#refuseIfOff();
    const words = text.trim();
    if (!words) throw new MasterError('Write a message first.', 400);
    if (words.length > TEXT_MAX) {
      throw new MasterError(`A message holds at most ${TEXT_MAX} characters.`, 400);
    }
    const s = this.#settings();
    if (s.acts === 'off') {
      throw new MasterError(`Master acts is off: switch it on with ${ACTS_WHERE}.`, 409);
    }
    this.#refuseIfBusy();
    const { db } = this.#o;
    const now = this.#now();
    if (spentSince(db, startOfDay(now)).costUsd >= s.cap) {
      this.#noteCap(now);
      throw new MasterError(
        `Today's limit of $${s.cap.toFixed(2)} is used up; the master answers again tomorrow. Change it in ${DAILY_WHERE}.`,
        429,
      );
    }
    const limit = this.#limitNow();
    if (limit?.status === 'reached') {
      throw new MasterError(
        limit.resetsAt
          ? `Your Claude usage limit is reached; it resets at ${this.#clockText(limit.resetsAt)}.`
          : 'Your Claude usage limit is reached; try again in a few minutes.',
        429,
      );
    }
    const picks = await this.#picks(pickIds);
    this.#checked = false;
    await this.check();
    if (this.#problem) throw new MasterError(this.#problem, 503);
    this.#refuseIfBusy();

    const conversationId = this.#conversationId();
    const owner = addMessage(db, {
      conversationId,
      role: 'owner',
      text: words,
      state: 'done',
      picks,
      now,
    });
    touchConversation(db, conversationId, now, { owner: true, said: true });
    const message = addMessage(db, {
      conversationId,
      role: 'master',
      text: '',
      state: 'answering',
      model: s.model,
      now: now + 1,
    });
    this.#running = {
      message,
      ownerId: owner.id,
      conversationId,
      turn: null,
      why: null,
      savedAt: now,
      hardStop: null,
    };
    const turn: TurnFacts = {
      startedBy: 'owner',
      text: words,
      picks: picks.map((p) => p.hosted),
      done: new Set(),
    };
    this.#done = this.#answer(turn, picks, caller).catch((error: unknown) => {
      console.error('vitrine: master answer failed:', error);
    });
    this.#emitState();
    return this.state();
  }

  settled(): Promise<void> {
    return Promise.all([this.#done, this.#passes, this.talks.settled()]).then(() => {});
  }

  /** The closing pass over a conversation that closed, one at a time, after the others. */
  #pass(conversationId: string): void {
    this.#passes = this.#passes
      .then(() =>
        closingPass(
          {
            db: this.#o.db,
            sdk: this.#o.sdk ?? loadSdk,
            claude: this.#o.claude ?? checkClaude,
            folder: this.folder(),
            now: () => this.#now(),
            ...(this.#o.log ? { log: this.#o.log } : {}),
          },
          conversationId,
        ),
      )
      .then(
        () => {},
        (error) => console.warn('vitrine: master notes:', error),
      );
  }

  #transcript(claudeSession: string): string[] {
    return this.transcriptFolders().map((dir) => join(dir, `${claudeSession}.jsonl`));
  }

  /** A turn's tools: all of them for the owner's; without acts for one an event started. */
  static only(tools: readonly MasterTool[], startedBy: StartedBy): string[] {
    return tools.filter((t) => startedBy === 'owner' || !t.acts).map((t) => t.name);
  }

  /** `checkIn`: a check-in's prompt (checkins.ts), sent in place of the owner's, with no board note. */
  async #answer(
    turnFacts: TurnFacts,
    picks: MasterTarget[],
    caller: Caller,
    checkIn: string | null = null,
  ): Promise<void> {
    const running = this.#running;
    if (!running) return;
    const { db } = this.#o;
    const { message } = running;
    const started = this.#now();
    const s = this.#settings();
    const row = currentConversation(db);
    const conversation = row?.id === running.conversationId ? row : null;
    let resume = conversation?.claudeSessionId ?? null;
    if (resume && !this.#transcript(resume).some((p) => existsSync(p))) resume = null;
    // The running total before this turn. A closing pass adds its own cost to the conversation's,
    // so for one continued after it, what its answers cost is the nearer figure.
    let costBefore =
      resume && conversation ? Math.min(conversation.costUsd, answersCost(db, conversation.id)) : 0;

    let calls = 0;
    let read = 0;
    const readMax = this.#limits.readTokens * 4;
    const seen: string[] = [];
    const ctx = {
      db,
      now: () => this.#now(),
      held: () => this.#held('session', this.#now()),
      hosted: this.#o.hosted,
      notify: () => this.#o.notify(),
      message,
      turn: turnFacts,
      acts: this.#acts,
      changed: () => this.#changed(),
      watch: (target: MasterTarget, actionId: string | null, messageId: string | null) =>
        this.#watches.start(target, actionId, messageId),
      read: seen,
      cap: this.#cap,
      answers: this.#o.answers ?? null,
      caller,
      earlier: () => messagesOf(db, running.conversationId).filter((m) => m.id !== message.id),
      save: (m: MasterMessage) => {
        saveMessage(db, m);
        this.#emit({ t: 'message', message: m });
      },
    };
    const all = masterTools(ctx);
    const tools: MasterTool[] = all.map((tool) => ({
      ...tool,
      run: async (args: unknown) => {
        calls++;
        // The Mac-only list (src/server/mac-only.ts): never for words a paired device sent.
        if (caller.kind === 'device' && MAC_ONLY_TOOLS.has(tool.name)) {
          throw new ToolRefusal(
            `${tool.name} runs only for the owner at their own machine, never from a paired device.`,
          );
        }
        if (calls > this.#limits.toolCalls) {
          running.why ??= 'tools';
          this.#halt(running);
          throw new ToolRefusal(
            `No more tool calls in this message (${this.#limits.toolCalls} at most, fixed per message); answer with what you have.`,
          );
        }
        if (this.#settings().acts === 'off') {
          running.why ??= 'off';
          this.#halt(running);
          throw new ToolRefusal('Master acts was switched off; stop here.');
        }
        if (tool.readOnly && read >= readMax) {
          throw new ToolRefusal(
            `The reading allowance for this question is spent (about ${this.#limits.readTokens.toLocaleString('en-US')} tokens of tool output, fixed per message); answer with what you have.`,
          );
        }
        try {
          const value = await tool.run(args as never);
          const out = JSON.stringify(value ?? null);
          read += out.length;
          if (tool.readOnly) seen.push(out);
          return value;
        } finally {
          this.#changed();
        }
      },
    }));

    // The board and what happened since the last turn, with no model call.
    let board: string | null = null;
    let since: string | null = null;
    let memory: string | null = null;
    // A check-in carries its own facts; the board note waits for the owner's next message.
    if (checkIn === null) {
      try {
        const found = await knownSessions({ db, hosted: this.#o.hosted });
        // A conversation's first message: what the master remembers for the projects in view.
        if (!resume && memoryOn(db)) {
          const inView = [
            ...digestable(found, started),
            ...found.filter((f) => f.hosted && turnFacts.picks.includes(f.hosted.id)),
          ];
          memory = memoryIndex(db, {
            projects: inView.flatMap((f) => (f.projectId ? [f.projectId] : [])),
            sessions: inView.flatMap((f) => sessionKey(f) ?? []),
          });
        }
        const digests = refreshDigests(db, found, started);
        board = boardNote(digests, resume ? (conversation?.seenAt ?? null) : null);
        // What the chat saw since the last turn (or since it began): not this message and answer.
        const news = messagesSince(db, running.conversationId, conversation?.seenAt ?? 0).filter(
          (m) => m.id !== message.id && m.id !== running.ownerId,
        );
        since = sinceNote(news);
        if (!resume && news.some((m) => m.role === 'event' && !m.note && m.text === FRESH_NOTE)) {
          since = [FRESH_TOLD, since].filter(Boolean).join('\n\n');
        }
      } catch (error) {
        console.warn('vitrine: master digests:', error);
      }
      // What sessions wrote to the master: marked as theirs, counted as read for the forward rule,
      // and with it in front no act of this turn runs right away (rules.ts, cardOrNow).
      const told = this.talks.hear(started);
      if (told) {
        since = [since, talkBlock(told)].filter(Boolean).join('\n\n');
        seen.push(...told.texts);
        turnFacts.told = true;
      }
      updateConversation(db, running.conversationId, { seenAt: started });
    }

    const deadline = setTimeout(() => {
      running.why ??= 'deadline';
      this.#halt(running);
    }, this.#limits.deadlineMs);
    let ended = false;
    let afterTool = false;
    const env = agentEnv(process.env, secret('anthropicApiKey') ?? null);
    try {
      const claude = await (this.#o.claude ?? checkClaude)();
      if (!claude.ok) throw new Error(claude.why);
      const sdk = await (this.#o.sdk ?? loadSdk)();
      const folder = this.folder();
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      const spent = spentSince(db, startOfDay(started)).costUsd;
      const turn = startTurn({
        sdk,
        claude: claude.path,
        cwd: folder,
        prompt: checkIn ?? ownerPrompt(turnFacts.text, picks, since, board, memory, started),
        resume,
        // The same for every turn of the conversation while the settings stay (prompt.ts).
        systemPrompt: systemPrompt(tools, { confirm: s.confirm, ownRules: s.ownRules }),
        model: s.model,
        effort: 'medium',
        server: 'vitrine',
        tools,
        only: Master.only(tools, turnFacts.startedBy),
        maxTurns: this.#limits.turns,
        maxBudgetUsd: Math.max(0.01, Math.min(this.#limits.messageUsd, s.cap - spent)),
        env,
        stderr: this.#o.log,
      });
      running.turn = turn;
      if (running.why) this.#halt(running);
      for await (const event of turn) {
        switch (event.t) {
          case 'session':
            if (conversation && conversation.claudeSessionId !== event.id) {
              updateConversation(db, running.conversationId, { claudeSessionId: event.id });
              if (resume !== event.id) costBefore = 0;
            }
            break;
          case 'text': {
            const text = afterTool ? paragraphAfter(message.text, event.text) : event.text;
            afterTool = false;
            message.text += text;
            message.firstWordMs ??= this.#now() - started;
            this.#emit({ t: 'text', message: message.id, text });
            if (this.#now() - running.savedAt >= SAVE_EVERY_MS) {
              running.savedAt = this.#now();
              saveMessage(db, message);
            }
            break;
          }
          case 'tool':
            afterTool = true;
            break;
          case 'limit':
            this.#limited(event);
            break;
          case 'result': {
            ended = true;
            const total = event.totalCostUsd ?? 0;
            message.costUsd = total >= costBefore ? total - costBefore : total;
            updateConversation(db, running.conversationId, { costUsd: total });
            message.inputTokens = event.inputTokens;
            message.outputTokens = event.outputTokens;
            if (event.ok) {
              if (!message.text.trim() && event.text) message.text = event.text;
              message.state = 'done';
            } else {
              const said = [event.text, ...event.errors].join(' ');
              if (/usage limit|rate limit|limit reached|out of extra usage/i.test(said)) {
                this.#limitAt = this.#now();
                this.#limit = { status: 'reached', resetsAt: this.#limit?.resetsAt ?? null };
                this.#warnedAt = this.#limitAt;
              }
              const login = running.why ? null : loginTrouble(said, env, secretsFile());
              if (login) {
                message.state = 'failed';
                message.error = login;
              } else this.#endEarly(message, running.why, event.subtype, said, s.cap);
            }
            break;
          }
        }
      }
      if (!ended) this.#endEarly(message, running.why, 'no result', '', s.cap);
    } catch (error) {
      if (!ended) {
        const said = error instanceof Error ? error.message : String(error);
        if (running.why) this.#endEarly(message, running.why, 'aborted', said, s.cap);
        else {
          message.state = 'failed';
          message.error = loginTrouble(said, env, secretsFile()) ?? said;
        }
      }
    } finally {
      clearTimeout(deadline);
      if (running.hardStop) clearTimeout(running.hardStop);
      running.turn?.close();
      saveMessage(db, message, this.#now());
      this.#running = null;
      this.#emit({ t: 'message', message: this.#live(message) });
      this.#emitState();
      this.#noteCap(this.#now());
    }
  }

  #noteCap(now: number): void {
    const { db } = this.#o;
    const { cap } = this.#settings();
    if (spentSince(db, startOfDay(now)).costUsd < cap) return;
    raiseQuietly(
      db,
      {
        kind: 'master-limit',
        title: `The master used today’s limit of $${cap.toFixed(2)}`,
        body: `It answers again tomorrow. The limit is in ${DAILY_WHERE}.`,
        about: { type: 'setting', id: 'masterDailyBudgetUsd' },
        key: `master-limit:${dayKey(now)}`,
      },
      { now, once: true },
      () => this.#o.notify(),
    );
  }

  #endEarly(
    message: MasterMessage,
    why: Running['why'],
    subtype: string,
    said: string,
    cap: number,
  ): void {
    if (why === 'stopped' || why === 'closed' || why === 'off') {
      message.state = why === 'closed' ? 'cut' : 'stopped';
      if (why === 'off') message.error = 'Stopped: Master acts was switched off.';
      return;
    }
    const L = this.#limits;
    message.state = 'failed';
    if (why === 'deadline') {
      message.error = `It took longer than ${Math.round(L.deadlineMs / 1000)} s, the master's limit per message (fixed), and was stopped.`;
    } else if (why === 'tools') {
      message.error = `It needed more than ${L.toolCalls} tool calls, the master's limit per message (fixed), and was stopped; ask for less at once.`;
    } else if (subtype === 'error_max_turns') {
      message.error = `It needed more than ${L.turns} model turns, the master's limit per message (fixed); ask for less at once.`;
    } else if (subtype === 'error_max_budget_usd') {
      message.error = `It reached what one message may cost: $${L.messageUsd.toFixed(2)} (fixed), or what is left of today's $${cap.toFixed(2)} (${DAILY_WHERE}).`;
    } else {
      message.error = said.trim().slice(0, 300) || `It ended early (${subtype}).`;
    }
  }

  #halt(running: Running): void {
    void running.turn?.interrupt();
    running.hardStop ??= setTimeout(() => running.turn?.close(), this.#limits.stopGraceMs);
  }

  #navigated = new Set<string>();

  #changed(): void {
    const running = this.#running;
    if (!running) return;
    const { message } = running;
    this.#emit({ t: 'message', message: this.#live(message) });
    if (message.navigate && !this.#navigated.has(message.id)) {
      this.#navigated.add(message.id);
      this.#emit({ t: 'navigate', message: message.id, path: message.navigate });
    }
  }

  async stop(): Promise<MasterState> {
    this.#refuseIfOff();
    const running = this.#running;
    if (running) {
      running.why = 'stopped';
      this.#halt(running);
    }
    return this.state();
  }

  newConversation(): MasterState {
    this.#refuseIfOff();
    this.#refuseIfBusy();
    const { db } = this.#o;
    const row = currentConversation(db);
    if (row && toConversation(db, row).messages.length === 0) return this.state();
    createConversation(db, this.#now(), this.#settings().model);
    if (row) this.#pass(row.id);
    this.#emitState();
    return this.state();
  }

  // ------------------------------------------------------------- earlier conversations

  /** How long earlier conversations are kept, for the list and the sweep alike. */
  #keep(): Keep {
    return { ms: this.#settings().keepDays * DAY_MS, since: this.#listedSince };
  }

  /** The earlier conversations, the one left last first, each with when it is deleted. */
  earlier(): MasterEarlierList {
    const conversations = earlierConversations(this.#o.db, this.#keep()).filter(
      (e) => !this.#going.has(e.id),
    );
    return { keepDays: this.#settings().keepDays, conversations };
  }

  /** An earlier conversation's row; refused for the current one, and for one that is gone. */
  #earlierRow(id: string) {
    const { db } = this.#o;
    const row = this.#going.has(id) ? null : getConversation(db, id);
    if (!row) throw new MasterError('No such conversation: it may be deleted already.', 404);
    if (row.id === currentConversation(db)?.id) {
      throw new MasterError('That is the current conversation, not an earlier one.', 409);
    }
    return row;
  }

  /** Whether the master goes on where a conversation ended: Claude's transcript of it is there. */
  #resumes(claudeSession: string | null): boolean {
    return claudeSession === null || this.#transcript(claudeSession).some((p) => existsSync(p));
  }

  /** One earlier conversation, to read. */
  readEarlier(id: string): MasterEarlierConversation {
    const { db } = this.#o;
    const row = this.#earlierRow(id);
    return {
      ...earlierOf(db, row, this.#keep()),
      messages: messagesOf(db, row.id),
      resumes: this.#resumes(row.claudeSessionId),
    };
  }

  /**
   * An earlier conversation becomes the current one and the current one an earlier one, which the
   * closing pass reads. The next message resumes its Claude session; where that transcript is gone
   * the chat says that the master starts fresh.
   */
  continueEarlier(id: string): MasterState {
    this.#refuseIfOff();
    this.#refuseIfBusy();
    const { db } = this.#o;
    const row = this.#earlierRow(id);
    const left = currentConversation(db);
    const now = this.#now();
    continueConversation(db, row.id, now);
    if (left) this.#pass(left.id);
    if (!this.#resumes(row.claudeSessionId) && messagesOf(db, id).at(-1)?.text !== FRESH_NOTE) {
      addMessage(db, {
        conversationId: id,
        role: 'event',
        text: FRESH_NOTE,
        state: 'done',
        startedBy: 'event',
        now,
      });
    }
    this.#emitState();
    return this.state();
  }

  /** Delete now: gone from the list at once, for good once the time to undo it has passed. */
  deleteEarlier(id: string): MasterEarlierList {
    const row = this.#earlierRow(id);
    const timer = setTimeout(() => this.#deleteGoing(row.id), this.#o.undoMs ?? UNDO_MS);
    timer.unref?.();
    this.#going.set(row.id, timer);
    return this.earlier();
  }

  /** Undo of Delete now. */
  keepEarlier(id: string): MasterEarlierList {
    const timer = this.#going.get(id);
    if (!timer) throw new MasterError('It is deleted already.', 404);
    clearTimeout(timer);
    this.#going.delete(id);
    return this.earlier();
  }

  #deleteGoing(id: string): void {
    clearTimeout(this.#going.get(id));
    this.#going.delete(id);
    this.#dropTranscripts(deleteConversation(this.#o.db, id, startOfDay(this.#now())));
  }

  /** Claude's transcripts of conversations that are deleted. */
  #dropTranscripts(claudeSessions: readonly string[]): void {
    for (const session of claudeSessions) {
      if (!/^[\w-]+$/.test(session)) continue;
      for (const dir of this.transcriptFolders()) {
        rmSync(join(dir, `${session}.jsonl`), { force: true });
        rmSync(join(dir, session), { recursive: true, force: true });
      }
    }
  }

  /** The stop switch: Master acts off, the answer stops, open cards go stale (switch.ts). */
  off(): MasterState {
    this.#refuseIfOff();
    switchActs(this.#o.db, false, this.#now());
    this.talks.halt('off');
    const running = this.#running;
    if (running) {
      running.why = 'off';
      this.#halt(running);
    }
    this.#o.notify();
    this.#emitState();
    return this.state();
  }

  /** The stop switch back on: Master acts as it was before Off (switch.ts). */
  on(): MasterState {
    this.#refuseIfOff();
    switchActs(this.#o.db, true, this.#now());
    this.#o.notify();
    this.#emitState();
    return this.state();
  }

  /**
   * One read for events (the timer's, every few seconds; tests call it). Off that came another way
   * stops the answer being written and makes open cards stale, as the switch does; while an answer
   * is written the entries wait for its end; otherwise the rules post what they find (events.ts).
   */
  async eventsTick(): Promise<number> {
    if (!this.enabled()) return 0;
    if (this.#settings().acts === 'off') {
      this.talks.halt('off');
      const running = this.#running;
      if (running) {
        running.why ??= 'off';
        this.#halt(running);
      }
      if (staleOpenCards(this.#o.db, OFF_WHY, this.#now()) > 0) {
        this.#o.notify();
        this.#emitState();
      }
      return 0;
    }
    if (this.#running) return 0;
    return this.#events.tick();
  }

  /** An event's entry: a line, and its card when one fits, with no model call. */
  #postEvent(target: MasterTarget, entry: EventEntry): string {
    const { db } = this.#o;
    const now = this.#now();
    const message = addMessage(db, {
      conversationId: this.#conversationId(),
      role: 'event',
      text: '',
      state: 'done',
      startedBy: 'event',
      note: { kind: entry.kind, target, text: entry.text, at: now },
      now,
    });
    if (entry.card) {
      addCard(db, {
        messageId: message.id,
        kind: entry.card.kind,
        state: 'open',
        payload: entry.card.payload,
        why: EVENT_WHY,
        now,
      });
    }
    this.#emit({ t: 'message', message: getMessage(db, message.id) ?? message });
    this.#emitState();
    this.#o.notify();
    return message.id;
  }

  // ------------------------------------------------------------ send when idle

  /**
   * The scheduler's clock, every tick: each message waiting for its session's turn to end
   * (send_when_idle) is typed once the session is idle, with no model call, by the card's own
   * path (caps and record included); dropped, with the words why on its card, when the session
   * is gone, archived or stopped running, when a new turn began between two ticks (someone wrote
   * to it first), or after two hours. Master acts Off stales it with the other open cards.
   */
  async pendingTick(now: number): Promise<void> {
    const { db } = this.#o;
    const pending = pendingCards(db);
    const s = this.#settings();
    if (pending.length === 0 || s.acts === 'off') return;
    let sessions: HostedSession[];
    try {
      sessions = await this.#o.hosted();
    } catch {
      return;
    }
    for (const card of pending) {
      const p = card.payload.pending;
      const id = card.payload.target?.hosted ?? '';
      if (!p) continue;
      const h = sessions.find((x) => x.id === id) ?? null;
      const drop = (why: string) =>
        updateCard(db, card.id, { state: 'stale', outcome: why, decidedAt: now });
      if (!h) drop('not sent: the session is gone');
      else if (h.archivedAt != null) drop('not sent: the session was archived');
      else if (h.state !== 'running') drop('not sent: the session stopped before its turn ended');
      else if (now >= p.until) drop('not sent: two hours passed and its turn had not ended');
      // Asked under Act right away, it goes by itself only while that is still the owner's choice.
      else if (p.by === 'right-away' && s.confirm !== 'auto') {
        drop('not sent: Act right away was turned off before its turn ended');
      } else if (h.status === 'idle') {
        // Anyone's prompt in its transcript since it was asked (typed in its terminal, queued
        // while it worked, sent from Vitrine) means someone wrote first; unread, it is not typed.
        const wrote = h.claudeSessionId
          ? promptsSince(h.claudeSessionId, h.cwd, card.createdAt)
          : null;
        if (wrote === null) {
          drop('not sent: its conversation could not be read to see whether someone wrote first');
        } else if (wrote > 0) drop('not sent: someone wrote to it first');
        else {
          const taken = takeCard(db, card.id);
          if (taken) await runCard(this.#deps(), taken, p.by);
        }
      } else if (
        // A new turn is one whose start is after it was asked: the board reads a status's time
        // from Claude's live file a moment after the daemon reads the status, so a card asked in
        // that moment saw the turn it waits for with the time of the idle before it.
        p.last === 'busy' &&
        h.status === 'busy' &&
        (h.statusAt ?? null) !== p.lastAt &&
        (h.statusAt ?? 0) > card.createdAt
      ) {
        drop('not sent: someone wrote to it first');
      } else {
        updateCard(db, card.id, {
          payload: {
            ...card.payload,
            pending: { ...p, last: h.status ?? null, lastAt: h.statusAt ?? null },
          },
        });
        continue;
      }
      this.#emitState();
    }
  }

  // ---------------------------------------------------------------- check-ins

  /** The check-in held while this machine is under load. */
  #heldSlot: number | null = null;

  /**
   * The scheduler's tick (src/server/scheduler.ts, `settled` as it decides it): the check-in slot
   * due now, if any, decided once (docs/master.md, "Check-ins"). Off: nothing runs and nothing is
   * written. The turn is started, not awaited, so the scheduler's clock is never held by it.
   */
  async checkInTick(now: number, settled: boolean): Promise<boolean> {
    const { db } = this.#o;
    if (!checkInsOn(db)) return false;
    const slot = dueSlot({
      now,
      settled,
      times: checkInTimes(getSettings(db).masterCheckInTimes),
      decided: decidedSlot(db),
      // One that this machine's load held is late as one the Mac slept through is.
      gapAt: (at) => gapAround(db, at) !== null || at === this.#heldSlot,
    });
    if (slot === null) return false;
    const gate = this.#held('check-in', now);
    if (gate?.why === 'load') {
      this.#heldSlot = slot;
      tellHeld(db, gate, 'a check-in of the Master');
      return false;
    }
    // The plan's kept share holds this one as a limit that is near does: the next slot decides anew.
    await this.#checkIn('schedule', slot, now, gate !== null);
    return true;
  }

  /** Why the master may not start this by itself now (src/core/start-gate.ts); null when it may. */
  #held(kind: 'check-in' | 'session', now: number): StartHold | null {
    return mayStartByItself(kind, now, this.#o.plan ?? storedPlan(this.#o.db));
  }

  /**
   * Check in now, the owner's one-off, with check-ins on or off: the same path and holds (held:
   * refused with why), a turn with only the tools that write to no session.
   */
  async checkInNow(): Promise<MasterState> {
    this.#refuseIfOff();
    const now = this.#now();
    const done = await this.#checkIn('owner', now, now);
    if (done.outcome === 'held') throw new MasterError(done.why ?? HOLD_WHY.answering, 409);
    return this.state();
  }

  /** What holds a check-in now, or null. */
  #checkInHold(by: 'schedule' | 'owner', now: number, kept = false): MasterCheckInHold | null {
    const { db } = this.#o;
    const s = this.#settings();
    if (!this.enabled()) return 'master-off';
    if (s.acts === 'off') return 'acts-off';
    if (this.#running) return 'answering';
    if (spentSince(db, startOfDay(now)).costUsd >= s.cap) return 'budget';
    if (this.#limitNear(now)) return 'limit';
    if (by === 'schedule') {
      if (kept) return 'limit';
      const sent = lastCheckIn(db, (c) => c.outcome === 'sent');
      if (sent && now - sent.at < APART_MS) return 'recent';
    }
    return null;
  }

  /**
   * The owner's usage limit near, as the improvements' reviewer reads it to stay quiet: a warning
   * or the limit reached, seen by the helper, the master or the reviewer in the last 2 hours.
   */
  #limitNear(now: number): boolean {
    if (this.#limitNow()) return true;
    const seen = [this.#o.limitSeen?.() ?? null, this.#warnedAt].filter(
      (at): at is number => at !== null,
    );
    const at = reviewFacts(this.#o.db, now, {
      limitSeenAt: seen.length > 0 ? Math.max(...seen) : null,
      spend: false,
    }).limitSeenAt;
    return at !== null && now - at < LIMIT_HOLD_MS;
  }

  /** One check-in: held, nothing new (no model call), or a turn started. */
  async #checkIn(
    by: 'schedule' | 'owner',
    slot: number,
    now: number,
    kept = false,
  ): Promise<{ outcome: MasterCheckInOutcome; why: string | null }> {
    const { db } = this.#o;
    const held = (hold: MasterCheckInHold) => {
      const why = HOLD_WHY[hold];
      recordCheckIn(db, {
        slot,
        at: now,
        by,
        outcome: 'held',
        hold,
        why,
        message: null,
        hash: null,
      });
      this.#emitState();
      this.#o.notify();
      return { outcome: 'held' as const, why };
    };
    const hold = this.#checkInHold(by, now, kept);
    if (hold) return held(hold);

    let sessions: HostedSession[] = [];
    try {
      sessions = await this.#o.hosted();
    } catch {
      sessions = [];
    }
    const settings = getSettings(db);
    const sent = lastCheckIn(db, (c) => c.outcome === 'sent');
    const facts = checkInFacts({
      db,
      sessions,
      own: {
        folder: this.folder(),
        claudeSession: currentConversation(db)?.claudeSessionId ?? null,
      },
      requests: this.#o.answers?.requests() ?? [],
      settings,
      since: sent?.at ?? now - FIRST_SINCE_MS,
      now,
      until: nextSlot(checkInTimes(settings.masterCheckInTimes), now) ?? now + DAY_MS,
    });
    const hash = factsHash(facts);
    // Nothing new: no facts, or nothing happened since and the standing facts are the last one's.
    // A session's message to the master is news of its own.
    const told = this.talks.waiting(now) > 0;
    if (!told && (isEmpty(facts) || (!hasNews(facts) && hash === sent?.hash))) {
      recordCheckIn(db, {
        slot,
        at: now,
        by,
        outcome: 'nothing',
        hold: null,
        why: null,
        message: null,
        hash,
      });
      this.#emitState();
      this.#o.notify();
      return { outcome: 'nothing', why: null };
    }
    // The sessions were read meanwhile: an answer or the switch may have come since.
    const late = this.#checkInHold('owner', now);
    if (late) return held(late);

    const s = this.#settings();
    const prefs = timePrefs(settings);
    const at = clockText(now, prefs);
    const conversationId = this.#conversationId();
    const message = addMessage(db, {
      conversationId,
      role: 'master',
      text: '',
      state: 'answering',
      startedBy: 'schedule',
      checkIn: { at: now, by },
      model: s.model,
      now,
    });
    const row = recordCheckIn(db, {
      slot,
      at: now,
      by,
      outcome: 'sent',
      hold: null,
      why: null,
      message: message.id,
      hash,
    });
    touchConversation(db, conversationId, now, { owner: false, said: false });
    this.#running = {
      message,
      ownerId: '',
      conversationId,
      turn: null,
      why: null,
      savedAt: now,
      hardStop: null,
    };
    // Not the owner's turn, whoever pressed: only the tools that write to no session (Master.only).
    const turn: TurnFacts = { startedBy: 'schedule', text: '', picks: [], done: new Set() };
    const heard = this.talks.hear(now);
    const text = [factsText(facts, now, prefs), heard ? talkBlock(heard) : null];
    const prompt = checkInPrompt(text.filter(Boolean).join('\n'), at, nowLine(now));
    this.#done = this.#answer(turn, [], { kind: 'local' }, prompt)
      .then(() => this.#checkInEnd(row, message.id, facts, at))
      .catch((error: unknown) => {
        console.error('vitrine: master check-in failed:', error);
      });
    this.#emitState();
    return { outcome: 'sent', why: null };
  }

  /** After a check-in's turn: its cards and the Inbox's notice, or how it ended instead. */
  #checkInEnd(row: string, messageId: string, facts: CheckInFacts, at: string): void {
    const { db } = this.#o;
    const message = getMessage(db, messageId);
    if (!message) return;
    const now = this.#now();
    if (message.state !== 'done' || !message.text.trim()) {
      endCheckIn(
        db,
        row,
        message.state === 'stopped' ? 'stopped' : 'failed',
        message.error ?? null,
      );
      this.#emitState();
      return;
    }
    if (this.#settings().acts !== 'off') {
      for (const { card } of facts.cards) {
        addCard(db, {
          messageId,
          kind: card.kind,
          state: 'open',
          payload: card.payload,
          why: CHECKIN_WHY,
          now,
        });
      }
    }
    // One notice: a newer check-in's replaces it (the same key folds), never a second one.
    raiseQuietly(
      db,
      {
        kind: 'master-checkin',
        title: `Check-in at ${at}`,
        body: noticeBody(message.text),
        about: { type: 'page', id: 'master' },
        key: 'master-checkin',
      },
      { now },
      () => this.#o.notify(),
    );
    this.#emit({ t: 'message', message: getMessage(db, messageId) ?? message });
    this.#emitState();
  }

  /** The send caps now, for one session (rules.ts sendCap). */
  #cap = (hosted: { id: string; title: string }): string | null => {
    const now = this.#now();
    // A message waiting for its session's turn to end counts from when it was asked.
    const pending = pendingCards(this.#o.db);
    const waiting = {
      all: pending.length,
      session: pending.filter((c) => c.payload.target?.hosted === hosted.id).length,
    };
    return sendCap(
      this.#o.db,
      hosted,
      now,
      this.#settings().sendsPerHour,
      startOfDay(now),
      waiting,
    );
  };

  #deps(): CardDeps {
    return {
      db: this.#o.db,
      acts: this.#acts,
      now: () => this.#now(),
      hosted: this.#o.hosted,
      watch: (target, actionId, messageId) => this.#watches.start(target, actionId, messageId),
      cap: this.#cap,
      answers: this.#o.answers ?? null,
    };
  }

  /**
   * A card pressed (or dismissed): the server runs its act, with no model. `choice` is what the
   * owner chose on it: the targets ticked on a send, how an answer goes, their own answer.
   */
  async press(
    id: string,
    dismiss = false,
    choice: MasterPress = {},
    caller: Caller = { kind: 'local' },
  ): Promise<MasterState> {
    this.#refuseIfOff();
    const { db } = this.#o;
    const card = getCard(db, id);
    if (!card) throw new MasterError('No such card.', 404);
    const refusal = (): string => {
      const at = card.decidedAt ? ` at ${this.#clockText(card.decidedAt)}` : '';
      switch (card.state as string) {
        case 'done':
          return `Already done${at}: ${card.outcome ?? ''}`.trim();
        case 'refused':
          return 'Dismissed already; nothing was done.';
        case 'stale':
          return `This card is stale: ${card.outcome ?? 'the session changed'}. Nothing was done.`;
        case 'deciding':
          return 'It is being done now.';
        default:
          return 'This card cannot be pressed now.';
      }
    };
    if (dismiss) {
      if (card.state !== 'open' && card.state !== 'failed') throw new MasterError(refusal(), 409);
      updateCard(db, id, {
        state: 'refused',
        outcome: 'Dismissed.',
        decidedAt: this.#now(),
        decidedBy: 'press',
      });
      this.#emitState();
      return this.state();
    }
    if (this.#settings().acts === 'off' && (card.state === 'open' || card.state === 'failed')) {
      updateCard(db, id, {
        state: 'stale',
        outcome: 'the master was switched off',
        decidedAt: this.#now(),
      });
      this.#emitState();
      throw new MasterError(
        `This card is stale: the master was switched off (${ACTS_WHERE}). Nothing was done.`,
        409,
      );
    }
    if (choice.ticks) {
      const offered = new Set(card.payload.send?.targets.map((x) => x.target.hosted) ?? []);
      if (choice.ticks.some((tick) => !offered.has(tick))) {
        throw new MasterError('Tick only sessions the card names.', 400);
      }
    }
    // The answer a card carries, by the rule of the chat's own card (chat-routes.ts).
    const asked = card.payload.answer;
    const given = choice.answer ?? asked?.answer;
    if (caller.kind !== 'local' && given) {
      const held = this.#o.answers?.requests().find((r) => r.id === asked?.request);
      const refused = remoteAnswerRefusal(given, held?.suggestions);
      if (refused) throw new MasterError(refused, 403);
    }
    const taken = takeCard(db, id);
    if (!taken) throw new MasterError(refusal(), 409);
    if (taken.kind === 'remember') {
      const kept = keepRule(db, taken, this.#now());
      this.#emitState();
      if (kept.state === 'stale') throw new MasterError(`This card is stale: ${kept.outcome}`, 409);
      if (kept.state === 'failed') throw new MasterError(kept.outcome, 409);
      return this.state();
    }
    const run = await runCard(this.#deps(), taken, 'press', choice);
    // A team is in the store alone: no daemon tells the pages that the sessions' list changed.
    if (taken.kind === 'team' || taken.kind === 'team_act') this.#o.notify();
    this.#emitState();
    if (run.state === 'stale') {
      throw new MasterError(`This card is stale: ${run.outcome}. Nothing was done.`, 409);
    }
    if (run.state === 'failed') throw new MasterError(`It did not work: ${run.outcome}`, 409);
    return this.state();
  }

  /** Puts a reversible act back, where nothing changed it since. */
  async undo(actionId: string): Promise<MasterState> {
    this.#refuseIfOff();
    const { db } = this.#o;
    const action = getAction(db, actionId);
    if (!action) throw new MasterError('No such act.', 404);
    const plan = action.undoPlan;
    if (!plan) throw new MasterError('There is nothing to put back for this act.', 409);
    if (action.undoneAt !== null) throw new MasterError('It was put back already.', 409);
    if (plan.kind === 'start') {
      // Stop and archive it goes stale as a card does: once, kept, and said every time after.
      const why = plan.stale ?? (await this.#startStale(plan));
      if (why) {
        if (!plan.stale) {
          markUndoStale(db, action.id, plan, why);
          this.#emitState();
        }
        throw new MasterError(`Stop and archive it is stale: ${why}. Nothing was done.`, 409);
      }
    }
    if (plan.kind === 'rule') {
      // One of its own instructions: the version before comes back (memory.ts).
      const why = undoRule(db, plan, this.#now());
      if (why) throw new MasterError(why, 409);
    } else if (plan.kind === 'team') {
      try {
        dissolveTeam(db, plan.team, 'owner', this.#now());
      } catch (error) {
        if (error instanceof TeamError) throw new MasterError(error.message, 409);
        throw error;
      }
      this.#o.notify();
    } else await this.#undoAct(plan);
    const at = this.#now();
    markUndone(db, action.id, at);
    addAction(db, {
      cardId: action.cardId,
      tool: action.tool,
      hostedId: action.hostedId,
      sessionId: action.sessionId,
      title: action.title,
      text:
        plan.kind === 'rename'
          ? plan.title
          : plan.kind === 'rule'
            ? (plan.before?.text ?? null)
            : null,
      approvedBy: 'undo',
      outcome:
        plan.kind === 'start'
          ? 'Stopped and archived.'
          : plan.kind === 'team'
            ? 'Ended the team.'
            : 'Put back.',
      now: at,
    });
    this.#emitState();
    return this.state();
  }

  /**
   * Undo under an answer's change lines (the helper's tools: settings, Inbox marks, a reminder):
   * put back by the helper's own function where nothing changed them since.
   */
  undoChanges(messageId: string): MasterState {
    this.#refuseIfOff();
    const { db } = this.#o;
    // The answer being written holds its lines in memory until it ends: undo them there.
    const running = this.#running?.message.id === messageId ? this.#running.message : null;
    const message = running ?? getMessage(db, messageId);
    if (message?.role !== 'master') throw new MasterError('No such answer.', 404);
    const { reverted, kept } = revertChanges(db, () => this.#o.notify(), helperView(message));
    if (reverted.length === 0) {
      throw new MasterError(kept.join(' ') || 'There is nothing to put back here.', 409);
    }
    saveMessage(db, message);
    this.#emitState();
    return this.state();
  }

  /** Why a start's Undo no longer applies to the session now (cards.ts startUndoStale), or null. */
  async #startStale(plan: Extract<Undo, { kind: 'start' }>): Promise<string | null> {
    const now = (await this.#o.hosted()).find((h) => h.id === plan.hosted) ?? null;
    // A conversation's file appears with its first prompt: none yet, nobody wrote.
    const prompts =
      now?.claudeSessionId != null ? promptsSince(now.claudeSessionId, now.cwd, plan.at) : null;
    return startUndoStale(plan, now, prompts);
  }

  /** Puts back an act on a session, checked against the session now. */
  async #undoAct(plan: Exclude<Undo, { kind: 'rule' | 'team' }>): Promise<void> {
    const now = (await this.#o.hosted()).find((h) => h.id === plan.hosted) ?? null;
    if (!now) throw new MasterError('The session is gone; nothing to put back.', 409);
    const changed = 'It was changed since; left as it is.';
    switch (plan.kind) {
      case 'archive':
        if ((now.archivedAt != null) === plan.archived) throw new MasterError(changed, 409);
        await this.#acts.archive(plan.hosted, plan.archived);
        break;
      case 'keep_awake':
        if ((now.keepAwake === true) === plan.on) throw new MasterError(changed, 409);
        await this.#acts.keepAwake(plan.hosted, plan.on);
        break;
      case 'rename':
        if ((now.title ?? '') !== plan.set) throw new MasterError(changed, 409);
        await this.#acts.rename(plan.hosted, plan.title);
        break;
      case 'start':
        // Stop and archive it: a session the master started right away, found not stale (undo).
        if (now.state === 'running' && now.status === 'busy') await this.#acts.stop(plan.hosted);
        await this.#acts.archive(plan.hosted, true);
        break;
    }
  }

  /** The Memory page: every memory, and whether masterMemory is on. */
  memoryState(): MasterMemoryState {
    return { enabled: memoryOn(this.#o.db), memories: listMemories(this.#o.db) };
  }

  /** The owner's edit on the Memory page: text or kind (keeping a version), or the pin. */
  editMemory(id: string, edit: MasterMemoryEdit): MasterMemoryState {
    const { db } = this.#o;
    if (!memoryOn(db)) throw new MasterError(MEMORY_OFF, 409);
    const refusal = edit.text === undefined ? null : memoryRefusal(edit.text);
    if (refusal) throw new MasterError(refusal, 400);
    // A rule's new text is the owner's: the Memory page says "changed by you".
    if (!editMemory(db, id, edit, this.#now(), { source: 'page' })) {
      throw new MasterError('No such memory.', 404);
    }
    this.#emitState();
    return this.memoryState();
  }

  /** "Add an instruction" on the Memory page: the owner's own rule, everywhere. */
  addInstruction(text: string): MasterMemoryState {
    const { db } = this.#o;
    if (!memoryOn(db)) throw new MasterError(MEMORY_OFF, 409);
    const refusal = ruleRefusal(text);
    if (refusal) throw new MasterError(refusal, 400);
    if (keptRules(db) >= RULES_MAX) {
      throw new MasterError(
        `${RULES_MAX} instructions are kept, the most; retire or delete one first.`,
        409,
      );
    }
    addMemory(
      db,
      { kind: 'rule', scope: 'install', scopeId: null, scopeName: null, text, source: 'page' },
      this.#now(),
    );
    this.#emitState();
    return this.memoryState();
  }

  /** A memory's earlier versions, newest first, for Restore. */
  memoryVersions(id: string): { versions: MasterMemoryVersion[] } {
    if (!getMemory(this.#o.db, id)) throw new MasterError('No such memory.', 404);
    return { versions: versionsOf(this.#o.db, id) };
  }

  /** Restore on the Memory page: an earlier version comes back, the one before is kept too. */
  restoreMemory(id: string, version: string): MasterMemoryState {
    const { db } = this.#o;
    if (!memoryOn(db)) throw new MasterError(MEMORY_OFF, 409);
    if (!restoreVersion(db, id, version, this.#now())) {
      throw new MasterError('No such version of this memory.', 404);
    }
    this.#emitState();
    return this.memoryState();
  }

  /** Delete on the Memory page, or Undo under "Remembered" in the chat; works with memory off. */
  forgetMemory(id: string): MasterMemoryState {
    if (!deleteMemory(this.#o.db, id)) {
      throw new MasterError('No such memory; it was forgotten already.', 404);
    }
    this.#emitState();
    return this.memoryState();
  }

  /** "Forget everything about this project". */
  forgetProject(projectId: string): MasterMemoryState {
    forgetProjectMemories(this.#o.db, projectId);
    this.#emitState();
    return this.memoryState();
  }

  /**
   * Send as mine: the owner's own words typed into a session Vitrine runs, as its chat box would,
   * with the chat's refusals, and no model call. Recorded as the owner's; the reply is watched.
   */
  async direct(sessionId: string, text: string): Promise<MasterState> {
    this.#refuseIfOff();
    const words = text.trim();
    if (!words) throw new MasterError('Write a message first.', 400);
    if (text.length > DIRECT_MAX) {
      throw new MasterError(`Send as mine takes at most ${DIRECT_MAX} characters.`, 400);
    }
    const { db } = this.#o;
    const [target] = await this.#picks([sessionId]).catch(() => {
      throw new MasterError(
        'Vitrine does not run that session: Send as mine types only into sessions it runs.',
        404,
      );
    });
    if (!target) throw new MasterError('No such session.', 404);
    let session: HostedSession;
    try {
      session = await this.#acts.prompt(target.hosted, text);
    } catch (error) {
      if (error instanceof HostedError) throw new MasterError(error.message, error.status);
      throw new MasterError(error instanceof Error ? error.message : String(error), 503);
    }
    const now = this.#now();
    // The owner wrote to it first: a message waiting for its turn to end is dropped.
    for (const card of pendingCards(db)) {
      if (card.payload.target?.hosted !== target.hosted) continue;
      updateCard(db, card.id, {
        state: 'stale',
        outcome: 'not sent: you wrote to it first',
        decidedAt: now,
      });
    }
    const conversationId = this.#conversationId();
    const message = addMessage(db, {
      conversationId,
      role: 'owner',
      text: words,
      state: 'done',
      direct: { target, sent: true },
      now,
    });
    touchConversation(db, conversationId, now, { owner: true, said: false });
    const action = addAction(db, {
      tool: 'direct',
      hostedId: target.hosted,
      sessionId: session.claudeSessionId,
      title: target.title,
      text: words,
      approvedBy: 'owner',
      outcome: 'Typed the owner’s own words.',
      now,
    });
    this.#watches.start(target, action.id, message.id);
    this.#emitState();
    return this.state();
  }

  /** A note a watch posts: an event message in the current conversation, with no model call. */
  #post(note: MasterNote): void {
    const { db } = this.#o;
    const conversationId = this.#conversationId();
    const message = addMessage(db, {
      conversationId,
      role: 'event',
      text: '',
      state: 'done',
      startedBy: 'event',
      note,
      now: this.#now(),
    });
    this.#emit({ t: 'message', message });
    this.#emitState();
  }

  /** Reads the watched sessions now (tests; the timer does it every few seconds). */
  watchTick(): Promise<void> {
    return this.#watches.tick();
  }

  transcriptFolders(): string[] {
    const folder = this.folder();
    const names = new Set([encodeCwd(folder)]);
    try {
      names.add(encodeCwd(realpathSync(folder)));
    } catch {
      // not made yet
    }
    return [...names].map((n) => join(claudeDir(), 'projects', n));
  }

  /** Earlier conversations not used for masterKeepDays go, and the master's transcripts that old. */
  sweep(): { conversations: number; transcripts: number } {
    const keep = this.#keep();
    const before = this.#now() - keep.ms;
    const forgotten = forgetConversations(this.#o.db, this.#now(), keep);
    this.#dropTranscripts(forgotten);
    // A conversation closed but not read by the closing pass (a restart cut it): read it now.
    for (const id of closedUnread(this.#o.db, this.#now() - DAY_MS, 3)) this.#pass(id);
    // A conversation left today may have been written last long ago: its transcript stays with it.
    const kept = claudeSessionsKept(this.#o.db);
    let transcripts = 0;
    for (const dir of this.transcriptFolders()) {
      let names: string[];
      try {
        names = readdirSync(dir);
      } catch {
        continue;
      }
      for (const name of names) {
        const path = join(dir, name);
        if (kept.has(name.replace(/\.jsonl$/, ''))) continue;
        try {
          const st = statSync(path);
          if (st.mtimeMs >= before) continue;
          if (st.isFile() && name.endsWith('.jsonl')) {
            rmSync(path);
            transcripts++;
          } else if (st.isDirectory() && /^[0-9a-f-]{36}$/i.test(name)) {
            rmSync(path, { recursive: true });
          }
        } catch {
          // gone already
        }
      }
    }
    if (forgotten.length > 0) this.#emitState();
    return { conversations: forgotten.length, transcripts };
  }

  async close(): Promise<void> {
    for (const id of [...this.#going.keys()]) this.#deleteGoing(id);
    this.talks.halt('closed');
    const running = this.#running;
    if (running) {
      running.why = 'closed';
      running.message.state = 'cut';
      saveMessage(this.#o.db, running.message, this.#now());
      void running.turn?.interrupt();
      running.turn?.close();
    }
    this.#watches.stop();
    if (this.#eventsTimer) clearInterval(this.#eventsTimer);
    this.#eventsTimer = null;
    this.#listeners.clear();
  }
}
