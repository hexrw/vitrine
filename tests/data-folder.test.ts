// The data folder's mode (src/core/data-folder.ts), on temporary folders: made for this account
// alone, the default one tightened as the server starts, any other left and named by the doctor.
import { afterAll, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dataFolderLine, makeDataFolder, tightenDataFolder } from '../src/core/data-folder.ts';
import { open } from '../src/core/db.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-data-folder-')));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const mode = (path: string) => (statSync(path).mode & 0o777).toString(8);
/** A folder with this mode, whatever the umask. */
function folder(name: string, bits: number): string {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, bits);
  return dir;
}

describe('making it', () => {
  test('the folder is this account’s alone; those above it are made as any other', () => {
    const dir = join(root, 'made', 'below', 'data');
    makeDataFolder(dir);
    expect(mode(dir)).toBe('700');
    mkdirSync(join(root, 'plain'));
    expect(mode(join(root, 'made', 'below'))).toBe(mode(join(root, 'plain')));
  });

  test('one that is there keeps its mode', () => {
    const dir = folder('there', 0o755);
    makeDataFolder(dir);
    expect(mode(dir)).toBe('755');
  });

  test('opening the store makes it so', () => {
    const before = process.env.VITRINE_HOME;
    const dir = join(root, 'opened');
    process.env.VITRINE_HOME = dir;
    try {
      open().sqlite.close();
    } finally {
      if (before === undefined) delete process.env.VITRINE_HOME;
      else process.env.VITRINE_HOME = before;
    }
    expect(mode(dir)).toBe('700');
  });
});

describe('tightening it as the server starts', () => {
  test('the default folder, and nothing inside it', () => {
    const dir = folder('default', 0o755);
    writeFileSync(join(dir, 'config.json'), '{}');
    chmodSync(join(dir, 'config.json'), 0o644);
    expect(tightenDataFolder(dir, dir)).toEqual({ from: 0o755 });
    expect(mode(dir)).toBe('700');
    expect(mode(join(dir, 'config.json'))).toBe('644');
    expect(tightenDataFolder(dir, dir)).toBeNull();
  });

  test('not a folder the person named, nor one a link leads to, nor one that is not there', () => {
    const own = folder('own', 0o755);
    expect(tightenDataFolder(own, join(root, 'default'))).toBeNull();
    const link = join(root, 'link');
    symlinkSync(own, link);
    expect(tightenDataFolder(link, link)).toBeNull();
    expect(mode(own)).toBe('755');
    const none = join(root, 'none');
    expect(tightenDataFolder(none, none)).toBeNull();
  });
});

test('the doctor names a folder other accounts can open, and how to close it', () => {
  const dir = folder('shared', 0o750);
  expect(dataFolderLine(dir)).toBe(
    `${dir} (mode 750, open to other accounts of this computer: chmod 700 it)`,
  );
  chmodSync(dir, 0o700);
  expect(dataFolderLine(dir)).toBe(dir);
});
