// What a session showed last as a few lines of plain text, for its tile on the map when all screens
// show (docs/map.md, "All screens"). The server makes them of a transcript's end for the tiles that
// stand still, and the page of what it follows for those that are live, so both look the same. Pure.
import { plainLine } from './plain-line.ts';
import type { ChatItem, MapStillLine } from './types.ts';

/** As much as the largest tile holds. */
const MOST_CHARS = 1600;
const MOST_LINES = 26;
const PROMPT_CHARS = 240;
const DID_CHARS = 120;

const FENCE = /^ {0,3}(```+|~~~+)/;

/** A text's lines without Markdown's marks; what stands in a code block as it is. */
function linesOf(text: string): string[] {
  const lines: string[] = [];
  let fence: string | null = null;
  for (const raw of text.split('\n')) {
    const mark = FENCE.exec(raw)?.[1];
    if (mark && (fence === null || mark[0] === fence)) {
      fence = fence === null ? (mark[0] ?? null) : null;
      continue;
    }
    const line = fence === null ? plainLine(raw) : raw.trimEnd();
    if (line) lines.push(line);
  }
  return lines;
}

const short = (text: string, max: number): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`;
};

/** One item as lines, newest last; none for what says nothing at this size. */
function said(item: ChatItem): MapStillLine[] {
  switch (item.kind) {
    case 'prompt':
      return item.text.trim() ? [{ by: 'you', text: short(item.text, PROMPT_CHARS) }] : [];
    case 'text':
      return linesOf(item.text).map((text) => ({ by: 'claude', text }));
    case 'call': {
      const what = item.note || item.target;
      return [{ by: 'did', text: short(what ? `${item.name}: ${what}` : item.name, DID_CHARS) }];
    }
    default:
      return [];
  }
}

/** The newest lines of these items, and of what Claude writes now, oldest first. */
export function stillLines(
  items: readonly ChatItem[],
  writing: string | null = null,
): MapStillLine[] {
  const now = writing ? linesOf(writing) : [];
  const all: MapStillLine[] = [
    ...items.flatMap(said),
    ...now.map((text): MapStillLine => ({ by: 'claude', text })),
  ];
  const kept: MapStillLine[] = [];
  let chars = 0;
  for (let i = all.length - 1; i >= 0 && kept.length < MOST_LINES; i--) {
    const line = all[i] as MapStillLine;
    const room = MOST_CHARS - chars;
    if (room <= 0) break;
    // One paragraph without an end: its last words.
    const text = line.text.length <= room ? line.text : `…${line.text.slice(-room)}`;
    kept.push({ ...line, text });
    chars += text.length;
  }
  return kept.reverse();
}
