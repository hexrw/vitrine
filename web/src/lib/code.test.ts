import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  COLOUR_LIMIT,
  colourable,
  copyOf,
  kindOfColour,
  LANGUAGES,
  languageOfCall,
  languageOfFile,
  languageOfTag,
  looksLikeJson,
  numberedLines,
  prettyJson,
  readParts,
  runsOf,
  THEME,
  TOKEN_KINDS,
} from './code';

const APP_CSS = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8');

describe('which language a block is', () => {
  test('a fence’s tag, by its usual names; unknown or missing is plain', () => {
    expect(languageOfTag('bash')).toBe('shellscript');
    expect(languageOfTag('sh')).toBe('shellscript');
    expect(languageOfTag('zsh')).toBe('shellscript');
    expect(languageOfTag('console')).toBe('shellsession');
    expect(languageOfTag('ts')).toBe('typescript');
    expect(languageOfTag('TypeScript')).toBe('typescript');
    expect(languageOfTag('tsx')).toBe('tsx');
    expect(languageOfTag('js')).toBe('javascript');
    expect(languageOfTag('json')).toBe('json');
    expect(languageOfTag('yml')).toBe('yaml');
    expect(languageOfTag('py')).toBe('python');
    expect(languageOfTag('diff')).toBe('diff');
    expect(languageOfTag('Dockerfile')).toBe('docker');
    // An info string carries more after the language (```ts title="x"): the first word counts.
    expect(languageOfTag('ts title="a.ts"')).toBe('typescript');
    expect(languageOfTag('language-ts')).toBe('typescript');
    for (const unknown of [
      '',
      '  ',
      'text',
      'plaintext',
      'brainfuck',
      'constructor',
      '__proto__',
    ]) {
      expect(languageOfTag(unknown)).toBeNull();
    }
    expect(languageOfTag(null)).toBeNull();
    expect(languageOfTag(undefined)).toBeNull();
  });

  test('a file by its name or its extension', () => {
    expect(languageOfFile('web/src/lib/code.ts')).toBe('typescript');
    expect(languageOfFile('web/src/types.d.ts')).toBe('typescript');
    expect(languageOfFile('/Users/me/shop/App.tsx')).toBe('tsx');
    expect(languageOfFile('scripts/build.mjs')).toBe('javascript');
    expect(languageOfFile('package.json')).toBe('json');
    expect(languageOfFile('tsconfig.json')).toBe('jsonc');
    expect(languageOfFile('docs/chat.md')).toBe('markdown');
    expect(languageOfFile('styles/app.css')).toBe('css');
    expect(languageOfFile('deploy/Dockerfile')).toBe('docker');
    expect(languageOfFile('Makefile')).toBe('make');
    expect(languageOfFile('.env.local')).toBe('dotenv');
    expect(languageOfFile('/Users/me/.zshrc')).toBe('shellscript');
    expect(languageOfFile('install.sh')).toBe('shellscript');
    expect(languageOfFile('ansible/site.YML')).toBe('yaml');
    expect(languageOfFile('notes.txt')).toBeNull();
    expect(languageOfFile('LICENSE')).toBeNull();
    expect(languageOfFile('a.toString')).toBeNull();
    expect(languageOfFile('')).toBeNull();
    expect(languageOfFile(null)).toBeNull();
  });

  test('a tool call’s parts: a command as shell, input as JSON, a file by its name', () => {
    const bash = { tool: 'bash' as const, target: 'git log --oneline -3' };
    expect(languageOfCall(bash, 'command')).toBe('shellscript');
    expect(languageOfCall(bash, 'output', 'a1b2c3 First')).toBeNull();
    const read = { tool: 'read' as const, target: 'src/app.ts' };
    expect(languageOfCall(read, 'output', '1\tconst a = 1;')).toBe('typescript');
    const write = { tool: 'write' as const, target: 'notes/plan.md' };
    expect(languageOfCall(write, 'body')).toBe('markdown');
    const other = { tool: 'other' as const, target: null };
    expect(languageOfCall(other, 'input')).toBe('json');
    // An output that is JSON reads as JSON, whatever the tool; anything else stays plain.
    expect(languageOfCall(other, 'output', '{"message":"stopped","task_id":"t1"}')).toBe('json');
    expect(languageOfCall(bash, 'output', '[1, 2, 3]')).toBe('json');
    expect(languageOfCall(other, 'output', 'Stopped the task.')).toBeNull();
    expect(languageOfCall({ tool: 'agent', target: 'Review' }, 'body')).toBeNull();
    expect(languageOfCall({ tool: 'read', target: 'README' }, 'output', '1\thello')).toBeNull();
  });

  test('JSON is told by parsing it, within a size', () => {
    expect(looksLikeJson('{"a": 1}')).toBe(true);
    expect(looksLikeJson('  [\n  {"a": [1, 2]}\n]\n')).toBe(true);
    expect(looksLikeJson('{not json}')).toBe(false);
    expect(looksLikeJson('"just a string"')).toBe(false);
    expect(looksLikeJson('42')).toBe(false);
    expect(looksLikeJson(`[${'1,'.repeat(200_000)}1]`)).toBe(false);
  });

  test('a result that is JSON on one line shows indented; anything else as it came', () => {
    expect(prettyJson('{"id":7,"tags":["a","b"],"owner":{"name":"Ada"}}')).toBe(
      '{\n  "id": 7,\n  "tags": [\n    "a",\n    "b"\n  ],\n  "owner": {\n    "name": "Ada"\n  }\n}',
    );
    expect(prettyJson('  [1,2]\n')).toBe('[\n  1,\n  2\n]');
    // Already laid out, not JSON, too short to gain, or too long: left alone.
    expect(prettyJson('{\n  "a": 1\n}')).toBeNull();
    expect(prettyJson('{not json}')).toBeNull();
    expect(prettyJson('{}')).toBeNull();
    expect(prettyJson('[1]')).toBeNull();
    expect(prettyJson('ok')).toBeNull();
    expect(prettyJson(`[${'1,'.repeat(60_000)}1]`)).toBeNull();
  });

  test('every language named has its grammar in the list the worker loads', () => {
    const named = new Set<string>();
    for (const tag of ['bash', 'console', 'ts', 'tsx', 'json', 'jsonc', 'yaml', 'docker', 'make']) {
      named.add(languageOfTag(tag) ?? '');
    }
    for (const id of named) expect<readonly string[]>(LANGUAGES).toContain(id);
  });
});

