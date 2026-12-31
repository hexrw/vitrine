// The docs site's generator, its pure parts (site/lib.ts): where a guide page's links lead on the
// site, the sidebar's order, and the anchors both use. Then the first page (site/landing.ts).
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { landing } from '../site/landing.ts';
import {
  anchorsOf,
  type LinkWorld,
  neighbours,
  sidebarOf,
  siteLink,
  tokensOf,
  waitingWords,
} from '../site/lib.ts';
import { type GuideIndex, guideIndex, readPage } from '../src/core/guide.ts';

function indexOf(files: Record<string, string>): GuideIndex {
  const pages = Object.entries(files).map(([id, text]) => {
    const read = readPage(id, text);
    if (!read.page) throw new Error(`${id}: ${read.problem}`);
    return read.page;
  });
  pages.sort((a, b) => a.order - b.order);
  return { dir: 'guide', pages, byId: new Map(pages.map((p) => [p.id, p])), problems: [] };
}

const page = (title: string, section: string, order: number, body = '') =>
  `---\ntitle: ${title}\nsummary: About it.\nsection: ${section}\norder: ${order}\nkeywords: [a]\n---\n${body}`;

const index = indexOf({
  'todo/the-inbox': page('The Inbox', 'To do', 300, '## Dismiss\n\n## Dismiss\n'),
  'start/start-here': page('Start here', 'Start here', 100, "## The Mac's `pages`\n"),
  'sessions/branch': page('Branch a session', 'Sessions', 210),
  'sessions/start': page('Start a session', 'Sessions', 200),
});
const world: LinkWorld = {
  index,
  changelog: ['unreleased', '031'],
  inRepository: (path) => path === 'docs/remote.md' || path === 'README.md',
};
const source = 'https://github.com/hexrw/vitrine';

describe('a link of a guide page, on the site', () => {
  const from = (href: string) => siteLink('sessions/branch', href, world);

  test('another page, with its part', () => {
    expect(from('start.md')).toEqual({ to: '/guide/sessions/start/', outside: false });
    expect(from('../todo/the-inbox.md#dismiss-1')).toEqual({
      to: '/guide/todo/the-inbox/#dismiss-1',
      outside: false,
    });
    expect(from('../start/start-here.md#the-macs-pages')).toEqual({
      to: '/guide/start/start-here/#the-macs-pages',
      outside: false,
    });
  });

  test('a page or a part that is not there is a problem', () => {
    expect(from('gone.md')).toHaveProperty('problem');
    expect(from('../todo/the-inbox.md#gone')).toHaveProperty('problem');
    expect(from('../../docs/gone.md')).toHaveProperty('problem');
    expect(from('../../../out.md')).toHaveProperty('problem');
    expect(from('javascript:alert(1)')).toHaveProperty('problem');
  });

  test('a place in the app is words, since the reader has no app open', () => {
    expect(from('/settings/remote-access')).toEqual({
      place: 'in Vitrine: Settings, Remote access',
    });
    expect(from('http://localhost:4747')).toEqual({ place: 'in Vitrine' });
  });

  test('the changelog has its page, another file of the repository its source', () => {
    expect(from(`${source}/blob/main/CHANGELOG.md`)).toEqual({ to: '/changelog/', outside: false });
    expect(from('../../docs/remote.md#off')).toEqual({
      to: `${source}/blob/main/docs/remote.md#off`,
      outside: true,
    });
    expect(from(`${source}#install`)).toEqual({ to: `${source}#install`, outside: true });
  });

  test('from the changelog, paths start at the repository', () => {
    expect(siteLink(null, 'README.md#update', world)).toEqual({
      to: `${source}/blob/main/README.md#update`,
      outside: true,
    });
    expect(siteLink(null, 'guide/start/start-here.md', world)).toEqual({
      to: '/guide/start/start-here/',
      outside: false,
    });
    expect(siteLink(null, '#031', world)).toEqual({ to: '#031', outside: false });
    expect(siteLink(null, '#gone', world)).toHaveProperty('problem');
  });
});

test('the sidebar follows the guide’s sections and orders, and marks the page being read', () => {
  const side = sidebarOf(index, 'sessions/start');
  expect(side.map((s) => [s.section, s.open])).toEqual([
    ['Start here', false],
    ['Sessions', true],
    ['To do', false],
  ]);
  expect(side[1]?.pages.map((p) => [p.title, p.here])).toEqual([
    ['Start a session', true],
    ['Branch a session', false],
  ]);
});

test('previous and next cross the sections, and end at both ends', () => {
  const at = (id: string) => {
    const { previous, next } = neighbours(index, id);
    return [previous?.id ?? null, next?.id ?? null];
  };
  expect(at('start/start-here')).toEqual([null, 'sessions/start']);
  expect(at('sessions/branch')).toEqual(['sessions/start', 'todo/the-inbox']);
  expect(at('todo/the-inbox')).toEqual(['sessions/branch', null]);
});

test('anchors follow the guide’s own rule, and a repeated heading gets a number', () => {
  expect(anchorsOf(['Threads: a session', 'Why?', 'Why?'])).toEqual([
    'threads-a-session',
    'why',
    'why-1',
  ]);
});

test('the colours come from the app’s stylesheet, by their exact block', () => {
  const css =
    '\n:root {\n  /* --no: 1; */\n  --a: #fff;\n  --b: rgb(1 2 3 /\n    0.5);\n}\n:root.dark {\n  --a: #000;\n}\n';
  expect([...tokensOf(css, ':root')]).toEqual([
    ['--a', '#fff'],
    ['--b', 'rgb(1 2 3 / 0.5)'],
  ]);
  expect([...tokensOf(css, ':root.dark')]).toEqual([['--a', '#000']]);
  expect(tokensOf(css, '.gone').size).toBe(0);
});

test('the line over the first page’s sessions counts those that still wait', () => {
  expect([3, 2, 1, 0].map(waitingWords)).toEqual([
    'Three of these wait on you. Answer the one in front.',
    'Two of these wait on you. Answer the one in front.',
    'One of these waits on you. Answer the one in front.',
    'Nothing waits on you. All five are at work.',
  ]);
});

const picture = (name: string) => `/assets/${name}`;
/** The guide's own pages, and every picture it asks for given an address. */
const firstPage = (guide: GuideIndex) => {
  const problems: string[] = [];
  const pictures = { get: picture } as ReadonlyMap<string, string>;
  const html = landing({ index: guide, pictures, version: '1.2.3', problems });
  return { html, problems };
};

describe('the first page', () => {
  const { html, problems } = firstPage(guideIndex(join(import.meta.dir, '../guide'), 'Mac'));

  test('every page of the guide it leads to is there', () => {
    expect(problems).toEqual([]);
  });

  test('a page the guide lacks is a problem, which stops the build', () => {
    expect(firstPage(index).problems).toContain(
      'the first page links to sessions/the-sessions-page, which the guide does not have',
    );
  });

  test('one title, and no two parts with one id', () => {
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('install');
  });

  test('every picture has its size and its words, and waits until it is near', () => {
    const tags = html.match(/<img\b[^>]*>/g) ?? [];
    expect(tags.length).toBeGreaterThan(8);
    for (const tag of tags) {
      expect(tag).toMatch(/ width="\d+" height="\d+" alt="[^"]*" loading="lazy"/);
    }
  });

  test('one session is in front, the others cannot be reached until their turn', () => {
    const cases = html.match(/<article class="case [^>]*>/g) ?? [];
    expect(cases.map((c) => c.endsWith(' inert>'))).toEqual([false, true, true, true, true]);
  });
});
