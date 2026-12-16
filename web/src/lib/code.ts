// Code as the chat shows it (docs/chat.md, "Code"): which language a block is (a fence's tag, a
// file's name, a tool call's part), what a read's numbered lines hold, what Copy takes, the size
// above which a block stays plain, and the colour theme: TextMate scopes to a few kinds of token,
// each a CSS variable of app.css, so one colouring serves the light and the dark theme. Plain
// data only: the worker (components/code-colours.worker.ts) and the block use it.
import type { ChatTool } from '@shared/types';

/** The grammars the worker can load (shiki's ids), each its own chunk, loaded when first needed. */
export const LANGUAGES = [
  'shellscript',
  'shellsession',
  'typescript',
  'tsx',
  'javascript',
  'jsx',
  'json',
  'jsonc',
  'css',
  'scss',
  'html',
  'xml',
  'yaml',
  'toml',
  'markdown',
  'python',
  'go',
  'rust',
  'sql',
  'diff',
  'docker',
  'ini',
  'dotenv',
  'make',
  'swift',
  'kotlin',
  'java',
  'c',
  'cpp',
  'csharp',
  'ruby',
  'php',
  'lua',
  'graphql',
  'vue',
  'svelte',
] as const;
export type CodeLanguage = (typeof LANGUAGES)[number];

const own = <T>(map: Record<string, T>, key: string): T | null =>
  Object.hasOwn(map, key) ? (map[key] ?? null) : null;

/** A fence's tag (lower case) as the grammar it names. */
const TAGS: Record<string, CodeLanguage> = {
  bash: 'shellscript',
  sh: 'shellscript',
  shell: 'shellscript',
  shellscript: 'shellscript',
  zsh: 'shellscript',
  ksh: 'shellscript',
  console: 'shellsession',
  shellsession: 'shellsession',
  ts: 'typescript',
  typescript: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  javascript: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  node: 'javascript',
  jsx: 'jsx',
  json: 'json',
  jsonl: 'json',
  ndjson: 'json',
  jsonc: 'jsonc',
  json5: 'jsonc',
  css: 'css',
  scss: 'scss',
  html: 'html',
  htm: 'html',
  xml: 'xml',
  svg: 'xml',
  plist: 'xml',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  md: 'markdown',
  markdown: 'markdown',
  py: 'python',
  python: 'python',
  python3: 'python',
  go: 'go',
  golang: 'go',
  rs: 'rust',
  rust: 'rust',
  sql: 'sql',
  sqlite: 'sql',
  diff: 'diff',
  patch: 'diff',
  docker: 'docker',
  dockerfile: 'docker',
  ini: 'ini',
  cfg: 'ini',
  conf: 'ini',
  dotenv: 'dotenv',
  env: 'dotenv',
  make: 'make',
  makefile: 'make',
  mk: 'make',
  swift: 'swift',
  kotlin: 'kotlin',
  kt: 'kotlin',
  kts: 'kotlin',
  java: 'java',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  csharp: 'csharp',
  cs: 'csharp',
  'c#': 'csharp',
  ruby: 'ruby',
  rb: 'ruby',
  php: 'php',
  lua: 'lua',
  graphql: 'graphql',
  gql: 'graphql',
  vue: 'vue',
  svelte: 'svelte',
};

/** A fence's language: its tag's first word (`ts title="x"`, `language-ts`); null when unknown. */
export function languageOfTag(tag: string | null | undefined): CodeLanguage | null {
  const word = (tag ?? '').trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  return own(TAGS, word.replace(/^language-/, ''));
}

/** Whole file names that say their language. */
const NAMES: Record<string, CodeLanguage> = {
  dockerfile: 'docker',
  containerfile: 'docker',
  makefile: 'make',
  gnumakefile: 'make',
  '.zshrc': 'shellscript',
  '.zprofile': 'shellscript',
  '.zshenv': 'shellscript',
  '.bashrc': 'shellscript',
  '.bash_profile': 'shellscript',
  '.profile': 'shellscript',
  'tsconfig.json': 'jsonc',
  'jsconfig.json': 'jsonc',
  '.gitconfig': 'ini',
  '.editorconfig': 'ini',
};

