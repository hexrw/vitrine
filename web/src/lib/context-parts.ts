// What fills a session's context, as its page draws it: one bar, a legend with each part's tokens
// and share, the largest three in words, and a line of advice when skills or MCP tools take far more
// than is usual (docs/sessions.md, "What fills the context"). Every share is of the window, as in
// Claude Code's own /context. Plain data, no DOM.
import type { ContextPartKey, SessionCompactions, SessionContextParts } from '@shared/types';
import { ago, tokensWords } from './format';
import { CONTEXT_PARTS as WORDS } from './glossary-context-parts';

type Known = Extract<SessionContextParts, { known: true }>;

export interface PartRow {
  key: ContextPartKey;
  name: string;
  /** "41k". */
  tokens: string;
  /** Of the window, for the bar's width: 0 to 100. */
  share: number;
  /** "21%", or "<1%". */
  percent: string;
}

/** Past this share of the window, skills or MCP tools are far over what is usual. */
export const ADVICE_FROM = 15;
/** Room, and nothing that fills it. */
const ROOM: readonly ContextPartKey[] = ['reserve', 'free'];

const percentWords = (share: number): string =>
  share > 0 && share < 1 ? WORDS.under : `${Math.round(share)}%`;

/** The parts in the order they are drawn. */
export function partRows(read: Known): PartRow[] {
  return read.parts.map(({ key, tokens }) => {
    const share = Math.min(100, (tokens / read.window) * 100);
    return {
      key,
      name: key === 'messages' && !read.split ? WORDS.messagesWhole : WORDS.names[key],
      tokens: tokensWords(tokens),
      share,
      percent: percentWords(share),
    };
  });
}

/** "Most of it: tool results 21%, messages 13%, built-in tools 6%." Null with nothing in it. */
export function mostWords(rows: readonly PartRow[]): string | null {
  const top = rows
    .filter((row) => !ROOM.includes(row.key))
    .sort((a, b) => b.share - a.share)
    .slice(0, 3)
    // MCP stays as it is written.
    .map((row) => `${/^[A-Z]{2}/.test(row.name) ? row.name : lower(row.name)} ${row.percent}`);
  return top.length > 0 ? WORDS.most(top) : null;
}

const lower = (name: string): string => name.charAt(0).toLowerCase() + name.slice(1);

/** One line, about the larger of the two, or null while neither is far over what is usual. */
export function partAdvice(rows: readonly PartRow[]): string | null {
  const over = rows
    .filter((row) => (row.key === 'mcp' || row.key === 'skills') && row.share > ADVICE_FROM)
    .sort((a, b) => b.share - a.share)[0];
  if (!over) return null;
  return over.key === 'mcp' ? WORDS.advice.mcp(over.percent) : WORDS.advice.skills(over.percent);
}

/** "Compacted 3 times, last 2 h ago"; null for a session that never was. */
export const compactedWords = (
  compactions: SessionCompactions | null | undefined,
  now: number,
): string | null =>
  compactions && compactions.count > 0
    ? WORDS.compacted(compactions.count, compactions.atLeast === true, ago(compactions.lastAt, now))
    : null;
