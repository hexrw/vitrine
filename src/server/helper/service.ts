// The helper's conversation, owned by the web server: one per install, shown alike in every tab.
// Each owner message is one turn of the Agent SDK (src/core/agent/driver.ts) in its own claude
// process, resumed by the conversation's Claude session id and closed when the answer ends, so
// nothing runs while the owner is away. One answer at a time.
//
// Quiet time: when the owner's last message in the current conversation is older than
// helperQuietMinutes, the next one starts a new conversation (helperAfterQuiet: empty, or with a
// summary of the earlier one made from what is stored). The earlier one stays a click away.
//
// Limits: per message a number of model turns, of tool calls, a cost and a deadline; per day the
// cost of helperDailyBudgetUsd at list price; and the owner's own usage limit as Claude Code
// reports it. Answers a restart cut off are marked so; the next message resumes as usual.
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
} from '../../core/agent/driver.ts';
import type { Db } from '../../core/db.ts';
import { dayKey, raiseQuietly } from '../../core/inbox.ts';
import { encodeCwd } from '../../core/indexer.ts';
import { claudeDir, homeDir } from '../../core/paths.ts';
import { secret, secretsFile } from '../../core/secrets.ts';
import { HELPER_FOLDER } from '../../core/sessions.ts';
import { getSettings } from '../../core/settings.ts';
import type {
  HelperEvent,
  HelperMessage,
  HelperModel,
  HelperState,
  HostedSession,
} from '../../shared/types.ts';
import type { Caller } from '../gate.ts';
import { ownerPrompt, summaryOf, systemPrompt } from './prompt.ts';
import {
  activate,
  addMessage,
  createConversation,
  currentConversation,
  earlierConversations,
  forgetConversations,
  getConversation,
  getMessage,
  markCut,
  messagesOf,
  saveMessage,
  spentSince,
  toConversation,
  updateConversation,
} from './store.ts';
import { type HelperContext, type HelperTool, helperTools, revertChanges } from './tools.ts';

/** A refusal with the HTTP status the endpoint answers. */
/** Text that follows a tool call, made to start a new paragraph after what was written before. */
function paragraphAfter(before: string, text: string): string {
  if (before.trim() === '' || /\n\s*\n\s*$/.test(before) || /^\s*\n\s*\n/.test(text)) {
    return text;
  }
  const end = before.endsWith('\n') ? '\n' : '\n\n';
  return `${end}${text.replace(/^[ \t]+/, '')}`;
}

export class HelperError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 | 429 | 503,
  ) {
    super(message);
  }
}

export const DAY_MS = 86_400_000;

/**
 * Where the helper works: <data>/vitrine-helper. Its name keeps its runs off the board, the
 * projects and the Resume list (isVitrineFolder in src/core/sessions.ts).
 */
export function helperFolder(): string {
  return join(homeDir(), HELPER_FOLDER);
}

/** The longest owner message. */
export const TEXT_MAX = 4000;

export interface HelperLimits {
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
}

export const LIMITS: HelperLimits = {
  turns: 8,
  toolCalls: 12,
  messageUsd: 0.1,
  deadlineMs: 90_000,
  stopGraceMs: 10_000,
};

export interface HelperOptions {
  db: Db;
  /** Tells every open page that something changed (a setting the helper changed). */
  notify: () => void;
  /** The hosted sessions as the Sessions page lists them. */
  hosted: () => Promise<HostedSession[]>;
  /** The Agent SDK: the real one, loaded on first use, or a fake. */
  sdk?: () => Promise<AgentSdk>;
  /** The claude to run, or why there is none. */
  claude?: () => Promise<ClaudeCheck>;
  now?: () => number;
  /** The folder the helper's claude runs in; its name keeps its runs off the board. */
  folder?: string;
  limits?: Partial<HelperLimits>;
  /** Claude Code's standard error. */
  log?: (line: string) => void;
}

const startOfDay = (ms: number) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** How long a usage limit with no reset time keeps the helper waiting. */
const LIMIT_WAIT_MS = 5 * 60_000;
/** How often the text of an answer being written is stored. */
const SAVE_EVERY_MS = 1000;

const FAILED: Record<string, string> = {
  error_max_turns: 'It needed more steps than one message allows; ask for less at once.',
  error_max_budget_usd: 'It reached what one message may cost.',
};

interface Running {
  message: HelperMessage;
  conversationId: string;
  turn: Turn | null;
  /** stopped: the owner; deadline: it took too long; tools: too many tool calls; closed: the server stops. */
  why: 'stopped' | 'deadline' | 'tools' | 'closed' | null;
  savedAt: number;
  /** Closes the claude of an answer that did not end on its interrupt. */
  hardStop: ReturnType<typeof setTimeout> | null;
}