/** A file's language by its name, then its extension; null when neither says. */
export function languageOfFile(path: string | null | undefined): CodeLanguage | null {
  const name = (path ?? '').split(/[\\/]/).pop()?.toLowerCase() ?? '';
  if (!name) return null;
  const byName = own(NAMES, name);
  if (byName) return byName;
  if (name === '.env' || name.startsWith('.env.')) return 'dotenv';
  if (name.startsWith('tsconfig.') && name.endsWith('.json')) return 'jsonc';
  if (name.startsWith('dockerfile.')) return 'docker';
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return null;
  const ext = name.slice(dot + 1);
  // Extensions that are tags too; a few tags are not extensions (console, node, env).
  if (ext === 'env' || ext === 'node' || ext === 'console') return null;
  return own(TAGS, ext);
}

/** The JSON a block may be told by: parsed, within this size. */
const JSON_CHARS = 100_000;

/** An object or an array that parses as JSON. */
export function looksLikeJson(text: string): boolean {
  const body = text.trim();
  if (body.length < 2 || body.length > JSON_CHARS) return false;
  const first = body[0];
  if (first !== '{' && first !== '[') return false;
  try {
    JSON.parse(body);
    return true;
  } catch {
    return false;
  }
}

/** JSON on one line is laid out up to this size (the server sends 40,000 characters at most). */
const PRETTY_CHARS = 100_000;

/**
 * A result that is an object or an array of JSON on one line, laid out with two spaces; null when
 * it is laid out already, is not JSON, holds too little to gain (`{}`, `[1]`) or is too long.
 */
export function prettyJson(text: string): string | null {
  const body = text.trim();
  if (body.includes('\n') || body.length > PRETTY_CHARS || !looksLikeJson(body)) return null;
  const laid = JSON.stringify(JSON.parse(body), null, 2);
  return laid.includes('\n') && laid.split('\n').length > 3 ? laid : null;
}

/** A part of a tool call that the chat shows as a block. */
export type CallPart = 'command' | 'input' | 'body' | 'output';

/** The language of a part of a call: a command is shell, input is JSON, a file by its name. */
export function languageOfCall(
  call: { tool: ChatTool; target: string | null },
  part: CallPart,
  text = '',
): CodeLanguage | null {
  if (part === 'command') return call.tool === 'bash' ? 'shellscript' : null;
  if (part === 'input') return 'json';
  if (part === 'body') return call.tool === 'write' ? languageOfFile(call.target) : null;
  if (call.tool === 'read' && numberedLines(text)) return languageOfFile(call.target);
  return looksLikeJson(text) ? 'json' : null;
}

/** A read's output: Claude Code's `N<tab>` (older: padded `N→`) before each line of the file. */
const NUMBERED = /^ *(\d+)(?:\t|→)(.*)$/;
/** The line the server puts where it cut a long output (src/core/conversation.ts). */
const CUT = '…';

export interface NumberedLines {
  /** Each line's number; null for the server's cut. */
  numbers: (number | null)[];
  /** The file's text, numbers left out. */
  code: string;
}

/** An empty line of a read: the server trims the tab after its number (src/core/conversation.ts). */
const NUMBER_ONLY = /^ *(\d+)$/;

/** A line whose number the server's redaction took (`auth:` ending the line before). */
const NUMBER_REDACTED = /^\[redacted\](?:\t|→)(.*)$/;

const OPEN = '<system-reminder>';
const CLOSE = '</system-reminder>';
const blank = (line: string | undefined) => line !== undefined && line.trim() === '';
const noteOf = (lines: string[]) =>
  lines.join('\n').replace(OPEN, '').replace(CLOSE, '').replace(/\s+/g, ' ').trim();

/**
 * A result's own lines and the notes Claude Code adds for Claude at its start or end
 * (`<system-reminder>…</system-reminder>`, one line or several; a memory file's read starts with
 * one saying how old it is). The body is the rest as it came; without notes, the text itself.
 */
