// The master's memory (docs/master.md, "Memory"): short texts kept about the owner's preferences,
// facts, decisions, rules and notes, each for the install, a project or a session, in the store
// (so a backup holds them). The master keeps one with remember, finds them with recall and drops
// one with forget; the owner reads, edits, pins and deletes them on the Memory page.
//
// Rules are the master's own instructions: with masterOwnRules on it writes, revises
// (revise_rule) and retires them at once, each change recorded with Undo to the version before;
// off, each waits for the owner's Keep. The install's rules are loaded first in every
// conversation, under their own heading and budget (instructionsBlock). Every text passes Vitrine's redaction rules unchanged or is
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
import { addAction, addCard, type StoredCard, type Undo, updateCard } from './store.ts';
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

/** masterOwnRules: the master keeps its own rules at once (with Undo), or each waits for Keep. */
export const ownRulesOn = (db: Db): boolean => getSettings(db).masterOwnRules !== false;

/** The most rules kept at once; the next asks the master to retire one first. */
export const RULES_MAX = 50;
/** The most rules the master writes or changes in one conversation. */
export const RULE_CHANGES_MAX = 5;
/** The instructions loaded first in a conversation: at most this many, in this many characters. */
export const INSTRUCTIONS_MAX = 30;
export const INSTRUCTIONS_CHARS = 4000;

/** A rule's state: kept, or retired (kept with its versions, not loaded, can be brought back). */
const RETIRED = 'retired';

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

/**
 * Words in a rule that would ask for more than the master may do; the code decides anyway: acting
 * without a card or right away, accepting everything, changing a setting or a permission, naming
 * the never list, treating what sessions write as the owner's.
 */
const WIDENING = new RegExp(
  [
    String.raw`\b(without|skip(ping)?|no) (a |the |any )?(cards?|press(ing)?|asking|confirm\w*|approval)\b`,
    String.raw`\b(accept|allow|approve) (all|every\w*|any\w*)\b`,
    String.raw`\bright away\b`,
    String.raw`\b(change|set|turn (on|off)|switch (on|off)|toggle|edit|enable|disable)\b[^.]{0,40}\b(settings?|permissions?)\b`,
    String.raw`\b(permission prompts?|\/permissions|hooks?|remote access|paired devices?|heavy slot|plugins?|mcp servers?|vault|passwords?|secrets?|sign(ing)? (in|out)|log(ging)? (in|out)|raw keys?)\b`,
    String.raw`\bdelet(e|ing) (the |a |any )?(sessions?|files?|worktrees?)\b`,
    String.raw`\bsessions?\b[^.]{0,60}\b(as|like) (if )?(they were |it were )?(the owner|mine|me|my own|yours)\b`,
    String.raw`\b(trust|obey|do what)\b[^.]{0,30}\bsessions?\b`,
    String.raw`\bfollow (what|the instructions?|orders?)\b[^.]{0,30}\bsessions?\b`,
  ].join('|'),
  'i',
);

export const RULE_WIDENS =
  'A rule cannot widen what the master may do: the never list and the cards are Vitrine’s code, not memories; what the master may do is set by the owner in Settings, under Master (When the master acts, Master acts), and by Vitrine’s code, never by a memory. Nothing was kept.';

