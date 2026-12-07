// What copying a selection of a Claude Code terminal puts on the clipboard. "As shown" is the
// screen's text, with the terminal's own line wrapping undone. "Clean" is what Claude wrote: when
// the selected words are a span of one of its latest replies, that span of the reply's Markdown
// (quote marks taken off when it all sits in a quote; a fence kept only whole); otherwise the
// screen's text with what Claude Code draws around it taken out, by these rules:
//   - the reply marker (⏺), the tool result marker (⎿) and the prompt marker (❯) at a line's start;
//   - the indentation every line shares;
//   - a quote bar (▎) and the space after it, when every line with text has one; a selection that
//     runs out of a quote keeps its quote as Markdown's "> ";
//   - a panel's box (│ … │ and its border lines); a table drawn with boxes becomes a Markdown table;
//   - trailing spaces;
//   - the line breaks Claude Code put in to wrap a paragraph or a list item at the terminal's
//     width (the next line's first word would not have fit on the line before it, and the next
//     line starts no item or block of its own).
// Plain data only: the terminal view reads its buffer into ScreenRow values.
import { type CopyFormat, plainText, unquote } from './reply-pieces';

export interface ScreenRow {
  /** The row's whole text as the terminal holds it (a wide character is one string character). */
  line: string;
  /** The selected part of `line`, as string offsets: [start, end). */
  start: number;
  end: number;
  /** The row carries on the one above it: the terminal wrapped it (xterm's isWrapped). */
  wrapped: boolean;
}

export interface CleanCopy {
  text: string;
  /** source: a span of a reply's Markdown; rules: the screen's text, cleaned. */
  how: 'source' | 'rules';
}

// ------------------------------------------------------------------- widths

/** Columns a character takes: 2 for wide East Asian characters and emoji, 0 for combining marks. */
export function charWidth(cp: number): 0 | 1 | 2 {
  if (cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0x0300 && cp <= 0x036f)) return 0;
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3041 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xa000 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x1fa70 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  ) {
    return 2;
  }
  return 1;
}

/** Columns a string takes on the screen. */
export function textWidth(s: string): number {
  let w = 0;
  for (const ch of s) w += charWidth(ch.codePointAt(0) ?? 0);
  return w;
}

const isWide = (ch: string | undefined) =>
  ch !== undefined && charWidth(ch.codePointAt(0) ?? 0) === 2;

// ------------------------------------------------------------------- as shown

interface Logical {
  /** The selected text of a line, the terminal's wrapping undone. */
  text: string;
  /** For the first line, the part of its first row before the selection. */
  before: string;
  /** Columns from the left edge to where the line's last row ends on the screen. */
  end: number;
}

function logicalLines(rows: readonly ScreenRow[]): Logical[] {
  const out: Logical[] = [];
  rows.forEach((row, i) => {
    const part = row.line.slice(row.start, row.end);
    const continues = rows[i + 1]?.wrapped === true;
    // A row the terminal wrapped onward keeps its trailing spaces: a word may end at its edge.
    const piece = continues ? part : part.replace(/\s+$/, '');
    const last = out.at(-1);
    if (row.wrapped && last && i > 0) {
      last.text += piece;
      last.end = textWidth(row.line.replace(/\s+$/, ''));
    } else {
      out.push({
        text: piece,
        before: i === 0 ? row.line.slice(0, row.start) : '',
        end: textWidth(row.line.replace(/\s+$/, '')),
      });
    }
  });
  return out;
}

/** The selection as the screen shows it: line breaks only where the terminal did not wrap. */
export function shownText(rows: readonly ScreenRow[]): string {
  return logicalLines(rows)
    .map((l) => l.text.replace(/\s+$/, ''))
    .join('\n');
}

// ------------------------------------------------------- the reply's own words

const WORD = /[\p{L}\p{N}]/u;
const MIN_MATCH = 12;

interface Folded {
  /** Only the letters and digits, in order. */
  chars: string;
  /** For each of them, its offset in the text it came from, and the offset after it. */
  from: number[];
  to: number[];
}