export function readParts(text: string): { body: string; notes: string[] } {
  const lines = text.split('\n');
  let start = 0;
  let end = lines.length;
  const notes: string[] = [];
  for (;;) {
    while (start < end && blank(lines[start])) start++;
    if (!lines[start]?.trimStart().startsWith(OPEN)) break;
    let close = start;
    while (close < end && !lines[close]?.includes(CLOSE)) close++;
    if (close >= end) break;
    notes.push(noteOf(lines.slice(start, close + 1)));
    start = close + 1;
  }
  const tail: string[] = [];
  for (;;) {
    while (end > start && blank(lines[end - 1])) end--;
    if (!lines[end - 1]?.trimEnd().endsWith(CLOSE)) break;
    let open = end - 1;
    while (open >= start && !lines[open]?.trimStart().startsWith(OPEN)) open--;
    if (open < start) break;
    tail.unshift(noteOf(lines.slice(open, end)));
    end = open;
  }
  if (notes.length === 0 && tail.length === 0) return { body: text, notes: [] };
  return { body: lines.slice(start, end).join('\n'), notes: [...notes, ...tail] };
}

/**
 * A read's output as numbers and the file's text; null when it is not numbered lines: every line
 * numbered, one after another (but across the server's cut), at least one with its text. Claude
 * Code's notes at its start or end are left out (`readParts`); the first line after the server's
 * cut may have lost its number to the cut, and a line its number to a redaction.
 */
export function numberedLines(text: string): NumberedLines | null {
  const lines = readParts(text).body.replace(/\n+$/, '').split('\n');
  if (lines.length === 0 || lines[0] === '') return null;
  const numbers: (number | null)[] = [];
  const code: string[] = [];
  let texts = 0;
  let previous: number | null = null;
  let afterCut = false;
  for (const line of lines) {
    if (line === CUT) {
      numbers.push(null);
      code.push(line);
      previous = null;
      afterCut = true;
      continue;
    }
    const match = NUMBERED.exec(line) ?? NUMBER_ONLY.exec(line);
    const masked = match ? null : NUMBER_REDACTED.exec(line);
    if (!match && masked && previous !== null) {
      texts++;
      numbers.push(++previous);
      code.push(masked[1] ?? '');
      afterCut = false;
      continue;
    }
    if (!match) {
      if (!afterCut) return null;
      numbers.push(null);
      code.push(line);
      afterCut = false;
      continue;
    }
    afterCut = false;
    const n = Number(match[1]);
    if (previous !== null && n !== previous + 1) return null;
    if (match[2] !== undefined) texts++;
    numbers.push(n);
    code.push(match[2] ?? '');
    previous = n;
  }
  return texts > 0 ? { numbers, code: code.join('\n') } : null;
}

/** What Copy puts on the clipboard: the text as it came, a read's lines without their numbers. */
export function copyOf(text: string, shape: 'plain' | 'numbered'): string {
  if (shape === 'numbered') return numberedLines(text)?.code ?? text;
  return text;
}

/**
 * Above these a block stays plain: more lines or characters than any one item the server sends
 * (40,000 characters at most), and single lines longer than a screen is wide many times over
 * (minified files), which the grammars take long over and nobody reads.
 */
export const COLOUR_LIMIT = { lines: 5000, chars: 200_000, lineChars: 4000 } as const;

export function colourable(text: string): boolean {
  if (text.trim() === '' || text.length > COLOUR_LIMIT.chars) return false;
  let lines = 1;
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) {
    if (++lines > COLOUR_LIMIT.lines) return false;
  }
  return true;
}

// ------------------------------------------------------------------- the theme

/** The kinds of token that get a colour; everything else is the code's own colour. */
export const TOKEN_KINDS = [
  'comment',
  'keyword',
  'string',
  'constant',
  'function',
  'type',
  'variable',
  'property',
  'tag',
  'inserted',
  'deleted',
] as const;
export type TokenKind = (typeof TOKEN_KINDS)[number];

const colour = (kind: TokenKind | 'plain') => `var(--code-${kind})`;
const rule = (kind: TokenKind | 'plain', scope: string[]) => ({
  scope,
  settings: { foreground: colour(kind) },
});

