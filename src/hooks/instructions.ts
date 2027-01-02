// The block Vitrine kept in Claude Code's global instructions (~/.claude/CLAUDE.md) before its hooks
// carried the text (src/hooks/instructions-note.ts): found, taken out, and written again only for
// `vitrine instructions --as-block`. What stands outside the two markers is the person's own and
// stays byte for byte; a block whose markers were changed by hand is left alone. install.sh requires
// this file by itself, to plan and for its uninstall, so it imports nothing but Node's own modules.
// Files are read and written as latin1, which keeps every byte of a text this does not understand.
import {
  chmodSync,
  existsSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';

export const BLOCK_START = '<!-- vitrine:start (managed by vitrine/install.sh) -->';
export const BLOCK_END = '<!-- vitrine:end -->';

/** `whole`: one block between its own markers. `changed`: markers are there, but not as written. */
export type BlockState = 'none' | 'whole' | 'changed';

const count = (text: string, part: string) => text.split(part).length - 1;

export function blockState(text: string): BlockState {
  const markers = text.match(/<!--\s*vitrine:(start|end)\b/gi)?.length ?? 0;
  if (markers === 0) return 'none';
  const whole =
    markers === 2 &&
    count(text, BLOCK_START) === 1 &&
    count(text, BLOCK_END) === 1 &&
    text.indexOf(BLOCK_START) < text.indexOf(BLOCK_END);
  return whole ? 'whole' : 'changed';
}

/** What stands before and after a whole block, the line end that closes it counted as the block's. */
function around(text: string): [string, string] {
  const end = text.indexOf(BLOCK_END) + BLOCK_END.length;
  const close = /^\r?\n/.exec(text.slice(end))?.[0].length ?? 0;
  return [text.slice(0, text.indexOf(BLOCK_START)), text.slice(end + close)];
}

/** The text without its block: with a whole one only, else the text as it is. */
export function withoutBlock(text: string): string {
  if (blockState(text) !== 'whole') return text;
  const [before, after] = around(text);
  // At the end of a file the block was written after an empty line, which goes with it.
  return after === '' ? before.replace(/(\r?\n)\r?\n$/, '$1') : before + after;
}

/** The text with a block that holds `body`: in the place of the one there, else at the end. */
export function withBlock(text: string, body: string): string {
  const state = blockState(text);
  if (state === 'changed') return text;
  const block = `${BLOCK_START}\n${body.trimEnd()}\n${BLOCK_END}\n`;
  if (state === 'whole') {
    const [before, after] = around(text);
    return before + block + after;
  }
  const gap = text === '' ? '' : text.endsWith('\n') ? '\n' : '\n\n';
  return text + gap + block;
}

/** A file as it is; empty when there is none. */
const bytes = (path: string) => (existsSync(path) ? readFileSync(path, 'latin1') : '');

/** Whether the instructions file holds a block, and whether it is as it was written. */
export const blockIn = (memory: string): BlockState => blockState(bytes(memory));

/**
 * Writes a file of the person's setup through one beside it and a rename; a link stays a link. The
 * one beside it is this account's alone until it gets the mode of the file it replaces.
 */
export function replaceFile(path: string, text: string, encoding: BufferEncoding): void {
  const there = existsSync(path);
  const target = there ? realpathSync(path) : path;
  const temp = `${target}.vitrine-${process.pid}.tmp`;
  writeFileSync(temp, text, there ? { encoding, mode: 0o600 } : { encoding });
  if (there) chmodSync(temp, statSync(target).mode & 0o7777);
  renameSync(temp, target);
}

/**
 * Keeps the file as it is now beside it (beside the file a link points at), and says where. A copy
 * made earlier is never written over: the next one gets a number, unless it holds the same.
 */
function keepCopy(memory: string): string {
  const now = bytes(memory);
  const first = `${realpathSync(memory)}.vitrine-backup`;
  let copy = first;
  for (let n = 2; existsSync(copy) && bytes(copy) !== now; n++) copy = `${first}-${n}`;
  if (!existsSync(copy)) {
    writeFileSync(copy, now, { encoding: 'latin1', mode: statSync(memory).mode & 0o7777 });
  }
  return copy;
}

export interface BlockEdit {
  /** What was there; only a `whole` block is ever touched. */
  state: BlockState;
  changed: boolean;
  /** The copy of the file made before the change. */
  copy: string | null;
}

/** Takes the block out of the instructions file; `copy` keeps the file as it was beside it first. */
export function takeOutBlock(
  memory: string,
  { copy = true, dryRun = false }: { copy?: boolean; dryRun?: boolean } = {},
): BlockEdit {
  const state = blockIn(memory);
  if (state !== 'whole') return { state, changed: false, copy: null };
  if (dryRun) return { state, changed: true, copy: null };
  const kept = copy ? keepCopy(memory) : null;
  replaceFile(memory, withoutBlock(bytes(memory)), 'latin1');
  return { state, changed: true, copy: kept };
}

/** Writes the block that holds `body`; true when the file changed. */
export function putBlock(memory: string, body: string): boolean {
  const text = bytes(memory);
  const next = withBlock(text, Buffer.from(body, 'utf8').toString('latin1'));
  if (next === text) return false;
  replaceFile(memory, next, 'latin1');
  return true;
}
