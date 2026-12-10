// The helper's conversations and messages in the store (tables helper_conversations and
// helper_messages): what the box shows. The model's side of a conversation is its Claude
// transcript, which only resume reads.
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { atomic, type Db, newId } from '../../core/db.ts';
import * as t from '../../core/schema.ts';
import type {
  HelperCard,
  HelperChange,
  HelperConversation,
  HelperEarlier,
  HelperMessage,
  HelperMessageState,
  HelperRow,
  HelperStart,
  HelperStep,
} from '../../shared/types.ts';

type ConversationRow = typeof t.helperConversations.$inferSelect;
type MessageRow = typeof t.helperMessages.$inferSelect;

/** What a helper message did besides its text, kept as JSON in `parts`. */
interface Parts {
  steps: HelperStep[];
  rows: HelperRow[];
  cards: HelperCard[];
  changes: HelperChange[];
  links: HelperRow[];
  navigate: string | null;
}

/** Nothing yet; new arrays each time, since an answer being written adds to them. */
const empty = (): Parts => ({
  steps: [],
  rows: [],
  cards: [],
  changes: [],
  links: [],
  navigate: null,
});

function partsOf(text: string | null): Parts {
  if (!text) return empty();
  try {
    const value = JSON.parse(text) as Partial<Parts>;
    return {
      steps: Array.isArray(value.steps) ? value.steps : [],
      rows: Array.isArray(value.rows) ? value.rows : [],
      cards: Array.isArray(value.cards) ? value.cards : [],
      changes: Array.isArray(value.changes) ? value.changes : [],
      links: Array.isArray(value.links) ? value.links : [],
      navigate: typeof value.navigate === 'string' ? value.navigate : null,
    };
  } catch {
    return empty();
  }
}

export function toMessage(row: MessageRow): HelperMessage {
  const parts = partsOf(row.parts);
  return {
    id: row.id,
    role: row.role === 'owner' ? 'owner' : 'helper',
    text: row.text,
    state: row.state as HelperMessageState,
    at: row.createdAt,
    ...parts,
    error: row.error,
    model: row.model,
    costUsd: row.costUsd,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    firstWordMs: row.firstWordMs,
  };
}

const TITLE_MAX = 80;

const clip = (text: string, max: number) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

export interface StoredConversation {
  row: ConversationRow;
  messages: HelperMessage[];
}

/** The current conversation: the one most recently made active. */
export function currentConversation(db: Db): ConversationRow | null {
  return (
    db
      .select()
      .from(t.helperConversations)
      .orderBy(desc(t.helperConversations.activeAt), desc(t.helperConversations.id))
      .limit(1)
      .get() ?? null
  );
}

export function getConversation(db: Db, id: string): ConversationRow | null {
  return (
    db.select().from(t.helperConversations).where(eq(t.helperConversations.id, id)).get() ?? null
  );
}

export function messagesOf(db: Db, conversationId: string): HelperMessage[] {
  return db
    .select()
    .from(t.helperMessages)
    .where(eq(t.helperMessages.conversationId, conversationId))
    .orderBy(t.helperMessages.createdAt, t.helperMessages.id)
    .all()
    .map(toMessage);
}

export function getMessage(
  db: Db,
  id: string,
): (HelperMessage & { conversationId: string }) | null {
  const row = db.select().from(t.helperMessages).where(eq(t.helperMessages.id, id)).get();
  return row ? { ...toMessage(row), conversationId: row.conversationId } : null;
}

/** A conversation for the list of earlier ones: when, and its first message. */
export function earlierOf(db: Db, row: ConversationRow): HelperEarlier {
  const messages = messagesOf(db, row.id);
  const first = messages.find((m) => m.role === 'owner');
  return {
    id: row.id,
    startedAt: row.startedAt,
    lastAt: Math.max(row.lastOwnerAt ?? 0, row.activeAt),
    title: first ? clip(first.text, TITLE_MAX) : '',
    messages: messages.length,
  };
}

export function toConversation(db: Db, row: ConversationRow): HelperConversation {
  const previous = row.previousId ? getConversation(db, row.previousId) : null;
  return {
    id: row.id,
    startedAt: row.startedAt,
    lastAt: Math.max(row.lastOwnerAt ?? 0, row.activeAt),
    start: row.start as HelperStart,
    previous: previous ? earlierOf(db, previous) : null,
    messages: messagesOf(db, row.id),
  };
}

