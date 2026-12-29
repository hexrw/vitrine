// Files dropped on the desktop app's window (web/src/lib/drops.ts), and what the page asks the app of
// them (web/src/lib/desktop-app.ts).
import { describe, expect, test } from 'bun:test';
import { DROPPED, droppedFiles, placeIn, readDropped, takesDrops } from './desktop-app';
import { canCopy, pathWords, shellWords, spaced, taken, typeOf, within, without } from './drops';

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

  test('its type by its name', () => {
    expect(['a.jpg', 'b.PDF', 'c.ts', 'png'].map(typeOf)).toEqual([
      'image/jpeg',
      'application/pdf',
      '',
      'image/png',
    ]);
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
  const app = (dropped: unknown, read: unknown = async () => new ArrayBuffer(0)) => ({
    __VITRINE_DESKTOP_BRIDGE__: { droppedFiles: async () => dropped, readDropped: read },
  });
  const a = file('/srv/a.ts');

  test('nothing in a browser or an older app, whose own drops then come', async () => {
    for (const page of [{}, { __VITRINE_DESKTOP_BRIDGE__: { programs: async () => null } }]) {
      expect(takesDrops(page)).toBe(false);
      expect(await droppedFiles(page)).toBeNull();
    }
  });

  test('its files, those that are whole', async () => {
    const said = { drop: 3, files: [a, { ...a, path: 'a.ts' }, { n: 1 }, null] };
    expect(await droppedFiles(app(said))).toEqual({ drop: 3, files: [a] });
    for (const none of [null, { drop: 3, files: [] }, { files: [a] }, 'x']) {
      expect(await droppedFiles(app(none))).toBeNull();
    }
  });

  test('a file’s bytes, however they come, or the app’s own sentence', async () => {
    const bytes = new Uint8Array([1, 2, 255]);
    expect(
      await readDropped(
        app(null, async () => bytes.buffer),
        3,
        0,
      ),
    ).toEqual(bytes);
    expect(
      await readDropped(
        app(null, async () => [1, 2, 255]),
        3,
        0,
      ),
    ).toEqual(bytes);
    const late = app(null, () => Promise.reject('That was dropped too long ago: drop it again.'));
    expect(readDropped(late, 3, 0)).rejects.toThrow('too long ago');
    expect(
      readDropped(
        app(null, async () => null),
        3,
        0,
      ),
    ).rejects.toThrow('cannot be read');
  });

  test('the place, from its event', () => {
    const event = (detail: unknown) => Object.assign(new Event(DROPPED), { detail });
    expect(placeIn(event({ x: 4, y: 6 }))).toEqual({ x: 4, y: 6 });
    expect(placeIn(event(null))).toBeNull();
    expect(placeIn(event({ x: '4' }))).toBeNull();
  });
});
