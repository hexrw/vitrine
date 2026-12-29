// The Vitrine block in Claude Code's global instructions (~/.claude/CLAUDE.md), in the form the
// `instructions` setting names: `full` from instructions.md, `short` from instructions-short.md
// (only what Vitrine's own features need a session to know), `off` no block at all. A part of
// either file that only fits an install with a feature on is marked there,
// `<!-- if vault -->...<!-- end vault -->`, and is in the block only while that feature is on; the
// markers never are. The features: the vault (`vault`), the mailboxes
// (`mailboxes`: the setting, with the vault on), the heavy slot (its config's `enabled`),
// improvements (`improvements`), the question tool (`questionTool`), Composio's apps
// (`composio`) and writing to the master (`masterTalk`, with the master on).
// install.sh writes the block through formText (its inline script requires this file, so it
// imports nothing but Node's own modules); a switch of one of them rewrites a block that is there
// through refreshBlock, and a change of the form writes or removes it through writeForm (both from
// src/hooks/follow-settings.ts).
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const BLOCK_START = '<!-- vitrine:start (managed by vitrine/install.sh) -->';
export const BLOCK_END = '<!-- vitrine:end -->';

/** The block's forms: the values of the `instructions` setting (src/shared/settings-registry.ts). */
export type BlockForm = 'full' | 'short' | 'off';

/** The files the forms are written from, in the checkout. */
export const FORM_FILES = { full: 'instructions.md', short: 'instructions-short.md' } as const;

/** The text of each form's file. */
export type BlockSources = Record<keyof typeof FORM_FILES, string>;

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
  /** Sessions may write to the master: `masterTalk`, with the master on. */
  masterTalk: boolean;
}

/** Every marked part in: what an unknown name gets too. */
export const ALL_ON: BlockFlags = {
  vault: true,
  mailboxes: true,
  slot: true,
  improvements: true,
  questionTool: true,
  composio: true,
  masterTalk: true,
};

/** Every marked part out. */
export const ALL_OFF: BlockFlags = {
  vault: false,
  mailboxes: false,
  slot: false,
  improvements: false,
  questionTool: false,
  composio: false,
  masterTalk: false,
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

/** The instructions text with the block in `form`, and what that did (blockText). */
export function formText(
  text: string,
  form: BlockForm,
  sources: BlockSources,
  flags: BlockFlags,
): ReturnType<typeof blockText> {
  return form === 'off'
    ? blockText(text, 'remove', '')
    : blockText(text, 'add', instructionsBody(sources[form], flags));
}

/** The forms' files of the checkout `root`. */
export const blockSources = (root: string): BlockSources => ({
  full: readFileSync(join(root, FORM_FILES.full), 'utf8'),
  short: readFileSync(join(root, FORM_FILES.short), 'utf8'),
});

const firstLine = (text: string) => text.trimStart().split('\n', 1)[0]?.trimEnd() ?? '';

/**
 * The form of the block an instructions text holds: `off` without one, `short` when it opens with
 * the short form's heading, else `full` (an older version's block too: there was only that one).
 */
export function formOfText(text: string, sources: BlockSources): BlockForm {
  const block = blockPattern().exec(text)?.[0];
  if (block === undefined) return 'off';
  const body = block.trimStart().slice(BLOCK_START.length);
  return firstLine(body) === firstLine(sources.short) ? 'short' : 'full';
}

/** Writes `memory` with the block in `form`; what that did, null when the file stays the same. */
export function writeForm(
  memory: string,
  root: string,
  form: BlockForm,
  flags: BlockFlags,
): ReturnType<typeof blockText>['did'] {
  const there = existsSync(memory);
  // A link stays a link: the file behind it is written.
  const target = there ? realpathSync(memory) : memory;
  const text = there ? readFileSync(target, 'utf8') : '';
  const next = formText(text, form, blockSources(root), flags);
  if (next.did !== null) writeFileSync(target, next.text);
  return next.did;
}

/**
 * Writes the block of the instructions file `memory` again, in `form` with `flags`, only when a
 * block is there: one the person took out by hand stays out until they choose a form or install
 * again. True when the file changed.
 */
export function refreshBlock(
  memory: string,
  root: string,
  form: BlockForm,
  flags: BlockFlags,
): boolean {
  if (form === 'off' || !existsSync(memory) || !hasBlock(readFileSync(memory, 'utf8'))) {
    return false;
  }
  return writeForm(memory, root, form, flags) !== null;
}

/**
 * `vitrine doctor`'s line: the form that is in `memory`, and the setting's when it differs. Null
 * `sources`: the checkout's files cannot be read, so only whether there is a block is known.
 */
export function blockLine(
  memory: string,
  text: string,
  sources: BlockSources | null,
  wanted: BlockForm,
): string {
  const here = sources ? formOfText(text, sources) : hasBlock(text) ? 'full' : 'off';
  const said = here === 'off' ? `off: no Vitrine block in ${memory}` : `${here} in ${memory}`;
  if (here === wanted) return said;
  const fix = wanted === 'off' ? 'takes it out' : 'writes it';
  return `${said}; the setting (instructions) is ${wanted}: ./install.sh ${fix}`;
}