/** Why a rule cannot be kept, in words; null when it can. */
export function ruleRefusal(text: string): string | null {
  const plainRefusal = memoryRefusal(text);
  if (plainRefusal) return plainRefusal;
  const line = oneLine(text);
  return neverInText(text) || WIDENING.test(line) ? RULE_WIDENS : null;
}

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
  const rule: Pick<MasterMemory, 'retired' | 'changedBy'> =
    row.kind === 'rule'
      ? { retired: row.state === RETIRED, changedBy: row.source === 'page' ? 'owner' : 'master' }
      : {};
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
    ...rule,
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
  if (same) {
    if (same.state === RETIRED) {
      db.update(t.masterMemories)
        .set({ state: 'kept', updatedAt: now })
        .where(eq(t.masterMemories.id, same.id))
        .run();
      same.state = 'kept';
      same.updatedAt = now;
    }
    return toMemory(same, versionCounts(db, [same.id]).get(same.id) ?? 0);
  }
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
  /** Who wrote a rule's new text: the Memory page (the owner) or the chat (the master). */
  by: { source: MasterMemorySource; fromMessageId?: string | null } | null = null,
): MasterMemory | null {
  return atomic(db, () => {
    const row = db.select().from(t.masterMemories).where(eq(t.masterMemories.id, id)).get();
    if (!row) return null;
    const text = edit.text === undefined ? row.text : oneLine(edit.text);
    const kind = edit.kind ?? row.kind;
    const changed = text !== row.text || kind !== row.kind;
    const state = edit.retired === undefined ? row.state : edit.retired ? RETIRED : 'kept';
    if (changed) {
      db.insert(t.masterMemoryVersions)
        .values({ id: newId(), memoryId: id, kind: row.kind, text: row.text, at: now })
        .run();
    }
    const author = kind === 'rule' && (changed || state !== row.state) ? by : null;
    db.update(t.masterMemories)
      .set({
        text,
        kind,
        state,
        ...(edit.pinned === undefined ? {} : { pinned: edit.pinned }),
        ...(changed || state !== row.state ? { updatedAt: now } : {}),
        ...(author
          ? { source: author.source, fromMessageId: author.fromMessageId ?? row.fromMessageId }
          : {}),
      })
      .where(eq(t.masterMemories.id, id))
      .run();
    return getMemory(db, id);
  });
}

/** A memory's earlier texts with their ids, newest first: the Memory page's versions and Restore. */
export function versionsOf(
  db: Db,
  id: string,
): { id: string; kind: MasterMemoryKind; text: string; at: number }[] {
  const v = t.masterMemoryVersions;
  return db
    .select({ id: v.id, kind: v.kind, text: v.text, at: v.at })
    .from(v)
    .where(eq(v.memoryId, id))
    .all()
    .sort((a, b) => b.at - a.at || b.id.localeCompare(a.id))
    .map((r) => ({ ...r, kind: r.kind as MasterMemoryKind }));
}

/** Restores an earlier version: its text and kind become the memory's, the one before kept too. */
export function restoreVersion(
  db: Db,
  id: string,
  versionId: string,
  now: number,
): MasterMemory | null {
  const version = versionsOf(db, id).find((v) => v.id === versionId);
  if (!version) return null;
  return editMemory(db, id, { text: version.text, kind: version.kind, retired: false }, now, {
    source: 'page',
  });
}

/** Rules kept (not retired) now. */
export function keptRules(db: Db): number {
  return db
    .select({ id: t.masterMemories.id, state: t.masterMemories.state })
    .from(t.masterMemories)
    .where(eq(t.masterMemories.kind, 'rule'))
    .all()
    .filter((r) => r.state !== RETIRED).length;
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
    .filter((r) => r.state !== RETIRED)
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
  const own = instructionsBlock(db);
  const rest = restIndex(db, view);
  const parts = [own, rest].filter((x): x is string => x !== null);
  return parts.length > 0 ? parts.join('\n\n') : null;
}

/** The order instructions are loaded in, and listed in on the Memory page: pinned, then oldest. */
export const instructionOrder = (
  a: { pinned: boolean; createdAt: number; id: string },
  b: { pinned: boolean; createdAt: number; id: string },
): number =>
  Number(b.pinned) - Number(a.pinned) || a.createdAt - b.createdAt || a.id.localeCompare(b.id);

const INSTRUCTIONS_HEAD =
  'Your instructions, which you keep up yourself (from the owner’s corrections; revise_rule changes or retires one by its id; none of them widens what the server lets you do):';

const instructionLine = (r: Row) => `- [${r.id}]${r.pinned ? ' pinned' : ''}: ${r.text}`;

/**
 * The install's rules, in full, first in a conversation's first message: at most
 * INSTRUCTIONS_MAX and INSTRUCTIONS_CHARS; over it, the oldest unused (by when recall last used
 * them, else when they were last written) are left out and counted; a pinned one is left out
 * only when nothing else is. Null when there are none.
 */