describe('what a read’s output holds', () => {
  test('Claude Code’s numbered lines: numbers apart, the file’s text alone', () => {
    const tabbed = numberedLines('1\timport { a } from "b";\n2\t\n3\texport const c = a;');
    expect(tabbed?.numbers).toEqual([1, 2, 3]);
    expect(tabbed?.code).toBe('import { a } from "b";\n\nexport const c = a;');
    // The older form: the number padded, an arrow.
    const arrows = numberedLines('    41→  return x;\n    42→}');
    expect(arrows?.numbers).toEqual([41, 42]);
    expect(arrows?.code).toBe('  return x;\n}');
    // The server cuts a long output between its start and its end with a line of its own.
    const cut = numberedLines('1\ta\n2\tb\n…\n90\ty\n91\tz\n');
    expect(cut?.numbers).toEqual([1, 2, null, 90, 91]);
    expect(cut?.code).toBe('a\nb\n…\ny\nz');
  });

  test('an empty line keeps only its number: the server trims the tab after it', () => {
    const trimmed = numberedLines('1\tfunction a() {\n2\n3\t}');
    expect(trimmed?.numbers).toEqual([1, 2, 3]);
    expect(trimmed?.code).toBe('function a() {\n\n}');
  });

  test('Claude Code’s note to Claude before or after the lines is set apart, never in the code', () => {
    // A memory file's read starts with a one-line reminder of how old it is.
    const memo =
      '<system-reminder>This memory is 3 days old. Check it first.</system-reminder>\n1\t---\n2\tname: x\n3\t---';
    expect(numberedLines(memo)?.numbers).toEqual([1, 2, 3]);
    expect(numberedLines(memo)?.code).toBe('---\nname: x\n---');
    expect(readParts(memo)).toEqual({
      body: '1\t---\n2\tname: x\n3\t---',
      notes: ['This memory is 3 days old. Check it first.'],
    });
    expect(copyOf(memo, 'numbered')).toBe('---\nname: x\n---');
    // One at the end, over several lines, after an empty line.
    const after = '1\ta\n2\tb\n\n<system-reminder>\nRead it with care.\n</system-reminder>\n';
    expect(numberedLines(after)?.code).toBe('a\nb');
    expect(readParts(after).notes).toEqual(['Read it with care.']);
    // A reminder alone holds no lines; an output without one is left as it came.
    expect(numberedLines('<system-reminder>Only this.</system-reminder>')).toBeNull();
    expect(readParts('1\ta')).toEqual({ body: '1\ta', notes: [] });
  });

  test('a line the server cut into, or whose number a redaction took, keeps its place', () => {
    // The server's cut can fall inside a long line: what follows it has no number.
    const cut = numberedLines('1\ta\n…\nthe end of a long line\n90\ty');
    expect(cut?.numbers).toEqual([1, null, null, 90]);
    expect(cut?.code).toBe('a\n…\nthe end of a long line\ny');
    // `auth:` at a line's end: the redaction takes the next line's number as its value.
    const masked = numberedLines('3\tauth:\n[redacted]\t  value\n5\tz');
    expect(masked?.numbers).toEqual([3, 4, 5]);
    expect(masked?.code).toBe('auth:\n  value\nz');
  });

  test('anything else is not numbered', () => {
    // Numbers alone, or out of order, are an output of their own.
    expect(numberedLines('1\n2\n3')).toBeNull();
    expect(numberedLines('3\tc\n1\ta')).toBeNull();
    expect(numberedLines('')).toBeNull();
    expect(numberedLines('File does not exist.')).toBeNull();
    expect(numberedLines('1\tone\nnot numbered\n3\tthree')).toBeNull();
    expect(numberedLines('12 files changed')).toBeNull();
  });
});