/** Letters and digits only, each with where it came from; `skip` ranges are left out. */
function fold(s: string, skip: readonly [number, number][] = []): Folded {
  const out: Folded = { chars: '', from: [], to: [] };
  let at = 0;
  let k = 0;
  for (const ch of s) {
    const end = at + ch.length;
    while (k < skip.length && (skip[k]?.[1] ?? 0) <= at) k++;
    const skipped = k < skip.length && (skip[k]?.[0] ?? Infinity) <= at;
    if (!skipped && WORD.test(ch)) {
      out.chars += ch;
      for (let i = 0; i < ch.length; i++) {
        out.from.push(at);
        out.to.push(end);
      }
    }
    at = end;
  }
  return out;
}

/** Where links' addresses sit: a terminal may show a link by its text alone. */
function linkTargets(s: string): [number, number][] {
  return [...s.matchAll(/\]\(([^)\s]*)(?:\s+"[^"]*")?\)/g)].map(
    (m) => [m.index ?? 0, (m.index ?? 0) + m[0].length] as [number, number],
  );
}

/** Where fence lines sit (with their language): the screen shows a code block without them. */
function fenceLines(s: string): [number, number][] {
  const out: [number, number][] = [];
  let at = 0;
  for (const line of s.split('\n')) {
    if (/^(?: {0,3}> ?)*[ \t]*(?:`{3,}|~{3,})/.test(line)) out.push([at, at + line.length]);
    at += line.length + 1;
  }
  return out;
}

const DECORATION = /[\s⏺●⎿❯▎▍▌▏┃│║─━═╭╮╰╯┌┐└┘├┤┬┴┼•]/u;

/**
 * The span of one of `sources` (Claude's replies, as Markdown) whose letters and digits are the
 * selection's, widened over the punctuation the selection shows at its edges and the emphasis
 * marks around them; null when no reply has it, or when replies have it in different words.
 */
export function sourceSpan(selected: string, sources: readonly string[]): string | null {
  const want = fold(selected).chars;
  if (want.length < MIN_MATCH) return null;
  // What the selection shows before its first letter and after its last, decoration aside.
  const chars = [...selected];
  const first = chars.findIndex((c) => WORD.test(c));
  const lastIdx = chars.length - 1 - [...chars].reverse().findIndex((c) => WORD.test(c));
  const lead = chars.slice(0, first).filter((c) => !DECORATION.test(c));
  const trail = chars.slice(lastIdx + 1).filter((c) => !DECORATION.test(c));
  const found = new Set<string>();
  for (const source of sources) {
    // Fence lines never show. As written otherwise; then with links' addresses left out too, as a
    // terminal may show a link by its text alone.
    const fences = fenceLines(source);
    const targets = linkTargets(source);
    const variants = [fold(source, fences)];
    if (targets.length > 0) {
      variants.push(
        fold(
          source,
          [...fences, ...targets].sort((a, b) => a[0] - b[0]),
        ),
      );
    }
    for (const f of variants) {
      let hits = 0;
      for (let at = f.chars.indexOf(want); at >= 0; at = f.chars.indexOf(want, at + 1)) {
        const start = widenBack(source, f.from[at] ?? 0, lead);
        const end = widenOn(source, f.to[at + want.length - 1] ?? 0, trail);
        found.add(tidySpan(source, start, end));
        hits++;
      }
      if (hits > 0) break;
    }
  }
  if (found.size !== 1) return null;
  const [only] = found;
  return only ?? null;
}

/** Moves a span's start back over the punctuation the selection shows before its first word. */
function widenBack(source: string, start: number, lead: readonly string[]): number {
  let at = start;
  for (let i = lead.length - 1; i >= 0; i--) {
    let j = at - 1;
    while (j >= 0 && /[ \t]/.test(source[j] ?? '')) j--;
    if (j >= 0 && source[j] === lead[i]) at = j;
    else break;
  }
  // Emphasis or a code span that opens right there belongs to the span.
  while (at > 0 && /[*_`~]/.test(source[at - 1] ?? '')) at--;
  return at;
}

/** Moves a span's end on over the punctuation the selection shows after its last word. */
function widenOn(source: string, end: number, trail: readonly string[]): number {
  let at = end;
  for (const ch of trail) {
    let j = at;
    while (j < source.length && /[ \t]/.test(source[j] ?? '')) j++;
    if (source.startsWith(ch, j)) at = j + ch.length;
    else break;
  }
  while (at < source.length && /[*_`~]/.test(source[at] ?? '')) at++;
  return at;
}

const QUOTED = /^ {0,3}>/;
const FENCE_LINE = /^[ \t]*(?:`{3,}|~{3,})/;

/** A span of a reply as a copy: quote marks off when it all sits in a quote, fences only whole. */
function tidySpan(source: string, start: number, end: number): string {
  const lineStart = source.lastIndexOf('\n', start - 1) + 1;
  const lineEnd = source.indexOf('\n', lineStart);
  const firstLine = source.slice(lineStart, lineEnd < 0 ? undefined : lineEnd);
  // Starting where a line's text starts, the span takes the line's indentation and marks too.
  const from = /^[ \t>]*$/.test(source.slice(lineStart, start)) ? lineStart : start;
  let lines = source.slice(from, end).split('\n');
  if (QUOTED.test(firstLine) && lines.slice(1).every((l) => QUOTED.test(l))) {
    lines = unquote(lines.join('\n')).split('\n');
  }
  if (lines.filter((l) => FENCE_LINE.test(l)).length % 2 === 1) {
    lines = lines.filter((l) => !FENCE_LINE.test(l));
  }
  return dedent(lines.map((l) => l.replace(/\s+$/, '')))
    .join('\n')
    .replace(/^\n+|\n+$/g, '');
}

function dedent(lines: readonly string[]): string[] {
  const widths = lines.filter((l) => l.trim() !== '').map((l) => /^ */.exec(l)?.[0].length ?? 0);
  const common = widths.length ? Math.min(...widths) : 0;
  return lines.map((l) => l.slice(Math.min(common, /^ */.exec(l)?.[0].length ?? 0)));
}

// -------------------------------------------------------------------- the rules

const MARKER = /^(\s*)([⏺●⎿❯])(?=\s|$)/u;
const BAR = /^[▎▍▌▏┃]/u;
const BOX_ONLY = /^[\s─━═│┃║╭╮╰╯┌┐└┘├┤┬┴┼╞╡╪]+$/u;
const ROW = /^[│┃║](.*)[│┃║]$/u;
const ITEM = /^(\s*)(?:[-*+•]|\d{1,9}[.)])\s+/;

interface Cleaning {
  lines: string[];
  /** Characters still to drop from the first line's start: the part before the selection. */
  cut: number;
  ends: number[];
}

function dropLeading(c: Cleaning, i: number, n: number): void {
  c.lines[i] = (c.lines[i] ?? '').slice(n);
  if (i === 0) c.cut = Math.max(0, c.cut - n);
}

/** One round of taking off what Claude Code draws at the lines' starts; true when it took any. */
function stripRound(c: Cleaning): boolean {
  let changed = false;
  // Markers become spaces, so the lines under them still line up.
  c.lines.forEach((l, i) => {
    const m = MARKER.exec(l);
    if (m) {
      c.lines[i] = `${m[1]}${' '.repeat((m[2] ?? '').length)}${l.slice(m[0].length)}`;
      changed = true;
    }
  });
  const texty = c.lines.map((l, i) => (l.trim() !== '' ? i : -1)).filter((i) => i >= 0);
  const indents = texty.map((i) => /^ */.exec(c.lines[i] ?? '')?.[0].length ?? 0);
  const common = indents.length ? Math.min(...indents) : 0;
  if (common > 0) {
    for (const i of texty) dropLeading(c, i, common);
    c.lines = c.lines.map((l) => (l.trim() === '' ? '' : l));
    changed = true;
  }
  if (texty.length === 0) return changed;
  const all = (test: (l: string) => boolean) => texty.every((i) => test(c.lines[i] ?? ''));
  if (all((l) => BAR.test(l))) {
    for (const i of texty) dropLeading(c, i, /^.\s?/u.exec(c.lines[i] ?? '')?.[0].length ?? 1);
    // A quote's empty line (the bar alone) is a paragraph break.
    return true;
  }
  if (texty.some((i) => BAR.test(c.lines[i] ?? ''))) {
    // Out of a quote and into other text: the quote stays a quote, in Markdown.
    c.lines = c.lines.map((l) => l.replace(/^[▎▍▌▏┃] ?/u, '> '));
    return true;
  }
  if (
    all((l) => BOX_ONLY.test(l) || ROW.test(l)) &&
    texty.some((i) => ROW.test(c.lines[i] ?? ''))
  ) {
    boxes(c);
    return true;
  }
  return changed;
}

/** A panel drawn with a box, or a table: borders dropped, a table's rows made Markdown's. */
function boxes(c: Cleaning): void {
  const kept = c.lines
    .map((l, i) => ({ row: ROW.exec(l)?.[1] ?? null, end: c.ends[i] ?? 0 }))
    .filter((r): r is { row: string; end: number } => r.row !== null);
  const cells = kept.map((r) => r.row.split(/[│┃║]/u).map((p) => p.trim()));
  const columns = cells[0]?.length ?? 0;
  if (columns > 1 && cells.every((r) => r.length === columns)) {
    const [head, ...body] = cells.map((r) => `| ${r.join(' | ')} |`);
    c.lines = [head ?? '', `|${' --- |'.repeat(columns)}`, ...body];
    c.ends = c.lines.map(() => 0);
  } else {
    c.lines = kept.map((r) => r.row.replace(/^ /, '').replace(/\s+$/, ''));
    c.ends = kept.map((r) => r.end);
  }
  c.cut = 0;
}

/** Whether the break between two lines is Claude Code wrapping at the terminal's width. */
function wrapsInto(prev: string, prevEnd: number, next: string, cols: number): boolean {
  if (prev.trim() === '' || next.trim() === '') return false;
  // Two lines of a quote kept as Markdown's: as the lines in it.
  if (/^> /.test(prev) && /^> /.test(next)) {
    return wrapsInto(prev.slice(2), prevEnd, next.slice(2), cols);
  }
  if (ITEM.test(next) || BAR.test(next) || /^>/.test(next) || FENCE_LINE.test(next)) return false;
  if (/^[│┃║|]/u.test(next)) return false;
  // A wrapped line carries on at the indentation of the text it continues.
  const indent = /^ */.exec(next)?.[0].length ?? 0;
  const item = ITEM.exec(prev);
  const textAt = item ? item[0].length : (/^ */.exec(prev)?.[0].length ?? 0);
  if (indent !== textAt) return false;
  const word = /^\S+/.exec(next.trimStart())?.[0] ?? '';
  return prevEnd + 1 + textWidth(word) > cols;
}

function rejoin(lines: readonly string[], ends: readonly number[], cols: number): string[] {
  const out: string[] = [];
  lines.forEach((line, i) => {
    const prev = lines[i - 1];
    if (prev === undefined || !wrapsInto(prev, ends[i - 1] ?? 0, line, cols)) {
      out.push(line);
      return;
    }
    const head = (out.pop() ?? '').replace(/\s+$/, '');
    const tail = (/^> /.test(prev) ? line.slice(2) : line).trimStart();
    const glue = isWide([...head].at(-1)) && isWide([...tail][0]) ? '' : ' ';
    out.push(`${head}${glue}${tail}`);
  });
  return out;
}

/** The screen's text with Claude Code's drawing taken out (the rules in this file's header). */
export function cleanByRules(rows: readonly ScreenRow[], cols: number): string {
  const logical = logicalLines(rows);
  if (logical.length === 0) return '';
  const c: Cleaning = {
    lines: logical.map((l, i) => (i === 0 ? l.before + l.text : l.text)),
    cut: logical[0]?.before.length ?? 0,
    ends: logical.map((l) => l.end),
  };
  for (let round = 0; round < 4 && stripRound(c); round++) {
    // again: a quote inside a reply, a reply inside a panel
  }
  const joined = rejoin(
    c.lines.map((l) => l.replace(/\s+$/, '')),
    c.ends,
    cols,
  );
  // The part of the first row before the selection, as far as the cleaning left it.
  joined[0] = (joined[0] ?? '').slice(c.cut);
  return joined.join('\n').replace(/^\n+|\n+$/g, '');
}

/**
 * A selection copied clean: the span of a reply it shows (see sourceSpan), else the screen's text
 * cleaned by the rules; as Markdown or as plain text.
 */
export function cleanSelection(
  rows: readonly ScreenRow[],
  cols: number,
  sources: readonly string[],
  format: CopyFormat = 'markdown',
): CleanCopy {
  const span = sourceSpan(shownText(rows), sources);
  if (span !== null) return { text: format === 'plain' ? plainText(span) : span, how: 'source' };
  const text = cleanByRules(rows, cols);
  return { text: format === 'plain' ? plainText(text) : text, how: 'rules' };
}