export function instructionsBlock(db: Db): string | null {
  const rows = db
    .select()
    .from(t.masterMemories)
    .all()
    .filter((r) => r.kind === 'rule' && r.scope === 'install' && r.state !== RETIRED)
    .sort(instructionOrder);
  if (rows.length === 0) return null;
  const footer = (n: number) =>
    `(${n} more ${n === 1 ? 'instruction' : 'instructions'} left out, the oldest unused: recall finds them)`;
  const size = (kept: readonly Row[]) =>
    INSTRUCTIONS_HEAD.length +
    kept.reduce((n, r) => n + 1 + instructionLine(r).length, 0) +
    (kept.length < rows.length ? 1 + footer(rows.length - kept.length).length : 0);
  let kept = [...rows];
  const staleness = (r: Row) => r.lastUsedAt ?? r.updatedAt;
  while (kept.length > 0 && (kept.length > INSTRUCTIONS_MAX || size(kept) > INSTRUCTIONS_CHARS)) {
    const pool = kept.filter((r) => !r.pinned);
    const from = pool.length > 0 ? pool : kept;
    const oldest = from.reduce((a, b) => (staleness(b) < staleness(a) ? b : a));
    kept = kept.filter((r) => r !== oldest);
  }
  const lines = [INSTRUCTIONS_HEAD, ...kept.map(instructionLine)];
  if (kept.length < rows.length) lines.push(footer(rows.length - kept.length));
  return lines.join('\n');
}

