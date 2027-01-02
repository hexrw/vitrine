// What the tiles of the map show when all screens show (docs/map.md, "All screens";
// src/shared/map-still.ts, src/server/map-stills.ts): the lines of a still, that nothing is read or
// sent again that did not change, that a terminal asleep is never asked, that no secret is in one, how
// many one may ask for, and who. Invented transcripts, a made-up clock, no process.
import { afterAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { appendFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { open } from '../src/core/db.ts';
import { createHosted, type HostedRow, updateHosted } from '../src/core/hosted.ts';
import { newestOf, previewItem } from '../src/core/map/preview.ts';
import { computerMay, relayMay } from '../src/server/computer-may.ts';
import { macOnlyRoute } from '../src/server/mac-only.ts';
import {
  MAP_STILLS,
  MapStills,
  MOST_STILLS,
  mapStillRoutes,
  type StillAsked,
  stillsAsked,
} from '../src/server/map-stills.ts';
import { ownerOnlyRoutes } from '../src/server/owner-only.ts';
import { NO_SESSION_MAP } from '../src/server/owner-table.ts';
import { stillLines } from '../src/shared/map-still.ts';
import type { ComputerLevel, MapStill, MapStillsResponse } from '../src/shared/types.ts';
import { LOOPBACK } from './device-request.ts';
import { jsonl, lines } from './transcript-lines.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-map-stills-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const db = open();
afterAll(() => {
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

const L = lines({ sessionId: 'c0ffee00-0000-4000-8000-0000000000d1', cwd: '/srv/shop' });
const fileOf = (session: string) => join(root, `${session}.jsonl`);

let n = 0;
function session(patch: Partial<HostedRow> = {}, said: unknown[] | null = null): HostedRow {
  n++;
  const claudeSessionId = `c0ffee00-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const row = createHosted(db, {
    cwd: '/srv/shop',
    title: `Session ${n}`,
    claudeSessionId,
    origin: 'new',
    state: 'running',
  });
  if (said) writeFileSync(fileOf(claudeSessionId), jsonl(said));
  return updateHosted(db, row.id, patch) ?? row;
}
const more = (row: HostedRow, said: unknown[]) =>
  appendFileSync(fileOf(row.claudeSessionId ?? ''), jsonl(said));

class Setup {
  at = 1_800_000_000_000;
  screens = new Map<string, string>();
  asked: string[] = [];
  /** How many screens were being read at once, at most. */
  most = 0;
  #now = 0;
  stills = new MapStills({
    db,
    read: async (id) => {
      this.asked.push(id);
      this.most = Math.max(this.most, ++this.#now);
      await new Promise((done) => setImmediate(done));
      this.#now--;
      const text = this.screens.get(id);
      if (text === undefined) throw new Error('no such terminal');
      return { text, cols: 120 };
    },
    locate: (id) => fileOf(id),
    now: () => this.at,
  });
  of = (...asked: [id: string, as: StillAsked['as'], v?: string][]): Promise<MapStill[]> =>
    this.stills.of(asked.map(([id, as, v]) => ({ id, as, v: v ?? null })));
}

const vOf = (still: MapStill | undefined): string => {
  if (still?.t !== 'chat' && still?.t !== 'screen') throw new Error(`no still: ${still?.t}`);
  return still.v;
};

describe('the lines of a still', () => {
  const made = (said: unknown[]) => {
    const row = session({}, said);
    return (newestOf(fileOf(row.claudeSessionId ?? '')) ?? []).map(previewItem);
  };

  test('who said what, as plain text, and a call as what it does', () => {
    const items = made([
      L.typed(1, 'Move the **totals**\ninto one function'),
      L.said(2, 'm1', '## Plan\n\n- read `cart.ts`\n- **move** it\n\n```ts\n# kept *as is*\n```'),
      L.tool(3, 't1', 'Bash', { command: 'bun test cart.test.ts' }),
    ]);
    expect(stillLines(items, 'Now the [tax](https://example.com)')).toEqual([
      { by: 'you', text: 'Move the **totals** into one function' },
      { by: 'claude', text: 'Plan' },
      { by: 'claude', text: 'read cart.ts' },
      { by: 'claude', text: 'move it' },
      { by: 'claude', text: '# kept *as is*' },
      { by: 'did', text: 'Bash: bun test cart.test.ts' },
      { by: 'claude', text: 'Now the tax' },
    ]);
    expect(stillLines([])).toEqual([]);
  });

  test('its newest lines, no more than a tile holds', () => {
    const many = made([
      L.said(1, 'm1', Array.from({ length: 90 }, (_, i) => `line ${i}`).join('\n')),
    ]);
    const kept = stillLines(many);
    expect(kept).toHaveLength(26);
    expect(kept.at(-1)?.text).toBe('line 89');
    const long = stillLines(made([L.said(1, 'm1', 'word '.repeat(3000))]));
    expect(long.map((l) => l.text).join('').length).toBeLessThan(1700);
  });
});

