// The master acting on events (docs/master.md, "Acting on events"). With Master acts on "Also on
// events", each rule below reads what the server already knows of a session (its state, status and
// dialog, the requests the chat hooks hold, its heavy-use mark, its cache, the answers waiting for
// its next prompt) and, with no model, posts one entry into the master's chat: a line, and a card
// of an existing kind when one fits. Nothing happens to a session until the owner presses it.
//
// A repeat folds: one entry per session and kind until what it is about changes (its signature).
// The caps (masterEventsPerHour, masterEventsPerDay) count the entries; past one, nothing more is
// posted, and what still holds is posted once the cap allows. Never about a session a watch
// follows (its turn is the master's: the watch posts it), an archived one, or the master's own
// folder and Claude session.
import { and, desc, eq } from 'drizzle-orm';
import { waitingCounts } from '../../core/answers.ts';
import { type Db, newId } from '../../core/db.ts';
import * as t from '../../core/schema.ts';
import { getSettings } from '../../core/settings.ts';
import { coldSend } from '../../shared/cold-send.ts';
import { sessionTitle, titleGiven } from '../../shared/session-title.ts';
import type {
  AppSettings,
  ChatRequest,
  HostedSession,
  MasterAnswer,
  MasterCardKind,
  MasterTarget,
} from '../../shared/types.ts';
import { hostedState } from '../helper/tools.ts';
import { CACHE_SOON_MS } from '../inbox-events.ts';
import { factsOf } from './cards.ts';
import { coldRuleOf } from './rules.ts';
import type { CardPayload } from './store.ts';
import { actsOf, EVENTS_PER_DAY, EVENTS_PER_HOUR, eventsSince } from './switch.ts';

export type EventKind = 'waiting' | 'failed' | 'heavy' | 'cache';

/** How often the server reads the sessions for events. */
export const EVENTS_EVERY_MS = 10_000;
/** A status this fresh may still be followed by the hook's request: the next read posts it. */
export const SETTLE_MS = 3000;
const HOUR_MS = 3_600_000;
const TEXT_CHARS = 600;

/** Why an event's card waits for a press. */
export const EVENT_WHY = 'posted on an event: nothing happens until you press it';

/** What the rules read besides the session itself. */
export interface EventFacts {
  now: number;
  /** The requests the chat hooks hold for the owner (permissions, plans, question dialogs). */
  requests: readonly ChatRequest[];
  /** Answers waiting for each Claude session's next prompt. */
  waiting: ReadonlyMap<string, number>;
  settings: AppSettings;
}

/** A proposal: a card of an existing kind, open until the owner presses it. */
export interface EventCard {
  kind: MasterCardKind;
  payload: CardPayload;
}

/** What a rule found: one entry for the chat. */
export interface EventEntry {
  kind: EventKind;
  /** What it is about: the same signature again folds into the last entry of its kind. */
  signature: string;
  text: string;
  card: EventCard | null;
}

export type Rule = (h: HostedSession, facts: EventFacts) => EventEntry | null;

const clip = (text: string, max = TEXT_CHARS) => {
  const one = text.trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
};

/** A session as a card or a note names it: the Sessions list's title, its project. */
export function targetOfHosted(h: HostedSession): MasterTarget {
  const title = sessionTitle({
    id: h.id,
    givenTitle: titleGiven(h, h.boardTitle ?? null, h.claudeTitle ?? null),
    name: h.claudeTitle ?? null,
    cwd: h.cwd,
  });
  return { hosted: h.id, title, project: h.project?.name ?? null };
}

/** An answer card for a held request, with no suggestion: the owner chooses on To do's card in it. */
export function answerCardOf(h: HostedSession, r: ChatRequest): EventCard | null {
  const target = targetOfHosted(h);
  const base: Omit<MasterAnswer, 'asks'> = {
    sessionId: r.sessionId,
    question: null,
    request: r.id,
    answer: null,
    text: null,
    reason: null,
  };
  const seen = factsOf(h);
  if (r.kind === 'permission') {
    const asks = `${r.tool}${r.target ? `: ${clip(r.target, 2000)}` : ''}`;
    return { kind: 'answer_permission', payload: { target, seen, answer: { ...base, asks } } };
  }
  if (r.kind === 'plan') {
    const asks = `A plan: ${clip((r.plan ?? '').replace(/\s+/g, ' '), 120)}`;
    return { kind: 'answer_plan', payload: { target, seen, answer: { ...base, asks } } };
  }
  // A dialog with more than one question is left to To do, as the master's own cards leave it.
  const questions = r.questions ?? [];
  const only = questions.length === 1 ? questions[0] : undefined;
  if (!only) return null;
  return {
    kind: 'answer_question',
    payload: { target, seen, answer: { ...base, asks: only.question } },
  };
}