/**
 * A TextMate theme whose colours are CSS variables: the more specific a scope, the more it wins,
 * so a few plain rules keep common words (operators, a command's plain arguments) quiet.
 */
export const THEME = {
  name: 'vitrine',
  type: 'light',
  colors: { 'editor.foreground': colour('plain'), 'editor.background': 'var(--code-bg)' },
  tokenColors: [
    { settings: { foreground: colour('plain') } },
    rule('comment', ['comment', 'punctuation.definition.comment', 'string.comment']),
    rule('keyword', [
      'keyword',
      'storage',
      'storage.type',
      'storage.modifier',
      'keyword.control',
      'variable.language',
      'support.type.builtin',
      'markup.heading',
      'entity.name.section',
      'meta.diff.range',
      'meta.diff.header',
      // A shell's pipes, redirections and && between commands: what joins the commands.
      'keyword.operator.pipe',
      'keyword.operator.redirect',
      'keyword.operator.logical',
      'keyword.operator.heredoc',
      'punctuation.separator.statement.and',
      'punctuation.separator.statement.or',
      'punctuation.separator.statement.background',
      'keyword.operator.expansion',
    ]),
    rule('plain', [
      'keyword.operator',
      'punctuation',
      'meta.brace',
      'string.unquoted.argument',
      'meta.embedded',
      'source.css meta.property-value',
    ]),
    rule('string', [
      'string',
      'string.quoted',
      'string.template',
      'string.regexp',
      'punctuation.definition.string',
      'markup.inline.raw',
      'markup.fenced_code',
      'constant.other.symbol',
    ]),
    rule('constant', [
      'constant',
      'constant.numeric',
      'constant.language',
      'constant.character',
      'constant.other.option',
      'support.constant',
      'variable.other.constant',
      'variable.other.enummember',
      'markup.underline.link',
    ]),
    rule('function', [
      'entity.name.function',
      'support.function',
      'entity.name.command',
      'meta.function-call.generic',
      'variable.function',
    ]),
    rule('type', [
      'entity.name.type',
      'entity.name.class',
      'entity.name.namespace',
      'entity.other.inherited-class',
      'support.type',
      'support.class',
      'storage.type.primitive',
      'entity.name.type.module',
    ]),
    rule('variable', [
      'variable.other.normal',
      'variable.other.special',
      'variable.other.positional',
      'variable.other.bracket',
      'punctuation.definition.variable',
      'variable.parameter',
      'variable.other.env',
    ]),
    rule('property', [
      'support.type.property-name',
      'meta.object-literal.key',
      'entity.other.attribute-name',
      'entity.name.tag.yaml',
      'keyword.other.definition.ini',
      'variable.other.readwrite.alias',
      'variable.object.property',
    ]),
    rule('tag', ['entity.name.tag', 'punctuation.definition.tag', 'support.class.component']),
    rule('inserted', ['markup.inserted', 'punctuation.definition.inserted']),
    rule('deleted', ['markup.deleted', 'punctuation.definition.deleted']),
  ],
};

const KINDS = new Set<string>(TOKEN_KINDS);
const VARIABLE = /^var\(--code-([a-z]+)\)$/;

/** A token's colour as one of the theme's kinds; anything else (plain, or not the theme's) null. */
export function kindOfColour(value: string | undefined): TokenKind | null {
  const kind = value ? VARIABLE.exec(value)?.[1] : undefined;
  return kind && KINDS.has(kind) ? (kind as TokenKind) : null;
}

/** A stretch of a line in one kind (null: the code's own colour). */
export type Run = [text: string, kind: TokenKind | null];

/** A line's tokens as runs, neighbours of one kind joined. */
export function runsOf(tokens: readonly { content: string; color?: string }[]): Run[] {
  const runs: Run[] = [];
  for (const token of tokens) {
    if (token.content === '') continue;
    const kind = kindOfColour(token.color);
    const last = runs.at(-1);
    if (last && last[1] === kind) last[0] += token.content;
    else runs.push([token.content, kind]);
  }
  return runs;
}
