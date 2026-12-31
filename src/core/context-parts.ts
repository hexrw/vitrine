// What fills a session's context, read from Claude Code's own answer (the Agent SDK's
// getContextUsage; docs/sessions.md, "What fills the context"). Its rows are told apart by their id
// and kind; a Claude Code from before those by their English name. A row nobody knows goes to
// "other", tools it has not loaded (deferred) take no room and are left out. The answer comes from
// another program, so every field is checked. Nothing is read or asked here.
import type { ContextPart, ContextPartKey } from '../shared/types.ts';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
const count = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0;

/** The order they are drawn in. */
export const PART_ORDER: readonly ContextPartKey[] = [
  'system',
  'tools',
  'mcp',
  'agents',
  'skills',
  'memory',
  'messages',
  'results',
  'other',
  'reserve',
  'free',
];

const BY_ID: Record<string, ContextPartKey | null> = {
  system_prompt: 'system',
  system_tools: 'tools',
  mcp_tools: 'mcp',
  mcp_instructions: 'mcp',
  custom_agents: 'agents',
  skills: 'skills',
  memory_files: 'memory',
  messages: 'messages',
  autocompact_buffer: 'reserve',
  compact_buffer: 'reserve',
  free_space: 'free',
  // Out of the window until they are loaded.
  mcp_tools_deferred: null,
  system_tools_deferred: null,
};

/** The names of a Claude Code that sent no ids. */
const BY_NAME: readonly [RegExp, ContextPartKey | null][] = [
  [/deferred/i, null],
  [/^system prompt/i, 'system'],
  [/^system tools/i, 'tools'],
  [/^mcp/i, 'mcp'],
  [/agents/i, 'agents'],
  [/^memory/i, 'memory'],
  [/^skills/i, 'skills'],
  [/^messages/i, 'messages'],
  [/buffer/i, 'reserve'],
  [/^free/i, 'free'],
];

function partOf(row: Obj): ContextPartKey | null {
  if (row.kind === 'deferred' || row.isDeferred === true) return null;
  const id = typeof row.id === 'string' ? row.id : '';
  if (Object.hasOwn(BY_ID, id)) return BY_ID[id] ?? null;
  if (row.kind === 'free') return 'free';
  if (row.kind === 'buffer') return 'reserve';
  const name = typeof row.name === 'string' ? row.name : '';
  const known = BY_NAME.find(([pattern]) => pattern.test(name));
  return known ? known[1] : 'other';
}

export interface ContextRead {
  parts: ContextPart[];
  total: number;
  window: number;
  split: boolean;
}

/** The parts, or null for an answer that says none. */
export function contextParts(answer: unknown): ContextRead | null {
  const said = obj(answer);
  if (!said || !Array.isArray(said.categories)) return null;
  const sums = new Map<ContextPartKey, number>();
  const add = (key: ContextPartKey, tokens: number) =>
    sums.set(key, Math.max(0, (sums.get(key) ?? 0) + tokens));
  for (const raw of said.categories) {
    const row = obj(raw);
    const key = row && partOf(row);
    if (row && key) add(key, count(row.tokens));
  }
  const window = count(said.rawMaxTokens) || count(said.maxTokens);
  const used = () =>
    [...sums].reduce((n, [key, v]) => (key === 'free' || key === 'reserve' ? n : n + v), 0);
  const total = count(said.totalTokens) || used();
  if (total === 0 || window === 0) return null;
  // The parts are Claude Code's estimates and the total the API's count. What they are over by
  // comes off the messages, the roughest of them; what they leave out belongs to none.
  const over = used() - total;
  if (over > 0) add('messages', -Math.min(over, sums.get('messages') ?? 0));
  else if (over < 0) add('other', -over);
  // Tool results are counted among the messages; told apart when it says how many.
  const breakdown = obj(said.messageBreakdown);
  const split = breakdown !== null && typeof breakdown.toolResultTokens === 'number';
  if (split) {
    const results = Math.min(count(breakdown.toolResultTokens), sums.get('messages') ?? 0);
    add('messages', -results);
    add('results', results);
  }
  if (!sums.has('free')) add('free', window - total - (sums.get('reserve') ?? 0));
  return {
    parts: PART_ORDER.flatMap((key) => {
      const tokens = sums.get(key) ?? 0;
      return tokens > 0 ? [{ key, tokens }] : [];
    }),
    total: used(),
    window,
    split,
  };
}
