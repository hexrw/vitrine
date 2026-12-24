// Small files read again and again (src/core/kept-file.ts): one that stands unchanged is read once;
// one written, replaced or gone is read at the next ask, also two writes of the same length in quick
// succession; and those of a folder that went are forgotten.
import { afterAll, describe, expect, test } from 'bun:test';
import {
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FRESH_MS, KeptFiles } from '../src/core/kept-file.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vitrine-kept-file-'));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

const LONG_AGO = new Date(Date.now() - FRESH_MS * 60);

function made(most?: number) {
  const read: string[] = [];
  const files = new KeptFiles<string | null>((path) => {
    read.push(path);
    try {
      return readFileSync(path, 'utf8');
    } catch {
      return null;
    }
  }, most);
  /** Writes a file; `old`: as one that was written long ago. */
  const put = (name: string, text: string, old = true) => {
    const path = join(ROOT, name);
    writeFileSync(path, text);
    if (old) utimesSync(path, LONG_AGO, LONG_AGO);
    return path;
  };
  return { files, put, reads: () => read.length };
}

describe('a small file read again and again', () => {
  test('is read once while it stands unchanged', () => {
    const { files, put, reads } = made();
    const path = put('stands', 'idle');
    expect([files.get(path), files.get(path), files.get(path)]).toEqual(['idle', 'idle', 'idle']);
    expect(reads()).toBe(1);
  });

  test('is read again at the next ask once written, of the same length too', () => {
    const { files, put } = made();
    const path = put('written', 'busy');
    expect(files.get(path)).toBe('busy');
    // One write right after another, each asked for at once: no two may be taken for one.
    for (const text of ['idle', 'busy', 'wait', 'idle']) {
      put('written', text, false);
      expect(files.get(path)).toBe(text);
    }
  });

  test('is read again when another file took its place, of the same length and time', () => {
    const { files, put } = made();
    const path = put('replaced', 'one');
    expect(files.get(path)).toBe('one');
    renameSync(put('replaced.new', 'two'), path);
    expect(statSync(path).mtimeMs).toBe(LONG_AGO.getTime());
    expect(files.get(path)).toBe('two');
  });

  test('that is gone, or came back, is seen so', () => {
    const { files, put } = made();
    const path = put('gone', 'here');
    expect(files.get(path)).toBe('here');
    rmSync(path);
    expect(files.get(path)).toBeNull();
    expect(files.size).toBe(0);
    put('gone', 'back');
    expect(files.get(path)).toBe('back');
  });

  test('no more are kept than asked for, and none of a file no longer in its folder', () => {
    const { files, put, reads } = made(2);
    const [a, b, c] = [put('a', '1'), put('b', '2'), put('c', '3')];
    for (const path of [a, b, c]) files.get(path);
    expect(files.size).toBe(2);
    files.get(c);
    expect(reads()).toBe(3);
    files.get(a);
    expect(reads()).toBe(4);
    files.keepOnly(new Set([a]));
    expect(files.size).toBe(1);
  });
});