/** The conversations before the current one, newest first, that still hold a message. */
export function earlierConversations(
  db: Db,
  currentId: string | null,
  limit = 10,
): HelperEarlier[] {
  return db
    .select()
    .from(t.helperConversations)
    .orderBy(desc(t.helperConversations.activeAt), desc(t.helperConversations.id))
    .limit(limit + 1)
    .all()
    .filter((r) => r.id !== currentId)
    .map((r) => earlierOf(db, r))
    .filter((e) => e.messages > 0)
    .slice(0, limit);
}

export function createConversation(
  db: Db,
  input: { start: HelperStart; previousId: string | null; carried: string | null; now: number },
): ConversationRow {
  const row: ConversationRow = {
    id: newId(),
    claudeSessionId: null,
    start: input.start,
    previousId: input.previousId,
    carried: input.carried,
    startedAt: input.now,
    lastOwnerAt: null,
    activeAt: input.now,
    costUsd: 0,
  };
  db.insert(t.helperConversations).values(row).run();
  return row;
}

/** Makes a conversation the current one: active after every other. */
export function activate(db: Db, id: string, now: number): void {
  const top = currentConversation(db);
  const activeAt = top && top.id !== id ? Math.max(now, top.activeAt + 1) : now;
  updateConversation(db, id, { activeAt });
}

export function updateConversation(
  db: Db,
  id: string,
  patch: Partial<Omit<ConversationRow, 'id'>>,
): void {
  db.update(t.helperConversations).set(patch).where(eq(t.helperConversations.id, id)).run();
}

export function addMessage(
  db: Db,
  input: {
    conversationId: string;
    role: 'owner' | 'helper';
    text: string;
    state: HelperMessageState;
    page?: string | null;
    model?: string | null;
    now: number;
  },
): HelperMessage {
  const row: MessageRow = {
    id: newId(),
    conversationId: input.conversationId,
    role: input.role,
    text: input.text,
    state: input.state,
    page: input.page ?? null,
    parts: null,
    error: null,
    model: input.model ?? null,
    costUsd: null,
    inputTokens: null,
    outputTokens: null,
    firstWordMs: null,
    createdAt: input.now,
    endedAt: null,
  };
  db.insert(t.helperMessages).values(row).run();
  return toMessage(row);
}

/** Writes a helper message as it stands (text, what it did, how it ended). */
export function saveMessage(db: Db, message: HelperMessage, endedAt: number | null = null): void {
  const parts: Parts = {
    steps: message.steps,
    rows: message.rows,
    cards: message.cards,
    changes: message.changes,
    links: message.links,
    navigate: message.navigate ?? null,
  };
  db.update(t.helperMessages)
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
    .where(eq(t.helperMessages.id, message.id))
    .run();
}

/** Answers a server restart left half-written: cut off. Returns how many. */
export function markCut(db: Db, now: number): number {
  const rows = db
    .update(t.helperMessages)
    .set({ state: 'cut', endedAt: now })
    .where(eq(t.helperMessages.state, 'answering'))
    .returning({ id: t.helperMessages.id })
    .all();
  return rows.length;
}

/** What the helper spent since `since` (list price), and how many answers. */
export function spentSince(db: Db, since: number): { costUsd: number; messages: number } {
  const row = db
    .select({
      cost: sql<number>`coalesce(sum(${t.helperMessages.costUsd}), 0)`,
      n: sql<number>`count(*)`,
    })
    .from(t.helperMessages)
    .where(and(eq(t.helperMessages.role, 'helper'), gte(t.helperMessages.createdAt, since)))
    .get();
  return { costUsd: Number(row?.cost ?? 0), messages: Number(row?.n ?? 0) };
}

/** Removes conversations not active since `before`, with their messages; returns their Claude ids. */
export function forgetConversations(db: Db, before: number): string[] {
  return atomic(db, () => {
    const old = db
      .select()
      .from(t.helperConversations)
      .where(lt(t.helperConversations.activeAt, before))
      .all()
      .filter((r) => (r.lastOwnerAt ?? 0) < before);
    for (const r of old) {
      db.delete(t.helperMessages).where(eq(t.helperMessages.conversationId, r.id)).run();
      db.delete(t.helperConversations).where(eq(t.helperConversations.id, r.id)).run();
    }
    return old.map((r) => r.claudeSessionId).filter((id): id is string => !!id);
  });
}

export { clip };
