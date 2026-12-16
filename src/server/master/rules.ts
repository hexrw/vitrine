// The master's rules, decided by the server and never by the model:
//
//   "Asked now": an act on a session happens at once, with no card, only when every one holds:
//     1. the turn was started by an owner message (never an event or a schedule);
//     2. that message picked the session with @ (its picks travel as data beside the text, so
//        nothing the master read can pick a target);
//     3. the owner's words hold a verb of that act ("stop", "wake", "sleep", "archive", "keep
//        awake", "rename");
//     4. the act's cheap rule holds: a wake reads nothing large again (the cold-send rule asks
//        nothing), a sleep finds the session idle, a stop finds it working;
//     5. the turn's caps hold: each act on each session once, ACTS_PER_TURN in all.
//   Anything else is a card the owner presses. Starting a session, compacting and answering for
//   the owner (a question, a permission, a plan) are always cards. A send is at once only to one
//   session, idle and warm (the cold-send rule asks nothing), asked with "tell", "ask", "send" or
//   "reply"; one to several sessions, or a forward of a session's words, is a card.
//
//   The send caps: SENDS_PER_DAY in all, and masterSendsPerSessionHour to one session, whether
//   at once or pressed; the owner's own Send as mine is not counted.
//
//   The never list: what no tool of the master's may do or type, refused in the tool itself.
import type { Db } from '../../core/db.ts';
import { sendsSince } from '../../core/master-sends.ts';
import { type ColdRule, coldSend, DEFAULT_COLD_RULE } from '../../shared/cold-send.ts';
import type { AppSettings, HostedSession, MasterCardKind } from '../../shared/types.ts';

/** Who started the turn. */
export type StartedBy = 'owner' | 'event' | 'schedule';

/** What the server knows of the turn being answered. */
export interface TurnFacts {
  startedBy: StartedBy;
  /** The owner's words of the message that started it ('' for an event). */
  text: string;
  /** Hosted ids the owner picked with @ in that message. */
  picks: readonly string[];
  /** Acts done at once in this turn so far, as `${kind}:${hosted}`. */
  done: Set<string>;
}

/** The most acts done at once in one turn. */
export const ACTS_PER_TURN = 10;

/** The words that ask for each act. Matched as whole words, any case. */
const VERBS: Record<MasterCardKind, RegExp | null> = {
  stop: /\b(stop|interrupt|halt|cancel|esc(ape)?)\b/i,
  wake: /\b(wake|waken|resume)\b/i,
  sleep: /\b(sleep|asleep)\b/i,
  archive: /\b(archive|unarchive|bring (it |them )?back|restore)\b/i,
  keep_awake: /\b(awake|keep[- ]awake)\b/i,
  rename: /\b(rename|retitle|name|call|title)\b/i,
  send: /\b(tell|ask|send|reply)\b/i,
  compact: null,
  start: null,
  resume: null,
  answer_question: null,
  answer_permission: null,
  answer_plan: null,
  // Not an act on a session: a rule is kept only by its card's Keep.
  remember: null,
};

export interface Verdict {
  /** True: act now. False: a card, with why in words. */
  now: boolean;
  why: string | null;
}

const card = (why: string): Verdict => ({ now: false, why });

/** The owner's rule for a costly send, from the settings. */
export function coldRuleOf(settings: AppSettings): ColdRule {
  return {
    on: settings.coldSendWarn ?? DEFAULT_COLD_RULE.on,
    overTokens: settings.coldSendAt ?? DEFAULT_COLD_RULE.overTokens,
  };
}

/**
 * Whether an act on `target` may happen at once in this turn. The facts of the target are the
 * daemon's now; `rule` is the owner's cold-send rule.
 */
export function askedNow(
  turn: TurnFacts,
  kind: MasterCardKind,
  target: HostedSession,
  now: number,
  rule: ColdRule = DEFAULT_COLD_RULE,
): Verdict {
  if (kind === 'start' || kind === 'resume')
    return card('a new session always waits for your press');
  if (kind === 'compact') return card('compacting always waits for your press');
  if (kind === 'answer_question' || kind === 'answer_permission' || kind === 'answer_plan') {
    return card('an answer for you always waits for your press');
  }
  if (turn.startedBy !== 'owner') return card('this turn was not started by your message');
  if (!turn.picks.includes(target.id)) {
    return card('the session was named in words, not picked with @');
  }
  const verb = VERBS[kind];
  if (!verb?.test(turn.text)) return card('your message did not ask for this');
  switch (kind) {
    case 'wake': {
      if (target.state === 'running') break;
      const cold = coldSend(target, now, rule);
      if (cold.confirm) {
        return card(
          `waking it reads ${cold.tokens ? `${Math.round(cold.tokens / 1000)}k tokens` : 'its whole conversation'} again: its cache is gone`,
        );
      }
      break;
    }
    case 'send': {
      if (target.state !== 'running') return card('it is asleep: the message would wake it');
      if (target.status !== 'idle') {
        return card(
          target.status === 'busy' ? 'it is working' : 'it is not idle (it waits on you)',
        );
      }
      const cold = coldSend(target, now, rule);
      if (cold.confirm) {
        return card(
          `it reads ${cold.tokens ? `${Math.round(cold.tokens / 1000)}k tokens` : 'its whole conversation'} again: its cache is gone`,
        );
      }
      break;
    }
    case 'sleep':
      if (target.state === 'running' && target.status !== 'idle') {
        return card(
          target.status === 'busy' ? 'it is working' : 'it is not idle (it waits on you)',
        );
      }
      break;
    default:
      // stop, archive, keep awake, rename: asked for and named is enough (the last three have Undo).
      break;
  }
  const key = `${kind}:${target.id}`;
  if (turn.done.has(key)) return card('done once in this answer already');
  if (turn.done.size >= ACTS_PER_TURN) {
    return card(`${ACTS_PER_TURN} acts at once in one answer is the most`);
  }
  return { now: true, why: null };
}

