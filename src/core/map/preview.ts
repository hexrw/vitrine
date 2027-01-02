// What a session shows on its card of the map from near (docs/map.md): its newest messages, cut to what
// a card holds, or the last rows of its terminal. Read from the transcript's end without the chat's
// reader, which keeps a few conversations only: a dozen cards would push the open chats' out of it.
import { statSync } from 'node:fs';
import type { ChatItem } from '../../shared/types.ts';
import { tailOf } from '../conversation.ts';
import { conversationText } from '../hosted.ts';
import { redact } from '../redact.ts';

/** Sessions shown live at once, in one page. */
export const MOST_PREVIEWS = 12;
/** Messages and calls of one. */
export const PREVIEW_ITEMS = 8;
/** A reading takes 0.3 to 3 ms with these, measured on transcripts of 25 MB. */
const LEAST = 64 << 10;
const MOST = 512 << 10;

const TEXT_CHARS = 2000;
const PROMPT_CHARS = 600;
const TARGET_CHARS = 300;
/** Enough for the count at a test run's end (web/src/lib/call-line.ts). */
const OUTPUT_CHARS = 400;
/** A card at its largest holds about so many rows; a longer row goes on in the next, up to here. */
const ROWS = 32;
const COLS = 200;

const FENCE = /^ {0,3}(```+|~~~+)/;

/** A text's last part, from a line's start; inside a code block that block is opened again. */
export function endOfText(text: string, max = TEXT_CHARS): string {
  if (text.length <= max) return text;
  const from = text.length - max;
  const line = text.indexOf('\n', from);
  // One long line: from a word's start.
  const start =
    line >= 0 && line < text.length - 1 ? line + 1 : text.indexOf(' ', from) + 1 || from;
  let open: string | null = null;
  for (const before of text.slice(0, start).split('\n')) {
    const fence = FENCE.exec(before)?.[1];
    if (!fence) continue;
    if (open === null) open = before;
    else if (fence[0] === open.trimStart()[0]) open = null;
  }
  return (open === null ? '' : `${open}\n`) + text.slice(start);
}

const startOf = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max).trimEnd()}\u2026`;

/**
 * What a text says last, without what is plainly a secret: a dozen sessions are in sight here at
 * once, and nobody chose to look at this one. A little more than is kept is looked through.
 */
export const saidLast = (text: string): string =>
  endOfText(redact(endOfText(text, 2 * TEXT_CHARS)));

/** What an item says on a card: no result, diff or picture, which only an opened one shows. */
export function previewItem(item: ChatItem): ChatItem {
  switch (item.kind) {
    case 'prompt':
      return { ...item, text: startOf(redact(item.text.slice(0, 2 * PROMPT_CHARS)), PROMPT_CHARS) };
    case 'text': {
      const { cut: _, ...rest } = item;
      return { ...rest, text: saidLast(item.text) };
    }
    case 'call':
      return {
        ...item,
        target: item.target && startOf(item.target, TARGET_CHARS),
        note: item.note && startOf(item.note, TARGET_CHARS),
        output: item.tool === 'bash' ? (item.output?.slice(-OUTPUT_CHARS) ?? null) : null,
        diff: null,
        body: null,
        todos: null,
        questions: null,
      };
    default:
      return item;
  }
}

/** Items that are no message on a card: a result whose call is further back, what a hook added. */
const counts = (item: ChatItem): boolean =>
  item.kind !== 'result' &&
  !(item.kind === 'note' && (item.note === 'context' || item.note === 'mode'));

/** The newest items of a transcript; null when it cannot be read. */
export const newestOf = (path: string): ChatItem[] | null =>
  tailOf(path, { items: PREVIEW_ITEMS, least: LEAST, most: MOST, counts });

interface Kept {
  size: number;
  mtimeMs: number;
  /** As the transcript has them, for telling what Claude writes now from what it finished. */
  items: readonly ChatItem[];
}

/** The newest items of the transcripts looked at, each read again only when its file changed. */
export class Tails {
  readonly #kept = new Map<string, Kept>();
  /** How often a transcript was read, for the tests. */
  reads = 0;

  /** Null when the file is not there. The same array as before when nothing changed. */
  of(path: string): readonly ChatItem[] | null {
    let now: { size: number; mtimeMs: number };
    try {
      now = statSync(path);
    } catch {
      this.#kept.delete(path);
      return null;
    }
    const was = this.#kept.get(path);
    if (was && was.size === now.size && was.mtimeMs === now.mtimeMs) return was.items;
    this.reads++;
    const items = newestOf(path);
    if (!items) return null;
    this.#kept.set(path, { size: now.size, mtimeMs: now.mtimeMs, items });
    return items;
  }

  /** Lets go of every transcript but these. */
  keepOnly(paths: ReadonlySet<string>): void {
    for (const path of this.#kept.keys()) if (!paths.has(path)) this.#kept.delete(path);
  }
}

/**
 * A screen's last rows, without Claude Code's own input box and what it writes under it: a card has
 * a box of its own, and without what is plainly a secret. Where that leaves nothing, the screen as
 * it is.
 */
export const screenPart = (text: string): string =>
  redact(
    (conversationText(text).trim() ? conversationText(text) : text)
      .trimEnd()
      .split('\n')
      .slice(-ROWS)
      .join('\n'),
  )
    .split('\n')
    .map((row) => row.slice(0, COLS).trimEnd())
    .join('\n');
