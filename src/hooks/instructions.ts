// The Vitrine block in Claude Code's global instructions (~/.claude/CLAUDE.md), from
// instructions.md. A part of it that only fits an install with a feature on is marked in
// instructions.md, `<!-- if vault -->...<!-- end vault -->`, and is in the block only while that
// feature is on; the markers never are. The features: the vault (`vault`), the mailboxes
// (`mailboxes`: the setting, with the vault on), the heavy slot (its config's `enabled`),
// improvements (`improvements`), the question tool (`questionTool`) and Composio's apps
// (`composio`).
// install.sh writes the block through blockText (its inline script requires this file, so it
// imports nothing but Node's own modules); a switch of one of them rewrites a block that is there
// through refreshBlock (src/hooks/follow-settings.ts).
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';

export const BLOCK_START = '<!-- vitrine:start (managed by vitrine/install.sh) -->';
export const BLOCK_END = '<!-- vitrine:end -->';

/** The features a marked part follows, by the name in its markers. */
export interface BlockFlags {
  vault: boolean;
  /** Reading mailboxes: the `mailboxes` setting, and the vault on (mailboxes live in it). */
  mailboxes: boolean;
  slot: boolean;
  improvements: boolean;
  questionTool: boolean;
  /** Composio's apps as tools of the vitrine MCP server: the `composio` setting. */
  composio: boolean;
}

/** Every marked part in: what an unknown name gets too. */
export const ALL_ON: BlockFlags = {
  vault: true,
  mailboxes: true,
  slot: true,
  improvements: true,
  questionTool: true,
  composio: true,
};

/** Every marked part out. */
export const ALL_OFF: BlockFlags = {
  vault: false,
  mailboxes: false,
  slot: false,
  improvements: false,
  questionTool: false,
  composio: false,
};

const MARKED = /<!-- if (\w+) -->([\s\S]*?)<!-- end \1 -->/g;

/** instructions.md as the block holds it: each marked part kept while its setting is on. */
export function instructionsBody(source: string, flags: BlockFlags): string {
  const on: Partial<Record<string, boolean>> = { ...flags };
  // A name no setting answers keeps its part: only a known setting that is off takes one out.
  return source.replace(MARKED, (_, name: string, part: string) =>
    on[name] === false ? '' : part,
  );
}

const quote = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const blockPattern = () =>
  new RegExp(`\\n*${quote(BLOCK_START)}[\\s\\S]*?${quote(BLOCK_END)}\\n?`, 'g');

/** Whether the instructions text holds Vitrine's block. */
export const hasBlock = (text: string): boolean => blockPattern().test(text);

/**
 * The instructions text with the block added or replaced (`add`) or taken out (`remove`), and
 * what that did: added, updated, removed, or null when the text stays the same.
 */
export function blockText(
  text: string,
  action: 'add' | 'remove',
  body: string,
): { text: string; did: 'added' | 'updated' | 'removed' | null } {
  const block = blockPattern();
  const rest = text.replace(block, '\n').replace(/\n+$/, '');
  const had = text.replace(block, '') !== text;
  let next = text;
  if (action === 'add') {
    next = `${rest ? `${rest}\n\n` : ''}${BLOCK_START}\n${body.replace(/\n*$/, '\n')}${BLOCK_END}\n`;
  } else if (had) {
    next = rest ? `${rest}\n` : '';
  }
  if (next === text) return { text, did: null };
  return { text: next, did: action === 'add' ? (had ? 'updated' : 'added') : 'removed' };
}

/**
 * Rewrites the block of the instructions file `memory` from `source` (instructions.md) with
 * `flags`, only when the block is there: an install made with --no-instructions stays without
 * one. True when the file changed.
 */
export function refreshBlock(memory: string, source: string, flags: BlockFlags): boolean {
  if (!existsSync(memory) || !existsSync(source)) return false;
  const target = realpathSync(memory);
  const text = readFileSync(target, 'utf8');
  if (!hasBlock(text)) return false;
  const next = blockText(text, 'add', instructionsBody(readFileSync(source, 'utf8'), flags));
  if (next.did === null) return false;
  writeFileSync(target, next.text);
  return true;
}