describe('the stills of many sessions', () => {
  let s = new Setup();
  beforeEach(() => {
    s = new Setup();
  });

  test('each as its chat or its terminal, in the order asked', async () => {
    const chat = session({}, [L.said(1, 'm1', 'Totals moved')]);
    const screen = session({}, [L.said(1, 'm1', 'not this')]);
    s.screens.set(screen.id, '● 6 pass\n');
    expect(await s.of([screen.id, 'screen'], [chat.id, 'chat'], ['gone', 'chat'])).toEqual([
      { t: 'screen', id: screen.id, v: expect.any(String), text: '● 6 pass', cols: 120 },
      {
        t: 'chat',
        id: chat.id,
        v: expect.any(String),
        lines: [{ by: 'claude', text: 'Totals moved' }],
      },
      { t: 'none', id: 'gone' },
    ]);
  });

  test('what did not change is neither read nor sent again', async () => {
    const row = session({}, [L.said(1, 'm1', 'one')]);
    const [first] = await s.of([row.id, 'chat']);
    const v = vOf(first);
    expect(await s.of([row.id, 'chat', v])).toEqual([{ t: 'same', id: row.id }]);
    // Another page has nothing yet: it gets it from what is kept.
    expect(await s.of([row.id, 'chat'])).toEqual([first as MapStill]);
    expect(s.stills.reads).toBe(1);
    more(row, [L.said(2, 'm2', 'two')]);
    const [next] = await s.of([row.id, 'chat', v]);
    expect(next).toMatchObject({ t: 'chat', lines: [{ text: 'one' }, { text: 'two' }] });
    expect(s.stills.reads).toBe(2);
  });

  test('one that said nothing at all is read once too', async () => {
    const row = session({ state: 'stopped' }, [L.result(1, 'gone', 'a result alone')]);
    for (let i = 0; i < 3; i++) expect(await s.of([row.id, 'chat'])).toMatchObject([{ t: 'none' }]);
    expect(s.stills.reads).toBe(1);
  });

  test('a terminal asleep is never asked: it shows what was said last', async () => {
    const row = session({ state: 'stopped' }, [L.said(1, 'm1', 'Good night')]);
    s.screens.set(row.id, 'its whole screen');
    expect(await s.of([row.id, 'screen'])).toMatchObject([
      { t: 'chat', lines: [{ text: 'Good night' }] },
    ]);
    expect(s.asked).toEqual([]);
  });

  test('with no conversation yet, its terminal; through the Agent SDK there is none', async () => {
    const fresh = session({ claudeSessionId: null });
    s.screens.set(fresh.id, 'Is this a project you trust?');
    expect(await s.of([fresh.id, 'chat'])).toMatchObject([{ t: 'screen' }]);
    const sdk = session({ claudeSessionId: null, backing: 'chat' });
    s.screens.set(sdk.id, 'its last reply');
    expect(await s.of([sdk.id, 'screen'])).toEqual([{ t: 'none', id: sdk.id }]);
    expect(s.asked).toEqual([fresh.id]);
  });

  test('a screen is asked for every 3 s, and every 12 s once it stood still', async () => {
    const row = session();
    s.screens.set(row.id, 'building');
    const asks = async (ms: number) => {
      const before = s.asked.length;
      for (let t = 0; t < ms; t += 1000) {
        s.at += 1000;
        await s.of([row.id, 'screen']);
      }
      return s.asked.length - before;
    };
    await s.of([row.id, 'screen']);
    expect(await asks(18_000)).toBe(6);
    await asks(12_000);
    expect(await asks(24_000)).toBe(2);
    s.screens.set(row.id, 'built');
    await asks(12_000);
    expect(await asks(9_000)).toBe(3);
  });

  test('two pages at once ask for it once, a terminal that ended keeps what it showed', async () => {
    const row = session();
    s.screens.set(row.id, 'building');
    const [a, b] = await Promise.all([s.of([row.id, 'screen']), s.of([row.id, 'screen'])]);
    expect(a).toEqual(b);
    expect(s.asked).toHaveLength(1);
    s.screens.delete(row.id);
    s.at += 5000;
    expect(await s.of([row.id, 'screen'])).toMatchObject([{ text: 'building' }]);
  });

  test('a hundred screens are asked for a few at a time', async () => {
    const rows = Array.from({ length: 30 }, () => session());
    for (const row of rows) s.screens.set(row.id, `screen of ${row.id}`);
    const found = await s.of(...rows.map((r): [string, 'screen'] => [r.id, 'screen']));
    expect(found.map((f) => f.t === 'screen' && f.text)).toEqual(
      rows.map((r) => `screen of ${r.id}`),
    );
    expect(s.most).toBe(4);
  });

  test('what nobody asks for is let go', async () => {
    const [one, two] = [session({}, [L.said(1, 'm', 'a')]), session({}, [L.said(1, 'm', 'b')])];
    await s.of([one.id, 'chat'], [two.id, 'chat']);
    expect(s.stills.size).toBe(2);
    s.at += 61_000;
    await s.of([two.id, 'chat']);
    expect(s.stills.size).toBe(1);
  });

  test('no secret is in one, neither in a chat nor on a screen', async () => {
    const key = `sk-ant-${'a1b2'.repeat(8)}`;
    const chat = session({}, [
      L.typed(1, `Use API_KEY=${key} for it`),
      L.said(2, 'm1', `I put ${key} into the file`),
      L.tool(3, 't1', 'Bash', { command: `curl -H "Authorization: Bearer ${key}" example.com` }),
    ]);
    const screen = session();
    s.screens.set(screen.id, `$ export TOKEN=${key}\n${key}`);
    const said = JSON.stringify(await s.of([chat.id, 'chat'], [screen.id, 'screen']));
    expect(said).not.toContain('a1b2');
    expect(said.match(/\[redacted\]/g)?.length).toBeGreaterThanOrEqual(4);
  });

  test('one that cannot be read leaves the others theirs', async () => {
    const quiet = spyOn(console, 'error').mockImplementation(() => {});
    const [bad, good] = [session({}, []), session({}, [L.said(1, 'm', 'fine')])];
    const broken = new MapStills({
      db,
      read: async () => ({ text: '', cols: 80 }),
      locate: (id) => {
        if (id === bad.claudeSessionId) throw new Error('unreadable');
        return fileOf(id);
      },
    });
    const ask = (row: HostedRow): StillAsked => ({ id: row.id, as: 'chat', v: null });
    expect(await broken.of([ask(bad), ask(good)])).toMatchObject([{ t: 'none' }, { t: 'chat' }]);
    quiet.mockRestore();
  });
});

