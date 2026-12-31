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
//
//   "Act right away" (masterConfirm auto): cardOrNow below is the one function every act asks.
import type { Db } from '../../core/db.ts';
import { sendsSince } from '../../core/master-sends.ts';
import { type ColdRule, coldSend, DEFAULT_COLD_RULE } from '../../shared/cold-send.ts';
import { neverEntryOf } from '../../shared/rule-words.ts';
import type {
  AppSettings,
  HostedSession,
  MasterCardKind,
  SettingDefinition,
} from '../../shared/types.ts';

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
  /** What sessions wrote to the master stands in front of this turn (talk.ts). */
  told?: boolean;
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
  // Nor is a team: always a card.
  team: null,
  team_act: null,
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
  const cheap = cheapWhy(kind, target, now, rule);
  if (cheap) return card(cheap);
  return capped(turn, `${kind}:${target.id}`) ?? { now: true, why: null };
}

/** The tokens a read of the context again costs, in words. */
const tokensWords = (tokens: number | null) =>
  tokens ? `${Math.round(tokens / 1000)}k tokens` : 'its whole conversation';

/**
 * The act's cheap rule, in words, or null: a wake or a send that reads a large context again (the
 * cold-send rule asks), a send to a session asleep or not idle, a sleep of a session not idle.
 * Stop, archive, keep awake and rename have none here (the last three have Undo).
 */
export function cheapWhy(
  kind: MasterCardKind,
  target: HostedSession,
  now: number,
  rule: ColdRule,
): string | null {
  switch (kind) {
    case 'wake': {
      if (target.state === 'running') return null;
      const cold = coldSend(target, now, rule);
      return cold.confirm
        ? `waking it reads ${tokensWords(cold.tokens)} again: its cache is gone`
        : null;
    }
    case 'send': {
      if (target.state !== 'running') return 'it is asleep: the message would wake it';
      if (target.status !== 'idle') {
        return target.status === 'busy' ? 'it is working' : 'it is not idle (it waits on you)';
      }
      const cold = coldSend(target, now, rule);
      return cold.confirm ? `it reads ${tokensWords(cold.tokens)} again: its cache is gone` : null;
    }
    case 'sleep':
      if (target.state === 'running' && target.status !== 'idle') {
        return target.status === 'busy' ? 'it is working' : 'it is not idle (it waits on you)';
      }
      return null;
    default:
      return null;
  }
}

/** The turn's caps: each act on each session once, ACTS_PER_TURN in all; null while they hold. */
function capped(turn: TurnFacts, key: string): Verdict | null {
  if (turn.done.has(key)) return card('done once in this answer already');
  if (turn.done.size >= ACTS_PER_TURN) {
    return card(`${ACTS_PER_TURN} acts at once in one answer is the most`);
  }
  return null;
}

// ------------------------------------------------------------ acting right away

/** masterConfirm: ask with a card (the "asked now" rule above), or act right away. */
export type Confirm = 'cards' | 'auto';

export const confirmOf = (settings: AppSettings): Confirm =>
  settings.masterConfirm === 'auto' ? 'auto' : 'cards';

/** Who decided an act done at once: the "asked now" rule, or "Act right away". */
export type NowBy = 'asked-now' | 'right-away';

/**
 * The acts "Act right away" runs at once in a turn the owner started. Never the answers for the
 * owner (a question, a permission, a plan) and never a memory: those stay cards.
 */
export const RIGHT_AWAY: ReadonlySet<MasterCardKind> = new Set<MasterCardKind>([
  'start',
  'resume',
  'wake',
  'sleep',
  'stop',
  'compact',
  'archive',
  'keep_awake',
  'rename',
  'send',
]);

/** Why an act waits for a press under "Act right away" while a session's message is in the turn. */
export const TOLD_WHY =
  'a session wrote to the master since its last turn, so this turn’s acts wait for your press';

/** The most sessions started or resumed right away in one answer; the rest are cards. */
export const STARTS_PER_TURN = 3;

export interface Decision extends Verdict {
  /** Who let it run at once; null for a card. */
  by: NowBy | null;
}

/**
 * The one answer to "does this act need a card now", decided by the server from the setting
 * (`confirm`), who started the turn and the act; never by the model or anything in a prompt.
 *
 *   cards (the default): the "asked now" rule, as it always was; a new session is always a card.
 *   auto: in a turn the owner started, the acts of RIGHT_AWAY run at once with no @ pick and no
 *   verb, while every check that is not about being asked stays: the act's cheap rule (the
 *   cold-send rule names the cost on a card; a send, a sleep, a compact or an archive of a session
 *   that is working or waits on the owner is a card), each act on each session once,
 *   ACTS_PER_TURN in all, STARTS_PER_TURN new sessions. Answers for the owner stay cards.
 *   A turn with a session's own message in front of it (`told`) is decided as `cards`.
 *
 * `target`: the hosted session as the daemon sees it now; null for a new session or one resumed
 * from the board. `key`: what the turn's caps count it under when there is no target.
 */
