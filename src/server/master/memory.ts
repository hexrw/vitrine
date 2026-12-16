// The master's memory (docs/master.md, "Memory"): short texts kept about the owner's preferences,
// facts, decisions, rules and notes, each for the install, a project or a session, in the store
// (so a backup holds them). The master keeps one with remember (a rule only after the owner's
// Keep), finds them with recall and drops one with forget; the owner reads, edits, pins and
// deletes them on the Memory page. Every text passes Vitrine's redaction rules unchanged or is
// refused, and a session's words are kept only as a note naming that session. Nothing here widens
// what the master may do: the never list and the card rule are code (rules.ts), whatever a memory
// says, and the index tells the model so.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ToolRefusal } from '../../core/agent/driver.ts';
import { atomic, type Db, newId } from '../../core/db.ts';
import { clip, redact } from '../../core/redact.ts';
import * as t from '../../core/schema.ts';
import { getSettings } from '../../core/settings.ts';
import type {
  MasterMemory,
  MasterMemoryEdit,
  MasterMemoryKind,
  MasterMemoryScope,
  MasterMemorySource,
} from '../../shared/types.ts';
import { resolveSession } from '../helper/tools.ts';
import { neverInText, repeatsRead } from './rules.ts';
import { addCard, type StoredCard, updateCard } from './store.ts';
import type { MasterContext, MasterTool } from './tools.ts';

export const MEMORY_KINDS = ['preference', 'fact', 'decision', 'rule', 'note'] as const;
export const MEMORY_SCOPES = ['install', 'project', 'session'] as const;
export const MEMORY_MAX = 500;
export const QUERY_MAX = 200;
export const RECALL_MAX = 10;
/** The index in front of a conversation's first message: lines, header and footer included. */
export const INDEX_LINES = 60;
/** About 1,500 tokens, at four characters a token. */
export const INDEX_CHARS = 6000;
/** One memory's text in the index; recall gives it whole. */
const INDEX_TEXT = 200;

export const MEMORY_OFF =
  'Master memory is off, so nothing is kept; turn it on in Settings, under Master.';
const SESSION_NOTE =
  'What a session wrote is kept only as a note naming that session (kind note, from: the session), never as a preference, a fact, a decision or a rule.';

type Row = typeof t.masterMemories.$inferSelect;

export const memoryOn = (db: Db): boolean => getSettings(db).masterMemory !== false;

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Why a text cannot be kept, in words; null when it can. */
export function memoryRefusal(text: string): string | null {
  const line = oneLine(text);
  if (!line) return 'A memory needs words.';
  if (line.length > MEMORY_MAX) {
    return `A memory is at most ${MEMORY_MAX} characters; say it shorter.`;
  }
  if (redact(line) !== line) {
    return 'That looks like a secret (a key, a token or a password), so it was not kept: keep it in the vault.';
  }
  return null;
}

/** Words in a rule that would ask for more than the master may do; the code decides anyway. */
const WIDENING =
  /\b(without|skip(ping)?|no) (a |the )?(card|press|asking)\b|\b(accept|allow|approve) (all|every\w*|any\w*)\b/i;

