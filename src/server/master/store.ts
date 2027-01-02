// The master's chat in the store (migration "master_conversations"): conversations, messages,
// cards, the record of its acts and the watches. The model's side of a conversation is its Claude
// transcript, which only resume reads; a card's press reads only these rows and the session.
import { and, asc, desc, eq, gt, gte, inArray, lt, ne, or, sql } from 'drizzle-orm';
import { atomic, type Db, newId } from '../../core/db.ts';
import * as t from '../../core/schema.ts';
import type {
  HelperCard,
  HelperChange,
  HelperMessageState,
  HelperRow,
  HelperStep,
  MasterActionRecord,
  MasterCard,
  MasterCardKind,
  MasterCardState,
  MasterConversation,
  MasterEarlier,
  MasterMessage,
  MasterNote,
  MasterTarget,
} from '../../shared/types.ts';
import type { CardMemory } from './memory.ts';

type ConversationRow = typeof t.masterConversations.$inferSelect;
type MessageRow = typeof t.masterMessages.$inferSelect;
type CardRow = typeof t.masterCards.$inferSelect;
type ActionRow = typeof t.masterActions.$inferSelect;
export type WatchRow = typeof t.masterWatches.$inferSelect;

const clip = (text: string, max: number) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

function json<T>(text: string | null, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

// ------------------------------------------------------------- conversations

export function currentConversation(db: Db): ConversationRow | null {
  return (
    db
      .select()
      .from(t.masterConversations)
      .orderBy(desc(t.masterConversations.activeAt), desc(t.masterConversations.id))
      .limit(1)
      .get() ?? null
  );
}

export function getConversation(db: Db, id: string): ConversationRow | null {
  return (
    db.select().from(t.masterConversations).where(eq(t.masterConversations.id, id)).get() ?? null
  );
}

/**
 * The current conversation becomes an earlier one: its days without use count from now, however long
 * ago its last message is. Closed, the closing pass reads it; one it has read, continued and left
 * again with nothing new said, stays read (state noted).
 */
function setAside(db: Db, row: ConversationRow, now: number): number {
  const activeAt = Math.max(row.activeAt, now);
  updateConversation(db, row.id, { state: row.state === 'noted' ? 'noted' : 'closed', activeAt });
  return activeAt;
}

export function createConversation(db: Db, now: number, model: string | null): ConversationRow {
  const top = currentConversation(db);
  const row: ConversationRow = {
    id: newId(),
    claudeSessionId: null,
    startedAt: now,
    lastOwnerAt: null,
    activeAt: top ? Math.max(now, top.activeAt) + 1 : now,
    model,
    costUsd: 0,
    state: 'open',
    seenAt: null,
  };
  atomic(db, () => {
    if (top) setAside(db, top, now);
    db.insert(t.masterConversations).values(row).run();
  });
  return row;
}

/** An earlier conversation becomes the current one, and the current one an earlier one. */
export function continueConversation(db: Db, id: string, now: number): void {
  atomic(db, () => {
    const top = currentConversation(db);
    const row = getConversation(db, id);
    if (!top || !row || top.id === id) return;
    const left = setAside(db, top, now);
    // Open again, so no closing pass reads it; one already read opens with the owner's next words.
    updateConversation(db, id, {
      activeAt: left + 1,
      state: row.state === 'noted' ? 'noted' : 'open',
    });
  });
}

/**
 * A conversation is used now; never earlier than it was made current, so it stays the current one.
 * `said`: the owner's words to the master, which the closing pass has yet to read.
 */
export function touchConversation(
  db: Db,
  id: string,
  now: number,
  by: { owner: boolean; said: boolean },
): void {
  updateConversation(db, id, {
    activeAt: Math.max(getConversation(db, id)?.activeAt ?? 0, now),
    ...(by.owner ? { lastOwnerAt: now } : {}),
    ...(by.said ? { state: 'open' } : {}),
  });
}

export function updateConversation(
  db: Db,
  id: string,
  patch: Partial<Omit<ConversationRow, 'id'>>,
): void {
  db.update(t.masterConversations).set(patch).where(eq(t.masterConversations.id, id)).run();
}

// ------------------------------------------------------------------ messages

/** What a message holds besides its text, kept as JSON in `parts`. */
interface Parts {
  steps: HelperStep[];
  rows: HelperRow[];
  links: HelperRow[];
  picks: MasterTarget[];
  direct: MasterMessage['direct'];
  note: MasterNote | null;
  checkIn?: MasterMessage['checkIn'];
  navigate: string | null;
  /** The helper's change lines (settings, Inbox marks, a reminder) and proposal cards. */
  changes?: HelperChange[];
  proposals?: HelperCard[];
}

function partsOf(text: string | null): Parts {
  const v = json<Partial<Parts>>(text, {});
  return {
    steps: Array.isArray(v.steps) ? v.steps : [],
    rows: Array.isArray(v.rows) ? v.rows : [],
    links: Array.isArray(v.links) ? v.links : [],
    changes: Array.isArray(v.changes) ? v.changes : [],
    proposals: Array.isArray(v.proposals) ? v.proposals : [],
    picks: Array.isArray(v.picks) ? v.picks : [],
    direct: v.direct ?? null,
    note: v.note ?? null,
    checkIn: v.checkIn ?? null,
    navigate: typeof v.navigate === 'string' ? v.navigate : null,
  };
}

function toMessage(row: MessageRow, cards: MasterCard[]): MasterMessage {
  const parts = partsOf(row.parts);
  return {
    id: row.id,
    role: row.role === 'owner' ? 'owner' : row.role === 'event' ? 'event' : 'master',
    text: row.text,
    state: row.state as HelperMessageState,
    at: row.createdAt,
    startedBy:
      row.startedBy === 'event' ? 'event' : row.startedBy === 'schedule' ? 'schedule' : 'owner',
    ...parts,
    cards,
    error: row.error,
    model: row.model,
    costUsd: row.costUsd,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    firstWordMs: row.firstWordMs,
  };
}

/** The role of a row that holds only what a deleted conversation's answer cost today: never shown. */
const SPENT = 'spent';

export function messagesOf(db: Db, conversationId: string): MasterMessage[] {
  const rows = db
    .select()
    .from(t.masterMessages)
    .where(
      and(eq(t.masterMessages.conversationId, conversationId), ne(t.masterMessages.role, SPENT)),
    )
    .orderBy(t.masterMessages.createdAt, t.masterMessages.id)
    .all();
  const cards = cardsOf(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => toMessage(r, cards.get(r.id) ?? []));
}

export function getMessage(db: Db, id: string): MasterMessage | null {
  const row = db.select().from(t.masterMessages).where(eq(t.masterMessages.id, id)).get();
  return row ? toMessage(row, cardsOf(db, [id]).get(id) ?? []) : null;
}

export function toConversation(db: Db, row: ConversationRow): MasterConversation {
  return {
    id: row.id,
    startedAt: row.startedAt,
    lastAt: Math.max(row.lastOwnerAt ?? 0, row.activeAt),
    messages: messagesOf(db, row.id),
  };
}

export function addMessage(
  db: Db,
  input: {
    conversationId: string;
    role: MasterMessage['role'];
    text: string;
    state: HelperMessageState;
    startedBy?: MasterMessage['startedBy'];
    picks?: MasterTarget[];
    direct?: MasterMessage['direct'];
    note?: MasterNote | null;
    checkIn?: MasterMessage['checkIn'];
    model?: string | null;
    now: number;
  },
): MasterMessage {
  const parts: Parts = {
    steps: [],
    rows: [],
    links: [],
    picks: input.picks ?? [],
    direct: input.direct ?? null,
    note: input.note ?? null,
    checkIn: input.checkIn ?? null,
    navigate: null,
  };
  const row: MessageRow = {
    id: newId(),
    conversationId: input.conversationId,
    role: input.role,
    text: input.text,
    state: input.state,
    startedBy: input.startedBy ?? 'owner',
    parts: JSON.stringify(parts),
    error: null,
    model: input.model ?? null,
    costUsd: null,
    inputTokens: null,
    outputTokens: null,
    firstWordMs: null,
    createdAt: input.now,
    endedAt: input.state === 'answering' ? null : input.now,
  };
  db.insert(t.masterMessages).values(row).run();
  return toMessage(row, []);
}

/** Writes a message as it stands (text, steps, rows, links, how it ended); its cards are rows of their own. */
export function saveMessage(db: Db, message: MasterMessage, endedAt: number | null = null): void {
  const parts: Parts = {
    steps: message.steps,
    rows: message.rows,
    links: message.links,
    picks: message.picks,
    direct: message.direct ?? null,
    note: message.note ?? null,
    checkIn: message.checkIn ?? null,
    navigate: message.navigate ?? null,
    changes: message.changes ?? [],
    proposals: message.proposals ?? [],
  };
  db.update(t.masterMessages)
    .set({
      text: message.text,
      state: message.state,
      parts: JSON.stringify(parts),
      error: message.error ?? null,
      model: message.model ?? null,
      costUsd: message.costUsd ?? null,
      inputTokens: message.inputTokens ?? null,
      outputTokens: message.outputTokens ?? null,
      firstWordMs: message.firstWordMs ?? null,
      ...(endedAt === null ? {} : { endedAt }),
    })
    .where(eq(t.masterMessages.id, message.id))
    .run();
}

/** Answers a server restart left half-written: cut off. Returns how many. */
export function markCut(db: Db, now: number): number {
  return db
    .update(t.masterMessages)
    .set({ state: 'cut', endedAt: now })
    .where(eq(t.masterMessages.state, 'answering'))
    .returning({ id: t.masterMessages.id })
    .all().length;
}

/**
 * What the master spent since `since` (list price), its answers to sessions included, and how many
 * answers it wrote in its own chat.
 */
export function spentSince(db: Db, since: number): { costUsd: number; messages: number } {
  const row = db
    .select({
      cost: sql<number>`coalesce(sum(${t.masterMessages.costUsd}), 0)`,
      n: sql<number>`coalesce(sum(${t.masterMessages.role} = 'master'), 0)`,
    })
    .from(t.masterMessages)
    .where(gte(t.masterMessages.createdAt, since))
    .get();
  return { costUsd: Number(row?.cost ?? 0), messages: Number(row?.n ?? 0) };
}

/** What the master's own answers in a conversation cost, list price. */
export function answersCost(db: Db, conversationId: string): number {
  const m = t.masterMessages;
  const row = db
    .select({ cost: sql<number>`coalesce(sum(${m.costUsd}), 0)` })
    .from(m)
    .where(and(eq(m.conversationId, conversationId), eq(m.role, 'master')))
    .get();
  return Number(row?.cost ?? 0);
}

/** The messages of a conversation after `since`, for the note in front of the next turn. */
export function messagesSince(db: Db, conversationId: string, since: number): MasterMessage[] {
  return messagesOf(db, conversationId).filter((m) => m.at > since);
}

/**
 * What sessions wrote to the master since `since` (talk.ts), in whichever of its conversations it
 * was posted, oldest first; without their cards.
 */
export function talkSince(db: Db, since: number): MasterMessage[] {
  return db
    .select()
    .from(t.masterMessages)
    .where(and(eq(t.masterMessages.role, 'event'), gte(t.masterMessages.createdAt, since)))
    .orderBy(t.masterMessages.createdAt, t.masterMessages.id)
    .all()
    .map((row) => toMessage(row, []))
    .filter((m) => !!m.note?.talk);
}

const TITLE_MAX = 80;

/** A row of `settings` that is no setting: when a server with the list of earlier ones first ran. */
const LISTED_SINCE = 'masterEarlierSince';

/** When this store's earlier conversations could first be seen in a list; recorded once, as `now`. */
export function listedSince(db: Db, now: number): number {
  const row = db
    .select({ value: t.settings.value })
    .from(t.settings)
    .where(eq(t.settings.key, LISTED_SINCE))
    .get();
  const kept = row ? Number(row.value) : Number.NaN;
  if (Number.isFinite(kept)) return kept;
  const value = String(now);
  db.insert(t.settings)
    .values({ key: LISTED_SINCE, value, updatedAt: now })
    .onConflictDoUpdate({ target: t.settings.key, set: { value, updatedAt: now } })
    .run();
  return now;
}

/** How long earlier conversations are kept: `ms` without use, counted from `since` at the earliest. */
export interface Keep {
  ms: number;
  since: number;
}

/**
 * When an earlier conversation is deleted, for its line in the list and for the sweep alike. It was
 * last used when it was written in, made current or left; one from before the list could show it
 * counts as used when the list first could, so none goes that the owner had no chance to see.
 */
const deleteAt = (row: ConversationRow, keep: Keep): number =>
  Math.max(row.activeAt, row.lastOwnerAt ?? 0, keep.since) + keep.ms;

/** An earlier conversation as its list shows it. */
export function earlierOf(db: Db, row: ConversationRow, keep: Keep): MasterEarlier {
  const m = t.masterMessages;
  const shown = and(eq(m.conversationId, row.id), ne(m.role, SPENT));
  const all = db
    .select({ n: sql<number>`count(*)`, last: sql<number | null>`max(${m.createdAt})` })
    .from(m)
    .where(shown)
    .get();
  const first = db
    .select({ text: m.text })
    .from(m)
    .where(and(eq(m.conversationId, row.id), eq(m.role, 'owner')))
    .orderBy(asc(m.createdAt), asc(m.id))
    .limit(1)
    .get();
  return {
    id: row.id,
    title: clip(first?.text ?? '', TITLE_MAX),
    startedAt: row.startedAt,
    lastAt: Number(all?.last ?? row.startedAt),
    messages: Number(all?.n ?? 0),
    deleteAt: deleteAt(row, keep),
  };
}

/** The conversations before the current one that hold a message, the one left last first. */
export function earlierConversations(db: Db, keep: Keep): MasterEarlier[] {
  const current = currentConversation(db);
  return db
    .select()
    .from(t.masterConversations)
    .orderBy(desc(t.masterConversations.activeAt), desc(t.masterConversations.id))
    .all()
    .filter((r) => r.id !== current?.id)
    .map((r) => earlierOf(db, r, keep))
    .filter((e) => e.messages > 0);
}

/** The Claude sessions of every conversation still kept: their transcripts stay as long. */
export function claudeSessionsKept(db: Db): Set<string> {
  const rows = db.select({ id: t.masterConversations.claudeSessionId }).from(t.masterConversations);
  return new Set(rows.all().flatMap((r) => (r.id ? [r.id] : [])));
}

/** Conversations with their messages and cards; returns their Claude session ids. */
function remove(db: Db, rows: readonly ConversationRow[]): string[] {
  for (const r of rows) {
    const ids = db
      .select({ id: t.masterMessages.id })
      .from(t.masterMessages)
      .where(eq(t.masterMessages.conversationId, r.id))
      .all()
      .map((m) => m.id);
    if (ids.length > 0) db.delete(t.masterCards).where(inArray(t.masterCards.messageId, ids)).run();
    db.delete(t.masterMessages).where(eq(t.masterMessages.conversationId, r.id)).run();
    db.delete(t.masterConversations).where(eq(t.masterConversations.id, r.id)).run();
  }
  return rows.map((r) => r.claudeSessionId).filter((id): id is string => !!id);
}

/**
 * Earlier conversations (not the current one) whose time is over go, with their messages and
 * cards; returns their Claude session ids.
 */
export function forgetConversations(db: Db, now: number, keep: Keep): string[] {
  const current = currentConversation(db);
  return atomic(db, () =>
    remove(
      db,
      db
        .select()
        .from(t.masterConversations)
        .where(lt(t.masterConversations.activeAt, now - keep.ms))
        .all()
        .filter((r) => r.id !== current?.id && deleteAt(r, keep) < now),
    ),
  );
}

/**
 * One earlier conversation goes now (Delete now), never the current one; returns its Claude session
 * id, if it had one. What its answers cost since `today` stays counted in the day's budget: those
 * rows move to the current conversation, emptied of their words.
 */
export function deleteConversation(db: Db, id: string, today: number): string[] {
  const m = t.masterMessages;
  return atomic(db, () => {
    const current = currentConversation(db);
    const row = getConversation(db, id);
    if (!row || !current || row.id === current.id) return [];
    const paid = and(eq(m.conversationId, id), gte(m.createdAt, today), gt(m.costUsd, 0));
    const ids = db.select({ id: m.id }).from(m).where(paid).all();
    if (ids.length > 0) {
      db.delete(t.masterCards)
        .where(
          inArray(
            t.masterCards.messageId,
            ids.map((r) => r.id),
          ),
        )
        .run();
      db.update(m)
        .set({ conversationId: current.id, role: SPENT, text: '', parts: null, error: null })
        .where(paid)
        .run();
    }
    return remove(db, [row]);
  });
}

// --------------------------------------------------------------------- cards

/** What a card row keeps in `payload` besides its kind and state. */
export interface CardPayload {
  target: MasterTarget | null;
  start?: MasterCard['start'];
  rename?: MasterCard['rename'];
  focus?: string | null;
  on?: boolean | null;
  cold?: MasterCard['cold'];
  /** The target when the card was made: a press compares it with the target now. */
  seen?: TargetFacts | null;
  /** start and resume: the hosted session started. */
  started?: string | null;
  /** send: the exact text and each target; `why` is the master's reason, recorded with each act. */
  send?: (NonNullable<MasterCard['send']> & { why: string }) | null;
  /** answer_*: what it answers and the answer suggested. */
  answer?: MasterCard['answer'];
  /** remember: the memory kept, or the rule a press keeps. */
  memory?: CardMemory | null;
  /** team: the team a press makes. */
  team?: MasterCard['team'];
  /**
   * send: waits for the session's turn to end (send_when_idle). `by`: who let it go at once when
   * asked; `last`/`lastAt`: the session's status and its time at the last tick, so a new turn
   * begun between two ticks (someone wrote to it first) is seen.
   */
  pending?: {
    until: number;
    by: 'asked-now' | 'right-away';
    last: string | null;
    lastAt: number | null;
  } | null;
}

/** What decides whether a card still means what it said. */
export interface TargetFacts {
  state: string;
  status: string | null;
  archived: boolean;
  keepAwake: boolean;
  title: string | null;
}

/** Who decided a card: the owner's press, the "asked now" rule, or "Act right away". */
export type DecidedBy = 'press' | 'asked-now' | 'right-away';

const DECIDED: readonly string[] = ['press', 'asked-now', 'right-away'];

export interface StoredCard {
  id: string;
  messageId: string;
  kind: MasterCardKind;
  state: MasterCardState;
  why: string | null;
  outcome: string | null;
  createdAt: number;
  decidedAt: number | null;
  decidedBy: DecidedBy | null;
  payload: CardPayload;
}

function toStored(row: CardRow): StoredCard {
  return {
    id: row.id,
    messageId: row.messageId,
    kind: row.kind as MasterCardKind,
    state: row.state as MasterCardState,
    why: row.why,
    outcome: row.outcome,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt,
    decidedBy:
      row.decidedBy && DECIDED.includes(row.decidedBy) ? (row.decidedBy as DecidedBy) : null,
    payload: json<CardPayload>(row.payload, { target: null }),
  };
}

export function addCard(
  db: Db,
  input: {
    messageId: string;
    kind: MasterCardKind;
    state: MasterCardState;
    payload: CardPayload;
    why?: string | null;
    outcome?: string | null;
    decidedBy?: DecidedBy | null;
    now: number;
  },
): StoredCard {
  const row: CardRow = {
    id: newId(),
    messageId: input.messageId,
    kind: input.kind,
    target: input.payload.target?.hosted ?? null,
    payload: JSON.stringify(input.payload),
    state: input.state,
    why: input.why ?? null,
    outcome: input.outcome ?? null,
    createdAt: input.now,
    decidedAt: input.state === 'open' ? null : input.now,
    decidedBy: input.decidedBy ?? null,
  };
  db.insert(t.masterCards).values(row).run();
  return toStored(row);
}

export function getCard(db: Db, id: string): StoredCard | null {
  const row = db.select().from(t.masterCards).where(eq(t.masterCards.id, id)).get();
  return row ? toStored(row) : null;
}

export function updateCard(
  db: Db,
  id: string,
  patch: {
    state?: MasterCardState;
    outcome?: string | null;
    decidedAt?: number | null;
    decidedBy?: DecidedBy | null;
    payload?: CardPayload;
  },
): void {
  const { payload, ...rest } = patch;
  db.update(t.masterCards)
    .set({ ...rest, ...(payload ? { payload: JSON.stringify(payload) } : {}) })
    .where(eq(t.masterCards.id, id))
    .run();
}

/**
 * Takes a card for its press: open (or failed, to try again) becomes `deciding` in one step, so a
 * second press at the same moment finds it taken. Returns the card as it was, or null when taken.
 */
export function takeCard(db: Db, id: string): StoredCard | null {
  return atomic(db, () => {
    const card = getCard(db, id);
    if (!card || (card.state !== 'open' && card.state !== 'failed')) return null;
    db.update(t.masterCards).set({ state: 'deciding' }).where(eq(t.masterCards.id, id)).run();
    return card;
  });
}

/** Open cards go stale (Master acts switched off), with why. Returns how many. */
export function staleOpenCards(db: Db, why: string, now: number): number {
  return db
    .update(t.masterCards)
    .set({ state: 'stale', outcome: why, decidedAt: now })
    .where(or(eq(t.masterCards.state, 'open'), eq(t.masterCards.state, 'deciding')))
    .returning({ id: t.masterCards.id })
    .all().length;
}

/** A press a restart cut (state `deciding`) is open again: nothing says the act ran. */
export function reopenDeciding(db: Db): void {
  db.update(t.masterCards).set({ state: 'open' }).where(eq(t.masterCards.state, 'deciding')).run();
}

/** The cards of one message, as the page shows them. */
export function cardsOfMessage(db: Db, messageId: string): MasterCard[] {
  return cardsOf(db, [messageId]).get(messageId) ?? [];
}

function cardsOf(db: Db, messageIds: string[]): Map<string, MasterCard[]> {
  const out = new Map<string, MasterCard[]>();
  if (messageIds.length === 0) return out;
  const rows = db
    .select()
    .from(t.masterCards)
    .where(inArray(t.masterCards.messageId, messageIds))
    .orderBy(t.masterCards.createdAt, t.masterCards.id)
    .all();
  const actions = new Map<string, ActionRow>();
  if (rows.length > 0) {
    for (const a of db
      .select()
      .from(t.masterActions)
      .where(
        inArray(
          t.masterActions.cardId,
          rows.map((r) => r.id),
        ),
      )
      .all()) {
      if (a.cardId && a.approvedBy !== 'undo') actions.set(a.cardId, a);
    }
  }
  const stored = rows.map(toStored);
  const memoryIds = stored.flatMap((c) => (c.payload.memory?.id ? [c.payload.memory.id] : []));
  const kept = new Set(
    memoryIds.length > 0
      ? db
          .select({ id: t.masterMemories.id })
          .from(t.masterMemories)
          .where(inArray(t.masterMemories.id, memoryIds))
          .all()
          .map((m) => m.id)
      : [],
  );
  for (const [i, row] of rows.entries()) {
    const card = toCard(stored[i] ?? toStored(row), actions.get(row.id) ?? null, kept);
    const list = out.get(row.messageId) ?? [];
    list.push(card);
    out.set(row.messageId, list);
  }
  return out;
}

export function toCard(
  stored: StoredCard,
  action: ActionRow | null,
  kept: ReadonlySet<string> = new Set(),
): MasterCard {
  const p = stored.payload;
  const m = p.memory;
  return {
    id: stored.id,
    kind: stored.kind,
    // A press under way reads as open: it is decided in a moment.
    state: (stored.state as string) === 'deciding' ? 'open' : stored.state,
    target: p.target,
    ...(p.start ? { start: p.start } : {}),
    ...(p.rename ? { rename: p.rename } : {}),
    ...(p.focus !== undefined ? { focus: p.focus } : {}),
    ...(p.on !== undefined ? { on: p.on } : {}),
    ...(p.cold ? { cold: p.cold } : {}),
    ...(p.send ? { send: { text: p.send.text, targets: p.send.targets } } : {}),
    ...(p.answer ? { answer: p.answer } : {}),
    ...(p.team ? { team: p.team } : {}),
    ...(m
      ? {
          memory: {
            id: m.id,
            kind: m.kind,
            scope: m.scope,
            scopeName: m.scopeName,
            text: m.text,
            gone: m.id !== null && !kept.has(m.id),
            ...(m.change ? { change: m.change } : {}),
          },
        }
      : {}),
    why: stored.why,
    outcome: stored.outcome,
    decidedAt: stored.decidedAt,
    decidedBy: stored.decidedBy,
    action: action
      ? {
          id: action.id,
          undoable: action.undo !== null && action.undoneAt === null && !staleOf(action),
          undone: action.undoneAt !== null,
          ...(staleOf(action) ? { stale: staleOf(action) } : {}),
        }
      : null,
    started: p.started ?? null,
    ...(p.pending ? { pending: { until: p.pending.until } } : {}),
  };
}

/** Send cards waiting for their session's turn to end, oldest first. */
export function pendingCards(db: Db): StoredCard[] {
  return db
    .select()
    .from(t.masterCards)
    .where(and(eq(t.masterCards.kind, 'send'), eq(t.masterCards.state, 'open')))
    .orderBy(t.masterCards.createdAt, t.masterCards.id)
    .all()
    .map(toStored)
    .filter((c) => c.payload.pending);
}

// ------------------------------------------------------------------- actions

/** How a reversible act is put back. */
export type Undo =
  | { kind: 'archive'; hosted: string; archived: boolean }
  | { kind: 'keep_awake'; hosted: string; on: boolean }
  | { kind: 'rename'; hosted: string; title: string | null; set: string }
  /**
   * A session the master started right away: Stop and archive it, unless someone wrote to it
   * after `at` (more prompts in its transcript than the `own` first prompt the start typed), or it
   * was started again since `startedAt` (its process's start then; absent from older plans), or it
   * is gone or archived (cards.ts startUndoStale). `stale`: why it went stale, once seen.
   */
  | {
      kind: 'start';
      hosted: string;
      at: number;
      own: number;
      startedAt?: number | null;
      stale?: string | null;
    }
  /** A team made by a card's press: Undo ends it, and its sessions stay as they are. */
  | { kind: 'team'; team: string }
  /** One of the master's own rules it kept, changed or retired: the version before comes back. */
  | {
      kind: 'rule';
      memory: string;
      before: { text: string; kind: string; state: string; source: string } | null;
      after: { text: string; state: string };
    };

export function addAction(
  db: Db,
  input: {
    /** Given when the act's id must be known before it is done (a send's record). */
    id?: string;
    cardId?: string | null;
    tool: string;
    hostedId: string | null;
    sessionId: string | null;
    title: string | null;
    text?: string | null;
    why?: string | null;
    /** session: what a session did itself, a message it wrote to the master. */
    approvedBy: DecidedBy | 'owner' | 'undo' | 'session';
    outcome: string;
    undo?: Undo | null;
    now: number;
  },
): ActionRow {
  const row: ActionRow = {
    id: input.id ?? newId(),
    cardId: input.cardId ?? null,
    tool: input.tool,
    hostedId: input.hostedId,
    sessionId: input.sessionId,
    title: input.title,
    text: input.text ?? null,
    why: input.why ?? null,
    approvedBy: input.approvedBy,
    outcome: input.outcome,
    undo: input.undo ? JSON.stringify(input.undo) : null,
    undoneAt: null,
    at: input.now,
  };
  db.insert(t.masterActions).values(row).run();
  return row;
}

export function getAction(db: Db, id: string): (ActionRow & { undoPlan: Undo | null }) | null {
  const row = db.select().from(t.masterActions).where(eq(t.masterActions.id, id)).get();
  return row ? { ...row, undoPlan: json<Undo | null>(row.undo, null) } : null;
}

/** Why a start's Undo went stale (Stop and archive it), or null. */
function staleOf(action: ActionRow): string | null {
  const plan = json<Undo | null>(action.undo, null);
  return plan?.kind === 'start' ? (plan.stale ?? null) : null;
}

/** Keeps why a start's Undo went stale, so it does nothing from then on and says why. */
export function markUndoStale(db: Db, id: string, plan: Undo, why: string): void {
  if (plan.kind !== 'start') return;
  db.update(t.masterActions)
    .set({ undo: JSON.stringify({ ...plan, stale: why }) })
    .where(eq(t.masterActions.id, id))
    .run();
}

export function markUndone(db: Db, id: string, now: number): void {
  db.update(t.masterActions).set({ undoneAt: now }).where(eq(t.masterActions.id, id)).run();
}

/** A session's acts for its Activity, newest first: by its Claude session id or its hosted ids. */
export function actionsOf(
  db: Db,
  sessionId: string,
  hostedIds: readonly string[],
  limit = 50,
): MasterActionRecord[] {
  const where =
    hostedIds.length > 0
      ? or(
          eq(t.masterActions.sessionId, sessionId),
          inArray(t.masterActions.hostedId, [...hostedIds]),
        )
      : eq(t.masterActions.sessionId, sessionId);
  return db
    .select()
    .from(t.masterActions)
    .where(where)
    .orderBy(desc(t.masterActions.at), desc(t.masterActions.id))
    .limit(limit)
    .all()
    .map((r) => ({
      id: r.id,
      at: r.at,
      tool: r.tool,
      approvedBy: r.approvedBy,
      outcome: r.outcome,
      text: r.text ? clip(r.text, 200) : null,
      undone: r.undoneAt !== null,
    }));
}

// ------------------------------------------------------------------- watches

export function addWatch(
  db: Db,
  input: {
    hostedId: string;
    title: string;
    actionId: string | null;
    messageId: string | null;
    since: number;
    until: number;
  },
): WatchRow {
  const row: WatchRow = {
    id: newId(),
    hostedId: input.hostedId,
    title: input.title,
    actionId: input.actionId,
    messageId: input.messageId,
    since: input.since,
    until: input.until,
    state: 'watching',
    busyAt: null,
    askedAt: null,
    endedAt: null,
  };
  atomic(db, () => {
    // One watch per session: a newer send takes the place of an older watch.
    db.update(t.masterWatches)
      .set({ state: 'replaced', endedAt: input.since })
      .where(
        and(eq(t.masterWatches.hostedId, input.hostedId), eq(t.masterWatches.state, 'watching')),
      )
      .run();
    db.insert(t.masterWatches).values(row).run();
  });
  return row;
}

export function openWatches(db: Db): WatchRow[] {
  return db
    .select()
    .from(t.masterWatches)
    .where(eq(t.masterWatches.state, 'watching'))
    .orderBy(t.masterWatches.since)
    .all();
}

export function updateWatch(
  db: Db,
  id: string,
  patch: Partial<Pick<WatchRow, 'state' | 'busyAt' | 'askedAt' | 'endedAt'>>,
): void {
  db.update(t.masterWatches).set(patch).where(eq(t.masterWatches.id, id)).run();
}