/** A wake card (Continue), with what waking reads again when the cache is gone. */
export function wakeCardOf(h: HostedSession, facts: EventFacts): EventCard {
  const cold = coldSend(h, facts.now, coldRuleOf(facts.settings));
  return {
    kind: 'wake',
    payload: {
      target: targetOfHosted(h),
      seen: factsOf(h),
      ...(cold.cache === 'gone' ? { cold: { tokens: cold.tokens } } : {}),
    },
  };
}

/** A session waits on the owner (a question, a permission, a plan, its folder trust dialog). */
export const waitingRule: Rule = (h, facts) => {
  if (h.state !== 'running' || hostedState(h) !== 'needs-you') return null;
  const since = h.statusAt ?? 0;
  if (since > 0 && facts.now - since < SETTLE_MS) return null;
  const held = h.claudeSessionId
    ? facts.requests.find((r) => r.sessionId === h.claudeSessionId)
    : undefined;
  const text = clip(
    h.waitingFor ??
      h.dialogText ??
      (h.dialog === 'trust' ? 'It asks whether to trust its folder.' : 'It waits on you.'),
  );
  return {
    kind: 'waiting',
    signature: String(since),
    text,
    card: held ? answerCardOf(h, held) : null,
  };
};

/** A session ended on its own with an error, or a restart cut it off in the middle of a turn. */
export const failedRule: Rule = (h, facts) => {
  const crashed = h.state === 'exited' && h.exitReason === 'crashed';
  const cut = !crashed && h.cutBusy === true;
  if (!crashed && !cut) return null;
  const text = crashed
    ? `It ended unexpectedly${h.exitCode != null ? ` (exit code ${h.exitCode})` : ''}.`
    : 'A restart cut it off in the middle of a turn.';
  const signature = crashed
    ? `crashed:${h.exitedAt ?? 0}`
    : `cut:${h.restartResumedAt ?? h.sleptAt ?? h.exitedAt ?? 0}`;
  // Continue: wake it. One that runs again (the restart's rule resumed it) gets the line only.
  return {
    kind: 'failed',
    signature,
    text,
    card: h.state === 'running' ? null : wakeCardOf(h, facts),
  };
};

/** A running session costs far more than usual (the usage history's heavy-use mark). */
export const heavyRule: Rule = (h) => {
  const mark = h.heavy;
  if (!mark || h.state !== 'running') return null;
  const factor = Math.max(1, Math.round(mark.factor));
  const who = mark.agentId ? 'A subagent of it costs' : 'It costs';
  return {
    kind: 'heavy',
    signature: `${mark.step}:${mark.agentId ?? ''}`,
    text: `${who} ${factor}x the usual so far. Putting it to sleep stops the spending; waking it later picks up where it was.`,
    card: { kind: 'sleep', payload: { target: targetOfHosted(h), seen: factsOf(h) } },
  };
};

/** Answers wait for a session's next prompt and its cache is about to go. */
export const cacheRule: Rule = (h, facts) => {
  const sid = h.claudeSessionId;
  const count = sid ? (facts.waiting.get(sid) ?? 0) : 0;
  const cache = h.cache;
  if (count === 0 || !cache || cache.lifetimeMs <= 0) return null;
  const left = cache.expiresAt - facts.now;
  if (left <= 0 || left > CACHE_SOON_MS) return null;
  const minutes = Math.max(1, Math.round(left / 60_000));
  const answers = count === 1 ? 'An answer waits' : `${count} answers wait`;
  const tokens = Math.round(cache.tokens / 1000);
  return {
    kind: 'cache',
    signature: String(cache.expiresAt),
    text: `${answers} for its next prompt and its cache runs out in ${minutes} min; after that the next prompt reads ${tokens}k tokens again. Send ${count === 1 ? 'it' : 'them'} now from To do.`,
    card: null,
  };
};

