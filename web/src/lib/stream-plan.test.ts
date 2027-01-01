import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import {
  connectionsHeld,
  EVENTS,
  MOST_STREAMS,
  type OpenPage,
  planStreams,
  streamsOf,
  type TabNeeds,
} from './stream-plan';

const chat = (id: string) => `/api/sessions/${id}/chat/events`;
const MASTER = '/api/master/stream';
const HELPER = '/api/helper/stream';

const tab = (name: string, paths: string[], visible = true): TabNeeds => ({
  tab: name,
  visible,
  paths,
});
const held = (tabs: TabNeeds[], options?: Parameters<typeof planStreams>[1]) =>
  planStreams(tabs, options).holds.map((h) => `${h.tab} ${h.path}${h.shared ? ' shared' : ''}`);

/** What a browser gives one address over HTTP/1.1, for all of its tabs together. */
const BROWSER_MOST = 6;

describe('the connections a browser holds', () => {
  const KINDS: ((i: number) => Omit<OpenPage, 'visible'>)[] = [
    () => ({}),
    (i) => ({ chat: `s${i}` }),
    () => ({ master: true }),
    (i) => ({ chat: `s${i}`, helper: true }),
    () => ({ master: true, helper: true }),
    () => ({ map: true, helper: true }),
  ];

  test('a stream for each tab would take all six with three chats: the next request waits for good', () => {
    const chats = [1, 2, 3].map((i): OpenPage => ({ visible: true, chat: `s${i}` }));
    expect(chats.flatMap(streamsOf)).toHaveLength(BROWSER_MOST);
    expect(connectionsHeld(chats)).toBe(4);
  });

  test('a visible tab and four more, whatever they show and hidden or not, hold at most four', () => {
    let most = 0;
    for (let mix = 0; mix < KINDS.length ** 5; mix++) {
      const shows = [0, 1, 2, 3, 4].map(
        (i) => KINDS[Math.floor(mix / KINDS.length ** i) % KINDS.length]?.(i) ?? {},
      );
      for (const others of [true, false]) {
        const pages = shows.map((page, i): OpenPage => ({ ...page, visible: i === 0 || others }));
        most = Math.max(most, connectionsHeld(pages));
      }
    }
    expect(most).toBe(MOST_STREAMS);
    expect(BROWSER_MOST - most).toBeGreaterThanOrEqual(2);
  });

  test('forty tabs hold no more than five do', () => {
    const pages = Array.from(
      { length: 40 },
      (_, i): OpenPage => ({ visible: true, chat: `s${i}`, helper: i % 2 === 0 }),
    );
    expect(connectionsHeld(pages)).toBe(MOST_STREAMS);
  });

  test('ten tabs on the lists hold one', () => {
    expect(connectionsHeld(Array.from({ length: 10 }, () => ({ visible: true })))).toBe(1);
  });

  // The count above holds only while every lasting connection goes through the shared streams.
  test('no other file opens a stream', () => {
    const src = new URL('../', import.meta.url);
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter(
      (path) => /\.tsx?$/.test(path) && !path.endsWith('.test.ts'),
    );
    const having = (words: RegExp) =>
      files.filter((path) => words.test(readFileSync(new URL(path, src), 'utf8'))).sort();
    expect(having(/new EventSource\(/)).toEqual(['api/event-stream.ts']);
    // A clone's answer is read as it comes, for as long as git works: one, by a press.
    expect(having(/\.getReader\(/)).toEqual(['api/clone.ts', 'api/line-stream.ts']);
    expect(having(/\/api\/(master|helper)\/stream/)).toEqual([
      'api/helper.ts',
      'api/master.ts',
      'lib/stream-plan.ts',
    ]);
  });
});

describe('planStreams', () => {
  test('the leader holds the live updates, though it listens to nothing itself', () => {
    expect(held([tab('a', [], false), tab('b', [EVENTS])], { leader: 'a' })).toEqual([
      `a ${EVENTS} shared`,
    ]);
    expect(held([tab('a', [EVENTS])], { leader: 'a' })).toEqual([`a ${EVENTS}`]);
    expect(held([tab('a', [])], { leader: 'a' })).toEqual([]);
  });

  test('a chat is held once, by the tab that holds it now, else by a visible one', () => {
    const tabs = [tab('a', [chat('x')], false), tab('b', [chat('x')]), tab('c', [chat('x')])];
    expect(held(tabs)).toEqual([`b ${chat('x')} shared`]);
    expect(held(tabs, { holders: new Map([[chat('x'), 'c']]) })).toEqual([`c ${chat('x')} shared`]);
    expect(held(tabs, { holders: new Map([[chat('x'), 'gone']]) })).toEqual([
      `b ${chat('x')} shared`,
    ]);
  });

  test('without room for all: what is in sight before what is hidden, the chats last', () => {
    const tabs = [
      tab('a', [EVENTS, chat('hidden')], false),
      tab('b', [EVENTS, chat('x'), HELPER]),
      tab('c', [EVENTS, MASTER]),
    ];
    expect(held(tabs, { leader: 'a' })).toEqual([
      `a ${EVENTS} shared`,
      `b ${HELPER}`,
      `c ${MASTER}`,
      `b ${chat('x')}`,
    ]);
  });

  test('the map’s previews take turns with the chats: neither keeps the other out for good', () => {
    const tabs = [
      tab('a', [EVENTS, MASTER, '/api/helper/stream']),
      tab('b', ['/api/map/previews?chat=x']),
      tab('c', [chat('y')]),
    ];
    const first = planStreams(tabs, { round: 0 });
    const next = planStreams(tabs, { round: 1 });
    expect(first.turns).toBe(true);
    const paths = [...first.holds, ...next.holds].map((h) => h.path);
    expect(paths).toContain('/api/map/previews?chat=x');
    expect(paths).toContain(chat('y'));
  });

  test('more chats in sight than room: they take turns, each soon', () => {
    const names = ['a', 'b', 'c', 'd', 'e'];
    const tabs = names.map((name) => tab(name, [EVENTS, chat(name)]));
    const round = (n: number) => planStreams(tabs, { leader: 'a', round: n });
    expect(round(0).turns).toBe(true);
    const shown = new Set([0, 1].flatMap((n) => round(n).holds.map((h) => h.path)));
    expect(names.every((name) => shown.has(chat(name)))).toBe(true);
    expect(planStreams(tabs.slice(0, 3), { leader: 'a' }).turns).toBe(false);
  });
});