export class Helper {
  readonly #o: HelperOptions;
  readonly #limits: HelperLimits;
  readonly #listeners = new Set<(event: HelperEvent) => void>();
  #running: Running | null = null;
  #done: Promise<void> = Promise.resolve();
  #limit: HelperState['limit'] = null;
  #limitAt = 0;
  /** When a rate-limit event last warned or said the limit was reached. */
  #warnedAt: number | null = null;
  #problem: string | null = null;
  #checked = false;

  constructor(options: HelperOptions) {
    this.#o = options;
    this.#limits = { ...LIMITS, ...options.limits };
    const cut = markCut(options.db, this.#now());
    if (cut > 0) console.warn(`vitrine: ${cut} helper answer(s) were cut off by a restart`);
  }

  #now(): number {
    return (this.#o.now ?? Date.now)();
  }

  /** The folder the helper's claude runs in. */
  folder(): string {
    return this.#o.folder ?? helperFolder();
  }

  enabled(): boolean {
    return getSettings(this.#o.db).helper !== false;
  }

  #settings() {
    const s = getSettings(this.#o.db);
    return {
      model: (s.helperModel ?? 'haiku') as HelperModel,
      quiet: s.helperQuietMinutes ?? 15,
      afterQuiet: s.helperAfterQuiet ?? 'new',
      cap: s.helperDailyBudgetUsd ?? 1,
      keepDays: s.helperKeepDays ?? 7,
    };
  }

  subscribe(listener: (event: HelperEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  get listeners(): number {
    return this.#listeners.size;
  }

  #emit(event: HelperEvent): void {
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

  /** Reads which claude it would run, once, and again while there is a problem. */
  async check(): Promise<void> {
    if (this.#checked && this.#problem === null) return;
    const found = await (this.#o.claude ?? checkClaude)();
    this.#checked = true;
    this.#problem = found.ok ? null : found.why;
  }

  #fresh(lastAt: number, messages: number, quiet: number): boolean {
    return quiet > 0 && messages > 0 && this.#now() - lastAt > quiet * 60_000;
  }

  #limitNow(): HelperState['limit'] {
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

  state(): HelperState {
    const { db } = this.#o;
    const s = this.#settings();
    const row = currentConversation(db);
    const conversation = row ? toConversation(db, row) : null;
    const running = this.#running;
    if (conversation && running?.conversationId === conversation.id) {
      conversation.messages = conversation.messages.map((m) =>
        m.id === running.message.id ? { ...running.message } : m,
      );
    }
    const spent = spentSince(db, startOfDay(this.#now()));
    return {
      enabled: this.enabled(),
      conversation,
      earlier: earlierConversations(db, row?.id ?? null),
      answering: running?.message.id ?? null,
      freshNext:
        !running &&
        conversation !== null &&
        this.#fresh(conversation.lastAt, conversation.messages.length, s.quiet),
      quietMinutes: s.quiet,
      afterQuiet: s.afterQuiet,
      model: s.model,
      today: { costUsd: spent.costUsd, capUsd: s.cap, messages: spent.messages },
      limit: this.#limitNow(),
      problem: this.#problem,
    };
  }

  #refuseIfOff(): void {
    if (!this.enabled()) {
      throw new HelperError('The helper is off; turn it on in Settings, under Helper.', 403);
    }
  }

  #refuseIfBusy(): void {
    if (this.#running) throw new HelperError('The helper is answering; wait, or stop it.', 409);
  }

  /** Takes an owner message and starts the answer; the state comes back at once. */
  /** `caller`: who sent the words, as the gate decided (the route passes it); its tools heed it. */
  async send(
    text: string,
    page: string | null = null,
    caller: Caller = { kind: 'local' },
  ): Promise<HelperState> {
    this.#refuseIfOff();
    const words = text.trim();
    if (!words) throw new HelperError('Write a message first.', 400);
    if (words.length > TEXT_MAX) {
      throw new HelperError(`A message holds at most ${TEXT_MAX} characters.`, 400);
    }
    this.#refuseIfBusy();
    const { db } = this.#o;
    const now = this.#now();
    const s = this.#settings();
    const spent = spentSince(db, startOfDay(now)).costUsd;
    if (spent >= s.cap) {
      this.#noteCap(now);
      throw new HelperError(
        `Today's limit of $${s.cap.toFixed(2)} is used up; the helper answers again tomorrow (Settings, Helper, Daily limit).`,
        429,
      );
    }
    const limit = this.#limitNow();
    if (limit?.status === 'reached') {
      throw new HelperError(
        limit.resetsAt
          ? `Your Claude usage limit is reached; it resets at ${clock(limit.resetsAt)}.`
          : 'Your Claude usage limit is reached; try again in a few minutes.',
        429,
      );
    }
    this.#checked = false;
    await this.check();
    if (this.#problem) throw new HelperError(this.#problem, 503);
    this.#refuseIfBusy();

    // The conversation: the current one, or a new one after the quiet time.
    let row = currentConversation(db);
    if (row) {
      const messages = messagesOf(db, row.id).length;
      const lastAt = Math.max(row.lastOwnerAt ?? 0, row.activeAt);
      if (this.#fresh(lastAt, messages, s.quiet)) {
        const summary = s.afterQuiet === 'summary';
        row = createConversation(db, {
          start: summary ? 'summary' : 'quiet',
          previousId: row.id,
          carried: summary ? summaryOf(messagesOf(db, row.id)) : null,
          now,
        });
      }
    } else {
      row = createConversation(db, { start: 'first', previousId: null, carried: null, now });
    }
    const conversationId = row.id;
    const first = messagesOf(db, conversationId).length === 0;
    addMessage(db, { conversationId, role: 'owner', text: words, state: 'done', page, now });
    updateConversation(db, conversationId, { lastOwnerAt: now, activeAt: now });
    const message = addMessage(db, {
      conversationId,
      role: 'helper',
      text: '',
      state: 'answering',
      model: s.model,
      now: now + 1,
    });
    this.#running = {
      message,
      conversationId,
      turn: null,
      why: null,
      savedAt: now,
      hardStop: null,
    };
    const carried = first ? (row.carried ?? null) : null;
    this.#done = this.#answer(words, page, carried, caller).catch((error: unknown) => {
      console.error('vitrine: helper answer failed:', error);
    });
    this.#emitState();
    return this.state();
  }

  /** Waits for the answer being written, if any (tests, shutdown). */
  settled(): Promise<void> {
    return this.#done;
  }

  #transcript(claudeSession: string): string[] {
    return this.transcriptFolders().map((dir) => join(dir, `${claudeSession}.jsonl`));
  }

  async #answer(
    text: string,
    page: string | null,
    carried: string | null,
    caller: Caller,
  ): Promise<void> {
    const running = this.#running;
    if (!running) return;
    const { db } = this.#o;
    const { message } = running;
    const started = this.#now();
    const s = this.#settings();
    const conversation = getConversation(db, running.conversationId);
    let resume = conversation?.claudeSessionId ?? null;
    // A transcript gone (swept, or another machine's): start afresh with what is stored.
    if (resume && !this.#transcript(resume).some((p) => existsSync(p))) {
      const before = messagesOf(db, running.conversationId).filter((m) => m.id !== message.id);
      carried = summaryOf(before.slice(0, -1));
      resume = null;
    }
    let costBefore = resume ? (conversation?.costUsd ?? 0) : 0;

    let calls = 0;
    const ctx: HelperContext = {
      db,
      now: () => this.#now(),
      hosted: this.#o.hosted,
      notify: this.#o.notify,
      message,
      earlier: () =>
        messagesOf(db, running.conversationId)
          .filter((m) => m.id !== message.id)
          .map((m) => m),
      save: (m) => saveMessage(db, m),
      changed: () => this.#changed(),
      caller,
    };
    const tools: HelperTool[] = helperTools(ctx).map((tool) => ({
      ...tool,
      run: async (args: unknown) => {
        calls++;
        if (calls > this.#limits.toolCalls) {
          running.why ??= 'tools';
          this.#halt(running);
          throw new ToolRefusal(
            `No more tool calls in this message (${this.#limits.toolCalls} at most); answer with what you have.`,
          );
        }
        try {
          return await tool.run(args as never);
        } finally {
          this.#changed();
        }
      },
    }));

    const deadline = setTimeout(() => {
      running.why ??= 'deadline';
      this.#halt(running);
    }, this.#limits.deadlineMs);
    let ended = false;
    // Text after a tool call starts a new paragraph: the blocks around it are written apart.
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
        prompt: ownerPrompt(text, page, carried),
        resume,
        systemPrompt: systemPrompt(tools, started),
        model: s.model,
        effort: 'low',
        server: 'vitrine',
        tools,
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
            this.#limitAt = this.#now();
            this.#limit =
              event.status === 'allowed'
                ? null
                : {
                    status: event.status === 'rejected' ? 'reached' : 'warning',
                    resetsAt: event.resetsAt,
                  };
            if (this.#limit) this.#warnedAt = this.#limitAt;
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
              } else this.#endEarly(message, running.why, event.subtype, said);
            }
            break;
          }
        }
      }
      if (!ended) this.#endEarly(message, running.why, 'no result', '');
    } catch (error) {
      // The SDK also throws after an error result: the result's words stand.
      if (!ended) {
        const said = error instanceof Error ? error.message : String(error);
        if (running.why) this.#endEarly(message, running.why, 'aborted', said);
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
      this.#emit({ t: 'message', message: { ...message } });
      this.#emitState();
      this.#noteCap(this.#now());
    }
  }

  /** Once a day, when the day's limit is used up: a notification in the Inbox. */
  #noteCap(now: number): void {
    const { db } = this.#o;
    const { cap } = this.#settings();
    if (spentSince(db, startOfDay(now)).costUsd < cap) return;
    raiseQuietly(
      db,
      {
        kind: 'helper-limit',
        title: `The helper used today’s limit of $${cap.toFixed(2)}`,
        body: 'It answers again tomorrow. The limit is in Settings, Helper, Daily limit.',
        about: { type: 'setting', id: 'helperDailyBudgetUsd' },
        key: `helper-limit:${dayKey(now)}`,
      },
      { now, once: true },
      () => this.#o.notify(),
    );
  }

  #endEarly(message: HelperMessage, why: Running['why'], subtype: string, said: string): void {
    if (why === 'stopped' || why === 'closed') {
      message.state = why === 'stopped' ? 'stopped' : 'cut';
      return;
    }
    message.state = 'failed';
    message.error =
      why === 'deadline'
        ? `It took longer than ${Math.round(this.#limits.deadlineMs / 1000)} s and was stopped.`
        : why === 'tools'
          ? `It needed more than ${this.#limits.toolCalls} lookups for one message and was stopped.`
          : (FAILED[subtype] ?? (said.trim().slice(0, 300) || `It ended early (${subtype}).`));
  }

  /**
   * Interrupts an answer; one that has not ended after stopGraceMs (its claude waiting on the API,
   * say) has its claude closed.
   */
  #halt(running: Running): void {
    void running.turn?.interrupt();
    running.hardStop ??= setTimeout(() => running.turn?.close(), this.#limits.stopGraceMs);
  }

  #navigated = new Set<string>();

  #changed(): void {
    const running = this.#running;
    if (!running) return;
    const { message } = running;
    this.#emit({ t: 'message', message: { ...message } });
    if (message.navigate && !this.#navigated.has(message.id)) {
      this.#navigated.add(message.id);
      this.#emit({ t: 'navigate', message: message.id, path: message.navigate });
    }
  }

  /** Stops the answer being written. */
  async stop(): Promise<HelperState> {
    this.#refuseIfOff();
    const running = this.#running;
    if (running) {
      running.why = 'stopped';
      this.#halt(running);
    }
    return this.state();
  }

  /** A new, empty conversation; the current one becomes an earlier one. */
  newConversation(): HelperState {
    this.#refuseIfOff();
    this.#refuseIfBusy();
    const { db } = this.#o;
    const row = currentConversation(db);
    if (row && messagesOf(db, row.id).length === 0) return this.state();
    createConversation(db, {
      start: 'new',
      previousId: row?.id ?? null,
      carried: null,
      now: this.#now(),
    });
    this.#emitState();
    return this.state();
  }

  /** Makes an earlier conversation current again: the next message resumes it. */
  continue(id: string): HelperState {
    this.#refuseIfOff();
    this.#refuseIfBusy();
    const { db } = this.#o;
    if (!getConversation(db, id)) throw new HelperError('No such conversation.', 404);
    activate(db, id, this.#now());
    this.#emitState();
    return this.state();
  }

  /** Puts back the settings a message changed, where nothing changed them since. */
  undo(messageId: string): HelperState {
    this.#refuseIfOff();
    const { db } = this.#o;
    // The answer being written holds its changes in memory until it ends: undo them there.
    const running = this.#running?.message.id === messageId ? this.#running.message : null;
    const message = running ?? getMessage(db, messageId);
    if (message?.role !== 'helper') throw new HelperError('No such answer.', 404);
    const { reverted, kept } = revertChanges(db, this.#o.notify, message);
    if (reverted.length === 0 && kept.length > 0) throw new HelperError(kept.join(' '), 409);
    saveMessage(db, message);
    this.#emitState();
    return this.state();
  }

  /** The Claude Code transcript folders of the helper's folder: the only ones the sweep touches. */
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

  /**
   * Conversations not used for helperKeepDays go, with their messages, and so do the helper's
   * transcripts that old: only files in the helper folder's own transcript folders.
   */
  sweep(): { conversations: number; transcripts: number } {
    const { db } = this.#o;
    const before = this.#now() - this.#settings().keepDays * DAY_MS;
    const forgotten = forgetConversations(db, before);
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

  /** The server is stopping: the answer being written stops; its message reads as cut off. */
  async close(): Promise<void> {
    const running = this.#running;
    if (running) {
      running.why = 'closed';
      running.message.state = 'cut';
      saveMessage(this.#o.db, running.message, this.#now());
      void running.turn?.interrupt();
      running.turn?.close();
    }
    this.#listeners.clear();
  }
}
