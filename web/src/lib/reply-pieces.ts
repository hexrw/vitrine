// A reply of Claude's split into the pieces worth copying on their own: each block quote (its text
// without the quote marks), each fenced code block (its content without the fence, also inside a
// list or a quote), each table and each list, then the whole reply. And the same Markdown as plain
// text, with its marks taken out. Plain data in and out, for the Sessions page's Copy panel and its
// clean copy of a selection.

export type PieceKind = 'quote' | 'code' | 'table' | 'list' | 'reply';
export type CopyFormat = 'markdown' | 'plain';

export interface Piece {
  kind: PieceKind;
  /** Where it starts in the reply's Markdown, in characters: the pieces' order. */
  at: number;
  /** What a copy takes as Markdown: a quote without its quote marks, code without its fence. */
  text: string;
  /** What it shows: its Markdown as written (a code block with a fence, so it renders as code). */
  markdown: string;
  /** A code block's language, as its fence names it. */
  lang: string | null;
  /** A list's items, a table's rows under its head, a code block's lines; 0 for the rest. */
  count: number;
}

interface Line {
  text: string;
  /** Offset of its first character in the Markdown. */
  at: number;
}

function linesOf(markdown: string): Line[] {
  const out: Line[] = [];
  let at = 0;
  for (const text of markdown.split('\n')) {
    out.push({ text: text.replace(/\r$/, ''), at });
    at += text.length + 1;
  }
  return out;
}

const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const QUOTE = /^ {0,3}>/;
const LIST = /^( {0,3})([-*+]|\d{1,9}[.)])(?:[ \t]+|$)/;
const HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const RULE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const DELIMITER = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const blank = (s: string) => s.trim() === '';
const indentOf = (s: string) => (/^[ \t]*/.exec(s)?.[0] ?? '').replace(/\t/g, '    ').length;
const isList = (s: string) => !RULE.test(s) && LIST.test(s);
const startsBlock = (s: string) =>
  FENCE.test(s) || QUOTE.test(s) || HEADING.test(s) || RULE.test(s) || isList(s);

function tableAt(lines: readonly Line[], i: number): boolean {
  const head = lines[i]?.text ?? '';
  const delimiter = lines[i + 1]?.text ?? '';
  return head.includes('|') && delimiter.includes('|') && DELIMITER.test(delimiter);
}

/** The line a fence opened at `i` closes on (the last line when it never closes). */
function fenceEnd(lines: readonly Line[], i: number, fence: string): number {
  const close = new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}[ \\t]*$`);
  for (let j = i + 1; j < lines.length; j++) if (close.test(lines[j]?.text ?? '')) return j;
  return lines.length - 1;
}

interface Block {
  kind: 'quote' | 'table' | 'list';
  from: number;
  to: number;
}

/** The top-level quotes, tables and lists, by their first and last line. */
function blocks(lines: readonly Line[]): Block[] {
  const out: Block[] = [];
  const n = lines.length;
  const text = (i: number) => lines[i]?.text ?? '';
  let i = 0;
  while (i < n) {
    const l = text(i);
    if (blank(l)) {
      i++;
      continue;
    }
    const fence = FENCE.exec(l);
    if (fence) {
      i = fenceEnd(lines, i, fence[2] ?? '```') + 1;
      continue;
    }
    if (QUOTE.test(l)) {
      let j = i;
      // A quote runs over its marked lines and the unmarked ones that carry on its paragraph.
      while (j + 1 < n) {
        const next = text(j + 1);
        if (QUOTE.test(next)) j++;
        else if (!blank(next) && !/^ {0,3}>\s*$/.test(text(j)) && !startsBlock(next)) j++;
        else break;
      }
      out.push({ kind: 'quote', from: i, to: j });
      i = j + 1;
      continue;
    }
    if (tableAt(lines, i)) {
      let j = i + 1;
      while (j + 1 < n && !blank(text(j + 1)) && text(j + 1).includes('|')) j++;
      out.push({ kind: 'table', from: i, to: j });
      i = j + 1;
      continue;
    }
    if (isList(l)) {
      let j = i;
      while (j + 1 < n) {
        const next = text(j + 1);
        if (blank(next)) {
          // A blank line goes on in the list when an item or an item's own content follows.
          let k = j + 1;
          while (k < n && blank(text(k))) k++;
          const after = text(k);
          if (k < n && (indentOf(after) >= 2 || isList(after))) j = k;
          else break;
        } else if (indentOf(next) >= 2 || isList(next)) {
          j++;
        } else if (!startsBlock(next) && !tableAt(lines, j + 1)) {
          j++; // a lazy line carrying on the item's paragraph
        } else break;
      }
      out.push({ kind: 'list', from: i, to: j });
      i = j + 1;
      continue;
    }
    // A paragraph, a heading or a rule: not a piece.
    let j = i;
    while (j + 1 < n && !blank(text(j + 1)) && !startsBlock(text(j + 1)) && !tableAt(lines, j + 1))
      j++;
    i = j + 1;
  }
  return out;
}

/** Takes one level of quote marks off each line that has them. */
export function unquote(markdown: string): string {
  return markdown
    .split('\n')
    .map((l) => l.replace(/^ {0,3}> ?/, ''))
    .join('\n');
}