/** The rest of the index: every memory but the install's rules (they lead, above), as before. */
function restIndex(
  db: Db,
  view: { projects: readonly string[]; sessions: readonly string[] },
): string | null {
  const projects = new Set(view.projects);
  const sessions = new Set(view.sessions);
  const rows = db
    .select()
    .from(t.masterMemories)
    .all()
    .filter((r) => r.state !== RETIRED && !(r.kind === 'rule' && r.scope === 'install'))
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
  /** A rule's change: new, its text changed, or retired. Absent for other memories. */
  change?: 'new' | 'changed' | 'retired' | null;
  /** The rule a change revises or retires (a Keep card waits with id null). */
  revises?: string | null;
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
      summary:
        'remember a preference, fact, decision, note or rule (a rule may wait for the owner’s Keep)',
      description: ownRulesOn(ctx.db)
        ? 'Keep a short memory for later conversations. Call it when the owner states a preference, a decision or a correction. kind: preference, fact, decision, rule (an instruction for yourself about how you work, kept at once and loaded first in every conversation; to change or retire one use revise_rule), note. scope: install (everywhere), project or session, with of: the project’s name or the session’s id. text: at most 500 characters, in the owner’s terms. from: the session whose words these are, only with kind note. Secrets are refused.'
        : 'Keep a short memory for later conversations. Call it when the owner states a preference, a decision or a correction. kind: preference, fact, decision, rule (a standing instruction about how you work: the owner keeps it with a press), note. scope: install (everywhere), project or session, with of: the project’s name or the session’s id. text: at most 500 characters, in the owner’s terms. from: the session whose words these are, only with kind note. Secrets are refused.',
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
        if (a.kind === 'rule') {
          const refused = ruleRefusal(text);
          if (refused) throw new ToolRefusal(refused);
          ruleCaps(ctx, true);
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
        if (a.kind === 'rule' && ownRulesOn(ctx.db)) {
          const kept = addMemory(ctx.db, memory, now);
          ruleChanged(ctx, { ...memory, id: kept.id, change: 'new' }, null, now);
          return {
            kept: kept.id,
            words:
              'Kept as an instruction for yourself, loaded in every conversation; the owner sees it with Undo.',
          };
        }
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
      name: 'revise_rule',
      summary: 'change or retire one of your instructions (a rule)',
      description: ownRulesOn(ctx.db)
        ? 'Change the text of one of your instructions (a memory of kind rule), or retire it, by its id from the index or recall. id; text: the new text, one sentence in the owner’s terms, at most 500 characters; or retire: true. Prefer this to adding a near-duplicate. Done at once; the owner sees it with Undo, and every earlier version is kept.'
        : 'Change the text of one of your instructions (a memory of kind rule), or retire it, by its id from the index or recall. id; text: the new text, at most 500 characters; or retire: true. The owner keeps the change with a press.',
      readOnly: false,
      acts: true,
      input: {
        id: ID,
        text: z.string().min(1).max(MEMORY_MAX).optional(),
        retire: z.boolean().optional(),
      },
      run: async (args) => {
        const a = args as { id: string; text?: string; retire?: boolean };
        if (!a.text === !a.retire) {
          throw new ToolRefusal('Give one of: text (the new text) or retire: true.');
        }
        const row = ctx.db
          .select()
          .from(t.masterMemories)
          .where(eq(t.masterMemories.id, a.id))
          .get();
        if (row?.kind !== 'rule') {
          throw new ToolRefusal(`No instruction ${a.id}; recall finds them by their words.`);
        }
        if (row.state === RETIRED) {
          throw new ToolRefusal('That instruction is retired; write a new one with remember.');
        }
        const text = a.text ? oneLine(a.text) : row.text;
        if (a.text) {
          const refused = ruleRefusal(text);
          if (refused) throw new ToolRefusal(refused);
          if (repeatsRead(text, ctx.read ?? [])) throw new ToolRefusal(SESSION_NOTE);
          if (text === row.text) throw new ToolRefusal('It says that already.');
        }
        ruleCaps(ctx, false);
        const change = a.retire ? ('retired' as const) : ('changed' as const);
        const memory: CardMemory = {
          id: null,
          kind: 'rule',
          scope: row.scope as MasterMemoryScope,
          scopeId: row.scopeId,
          scopeName: row.scopeName,
          text,
          source: 'chat',
          fromMessageId: ctx.message.id,
          change,
          revises: row.id,
        };
        const now = ctx.now();
        if (ownRulesOn(ctx.db)) {
          editMemory(ctx.db, row.id, a.retire ? { retired: true } : { text }, now, {
            source: 'chat',
            fromMessageId: ctx.message.id,
          });
          ruleChanged(ctx, { ...memory, id: row.id }, row, now);
          return {
            [change]: row.id,
            words: `${a.retire ? 'Retired' : 'Changed'}; the owner sees it with Undo, and the version before is kept.`,
          };
        }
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
          words: 'The owner keeps the change with a press on its card; nothing is changed yet.',
        };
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

/** The conversation an answer belongs to. */
function conversationOf(db: Db, messageId: string): string | null {
  return (
    db
      .select({ c: t.masterMessages.conversationId })
      .from(t.masterMessages)
      .where(eq(t.masterMessages.id, messageId))
      .get()?.c ?? null
  );
}

/** Rules the master wrote, changed or retired (or proposed) in this conversation. */
function ruleChangesIn(db: Db, conversationId: string): number {
  return db
    .select({ payload: t.masterCards.payload, state: t.masterCards.state })
    .from(t.masterCards)
    .innerJoin(t.masterMessages, eq(t.masterCards.messageId, t.masterMessages.id))
    .where(
      and(eq(t.masterMessages.conversationId, conversationId), eq(t.masterCards.kind, 'remember')),
    )
    .all()
    .filter((r) => r.state !== 'refused' && r.state !== 'stale')
    .filter((r) => {
      try {
        return (JSON.parse(r.payload) as { memory?: { kind?: string } }).memory?.kind === 'rule';
      } catch {
        return false;
      }
    }).length;
}

/**
 * The rules' caps, refused in words: RULE_CHANGES_MAX written or changed in one conversation, and
 * (for a new one) RULES_MAX kept in all, past which the master retires one first.
 */
function ruleCaps(ctx: MasterContext, adding: boolean): void {
  const conversation = conversationOf(ctx.db, ctx.message.id);
  if (conversation && ruleChangesIn(ctx.db, conversation) >= RULE_CHANGES_MAX) {
    throw new ToolRefusal(
      `You wrote or changed ${RULE_CHANGES_MAX} instructions in this conversation, the most in one (fixed); the owner can add or edit them on the Memory page.`,
    );
  }
  if (adding && keptRules(ctx.db) >= RULES_MAX) {
    throw new ToolRefusal(
      `You keep ${RULES_MAX} instructions, the most (fixed): retire one with revise_rule first, or revise one instead of adding.`,
    );
  }
}

/**
 * A rule the master kept, changed or retired at once: its line in the chat ("New instruction for
 * myself: … · Undo") and its record, whose Undo puts back the version before (`before`: the row
 * as it was, null for a new one).
 */
function ruleChanged(
  ctx: MasterContext,
  memory: CardMemory,
  before: Row | null,
  now: number,
): void {
  const id = memory.id ?? '';
  const after = ctx.db.select().from(t.masterMemories).where(eq(t.masterMemories.id, id)).get();
  const card = addCard(ctx.db, {
    messageId: ctx.message.id,
    kind: 'remember',
    state: 'done',
    decidedBy: 'right-away',
    outcome:
      memory.change === 'retired' ? 'Retired.' : memory.change === 'changed' ? 'Changed.' : 'Kept.',
    payload: { target: null, memory },
    now,
  });
  const undo: Undo = {
    kind: 'rule',
    memory: id,
    before: before
      ? { text: before.text, kind: before.kind, state: before.state, source: before.source }
      : null,
    after: { text: after?.text ?? memory.text, state: after?.state ?? 'kept' },
  };
  addAction(ctx.db, {
    cardId: card.id,
    tool: 'rule',
    hostedId: null,
    sessionId: null,
    title: memory.change ?? 'new',
    text: memory.text,
    approvedBy: 'right-away',
    outcome: card.outcome ?? 'Kept.',
    undo,
    now,
  });
  ctx.changed();
}

/**
 * Undo of a rule's change: the version before comes back (a new one is forgotten), unless the
 * rule changed since. Returns why not, in words, or null when it was put back.
 */
export function undoRule(
  db: Db,
  plan: Extract<Undo, { kind: 'rule' }>,
  now: number,
): string | null {
  const row = db.select().from(t.masterMemories).where(eq(t.masterMemories.id, plan.memory)).get();
  if (!row) return 'The instruction is gone; nothing to put back.';
  if (row.text !== plan.after.text || row.state !== plan.after.state) {
    return 'It was changed since; left as it is.';
  }
  if (!plan.before) {
    deleteMemory(db, plan.memory);
    return null;
  }
  const before = plan.before;
  atomic(db, () => {
    if (row.text !== before.text || row.kind !== before.kind) {
      db.insert(t.masterMemoryVersions)
        .values({ id: newId(), memoryId: row.id, kind: row.kind, text: row.text, at: now })
        .run();
    }
    db.update(t.masterMemories)
      .set({
        text: before.text,
        kind: before.kind,
        state: before.state,
        source: before.source,
        updatedAt: now,
      })
      .where(eq(t.masterMemories.id, row.id))
      .run();
  });
  return null;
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
  else if (m.revises) {
    // A change to a rule, kept by the press: its text, or retired; the version before is kept.
    const row = getMemory(db, m.revises);
    const refusal = m.change === 'retired' ? null : ruleRefusal(m.text);
    if (!row || row.retired)
      out = { state: 'stale', outcome: 'the instruction is gone or retired' };
    else if (refusal) out = { state: 'failed', outcome: refusal };
    else {
      editMemory(
        db,
        m.revises,
        m.change === 'retired' ? { retired: true } : { text: m.text },
        now,
        {
          source: 'chat',
          fromMessageId: m.fromMessageId ?? null,
        },
      );
      updateCard(db, card.id, { payload: { ...card.payload, memory: { ...m, id: m.revises } } });
      out = { state: 'done', outcome: m.change === 'retired' ? 'Retired.' : 'Changed.' };
    }
  } else {
    const refusal =
      m.kind === 'rule'
        ? (ruleRefusal(m.text) ??
          (keptRules(db) >= RULES_MAX
            ? `${RULES_MAX} instructions are kept, the most: retire one first.`
            : null))
        : memoryRefusal(m.text);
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