describe('the route', () => {
  const ids = (count: number) => Array.from({ length: count }, (_, i) => `id-${i}`).join(',');

  test('takes 1 to 100 different sessions, each with what the page has of it', () => {
    expect(stillsAsked({ chat: 'a~1x,b', screen: 'c' })).toEqual([
      { id: 'a', as: 'chat', v: '1x' },
      { id: 'b', as: 'chat', v: null },
      { id: 'c', as: 'screen', v: null },
    ]);
    expect(stillsAsked({ chat: ids(MOST_STILLS) })).toHaveLength(100);
    for (const query of [
      {},
      { chat: '' },
      { chat: ids(101) },
      { chat: 'a', screen: 'a' },
      { chat: 'a~1,a~2' },
      { chat: '../a' },
      { chat: 'a~' },
      { chat: 'a,,b' },
    ]) {
      expect(stillsAsked(query)).toBeNull();
    }
  });

  test('answers them at once, never to be kept by a browser', async () => {
    const s = new Setup();
    const app = new Hono();
    mapStillRoutes(app, s.stills);
    expect((await app.request(MAP_STILLS)).status).toBe(400);
    const row = session({}, [L.said(1, 'm1', 'Cart')]);
    const res = await app.request(`${MAP_STILLS}?chat=${row.id}`);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(((await res.json()) as MapStillsResponse).stills).toMatchObject([
      { t: 'chat', id: row.id },
    ]);
  });

  test('a paired device may ask; a linked computer never, at any level', () => {
    expect(macOnlyRoute('GET', MAP_STILLS)).toBe(false);
    const levels: ComputerLevel[] = ['look', 'work', 'host'];
    for (const level of levels) {
      expect(relayMay(level, 'GET', MAP_STILLS)).toBe(false);
      expect(computerMay(level, 'GET', MAP_STILLS)).toBe(false);
    }
  });

  test('a Claude Code session is refused, in words', async () => {
    const s = new Setup();
    const guarded = new Hono();
    ownerOnlyRoutes(guarded, async () => ({ sessionId: 's-1', cwd: null, pid: 1 }));
    mapStillRoutes(guarded, s.stills);
    const res = await guarded.fetch(new Request(`http://localhost${MAP_STILLS}?chat=a`), LOOPBACK);
    expect([res.status, await res.json()]).toEqual([403, { error: NO_SESSION_MAP }]);
  });
});