// ------------------------------------------------------------------ send caps

/** The most messages the master types into sessions in a day, in all (fixed). */
export const SENDS_PER_DAY = 20;
const HOUR_MS = 3_600_000;

/**
 * Why a send to `hosted` would pass a cap now, in words that name the cap and where it is
 * changed, or null. `perHour` is masterSendsPerSessionHour; `dayStart` the start of today.
 */
export function sendCap(
  db: Db,
  hosted: { id: string; title: string },
  now: number,
  perHour: number,
  dayStart: number,
): string | null {
  const today = sendsSince(db, dayStart);
  if (today >= SENDS_PER_DAY) {
    return `The master may send ${SENDS_PER_DAY} messages a day to sessions (fixed) and sent ${today} today; it sends again tomorrow. Send as mine is not capped.`;
  }
  const hour = sendsSince(db, now - HOUR_MS, hosted.id);
  if (hour >= perHour) {
    return `The master may send ${perHour} messages an hour to one session (Master sends per session an hour, in Settings, under Master) and sent ${hour} to "${hosted.title}" in the last hour. Send as mine is not capped.`;
  }
  return null;
}

// ------------------------------------------------------------------- forwards

const REPEAT_WINDOW = 48;
const REPEAT_STRIDE = 8;
const plain = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Whether `text` repeats what the read tools returned in this turn (any run of about 55
 * characters or more): then it carries a session's words, which go to another session only as a
 * forward, quoted with their source and pressed by the owner.
 */
export function repeatsRead(text: string, read: readonly string[]): boolean {
  const words = plain(text);
  if (words.length < REPEAT_WINDOW || read.length === 0) return false;
  const seen = read.map(plain);
  for (let i = 0; i + REPEAT_WINDOW <= words.length; i += REPEAT_STRIDE) {
    const piece = words.slice(i, i + REPEAT_WINDOW);
    if (seen.some((s) => s.includes(piece))) return true;
  }
  return false;
}

// ------------------------------------------------------------------ never list

/** One entry of the never list: what it is, in the owner's words, and where they do it. */
export interface Never {
  what: string;
  where: string;
}

export const NEVER: Record<string, Never> = {
  permissions: {
    what: 'changing which permission prompts are accepted (settings, a session’s own switch, /permissions)',
    where: 'Settings, Permission prompts, or the session’s menu',
  },
  hooks: { what: 'Claude Code’s hooks', where: 'Claude Code itself, or Settings' },
  remote: { what: 'remote access and paired devices', where: 'Settings' },
  slot: { what: 'the heavy slot’s configuration', where: 'the Sessions page’s slot panel' },
  skills: { what: 'skills, plugins, MCP servers and agents', where: 'the Skills page' },
  settings: {
    what: 'settings marked as the owner’s alone, and Claude Code’s own config',
    where: 'the Settings page',
  },
  login: {
    what: 'signing in or out, and changing a session’s model by typing it',
    where: 'the session’s own terminal',
  },
  vault: { what: 'any stored password or secret', where: 'nowhere through the master' },
  delete: { what: 'deleting sessions, files or worktrees', where: 'the Sessions page' },
  keys: { what: 'raw keys into a terminal', where: 'the session’s own terminal' },
};

/** Slash commands of Claude Code that reach the never list, by the entry they reach. */
const NEVER_COMMANDS: [RegExp, keyof typeof NEVER][] = [
  [/^\/(permissions|allowed-tools)\b/i, 'permissions'],
  [/^\/hooks\b/i, 'hooks'],
  [/^\/(plugins?|mcp|agents|skills)\b/i, 'skills'],
  [/^\/(config|settings|terminal-setup|privacy-settings)\b/i, 'settings'],
  [/^\/(login|logout|model)\b/i, 'login'],
];

/** The words of a refusal: what it is, that it is on the never list, and where the owner does it. */
export const neverWords = (key: keyof typeof NEVER): string => {
  const entry = NEVER[key] ?? NEVER.settings;
  return `Not through the master: ${entry?.what} is on its never list. The owner does it in ${entry?.where}.`;
};

/**
 * Why text the master would type or set reaches the never list, or null: a slash command of the
 * list at the start of any line, or keys that are not text (control characters, escape sequences).
 */
export function neverInText(text: string): string | null {
  // Control characters other than a new line or a tab are keys, not words.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it looks for
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(text)) return neverWords('keys');
  for (const line of text.split('\n')) {
    const start = line.trimStart();
    for (const [pattern, key] of NEVER_COMMANDS) {
      if (pattern.test(start)) return neverWords(key);
    }
  }
  return null;
}