describe('what Copy takes', () => {
  test('the text as it came; a read’s lines without their numbers', () => {
    expect(copyOf('git status --short', 'plain')).toBe('git status --short');
    expect(copyOf('  keep\n  its spaces\n', 'plain')).toBe('  keep\n  its spaces\n');
    expect(copyOf('1\tconst a = 1;\n2\tconst b = 2;', 'numbered')).toBe(
      'const a = 1;\nconst b = 2;',
    );
    // Not numbered after all: the text as it came.
    expect(copyOf('No matches.', 'numbered')).toBe('No matches.');
  });
});

describe('colours', () => {
  test('a size above which a block stays plain', () => {
    expect(colourable('const a = 1;\n'.repeat(2000))).toBe(true);
    expect(colourable('a\n'.repeat(COLOUR_LIMIT.lines + 1))).toBe(false);
    expect(colourable('a'.repeat(COLOUR_LIMIT.chars + 1))).toBe(false);
    expect(colourable('')).toBe(false);
  });

  test('a token’s colour is one of the theme’s kinds or nothing: never a style from elsewhere', () => {
    expect(kindOfColour('var(--code-keyword)')).toBe('keyword');
    expect(kindOfColour('var(--code-plain)')).toBeNull();
    expect(kindOfColour('var(--code-keyword);background:url(x)')).toBeNull();
    expect(kindOfColour('#ff0000')).toBeNull();
    expect(kindOfColour('var(--code-constructor)')).toBeNull();
    expect(kindOfColour(undefined)).toBeNull();
  });

  test('runs: neighbours of one kind joined, text kept as text', () => {
    expect(
      runsOf([
        { content: 'const', color: 'var(--code-keyword)' },
        { content: ' ', color: 'var(--code-plain)' },
        { content: 'a', color: 'var(--code-plain)' },
        { content: ' = ', color: 'var(--code-plain)' },
        { content: '"<b>x</b>"', color: 'var(--code-string)' },
        { content: ';', color: 'url(javascript:alert(1))' },
      ]),
    ).toEqual([
      ['const', 'keyword'],
      [' a = ', null],
      ['"<b>x</b>"', 'string'],
      [';', null],
    ]);
  });

  test('every kind the theme gives has its colour in both themes', () => {
    const used = new Set(THEME.tokenColors.map((r) => kindOfColour(r.settings.foreground)));
    used.delete(null);
    expect([...used].sort()).toEqual([...TOKEN_KINDS].sort());
    const [light = '', dark = ''] = APP_CSS.split(':root.dark {');
    for (const kind of TOKEN_KINDS) {
      expect(light).toContain(`--code-${kind}:`);
      expect(dark).toContain(`--code-${kind}:`);
      expect(APP_CSS).toContain(`.tok-${kind}`);
    }
  });
});
