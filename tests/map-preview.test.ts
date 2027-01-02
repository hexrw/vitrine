// What a session shows on its card of the map from near (docs/map.md; src/core/map/preview.ts,
// src/server/map-previews.ts): how far back a transcript is read and that it is not kept, what is cut,
// that nothing is sent while nothing changed, that all reading ends with the stream, at most twelve
// sessions, and who may ask. Invented transcripts, a made-up clock, no process.
import { afterAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { appendFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { tailOf } from '../src/core/conversation.ts';
import { open } from '../src/core/db.ts';
import { createHosted, type HostedRow, updateHosted } from '../src/core/hosted.ts';
import {
  endOfText,
  MOST_PREVIEWS,
  PREVIEW_ITEMS,
  previewItem,
  screenPart,
  Tails,
} from '../src/core/map/preview.ts';
import { computerMay, relayMay } from '../src/server/computer-may.ts';
import { macOnlyRoute } from '../src/server/mac-only.ts';
import {
  MAP_PREVIEWS,
  MapPreviews,
  MOST_STREAMS,
  mapPreviewRoutes,
  previewsAsked,
} from '../src/server/map-previews.ts';
import { ownerOnlyRoutes } from '../src/server/owner-only.ts';
import { NO_SESSION_MAP } from '../src/server/owner-table.ts';
import type {
  ChatItem,
  ChatLiveMessage,
  ComputerLevel,
  MapPreviewEvent,
} from '../src/shared/types.ts';
import { LOOPBACK } from './device-request.ts';
import { jsonl, lines } from './transcript-lines.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-map-preview-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const db = open();
afterAll(() => {
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

const SID = 'c0ffee00-0000-4000-8000-0000000000d1';
const L = lines({ sessionId: SID, cwd: '/srv/shop' });
const fileOf = (session: string) => join(root, `${session}.jsonl`);
const write = (values: unknown[], session = SID) => writeFileSync(fileOf(session), jsonl(values));
const append = (values: unknown[], session = SID) => appendFileSync(fileOf(session), jsonl(values));
const words = (items: readonly ChatItem[] | null) =>
  items?.map((i) =>
    i.kind === 'text' || i.kind === 'prompt' ? i.text : i.kind === 'note' ? i.note : i.kind,
  );

describe('the end of a transcript', () => {
  const look = { items: 8, least: 4 << 10, most: 16 << 10 };

  test('gives the newest items, in their order', () => {
    write(Array.from({ length: 30 }, (_, i) => L.said(i, `m${i}`, `word ${i}`)));
    expect(words(tailOf(fileOf(SID), look))).toEqual(
      [22, 23, 24, 25, 26, 27, 28, 29].map((n) => `word ${n}`),
    );
    expect(tailOf(join(root, 'none.jsonl'), look)).toBeNull();
  });

  test('reads further back while it finds too little, and no further than it may', () => {
    const call = (i: number, size: number) => [
      L.tool(i, `t${i}`, 'Read', { file_path: `/srv/shop/${i}.ts` }),
      L.result(i, `t${i}`, 'x'.repeat(size)),
    ];
    write([
      L.said(1, 'm1', 'far back'),
      ...Array.from({ length: 12 }, (_, i) => call(i + 2, 2000)).flat(),
    ]);
    const found = tailOf(fileOf(SID), look);
    expect(found?.length).toBeGreaterThan(1);
    expect(found?.length).toBeLessThan(8);
    expect(words(found)).not.toContain('far back');
    // One result larger than all it may read: what came before it is still found.
    write([L.said(1, 'm1', 'before it'), ...call(2, 40_000)]);
    expect(words(tailOf(fileOf(SID), look))).toEqual(['before it', 'call']);
  });

  test('counts only what is worth a place', () => {
    write([L.said(1, 'm1', 'one'), L.said(2, 'm2', 'two'), L.result(3, 'gone', 'a result alone')]);
    const counts = (i: ChatItem) => i.kind !== 'result';
    expect(words(tailOf(fileOf(SID), { ...look, items: 2, counts }))).toEqual(['one', 'two']);
  });

  const linked = (named: { line: object; id: string; parent: string | null }[]) =>
    named.map(({ line, id, parent }) => ({ ...line, uuid: id, parentUuid: parent }));

  test('leaves out what was rewound, also when it went back further than is read', () => {
    const filler = 'y'.repeat(3000);
    const rewound = linked([
      { line: L.typed(1, 'say ALPHA'), id: 'a', parent: null },
      ...Array.from({ length: 8 }, (_, i) => ({
        line: L.typed(i + 2, `gone ${i} ${filler}`),
        id: `g${i}`,
        parent: i === 0 ? 'a' : `g${i - 1}`,
      })),
      { line: L.typed(20, 'say GAMMA'), id: 'c', parent: 'a' },
      { line: L.said(21, 'm9', 'GAMMA'), id: 'd', parent: 'c' },
    ]);
    write(rewound);
    expect(words(tailOf(fileOf(SID), look))).toEqual(['say GAMMA', 'GAMMA']);
    // The same with a parent that is nowhere in the file: it reads in the file's order.
    write(rewound.map((l) => (l.uuid === 'c' ? { ...l, parentUuid: 'nowhere' } : l)));
    expect(words(tailOf(fileOf(SID), look))?.length).toBeGreaterThan(3);
  });
});

describe('what a card holds of it', () => {
  const look = { items: 8, least: 4 << 10, most: 16 << 10 };

  test('a long text keeps its end from a line on, and a code block stays one', () => {
    expect(endOfText('short', 10)).toBe('short');
    expect(endOfText('first line\nsecond line\nthird', 15)).toBe('third');
    const code = `Intro\n\`\`\`ts\n${'let a = 1;\n'.repeat(30)}\`\`\`\nDone.`;
    expect(endOfText(code, 60).startsWith('```ts\nlet a = 1;')).toBe(true);
    expect(endOfText(`${code}\n${'after '.repeat(10)}`, 50)).not.toContain('```');
    expect(endOfText('word '.repeat(100), 22)).toBe('word word word word ');
  });

  test('a call goes without its result, its diff and its text', () => {
    write([
      L.tool(1, 't1', 'Write', { file_path: '/srv/shop/a.ts', content: 'secret '.repeat(50) }),
      L.result(1, 't1', 'written'),
      L.tool(2, 't2', 'Bash', { command: 'bun test' }),
      L.result(2, 't2', `${'noise\n'.repeat(200)}6 pass`),
    ]);
    const [file, tests] = (
      tailOf(fileOf(SID), { items: 8, least: 4 << 10, most: 1 << 20 }) ?? []
    ).map(previewItem);
    expect(file).toMatchObject({
      kind: 'call',
      state: 'done',
      body: null,
      diff: null,
      output: null,
    });
    expect(tests?.kind === 'call' && tests.output?.endsWith('6 pass')).toBe(true);
    expect(JSON.stringify(tests).length).toBeLessThan(1100);
  });

  test('a screen leaves out Claude Code’s own input box: the card has one', () => {
    const rule = '─'.repeat(120);
    const screen = (...said: string[]) =>
      [...said, '', rule, '❯ and the tax', rule, '  ? for shortcuts', ''].join('\n');
    expect(screenPart(screen('● Done: 6 pass'))).toBe('● Done: 6 pass');
    // A session that said nothing yet shows what there is.
    expect(screenPart(screen())).toContain('❯ and the tax');
  });

  test('a screen gives its last rows, no longer than a card can hold', () => {
    const screen = [
      ...Array.from({ length: 50 }, (_, i) => `${i} ${'w'.repeat(300)}`),
      '',
      '',
    ].join('\n');
    const rows = screenPart(screen).split('\n');
    expect(rows).toHaveLength(32);
    expect(rows.at(-1)).toBe(`49 ${'w'.repeat(197)}`);
  });

  test('no secret is in a card, neither in what is said nor on a screen', () => {
    const key = `sk-ant-${'a1b2'.repeat(8)}`;
    write([L.typed(1, `Use ${key} for it`), L.said(2, 'm1', `I put ${key} into the file`)]);
    const items = (tailOf(fileOf(SID), look) ?? []).map(previewItem);
    expect(words(items)).toEqual(['Use [redacted] for it', 'I put [redacted] into the file']);
    expect(screenPart(`$ export API_KEY=${key}\n$ ls`)).toBe('$ export API_KEY=[redacted]\n$ ls');
  });

  test('a transcript is read again only when it changed', () => {
    const tails = new Tails();
    write([L.said(1, 'm1', 'one')]);
    const first = tails.of(fileOf(SID));
    expect(tails.of(fileOf(SID))).toBe(first as ChatItem[]);
    expect(tails.reads).toBe(1);
    append([L.said(2, 'm2', 'two')]);
    expect(words(tails.of(fileOf(SID)))).toEqual(['one', 'two']);
    tails.keepOnly(new Set());
    tails.of(fileOf(SID));
    expect(tails.reads).toBe(3);
  });
});

// ------------------------------------------------------------------ the stream

let n = 0;
function session(patch: Partial<HostedRow> = {}): HostedRow {
  n++;
  const claudeSessionId = `c0ffee00-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const row = createHosted(db, {
    cwd: '/srv/shop',
    title: `Session ${n}`,
    claudeSessionId,
    origin: 'new',
    state: 'running',
  });
  return updateHosted(db, row.id, patch) ?? row;
}

class Setup {
  at = 1_800_000_000_000;
  looks = new Set<() => void>();
  screens = new Map<string, string>();
  asked: string[] = [];
  messages = new Map<string, ChatLiveMessage[]>();
  listeners = new Map<string, Set<() => void>>();
  previews = new MapPreviews({
    db,
    live: {
      state: (id) => ({ working: this.messages.has(id), messages: this.messages.get(id) ?? [] }),
      subscribe: (id, fn) => {
        const set = this.listeners.get(id) ?? new Set();
        this.listeners.set(id, set.add(fn));
        return () => {
          set.delete(fn);
          if (set.size === 0) this.listeners.delete(id);
        };
      },
    },
    read: async (id) => {
      this.asked.push(id);
      const text = this.screens.get(id);
      if (text === undefined) throw new Error('no such terminal');
      return { text, cols: 120 };
    },
    locate: (id) => fileOf(id),
    now: () => this.at,
    every: (_, fn) => {
      this.looks.add(fn);
      return () => void this.looks.delete(fn);
    },
  });
  said: MapPreviewEvent[] = [];
  takes = true;

  follow(asked: { chat?: string[]; screen?: string[] }): () => void {
    return this.previews.follow(
      { chat: asked.chat ?? [], screen: asked.screen ?? [] },
      { send: (e) => this.said.push(e), ready: () => this.takes },
    );
  }

  /** What was sent in this time, a look every half second. */
  async pass(ms: number): Promise<MapPreviewEvent[]> {
    const before = this.said.length;
    for (let t = 0; t < ms; t += 500) {
      this.at += 500;
      for (const look of this.looks) look();
      await Promise.resolve();
      await new Promise((done) => setImmediate(done));
    }
    return this.said.slice(before);
  }
}

describe('the stream', () => {
  let s = new Setup();
  beforeEach(() => {
    s = new Setup();
  });
  const claude = (row: HostedRow) => row.claudeSessionId ?? '';

  test('says each session at once, then only what changed', async () => {
    const [cart, tax] = [session(), session()];
    write([L.said(1, 'm1', 'Cart')], claude(cart));
    write([L.said(1, 'm1', 'Tax')], claude(tax));
    s.follow({ chat: [cart.id, tax.id] });
    expect(s.said.map((e) => e.t === 'chat' && [e.id, words(e.items)])).toEqual([
      [cart.id, ['Cart']],
      [tax.id, ['Tax']],
    ]);
    expect(await s.pass(30_000)).toEqual([]);
    expect(s.previews.tails.reads).toBe(2);
    append([L.said(2, 'm2', 'Rounded once')], claude(tax));
    const next = await s.pass(1000);
    expect(next.map((e) => e.t === 'chat' && [e.id, words(e.items)])).toEqual([
      [tax.id, ['Tax', 'Rounded once']],
    ]);
  });

  test('shows the words as Claude writes them, and once when they are finished', async () => {
    const cart = session();
    const id = claude(cart);
    write([L.said(1, 'm1', 'Cart')], id);
    s.follow({ chat: [cart.id] });
    const word = (text: string): ChatLiveMessage => ({
      id: 'live-1',
      turnId: null,
      text,
      final: false,
      at: s.at,
    });
    const write2 = (text: string) => {
      s.messages.set(id, [word(text)]);
      for (const fn of s.listeners.get(id) ?? []) fn();
    };
    write2('The total');
    write2('The total is rounded');
    const live = await s.pass(500);
    expect(live.map((e) => e.t === 'chat' && e.writing?.text)).toEqual(['The total is rounded']);
    // In the transcript now: the words stand there and no longer beside it.
    const line = {
      ...L.said(2, 'm2', 'The total is rounded'),
      timestamp: new Date(s.at).toISOString(),
    };
    append([line], id);
    const [done] = await s.pass(500);
    expect(done).toMatchObject({ t: 'chat', writing: null });
    expect(done?.t === 'chat' && words(done.items)).toEqual(['Cart', 'The total is rounded']);
    expect(await s.pass(3000)).toEqual([]);
  });

  test('follows a session into its next conversation', async () => {
    const [cart, other] = [session(), session()];
    write([L.said(1, 'm1', 'Before')], claude(cart));
    s.follow({ chat: [cart.id] });
    const next = `${claude(other)}-next`;
    write([L.typed(1, 'After')], next);
    updateHosted(db, cart.id, { claudeSessionId: next });
    const [said] = await s.pass(500);
    expect(said?.t === 'chat' && words(said.items)).toEqual(['After']);
    expect([...s.listeners.keys()]).toEqual([next]);
  });

  test('a screen is read each second while it changes, less often once it rests', async () => {
    const row = session();
    s.screens.set(row.id, 'one\n\n');
    s.follow({ screen: [row.id] });
    await s.pass(500);
    expect(s.said).toEqual([{ t: 'screen', id: row.id, text: 'one', cols: 120 }]);
    await s.pass(9500);
    expect(s.asked.length).toBe(11);
    await s.pass(30_000);
    expect(s.asked.length).toBeLessThan(24);
    expect(s.said).toHaveLength(1);
    s.screens.set(row.id, 'two');
    expect(await s.pass(3000)).toEqual([{ t: 'screen', id: row.id, text: 'two', cols: 120 }]);
  });

  test('without a conversation a terminal shows its screen; a sleeping one is never asked', async () => {
    const [fresh, asleep, gone] = [
      session(),
      session({ state: 'exited' }),
      session({ state: 'exited' }),
    ];
    s.screens.set(fresh.id, 'Do you trust this folder?');
    write([L.said(1, 'm1', 'Good night')], claude(asleep));
    s.follow({ chat: [fresh.id], screen: [asleep.id, gone.id, 'no-such-session'] });
    await s.pass(500);
    expect(s.said.map((e) => [e.t, e.t === 'ping' ? '' : e.id])).toEqual([
      ['chat', asleep.id],
      ['none', gone.id],
      ['none', 'no-such-session'],
      ['screen', fresh.id],
    ]);
    await s.pass(10_000);
    expect(new Set(s.asked)).toEqual(new Set([fresh.id]));
    // Its first message: from now on the conversation.
    write([L.typed(1, 'Hello')], claude(fresh));
    expect((await s.pass(6000)).map((e) => e.t)).toEqual(['chat']);
  });

  test('all reading ends with the stream', async () => {
    const [cart, term] = [session(), session()];
    write([L.said(1, 'm1', 'Cart')], claude(cart));
    s.screens.set(term.id, 'one');
    const stop = s.follow({ chat: [cart.id], screen: [term.id] });
    await s.pass(2000);
    const [reads, asked, said] = [s.previews.tails.reads, s.asked.length, s.said.length];
    stop();
    stop();
    append([L.said(2, 'm2', 'More')], claude(cart));
    s.screens.set(term.id, 'two');
    await s.pass(20_000);
    expect([s.previews.tails.reads, s.asked.length, s.said.length]).toEqual([reads, asked, said]);
    expect([s.looks.size, s.listeners.size, s.previews.streams]).toEqual([0, 0, 0]);
    // Nor is anything of it kept.
    s.previews.tails.of(fileOf(claude(cart)));
    expect(s.previews.tails.reads).toBe(reads + 1);
  });

  test('one that cannot be read holds up no other, and the stream still ends', async () => {
    const [bad, cart] = [session(), session()];
    for (const row of [bad, cart]) write([L.said(1, 'm1', 'Hello')], claude(row));
    const { tails } = s.previews;
    const of = tails.of.bind(tails);
    let broken = true;
    tails.of = (path) => {
      if (broken && path === fileOf(claude(bad))) throw new Error('disk I/O error');
      return of(path);
    };
    const error = spyOn(console, 'error').mockImplementation(() => {});
    const stop = s.follow({ chat: [bad.id, cart.id] });
    expect(s.said.map((e) => 'id' in e && e.id)).toEqual([cart.id]);
    broken = false;
    expect((await s.pass(500)).map((e) => 'id' in e && e.id)).toEqual([bad.id]);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
    stop();
    expect([s.looks.size, s.previews.streams]).toEqual([0, 0]);
  });

  test('a slow connection misses what came between, not what is last', async () => {
    const cart = session();
    write([L.said(1, 'm1', 'one')], claude(cart));
    s.follow({ chat: [cart.id] });
    s.takes = false;
    append([L.said(2, 'm2', 'two')], claude(cart));
    expect(await s.pass(2000)).toEqual([]);
    append([L.said(3, 'm3', 'three')], claude(cart));
    s.takes = true;
    const said = await s.pass(1000);
    expect(said).toHaveLength(1);
    expect(said[0]?.t === 'chat' && words(said[0].items)).toEqual(['one', 'two', 'three']);
  });
});

describe('who may ask, and for how many', () => {
  const ids = (count: number) => Array.from({ length: count }, (_, i) => `id-${i}`).join(',');

  test('twelve sessions at most, each once', () => {
    expect(previewsAsked({ chat: ids(MOST_PREVIEWS) })?.chat).toHaveLength(MOST_PREVIEWS);
    expect(previewsAsked({ chat: 'a,b', screen: 'c' })).toEqual({
      chat: ['a', 'b'],
      screen: ['c'],
    });
    for (const query of [
      {},
      { chat: ids(13) },
      { chat: ids(7), screen: 'a,b,c,d,e,f' },
      { chat: 'a,a' },
      { chat: 'a', screen: 'a' },
      { chat: '../x' },
      { chat: 'a,,b' },
    ]) {
      expect(previewsAsked(query)).toBeNull();
    }
    expect(PREVIEW_ITEMS).toBe(8);
  });

  test('the answer is a line for each event, and leaving it ends the reading', async () => {
    const s = new Setup();
    const app = new Hono();
    mapPreviewRoutes(app, s.previews);
    expect((await app.request(`${MAP_PREVIEWS}?chat=${ids(13)}`)).status).toBe(400);
    const row = session();
    write([L.said(1, 'm1', 'Cart')], row.claudeSessionId ?? '');
    const res = await app.request(`${MAP_PREVIEWS}?chat=${row.id}`);
    expect(res.headers.get('content-type')).toContain('application/x-ndjson');
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const line = new TextDecoder().decode((await reader.read()).value);
    expect(JSON.parse(line)).toMatchObject({ t: 'chat', id: row.id });
    expect(line.endsWith('\n')).toBe(true);
    expect(s.previews.streams).toBe(1);
    await reader.cancel();
    expect(s.previews.streams).toBe(0);
  });

  test('of too many streams the oldest ends, and the others go on', async () => {
    const s = new Setup();
    const app = new Hono();
    mapPreviewRoutes(app, s.previews);
    const row = session();
    write([L.said(1, 'm1', 'Cart')], row.claudeSessionId ?? '');
    const open = async () => {
      const res = await app.request(`${MAP_PREVIEWS}?chat=${row.id}`);
      const reader = (res.body as ReadableStream<Uint8Array>).getReader();
      expect((await reader.read()).done).toBe(false);
      return reader;
    };
    const oldest = await open();
    const others = [];
    for (let i = 1; i < MOST_STREAMS; i++) others.push(await open());
    const waits = oldest.read();
    expect(s.previews.streams).toBe(MOST_STREAMS);
    others.push(await open());
    expect((await waits).done).toBe(true);
    expect(s.previews.streams).toBe(MOST_STREAMS);
    const next = others.map((reader) => reader.read());
    append([L.said(2, 'm2', 'More')], row.claudeSessionId ?? '');
    await s.pass(500);
    for (const one of next) expect((await one).done).toBe(false);
    for (const one of others) await one.cancel();
    expect(s.previews.streams).toBe(0);
  });

  test('a paired device follows it; a linked computer never does, at any level', () => {
    expect(macOnlyRoute('GET', MAP_PREVIEWS)).toBe(false);
    const levels: ComputerLevel[] = ['look', 'work', 'host'];
    for (const level of levels) {
      expect(relayMay(level, 'GET', MAP_PREVIEWS)).toBe(false);
      expect(computerMay(level, 'GET', MAP_PREVIEWS)).toBe(false);
    }
  });

  test('a Claude Code session is refused, in words', async () => {
    const s = new Setup();
    const guarded = new Hono();
    ownerOnlyRoutes(guarded, async () => ({ sessionId: 's-1', cwd: null, pid: 1 }));
    mapPreviewRoutes(guarded, s.previews);
    const res = await guarded.fetch(
      new Request(`http://localhost${MAP_PREVIEWS}?chat=a`),
      LOOPBACK,
    );
    expect([res.status, await res.json()]).toEqual([403, { error: NO_SESSION_MAP }]);
    expect(s.previews.streams).toBe(0);
  });
});
