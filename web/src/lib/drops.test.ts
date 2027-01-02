// Files dropped on the desktop app's window (web/src/lib/drops.ts), and what the page asks the app of
// them (web/src/lib/desktop-app.ts).
import { describe, expect, test } from 'bun:test';
import { droppedFiles, knowsDrops } from './desktop-app';
import { canCopy, pathWords, shellWords, spaced, taken, within, without } from './drops';

const file = (path: string, more: { size?: number; folder?: boolean } = {}) => ({
  n: 0,
  name: path.slice(path.lastIndexOf('/') + 1),
  path,
  size: 10,
  folder: false,
  ...more,
});

describe('what a chat makes of a drop', () => {
  const shop = '/Users/me/shop';
  const names = (files: readonly { name: string }[]) => files.map((f) => f.name);

  test('a file of the session’s folder is a path, one from elsewhere a copy, a picture always a copy', () => {
    const { paths, copies } = taken(
      [
        file(`${shop}/src/cart.ts`),
        file(`${shop}/logo.PNG`),
        file('/Users/me/notes.txt'),
        file('/Users/me/shop-old/a.ts'),
      ],
      shop,
    );
    expect(names(paths)).toEqual(['cart.ts']);
    expect(names(copies)).toEqual(['logo.PNG', 'notes.txt', 'a.ts']);
  });

  test('a folder and a file too large to attach can only be a path', () => {
    const files = [
      file('/Users/me/photos', { folder: true }),
      file('/Users/me/film.mov', { size: 11 * 1024 * 1024 }),
    ];
    expect(names(taken(files, shop).paths)).toEqual(['photos', 'film.mov']);
    expect(files.map(canCopy)).toEqual([false, false]);
  });

  test('without a folder known, nothing is in it', () => {
    expect(taken([file(`${shop}/a.ts`)], null).copies).toHaveLength(1);
    expect(within(`${shop}/`, `${shop}/a.ts`)).toBe('a.ts');
    expect(within(shop, shop)).toBeNull();
    expect(within('/', '/a.ts')).toBeNull();
  });
});

describe('a path in the message', () => {
  test('from the session’s folder, as the @ menu writes it', () => {
    const files = [file('/srv/shop/src/a.ts'), file('/srv/shop/my notes.md'), file('/srv/x.log')];
    expect(pathWords(files, '/srv/shop')).toBe('@src/a.ts @"my notes.md" @/srv/x.log');
  });

  test('goes in with the spaces it needs, and out again', () => {
    expect(spaced('', '@a', 0, 0)).toBe('@a ');
    expect(spaced('look at', '@a', 7, 7)).toBe(' @a ');
    expect(spaced('look at this', '@a', 8, 8)).toBe('@a ');
    expect(spaced('see  it', '@a', 4, 4)).toBe('@a');
    expect(without('look at @a and go', '@a')).toBe('look at and go');
    expect(without('@a ', '@a')).toBe('');
    expect(without('look at @b', '@a')).toBe('look at @b');
  });
});

describe('a path in a terminal', () => {
  test('quoted when a shell would read anything in it, never with an Enter', () => {
    const paths = (...given: string[]) => shellWords(given.map((path) => file(path)));
    expect(paths('/srv/shop/a.ts', '/srv/é_1.txt')).toBe('/srv/shop/a.ts /srv/é_1.txt ');
    expect(paths('/srv/my shop')).toBe("'/srv/my shop' ");
    expect(paths("/srv/it's $(id)")).toBe("'/srv/it'\\''s $(id)' ");
    for (const odd of ['/srv/a\nrm -rf x', '/srv/a\rb', '/srv/\u001b[31m']) {
      expect(paths(odd)).toBe('');
    }
    expect(shellWords([])).toBe('');
  });
});

describe('what the app says of a drop', () => {
  const app = (said: unknown) => ({
    __VITRINE_DESKTOP_BRIDGE__: { droppedFiles: async () => said },
  });
  const told = (path: string, size = 10, folder = false) => {
    const { n: _, ...rest } = file(path, { size, folder });
    return rest;
  };

  test('nothing in a browser or an older app: every file is then a copy', async () => {
    for (const page of [{}, { __VITRINE_DESKTOP_BRIDGE__: { programs: async () => null } }]) {
      expect(knowsDrops(page)).toBe(false);
      expect(await droppedFiles(page, [{ name: 'a.ts', size: 10 }])).toEqual([]);
    }
    const fails = {
      __VITRINE_DESKTOP_BRIDGE__: { droppedFiles: () => Promise.reject('not allowed') },
    };
    expect(await droppedFiles(fails, [{ name: 'a.ts', size: 10 }])).toEqual([]);
  });

  test('each file the page was handed finds its path by its name and its size, once', async () => {
    const said = [
      told('/srv/one/a.ts', 5),
      told('/srv/two/a.ts', 6),
      told('/srv/caf\u00e9.txt'),
      told('/srv/photos', 0, true),
      told('/srv/grew.log', 99),
    ];
    const given = [
      { name: 'a.ts', size: 6 },
      { name: 'a.ts', size: 5 },
      { name: 'a.ts', size: 5 },
      { name: 'grew.log', size: 98 },
      { name: 'cafe\u0301.txt', size: 10 },
      { name: 'photos', size: 96 },
    ];
    const found = await droppedFiles(app(said), given);
    expect(found.map((f) => [f.n, f.path, f.folder])).toEqual([
      [0, '/srv/two/a.ts', false],
      [1, '/srv/one/a.ts', false],
      [4, '/srv/caf\u00e9.txt', false],
      [5, '/srv/photos', true],
    ]);
  });

  test('only what is whole', async () => {
    const odd = [{ ...told('/srv/a.ts'), path: 'a.ts' }, { name: 'a.ts' }, null];
    for (const said of [odd, null, 'x', { files: [told('/srv/a.ts')] }]) {
      expect(await droppedFiles(app(said), [{ name: 'a.ts', size: 10 }])).toEqual([]);
    }
  });
});
