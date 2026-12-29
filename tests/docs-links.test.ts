// The links of the docs, the guide, the README and CLAUDE.md lead somewhere: every relative link to
// a file of the repository, every #anchor to a heading of the page it names. The guide's links
// between its own pages are the app's too, so guide.test.ts checks them once more as it shows them.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..');
const PAGES = ['README.md', 'CLAUDE.md', 'docs/**/*.md', 'guide/**/*.md'];

/** The page with its code taken out, line for line: neither a link nor a heading stands in code. */
function prose(markdown: string): string[] {
  let fence: string | null = null;
  return markdown.split('\n').map((line) => {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (mark?.startsWith(fence)) fence = null;
      return '';
    }
    if (mark) fence = mark;
    return mark ? '' : line;
  });
}

const withoutCode = (line: string) => line.replace(/(`+)(?:(?!\1).)+\1/g, '');

/** The anchors of a page's headings, as GitHub makes them: a repeated one is numbered. */
function anchorsOf(markdown: string): Set<string> {
  const found = new Set<string>();
  for (const line of prose(markdown)) {
    for (const [, id = ''] of line.matchAll(/<a (?:id|name)="([^"]+)"/g)) found.add(id);
    const heading = /^#{1,6} +(.+?)(?: +#+)? *$/.exec(line)?.[1];
    if (heading === undefined) continue;
    const base = heading
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\s-]/gu, '')
      .trim()
      .replace(/\s/g, '-');
    let anchor = base;
    for (let n = 1; found.has(anchor); n++) anchor = `${base}-${n}`;
    found.add(anchor);
  }
  return found;
}

/** The links of `markdown`, a page at `page`, that lead nowhere: `<page>:<line> <target>, why`. */
function broken(page: string, markdown: string, root = ROOT): string[] {
  const found: string[] = [];
  for (const [i, raw] of prose(markdown).entries()) {
    const line = withoutCode(raw);
    const targets = [
      ...line.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^)]*)?\)/g),
      ...line.matchAll(/^\s*\[[^\]]+\]:\s*<?([^\s>]+)>?/g),
      ...line.matchAll(/<(?:a|img|source)\s[^>]*?(?:href|src|srcset)="([^"\s]+)"/g),
    ].map((match) => match[1] ?? '');
    for (const target of targets) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) continue;
      const [path = '', anchor] = target.split('#');
      const file = path ? resolve(root, dirname(page), decodeURIComponent(path)) : join(root, page);
      const where = `${page}:${i + 1} ${target}`;
      if (relative(root, file).startsWith('..')) found.push(`${where}, outside the repository`);
      else if (path && !existsSync(file)) found.push(`${where}, no such file`);
      else if (anchor && file.endsWith('.md')) {
        const text = file === join(root, page) ? markdown : readFileSync(file, 'utf8');
        if (!anchorsOf(text).has(anchor)) found.push(`${where}, no such heading`);
      }
    }
  }
  return found;
}

describe('links of the docs', () => {
  const pages = PAGES.flatMap((glob) => [...new Bun.Glob(glob).scanSync({ cwd: ROOT })]).sort();

  test('each leads to a file of the repository and a heading of it', () => {
    expect(pages.length).toBeGreaterThan(50);
    const found = pages.flatMap((page) => broken(page, readFileSync(join(ROOT, page), 'utf8')));
    expect(found).toEqual([]);
  });

  test('the check sees a missing file, a missing heading and a way out of the repository', () => {
    const page = [
      '# The first page',
      'See [a](testing.md), [b](testing.md#no-such-heading) and [c](no-such-page.md#top).',
      'Here [d](#the-first-page), [e](#second), [f](../../outside.md), [g](https://example.com/x).',
      '`[h](gone.md)` and',
      '```md',
      '[i](gone.md)',
      '# Second',
      '```',
      '[j]: gone.md',
      '## A `code` name, twice',
      '## A `code` name, twice',
      '[k](#a-code-name-twice-1)',
    ];
    expect(broken('docs/example.md', page.join('\n'))).toEqual([
      'docs/example.md:2 testing.md#no-such-heading, no such heading',
      'docs/example.md:2 no-such-page.md#top, no such file',
      'docs/example.md:3 #second, no such heading',
      'docs/example.md:3 ../../outside.md, outside the repository',
      'docs/example.md:9 gone.md, no such file',
    ]);
  });
});