/** A fence that no backtick run inside `content` closes. */
function fenceFor(content: string): string {
  const longest = Math.max(0, ...[...content.matchAll(/`+/g)].map((m) => m[0].length));
  return '`'.repeat(Math.max(3, longest + 1));
}

const NESTED_FENCE = /^((?: {0,3}> ?)*)([ \t]*)(`{3,}|~{3,})([^`]*)$/;

/** Every fenced code block, at any depth (in a list, in a quote): its content without the fence. */
function codeBlocks(lines: readonly Line[]): Piece[] {
  const out: Piece[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] as Line;
    const open = NESTED_FENCE.exec(line.text);
    if (!open) {
      i++;
      continue;
    }
    const quotes = (open[1] ?? '').split('>').length - 1;
    const indent = (open[2] ?? '').length;
    const fence = open[3] ?? '```';
    const lang = (open[4] ?? '').trim().split(/\s+/)[0] || null;
    const strip = (s: string) => {
      let rest = s;
      for (let q = 0; q < quotes; q++) rest = rest.replace(/^ {0,3}> ?/, '');
      return rest.replace(new RegExp(`^[ \\t]{0,${indent}}`), '');
    };
    const close = new RegExp(`^[ \\t]*${fence[0] === '`' ? '`' : '~'}{${fence.length},}[ \\t]*$`);
    const body: string[] = [];
    let j = i + 1;
    for (; j < lines.length; j++) {
      const inner = strip(lines[j]?.text ?? '');
      if (close.test(inner)) break;
      body.push(inner);
    }
    const text = body.join('\n');
    const mark = fenceFor(text);
    out.push({
      kind: 'code',
      at: line.at,
      text,
      markdown: `${mark}${lang ?? ''}\n${text}\n${mark}`,
      lang,
      count: body.length,
    });
    i = j + 1;
  }
  return out;
}

const trimBlank = (s: string) => s.replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '');

/** The reply's pieces in the order they come, then the whole reply. */
export function replyPieces(markdown: string): Piece[] {
  const lines = linesOf(markdown);
  const pieces: Piece[] = codeBlocks(lines);
  for (const block of blocks(lines)) {
    const raw = lines
      .slice(block.from, block.to + 1)
      .map((l) => l.text)
      .join('\n');
    const at = lines[block.from]?.at ?? 0;
    if (block.kind === 'quote') {
      pieces.push({
        kind: 'quote',
        at,
        text: trimBlank(unquote(raw)),
        markdown: raw,
        lang: null,
        count: 0,
      });
    } else if (block.kind === 'table') {
      const rows = block.to - block.from - 1;
      pieces.push({ kind: 'table', at, text: raw.trim(), markdown: raw, lang: null, count: rows });
    } else {
      const base = indentOf(raw);
      const items = raw.split('\n').filter((l) => isList(l) && indentOf(l) === base).length;
      pieces.push({
        kind: 'list',
        at,
        text: trimBlank(raw),
        markdown: raw,
        lang: null,
        count: items,
      });
    }
  }
  pieces.sort((a, b) => a.at - b.at);
  const whole = markdown.trim();
  pieces.push({ kind: 'reply', at: 0, text: whole, markdown: whole, lang: null, count: 0 });
  return pieces;
}

// ------------------------------------------------------------------ plain text

/** A table's row as its cells. */
function cellsOf(row: string): string[] {
  const inner = row
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '');
  return inner.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

/** One line's inline marks taken out: emphasis, code spans, links (kept as "text (address)"). */
export function plainInline(line: string): string {
  const parts = line.split(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/);
  let out = '';
  // split with two groups: text, ticks, code, text, ticks, code, ...
  for (let i = 0; i < parts.length; i += 3) {
    out += plainMarks(parts[i] ?? '');
    const code = parts[i + 2];
    if (code !== undefined)
      out += code.length > 2 && /^ .* $/.test(code) ? code.slice(1, -1) : code;
  }
  return out;
}

function plainMarks(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_m, text: string, url: string) =>
      text === url ? url : `${text} (${url})`,
    )
    .replace(/<((?:https?|mailto):[^>\s]+)>/g, '$1')
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(^|[^\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])/g, '$1$2')
    .replace(/(^|[^\w_])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\w_])/g, '$1$2')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, '$1');
}

/**
 * The Markdown as plain text: no quote marks, headings' #, emphasis, code spans or fences (code
 * stays as it is); a link as "text (address)"; a table as its cells separated by tabs.
 */
export function plainText(markdown: string): string {
  const lines = markdown.split('\n');
  const out: string[] = [];
  let fence: { mark: string; indent: number } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const raw = (lines[i] ?? '').replace(/\r$/, '');
    const line = raw.replace(/^(?: {0,3}> ?)+/, '');
    if (fence) {
      const close = new RegExp(
        `^[ \\t]*${fence.mark[0] === '`' ? '`' : '~'}{${fence.mark.length},}[ \\t]*$`,
      );
      if (close.test(line)) fence = null;
      else out.push(line.replace(new RegExp(`^[ \\t]{0,${fence.indent}}`), ''));
      continue;
    }
    const open = /^([ \t]*)(`{3,}|~{3,})/.exec(line);
    if (open) {
      fence = { mark: open[2] ?? '```', indent: (open[1] ?? '').length };
      continue;
    }
    if (DELIMITER.test(line) && line.includes('|') && i > 0) continue;
    const next = (lines[i + 1] ?? '').replace(/^(?: {0,3}> ?)+/, '');
    const inTable =
      line.includes('|') &&
      ((DELIMITER.test(next) && next.includes('|')) || /^\s*\|.*\|\s*$/.test(line));
    if (inTable) {
      out.push(cellsOf(line).map(plainInline).join('\t'));
      continue;
    }
    const heading = /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
    out.push(plainInline(heading ? (heading[1] ?? '') : line).replace(/[ \t]+$/, ''));
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** What copying a piece puts on the clipboard, in either format. Code is the same in both. */
export function pieceText(piece: Piece, format: CopyFormat): string {
  if (format === 'markdown' || piece.kind === 'code') return piece.text;
  return plainText(piece.text);
}