export function cardOrNow(
  turn: TurnFacts,
  kind: MasterCardKind,
  target: HostedSession | null,
  now: number,
  rule: ColdRule,
  confirm: Confirm,
  key?: string,
): Decision {
  if (confirm === 'auto' && RIGHT_AWAY.has(kind)) {
    // A session's own message to the master is no word of the owner's, and nothing in this turn
    // tells which of the two an act follows: it is decided as under "Ask with a card".
    if (turn.told) {
      const asked = cardOrNow(turn, kind, target, now, rule, 'cards', key);
      return asked.now ? asked : { ...asked, why: TOLD_WHY };
    }
    const verdict = rightAway(turn, kind, target, now, rule, key);
    return { ...verdict, by: verdict.now ? 'right-away' : null };
  }
  if (kind === 'start' || kind === 'resume') {
    return { now: false, why: 'a session always starts on your press', by: null };
  }
  if (!target) return { now: false, why: 'the session is gone', by: null };
  const verdict = askedNow(turn, kind, target, now, rule);
  return { ...verdict, by: verdict.now ? 'asked-now' : null };
}

function rightAway(
  turn: TurnFacts,
  kind: MasterCardKind,
  target: HostedSession | null,
  now: number,
  rule: ColdRule,
  key: string | undefined,
): Verdict {
  if (turn.startedBy !== 'owner') return card('this turn was not started by your message');
  if (target) {
    const cheap = cheapWhy(kind, target, now, rule) ?? rightAwayWhy(kind, target, now, rule);
    if (cheap) return card(cheap);
  }
  if (kind === 'start' || kind === 'resume') {
    const starts = [...turn.done].filter((k) => /^(start|resume):/.test(k)).length;
    if (starts >= STARTS_PER_TURN) {
      return card(`${STARTS_PER_TURN} new sessions at once in one answer is the most`);
    }
  }
  return capped(turn, `${kind}:${target?.id ?? key ?? turn.done.size}`) ?? { now: true, why: null };
}

/**
 * What "asked now" never had to check because it never ran these at once unasked: compacting a
 * session that works or would read a large context again, archiving one that works (archiving
 * puts it to sleep, ending its turn).
 */
function rightAwayWhy(
  kind: MasterCardKind,
  target: HostedSession,
  now: number,
  rule: ColdRule,
): string | null {
  const notIdle = target.state === 'running' && target.status !== 'idle' && target.status !== null;
  switch (kind) {
    case 'compact': {
      if (notIdle) {
        return target.status === 'busy' ? 'it is working' : 'it is not idle (it waits on you)';
      }
      const cold = coldSend(target, now, rule);
      return cold.confirm
        ? `compacting reads ${tokensWords(cold.tokens)} again: its cache is gone`
        : null;
    }
    case 'archive':
      return target.state === 'running' && target.status === 'busy' ? 'it is working' : null;
    default:
      return null;
  }
}

// ------------------------------------------------------------------ send caps

/** The most messages the master types into sessions in a day, in all (fixed). */
export const SENDS_PER_DAY = 20;
const HOUR_MS = 3_600_000;

/**
 * Why a send to `hosted` would pass a cap now, in words that name the cap and where it is
 * changed, or null. `perHour` is masterSendsPerSessionHour; `dayStart` the start of today;
 * `waiting`: messages waiting for a turn to end (send_when_idle), in all and to this session,
 * counted as sent from when they were asked.
 */
export function sendCap(
  db: Db,
  hosted: { id: string; title: string },
  now: number,
  perHour: number,
  dayStart: number,
  waiting: { all: number; session: number } = { all: 0, session: 0 },
): string | null {
  const today = sendsSince(db, dayStart) + waiting.all;
  if (today >= SENDS_PER_DAY) {
    return `The master may send ${SENDS_PER_DAY} messages a day to sessions (fixed) and sent ${today} today${waiting.all ? ` (${waiting.all} waiting for a turn to end)` : ''}; it sends again tomorrow. Send as mine is not capped.`;
  }
  const hour = sendsSince(db, now - HOUR_MS, hosted.id) + waiting.session;
  if (hour >= perHour) {
    return `The master may send ${perHour} messages an hour to one session (Master sends per session an hour, in Settings, under Master) and sent ${hour} to "${hosted.title}" in the last hour${waiting.session ? ` (${waiting.session} waiting for its turn to end)` : ''}. Send as mine is not capped.`;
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
  const key = neverKeyOf(text);
  return key ? neverWords(key) : null;
}

/** The never list's entry that text reaches, by neverInText's rule (src/shared/rule-words.ts), or null. */
export const neverKeyOf = (text: string): keyof typeof NEVER | null => neverEntryOf(text);

// ------------------------------------------------------------------ settings

/** The refusal of a setting of the group Master: the master's own powers stay the owner's. */
export const MASTER_OWN_SETTINGS = 'The master cannot change its own settings: Settings, Master.';

/** Settings groups the never list names, by its entry (remote access has no group yet). */
const NEVER_GROUPS: Record<string, keyof typeof NEVER> = {
  permissions: 'permissions',
  vault: 'vault',
  remote: 'remote',
};

/** Settings outside those groups that the never list names. */
const NEVER_SETTINGS: Record<string, keyof typeof NEVER> = {
  // Which permission prompts a new session accepts: the permissions entry.
  startPermissionMode: 'permissions',
};

/**
 * The one decision on which settings the master may NOT change beyond the helper's own rule
 * (`helper: 'never'`, refused in the helper's words by its tools): any setting of the group
 * Master (its switch, acts, confirm, own rules, budgets, caps, memory switches, check-ins) and any
 * the never list names. The refusal's words, or null when only the helper's rule applies.
 */
export function masterSettingRefusal(def: Pick<SettingDefinition, 'key' | 'group'>): string | null {
  if (def.group === 'master') return MASTER_OWN_SETTINGS;
  const never = NEVER_SETTINGS[def.key] ?? NEVER_GROUPS[def.group];
  return never ? neverWords(never) : null;
}