/** The rules, in the order one session's entries are posted. */
export const RULES: readonly Rule[] = [waitingRule, failedRule, heavyRule, cacheRule];

/** The master itself, never the subject of an event. */
export interface Own {
  folder: string;
  claudeSession: string | null;
}

/** Whether the rules look at a session: not one a watch follows, archived, or the master's own. */
export function considered(h: HostedSession, watched: ReadonlySet<string>, own: Own): boolean {
  if (watched.has(h.id) || h.archivedAt != null || h.cwd === own.folder) return false;
  return !own.claudeSession || h.claudeSessionId !== own.claudeSession;
}

/** The signature of the last entry of a session and kind, or null. */
export function lastSignature(db: Db, hostedId: string, kind: EventKind): string | null {
  const row = db
    .select({ signature: t.masterEvents.signature })
    .from(t.masterEvents)
    .where(and(eq(t.masterEvents.hostedId, hostedId), eq(t.masterEvents.kind, kind)))
    .orderBy(desc(t.masterEvents.at))
    .limit(1)
    .get();
  return row?.signature ?? null;
}

export function recordEvent(
  db: Db,
  input: { hostedId: string; kind: EventKind; signature: string; messageId: string; at: number },
): void {
  db.insert(t.masterEvents)
    .values({ id: newId(), ...input })
    .run();
}

export interface EventsOptions {
  db: Db;
  now: () => number;
  hosted: () => Promise<HostedSession[]>;
  /** The requests the chat hooks hold now. */
  requests: () => readonly ChatRequest[];
  /** Hosted ids a watch follows. */
  watched: () => ReadonlySet<string>;
  own: () => Own;
  /** Posts an entry, with its card, into the current conversation; returns the message's id. */
  post: (target: MasterTarget, entry: EventEntry) => string;
}

const startOfDay = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);

export class MasterEvents {
  readonly #o: EventsOptions;
  #ticking = false;

  constructor(options: EventsOptions) {
    this.#o = options;
  }

  /** Whether events run now: the master on and Master acts on "Also on events". */
  on(): boolean {
    return getSettings(this.#o.db).master !== false && actsOf(this.#o.db) === 'events';
  }

  /** Reads the sessions once and posts what the rules find, folded and within the caps. */
  async tick(): Promise<number> {
    if (this.#ticking || !this.on()) return 0;
    this.#ticking = true;
    try {
      let sessions: HostedSession[];
      try {
        sessions = await this.#o.hosted();
      } catch {
        return 0;
      }
      // The switch may have gone off while the sessions were read.
      if (!this.on()) return 0;
      const { db } = this.#o;
      const settings = getSettings(db);
      const now = this.#o.now();
      const own = this.#o.own();
      const watched = this.#o.watched();
      const ids = sessions.flatMap((h) => (h.claudeSessionId ? [h.claudeSessionId] : []));
      const facts: EventFacts = {
        now,
        requests: this.#o.requests().filter((r) => r.sessionId !== own.claudeSession),
        waiting: waitingCounts(db, ids),
        settings,
      };
      const perHour = settings.masterEventsPerHour ?? EVENTS_PER_HOUR;
      const perDay = settings.masterEventsPerDay ?? EVENTS_PER_DAY;
      let hour = eventsSince(db, now - HOUR_MS);
      let day = eventsSince(db, startOfDay(now));
      let posted = 0;
      for (const h of sessions) {
        if (!considered(h, watched, own)) continue;
        for (const rule of RULES) {
          const entry = rule(h, facts);
          if (!entry || lastSignature(db, h.id, entry.kind) === entry.signature) continue;
          if (hour >= perHour || day >= perDay) return posted;
          const messageId = this.#o.post(targetOfHosted(h), entry);
          recordEvent(db, {
            hostedId: h.id,
            kind: entry.kind,
            signature: entry.signature,
            messageId,
            at: now,
          });
          hour++;
          day++;
          posted++;
        }
      }
      return posted;
    } finally {
      this.#ticking = false;
    }
  }
}