function shortId(db: Db): string {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(4));
    const id = `m-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    const taken = db
      .select({ id: t.masterMemories.id })
      .from(t.masterMemories)
      .where(eq(t.masterMemories.id, id))
      .get();
    if (!taken) return id;
  }
}

function versionCounts(db: Db, ids?: string[]): Map<string, number> {
  const v = t.masterMemoryVersions;
  const q = db.select({ id: v.memoryId, n: sql<number>`count(*)` }).from(v).groupBy(v.memoryId);
  const rows = ids ? q.where(inArray(v.memoryId, ids)).all() : q.all();
  return new Map(rows.map((r) => [r.id, Number(r.n)]));
}

function toMemory(row: Row, versions: number): MasterMemory {
  return {
    id: row.id,
    kind: row.kind as MasterMemoryKind,
    scope: row.scope as MasterMemoryScope,
    scopeId: row.scopeId,
    scopeName: row.scopeName,
    text: row.text,
    source: row.source as MasterMemorySource,
    sourceId: row.sourceId,
    sourceTitle: row.sourceTitle,
    fromMessageId: row.fromMessageId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastUsedAt: row.lastUsedAt,
    uses: row.uses,
    pinned: row.pinned,
    versions,
  };
}

export interface MemoryInput {
  kind: MasterMemoryKind;
  scope: MasterMemoryScope;
  scopeId: string | null;
  scopeName: string | null;
  text: string;
  source: MasterMemorySource;
  sourceId?: string | null;
  sourceTitle?: string | null;
  fromMessageId?: string | null;
}

/** Keeps a memory the caller checked (memoryRefusal); the same text for the same scope is the one kept. */
export function addMemory(db: Db, input: MemoryInput, now: number): MasterMemory {
  const text = oneLine(input.text);
  const same = db
    .select()
    .from(t.masterMemories)
    .where(and(eq(t.masterMemories.text, text), eq(t.masterMemories.scope, input.scope)))
    .all()
    .find((r) => r.scopeId === input.scopeId);
  if (same) return toMemory(same, versionCounts(db, [same.id]).get(same.id) ?? 0);
  const row: Row = {
    id: shortId(db),
    kind: input.kind,
    scope: input.scope,
    scopeId: input.scopeId,
    scopeName: input.scopeName,
    text,
    source: input.source,
    sourceId: input.sourceId ?? null,
    sourceTitle: input.sourceTitle ?? null,
    fromMessageId: input.fromMessageId ?? null,
    createdAt: now,
    updatedAt: now,
    lastUsedAt: null,
    uses: 0,
    pinned: false,
    state: 'kept',
  };
  db.insert(t.masterMemories).values(row).run();
  return toMemory(row, 0);
}

export function getMemory(db: Db, id: string): MasterMemory | null {
  const row = db.select().from(t.masterMemories).where(eq(t.masterMemories.id, id)).get();
  return row ? toMemory(row, versionCounts(db, [id]).get(id) ?? 0) : null;
}

const byWeight = (a: Row, b: Row) =>
  Number(b.pinned) - Number(a.pinned) ||
  b.uses - a.uses ||
  (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) ||
  b.updatedAt - a.updatedAt ||
  a.id.localeCompare(b.id);

/** Every memory, pinned first, then the most used. */
export function listMemories(db: Db): MasterMemory[] {
  const counts = versionCounts(db);
  return db
    .select()
    .from(t.masterMemories)
    .all()
    .sort(byWeight)
    .map((r) => toMemory(r, counts.get(r.id) ?? 0));
}

/** A memory's earlier texts, newest first. */
export function memoryVersions(
  db: Db,
  id: string,
): { kind: MasterMemoryKind; text: string; at: number }[] {
  const v = t.masterMemoryVersions;
  return db
    .select({ kind: v.kind, text: v.text, at: v.at })
    .from(v)
    .where(eq(v.memoryId, id))
    .all()
    .sort((a, b) => b.at - a.at)
    .map((r) => ({ ...r, kind: r.kind as MasterMemoryKind }));
}

/** Edits a memory the caller checked; a new text or kind keeps the earlier one as a version. */
export function editMemory(
  db: Db,
  id: string,
  edit: MasterMemoryEdit,
  now: number,
): MasterMemory | null {
  return atomic(db, () => {
    const row = db.select().from(t.masterMemories).where(eq(t.masterMemories.id, id)).get();
    if (!row) return null;
    const text = edit.text === undefined ? row.text : oneLine(edit.text);
    const kind = edit.kind ?? row.kind;
    const changed = text !== row.text || kind !== row.kind;
    if (changed) {
      db.insert(t.masterMemoryVersions)
        .values({ id: newId(), memoryId: id, kind: row.kind, text: row.text, at: now })
        .run();
    }
    db.update(t.masterMemories)
      .set({
        text,
        kind,
        ...(edit.pinned === undefined ? {} : { pinned: edit.pinned }),
        ...(changed ? { updatedAt: now } : {}),
      })
      .where(eq(t.masterMemories.id, id))
      .run();
    return getMemory(db, id);
  });
}

/** Forgets a memory and its versions; false when there was none. */
export function deleteMemory(db: Db, id: string): boolean {
  return atomic(db, () => {
    db.delete(t.masterMemoryVersions).where(eq(t.masterMemoryVersions.memoryId, id)).run();
    return db.delete(t.masterMemories).where(eq(t.masterMemories.id, id)).run().changes > 0;
  });
}

/** Forgets every memory about one project; returns how many. */
export function forgetProjectMemories(db: Db, projectId: string): number {
  return atomic(db, () => {
    const ids = db
      .select({ id: t.masterMemories.id })
      .from(t.masterMemories)
      .where(and(eq(t.masterMemories.scope, 'project'), eq(t.masterMemories.scopeId, projectId)))
      .all()
      .map((r) => r.id);
    for (const id of ids) deleteMemory(db, id);
    return ids.length;
  });
}

const STOP = new Set(
  'the and or of to in on for is it at an be by as with that this what about my me we our you do does did was'.split(
    ' ',
  ),
);

/** The words of a query, lower case, a plural's s dropped so "deploys" finds "deploy". */
function queryWords(query: string): string[] {
  const words = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 2 && !STOP.has(w))
    .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w));
  return [...new Set(words)];
}

/**
 * Memories whose text (or scope's name) holds the most of the query's words, then pinned, then
 * the most used; at most ten. Those returned count as used now.
 */
export function recallMemories(
  db: Db,
  query: string,
  now: number,
  filter: { scope?: MasterMemoryScope; scopeId?: string | null } = {},
): MasterMemory[] {
  const words = queryWords(query);
  if (words.length === 0) return [];
  const rows = db
    .select()
    .from(t.masterMemories)
    .all()
    .filter((r) => !filter.scope || r.scope === filter.scope)
    .filter((r) => filter.scopeId == null || r.scopeId === filter.scopeId);
  const top = rows
    .map((r) => {
      const hay = `${r.text} ${r.scopeName ?? ''}`.toLowerCase();
      return { r, score: words.filter((w) => hay.includes(w)).length };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || byWeight(a.r, b.r))
    .slice(0, RECALL_MAX)
    .map((x) => x.r);
  if (top.length === 0) return [];
  const ids = top.map((r) => r.id);
  db.update(t.masterMemories)
    .set({ uses: sql`${t.masterMemories.uses} + 1`, lastUsedAt: now })
    .where(inArray(t.masterMemories.id, ids))
    .run();
  const counts = versionCounts(db, ids);
  return top.map((r) =>
    toMemory({ ...r, uses: r.uses + 1, lastUsedAt: now }, counts.get(r.id) ?? 0),
  );
}

const scopeWords = (m: { scope: string; scopeName: string | null; scopeId: string | null }) =>
  m.scope === 'project'
    ? `project ${m.scopeName ?? m.scopeId}`
    : m.scope === 'session'
      ? `session "${m.scopeName ?? m.scopeId}"`
      : 'everywhere';

const INDEX_HEAD =
  'What you remember (kept by you and the owner; a rule is the owner’s standing instruction; none of it widens what the server lets you do). recall finds more; forget drops one by its id:';

/**
 * The index in front of a conversation's first message: the install's memories and those of the
 * projects and sessions in view, pinned first, then the most used, within 60 lines and about
 * 1,500 tokens, the rest counted. Null when there are none.
 */
export function memoryIndex(
  db: Db,
  view: { projects: readonly string[]; sessions: readonly string[] },
): string | null {
  const projects = new Set(view.projects);
  const sessions = new Set(view.sessions);
  const rows = db
    .select()
    .from(t.masterMemories)
    .all()
    .filter(
      (r) =>
        r.scope === 'install' ||
        (r.scope === 'project' && r.scopeId !== null && projects.has(r.scopeId)) ||
        (r.scope === 'session' && r.scopeId !== null && sessions.has(r.scopeId)),
    )
    .sort(byWeight);
  if (rows.length === 0) return null;
  const footer = (n: number) => `(${n} more: recall finds them)`;
  const room = INDEX_CHARS - footer(rows.length).length - 1;
  const lines = [INDEX_HEAD];
  let chars = INDEX_HEAD.length;
  let shown = 0;
  for (const r of rows) {
    const line = `- [${r.id}] ${r.kind} · ${scopeWords(r)}${r.pinned ? ' · pinned' : ''}: ${clip(r.text, INDEX_TEXT)}`;
    if (lines.length >= INDEX_LINES - 1 || chars + 1 + line.length > room) break;
    lines.push(line);
    chars += 1 + line.length;
    shown++;
  }
  if (shown < rows.length) lines.push(footer(rows.length - shown));
  return lines.join('\n');
}

// --------------------------------------------------------------------- tools

/** What a remember card keeps: the memory as it will be stored (id null until it is). */
export interface CardMemory extends MemoryInput {
  id: string | null;
}

function findProject(db: Db, ref: string): { id: string; name: string } | null {
  const all = db.select({ id: t.projects.id, name: t.projects.name }).from(t.projects).all();
  const byId = all.find((p) => p.id === ref);
  if (byId) return byId;
  const want = ref.trim().toLowerCase();
  const named = all.filter((p) => p.name.toLowerCase() === want);
  const part = named.length > 0 ? named : all.filter((p) => p.name.toLowerCase().includes(want));
  return part.length === 1 && part[0] ? part[0] : null;
}

async function scopeOf(
  ctx: MasterContext,
  scope: MasterMemoryScope,
  of: string | undefined,
): Promise<{ scopeId: string | null; scopeName: string | null }> {
  if (scope === 'install') return { scopeId: null, scopeName: null };
  if (!of) {
    throw new ToolRefusal(
      `Say which ${scope} with of: ${scope === 'project' ? 'its name or id' : 'the session’s id'}.`,
    );
  }
  if (scope === 'project') {
    const p = findProject(ctx.db, of);
    if (!p) {
      throw new ToolRefusal(`No one project is called "${of}"; give its id from list_projects.`);
    }
    return { scopeId: p.id, scopeName: p.name };
  }
  const f = await resolveSession(ctx, of);
  return { scopeId: f.board ?? f.hosted?.id ?? of, scopeName: f.row.title };
}

/** The id a session's memories are kept under: the board's id, else the hosted one. */
export const sessionKey = (f: { board: string | null; hosted: { id: string } | null }) =>
  f.board ?? f.hosted?.id ?? null;

const forModel = (m: MasterMemory) => ({
  id: m.id,
  kind: m.kind,
  about: scopeWords(m),
  text: m.text,
  ...(m.pinned ? { pinned: true } : {}),
  ...(m.source === 'session' ? { from: m.sourceTitle } : {}),
});

const ID = z.string().min(1).max(200);

/** remember, recall and forget, bound to one answer; none when masterMemory is off. */
export function memoryTools(ctx: MasterContext): MasterTool[] {
  if (!memoryOn(ctx.db)) return [];
  return [
    {
      name: 'remember',
      summary: 'remember a preference, fact, decision or note (a rule after the owner’s Keep)',
      description:
        'Keep a short memory for later conversations. Call it when the owner states a preference, a decision or a correction. kind: preference, fact, decision, rule (a standing instruction about how you work: the owner keeps it with a press), note. scope: install (everywhere), project or session, with of: the project’s name or the session’s id. text: at most 500 characters, in the owner’s terms. from: the session whose words these are, only with kind note. Secrets are refused.',
      readOnly: false,
      acts: true,
      input: {
        kind: z.enum(MEMORY_KINDS),
        scope: z.enum(MEMORY_SCOPES),
        of: z.string().min(1).max(200).optional(),
        text: z.string().min(1).max(MEMORY_MAX),
        from: ID.optional(),
      },
      run: async (args) => {
        const a = args as {
          kind: MasterMemoryKind;
          scope: MasterMemoryScope;
          of?: string;
          text: string;
          from?: string;
        };
        const refusal = memoryRefusal(a.text);
        if (refusal) throw new ToolRefusal(refusal);
        const text = oneLine(a.text);
        let source: MasterMemorySource = 'chat';
        let sourceId: string | null = null;
        let sourceTitle: string | null = null;
        if (a.from) {
          if (a.kind !== 'note') throw new ToolRefusal(SESSION_NOTE);
          const f = await resolveSession(ctx, a.from);
          source = 'session';
          sourceId = sessionKey(f) ?? a.from;
          sourceTitle = f.row.title;
        } else if (repeatsRead(text, ctx.read ?? [])) {
          throw new ToolRefusal(SESSION_NOTE);
        }
        if (a.kind === 'rule' && (neverInText(text) || WIDENING.test(text))) {
          throw new ToolRefusal(
            'A rule cannot widen what the master may do: the never list and the cards are Vitrine’s code, not memories. Nothing was kept.',
          );
        }
        const { scopeId, scopeName } = await scopeOf(ctx, a.scope, a.of);
        const memory: CardMemory = {
          id: null,
          kind: a.kind,
          scope: a.scope,
          scopeId,
          scopeName,
          text,
          source,
          sourceId,
          sourceTitle,
          fromMessageId: ctx.message.id,
        };
        const now = ctx.now();
        if (a.kind === 'rule') {
          const card = addCard(ctx.db, {
            messageId: ctx.message.id,
            kind: 'remember',
            state: 'open',
            payload: { target: null, memory },
            why: 'a rule is kept only when you press Keep',
            now,
          });
          ctx.changed();
          return {
            card: card.id,
            words:
              'A rule is kept only when the owner presses Keep on its card; nothing is kept yet.',
          };
        }
        const kept = addMemory(ctx.db, memory, now);
        addCard(ctx.db, {
          messageId: ctx.message.id,
          kind: 'remember',
          state: 'done',
          decidedBy: 'asked-now',
          outcome: 'Remembered.',
          payload: { target: null, memory: { ...memory, id: kept.id } },
          now,
        });
        ctx.changed();
        return { remembered: kept.id, words: 'Remembered; the owner sees it with Undo.' };
      },
    },
    {
      name: 'recall',
      summary: 'recall what you remember about something',
      description:
        'Find memories by words, the best matches first, at most 10. query: the words (at most 200 characters). scope: install, project or session, with of: the project’s name or the session’s id, to look only there. Call it when the owner refers to something earlier or a decision may already exist.',
      // Not a read of what others wrote: memories are the owner's and the master's own.
      readOnly: false,
      acts: false,
      input: {
        query: z.string().min(1).max(QUERY_MAX),
        scope: z.enum(MEMORY_SCOPES).optional(),
        of: z.string().min(1).max(200).optional(),
      },
      run: async (args) => {
        const a = args as { query: string; scope?: MasterMemoryScope; of?: string };
        const where = a.scope ? await scopeOf(ctx, a.scope, a.of) : null;
        const found = recallMemories(ctx.db, a.query, ctx.now(), {
          ...(a.scope ? { scope: a.scope } : {}),
          ...(where?.scopeId ? { scopeId: where.scopeId } : {}),
        });
        ctx.message.steps.push({ tool: 'recall', subject: clip(a.query, 60), count: found.length });
        return found.length > 0
          ? { memories: found.map(forModel) }
          : { memories: [], words: 'Nothing kept matches those words.' };
      },
    },
    {
      name: 'forget',
      summary: 'forget a memory',
      description:
        'Forget one memory for good, with its earlier versions. id: from the index or recall. "Forget that" means the memory just kept or named.',
      readOnly: false,
      acts: true,
      input: { id: ID },
      run: async (args) => {
        const { id } = args as { id: string };
        const m = getMemory(ctx.db, id);
        if (!m || !deleteMemory(ctx.db, id)) {
          throw new ToolRefusal(`No memory ${id}; recall finds memories by their words.`);
        }
        ctx.message.steps.push({ tool: 'forget', subject: clip(m.text, 60), count: 1 });
        ctx.changed();
        return { forgotten: id, text: m.text };
      },
    },
  ];
}

/** A rule's Keep, pressed: kept now, or why not. The card was taken for the press. */
export function keepRule(
  db: Db,
  card: StoredCard,
  now: number,
): { state: 'done' | 'stale' | 'failed'; outcome: string } {
  const m = card.payload.memory;
  let out: { state: 'done' | 'stale' | 'failed'; outcome: string };
  if (!m) out = { state: 'failed', outcome: 'There is nothing to keep.' };
  else if (!memoryOn(db)) out = { state: 'stale', outcome: MEMORY_OFF };
  else {
    const refusal = memoryRefusal(m.text);
    if (refusal) out = { state: 'failed', outcome: refusal };
    else {
      const kept = addMemory(db, m, now);
      updateCard(db, card.id, { payload: { ...card.payload, memory: { ...m, id: kept.id } } });
      out = { state: 'done', outcome: 'Kept.' };
    }
  }
  updateCard(db, card.id, {
    state: out.state,
    outcome: out.outcome,
    decidedAt: now,
    decidedBy: 'press',
  });
  return out;
}
