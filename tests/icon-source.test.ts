import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { queryWords, rankNames, scoreName } from '../src/core/icon-search.ts';
import { IconSource } from '../src/core/icon-source.ts';
import { type FakeCdn, fakeIconCdn } from './fake-icon-cdn.ts';

let cdn: FakeCdn;
let dir: string;

beforeEach(() => {
  cdn = fakeIconCdn();
  dir = mkdtempSync(join(tmpdir(), 'vitrine-icons-'));
});
afterEach(() => {
  cdn.stop();
  rmSync(dir, { recursive: true, force: true });
});

const source = (over: ConstructorParameters<typeof IconSource>[0] = {}) =>
  new IconSource({ dir, cdn: cdn.url, timeoutMs: 2000, ...over });

describe('a set is fetched once, checked and kept', () => {
  test('the first need fetches the set; the next process reads it from the data folder', async () => {
    const first = source();
    const { icons } = await first.icons(['lucide:bug', 'lucide:home', 'lucide:nope'], 2000);
    expect(icons.get('lucide:bug')?.body).toContain('<circle cx="12"');
    expect(icons.get('lucide:bug')).toMatchObject({ width: 24, height: 24 });
    // An alias draws its parent.
    expect(icons.get('lucide:home')?.body).toBe('<path d="M3 10l9-7 9 7"/>');
    expect(icons.get('lucide:nope')).toBeNull();
    expect(cdn.asked.map((a) => a.path)).toEqual(['/@iconify-json/lucide@1/icons.json']);
    expect(existsSync(join(dir, 'lucide', 'b.json.gz'))).toBe(true);
    expect(existsSync(join(dir, 'lucide.names'))).toBe(true);

    const later = source();
    const again = await later.icons(['lucide:rocket', 'lucide:bug-left'], 2000);
    expect(again.icons.get('lucide:rocket')?.body).toContain('M4.5 16.5');
    // A flipped alias is its parent, turned.
    expect(again.icons.get('lucide:bug-left')?.body).toStartWith('<g transform="translate(24 0)');
    expect(cdn.asked).toHaveLength(1);
  });

  test('the request carries the set’s name only: no cookie, no referrer, a plain agent', async () => {
    await source().icons(['lucide:bug'], 2000);
    const [asked] = cdn.asked;
    expect(asked?.headers.cookie).toBeUndefined();
    expect(asked?.headers.referer).toBeUndefined();
    expect(asked?.headers['user-agent']).toBe('vitrine');
    expect(asked?.query).toBe('?raw');
  });

  test('a hostile drawing and a hidden one never come out of a kept set', async () => {
    const { icons } = await source().icons(['lucide:evil', 'lucide:secret'], 2000);
    expect(icons.get('lucide:evil')).toBeNull();
    expect(icons.get('lucide:secret')).toBeNull();
  });

  test('a name that is not one, or of a set not offered, asks nothing', async () => {
    const { icons } = await source().icons(['lucide:Bug', 'nope:bug', '../x:y'], 2000);
    expect([...icons.values()]).toEqual([null, null, null]);
    expect(cdn.asked).toHaveLength(0);
  });
});

describe('it fails soft', () => {
  test('a set that does not answer in time draws nothing, says it is on its way, and throws not', async () => {
    cdn.slow.set('lucide', 1500);
    const icons = source({ timeoutMs: 300 });
    const started = performance.now();
    const answer = await icons.icons(['lucide:bug'], 100);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(answer.icons.get('lucide:bug')).toBeNull();
    expect(answer.pending).toEqual(['lucide:bug']);
    // Its deadline stops the fetch; the set is not asked for again at once.
    await Bun.sleep(400);
    expect(icons.fetching('lucide')).toBe(false);
    expect((await icons.icons(['lucide:bug'], 100)).pending).toEqual([]);
    expect(cdn.asked).toHaveLength(1);
  });

  test('a bad answer is not kept', async () => {
    cdn.broken.add('lucide');
    const icons = source();
    expect((await icons.icons(['lucide:bug'], 2000)).icons.get('lucide:bug')).toBeNull();
    expect(existsSync(join(dir, 'lucide.names'))).toBe(false);
    expect(await icons.exists('lucide:bug', 100)).toBeNull();
  });

  test('with fetching off nothing is asked; what is kept still draws', async () => {
    await source().icons(['lucide:bug'], 2000);
    const off = source({ allowed: () => false });
    expect((await off.icons(['lucide:rocket', 'tabler:bug'], 2000)).icons).toEqual(
      new Map([
        [
          'lucide:rocket',
          { body: '<path d="M4.5 16.5c-1.5 1.3-2 5-2 5"/>', width: 24, height: 24 },
        ],
        ['tabler:bug', null],
      ]),
    );
    expect(cdn.asked).toHaveLength(1);
  });
});

describe('search', () => {
  test('finds names by their parts across the sets, plain names first, in the sets’ order', async () => {
    const icons = source();
    const found = await icons.search('bug', { prefixes: ['lucide', 'tabler'], waitMs: 2000 });
    expect(found).toEqual({
      names: ['lucide:bug', 'tabler:bug', 'lucide:bug-off'],
      searched: 2,
      sets: 2,
    });
    // Words that mean the same: db finds database.
    expect((await icons.search('db', { prefixes: ['lucide', 'tabler'] })).names).toEqual([
      'tabler:database',
      'lucide:database-zap',
    ]);
  });

  test('sets not kept yet are searched once they arrive; the answer says how many were', async () => {
    cdn.slow.set('tabler', 500);
    const icons = source();
    await icons.fetchSet('lucide');
    const early = await icons.search('bug', { prefixes: ['lucide', 'tabler'], waitMs: 50 });
    expect(early).toMatchObject({ searched: 1, sets: 2 });
    await Bun.sleep(600);
    expect(await icons.search('bug', { prefixes: ['lucide', 'tabler'] })).toMatchObject({
      searched: 2,
    });
  });

  test('the rule: every word must match a part; variants and longer names come later', () => {
    const words = queryWords('bug');
    expect(scoreName('bug', words)).toBeGreaterThan(scoreName('bug-outline', words));
    expect(scoreName('bug-outline', words)).toBeGreaterThan(scoreName('debug-alt-outline', words));
    expect(scoreName('house', words)).toBe(0);
    expect(rankNames([{ prefix: 'a', names: ['x', 'y'] }], '  ', 5)).toEqual([]);
  });

  test('fast enough to type against: every offered set’s size of names in a few ms', () => {
    const names = Array.from({ length: 60_000 }, (_, i) => `shape-${i % 977}-thing-${i}`);
    const sets = [{ prefix: 'big', names }];
    // Warmed once, then the best of three: a machine busy with other work stretches a single
    // run, not the work itself. rankNames keeps nothing between calls, so each run does it all.
    rankNames(sets, 'shape thing', 48);
    let best = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 3; run++) {
      const started = performance.now();
      rankNames(sets, 'shape thing', 48);
      best = Math.min(best, performance.now() - started);
    }
    expect(best).toBeLessThan(150);
  });
});
