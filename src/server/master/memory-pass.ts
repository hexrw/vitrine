// The closing pass (docs/master.md, "Memory"): when a conversation closes (New conversation, or
// the sweep for one closed but not yet read), one short turn on the cheapest model, with no tools,
// reads the owner's words and the master's answers and proposes up to three notes, kept with
// source "conversation". What sessions wrote (the watch's notes) is left out of what it reads.
// Its cost is added to the conversation's. Off with masterMemory or masterMemoryNotes.
import { mkdirSync } from 'node:fs';
import { and, eq, gte } from 'drizzle-orm';
import type { ClaudeCheck } from '../../core/agent/claude.ts';
import { type AgentSdk, agentEnv, startTurn } from '../../core/agent/driver.ts';
import type { Db } from '../../core/db.ts';
import { clip, redact } from '../../core/redact.ts';
import * as t from '../../core/schema.ts';
import { secret } from '../../core/secrets.ts';
import { getSettings } from '../../core/settings.ts';
import { addMemory, listMemories, memoryOn, memoryRefusal } from './memory.ts';
import { getConversation, messagesOf, updateConversation } from './store.ts';

export const PASS_NOTES = 3;
export const PASS_MODEL = 'haiku';
/** What one pass may cost at most, list price; it is about $0.001. */
const PASS_USD = 0.02;
/** The conversation as the pass reads it: its newest part, about 2,000 tokens. */
const READ_CHARS = 8000;
const LINE_CHARS = 600;
/** Memories listed so it does not propose them again. */
const KEPT_LISTED = 20;

const SYSTEM = [
  'You read one conversation between the owner of a set of Claude Code sessions and the master agent that manages those sessions for them.',
  'Propose at most three short notes worth keeping for later conversations: the owner’s preferences, decisions and facts about their work, in plain words, each under 300 characters.',
  'Leave out what is already kept (listed), passing details, what sessions wrote, and anything secret.',
  'Leave out what the owner asked to forget, and that they asked: a forgotten memory leaves no note behind.',
  'Answer only with the notes, one a line, each starting with "- ", or with the word NONE.',
].join('\n');

export interface PassDeps {
  db: Db;
  sdk: () => Promise<AgentSdk>;
  claude: () => Promise<ClaudeCheck>;
  folder: string;
  now: () => number;
  log?: (line: string) => void;
}

/** Closed conversations active since `since` that the pass has not read yet, at most `n`. */
export function closedUnread(db: Db, since: number, n: number): string[] {
  const c = t.masterConversations;
  return db
    .select({ id: c.id })
    .from(c)
    .where(and(eq(c.state, 'closed'), gte(c.activeAt, since)))
    .limit(n)
    .all()
    .map((r) => r.id);
}

/** The notes in an answer: lines starting with "- ", each one a memory could hold. */
export function notesOf(answer: string): string[] {
  const out: string[] = [];
  for (const line of answer.split('\n')) {
    const m = /^\s*[-*•]\s+(.+)$/.exec(line);
    const text = m?.[1]?.trim();
    if (text && !memoryRefusal(text) && !out.includes(text)) out.push(text);
    if (out.length === PASS_NOTES) break;
  }
  return out;
}

/** Reads one closed conversation once; returns the notes kept and its cost, or null when skipped. */
export async function closingPass(
  deps: PassDeps,
  conversationId: string,
): Promise<{ notes: number; costUsd: number } | null> {
  const { db } = deps;
  const conversation = getConversation(db, conversationId);
  if (conversation?.state !== 'closed') return null;
  updateConversation(db, conversationId, { state: 'noted' });
  if (!memoryOn(db) || getSettings(db).masterMemoryNotes === false) return null;
  const said = messagesOf(db, conversationId)
    .filter((m) => (m.role === 'owner' && !m.direct) || (m.role === 'master' && m.text.trim()))
    .map((m) => `${m.role === 'owner' ? 'Owner' : 'Master'}: ${clip(redact(m.text), LINE_CHARS)}`);
  if (!said.some((line) => line.startsWith('Owner:'))) return null;
  let read = said.join('\n');
  if (read.length > READ_CHARS) read = `…${read.slice(-READ_CHARS)}`;
  const kept = listMemories(db)
    .slice(0, KEPT_LISTED)
    .map((m) => `- ${clip(m.text, 200)}`);
  const prompt = [
    'Already kept:',
    kept.length > 0 ? kept.join('\n') : '(nothing)',
    '',
    'The conversation:',
    read,
  ].join('\n');

  const claude = await deps.claude();
  if (!claude.ok) return null;
  const sdk = await deps.sdk();
  mkdirSync(deps.folder, { recursive: true, mode: 0o700 });
  const turn = startTurn({
    sdk,
    claude: claude.path,
    cwd: deps.folder,
    prompt,
    resume: null,
    systemPrompt: SYSTEM,
    model: PASS_MODEL,
    effort: 'low',
    server: 'vitrine',
    tools: [],
    maxTurns: 1,
    maxBudgetUsd: PASS_USD,
    env: agentEnv(process.env, secret('anthropicApiKey') ?? null),
    ...(deps.log ? { stderr: deps.log } : {}),
  });
  let answer = '';
  let costUsd = 0;
  try {
    for await (const event of turn) {
      if (event.t === 'text') answer += event.text;
      else if (event.t === 'result') {
        costUsd = event.totalCostUsd ?? 0;
        if (!answer.trim() && event.text) answer = event.text;
      }
    }
  } finally {
    turn.close();
  }
  const now = deps.now();
  const notes = notesOf(answer);
  for (const text of notes) {
    addMemory(
      db,
      {
        kind: 'note',
        scope: 'install',
        scopeId: null,
        scopeName: null,
        text,
        source: 'conversation',
        sourceId: conversationId,
      },
      now,
    );
  }
  const after = getConversation(db, conversationId);
  if (after) updateConversation(db, conversationId, { costUsd: after.costUsd + costUsd });
  return { notes: notes.length, costUsd };
}
