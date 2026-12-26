// An iPhone's photo attached in the chat (src/core/heic.ts): told by its bytes, turned into a JPEG
// by `sips` on a copy that goes afterwards, made smaller only when Claude would not take it, and
// refused in words when sips is missing, fails, hangs or gives something else. The sips here is a
// script, and the photo a file type box with nothing behind it.
import { afterAll, beforeEach, expect, test } from 'bun:test';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ATTACHMENT_MAX, ATTACHMENT_NAME, attachmentsDir } from '../src/core/attachments.ts';
import { heicToJpeg, isHeic } from '../src/core/heic.ts';
import { PROMPT_IMAGES } from '../src/shared/sdk-control.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-heic-')));
const before = { home: process.env.VITRINE_HOME, sips: process.env.VITRINE_SIPS_BIN };
process.env.VITRINE_HOME = join(root, 'data');
const log = join(root, 'asked');
const put = (name: 'VITRINE_HOME' | 'VITRINE_SIPS_BIN', value: string | undefined) => {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
};
afterAll(() => {
  put('VITRINE_HOME', before.home);
  put('VITRINE_SIPS_BIN', before.sips);
  rmSync(root, { recursive: true, force: true });
});
beforeEach(() => rmSync(log, { force: true }));

/** A file type box: the major brand, its version, the compatible brands. */
const box = (major: string, ...compatible: string[]): Uint8Array<ArrayBuffer> => {
  const words = Buffer.from(`ftyp${major}\0\0\0\0${compatible.join('')}`, 'latin1');
  const size = Buffer.alloc(4);
  size.writeUInt32BE(words.length + 4);
  return new Uint8Array(Buffer.concat([size, words, Buffer.from('invented')]));
};
const PHOTO = box('heic', 'mif1', 'heic');

/** A stand-in for sips: says what it was asked, then does `then` with the file to write in $out. */
function sips(then: string): void {
  const path = join(root, 'fake-sips');
  writeFileSync(path, `#!/bin/sh\necho "$@" >> '${log}'\nfor out in "$@"; do :; done\n${then}\n`, {
    mode: 0o755,
  });
  process.env.VITRINE_SIPS_BIN = path;
}
const JPEG = `printf '\\377\\330\\377\\340small' > "$out"`;
const asked = () => readFileSync(log, 'utf8').trim().split('\n');
const left = () => readdirSync(attachmentsDir('h1'));

test('HEIC and HEIF are told by the brands of their first box; AVIF, a video and text are not', () => {
  expect(isHeic(PHOTO)).toBe(true);
  expect(isHeic(box('mif1', 'mif1', 'heic'))).toBe(true);
  expect(isHeic(box('msf1', 'hevc'))).toBe(true);
  expect(isHeic(box('avif', 'mif1', 'avif'))).toBe(false);
  expect(isHeic(box('isom', 'mp42'))).toBe(false);
  // The version field and what follows the box are no brands.
  expect(isHeic(box('mif1', 'miaf'))).toBe(false);
  expect(isHeic(new TextEncoder().encode('a note about heic and ftyp'))).toBe(false);
  expect(isHeic(new Uint8Array())).toBe(false);
});

test('sips turns a copy in the session’s folder into a JPEG; neither file stays', async () => {
  sips(`cp "$4" '${join(root, 'copy')}'\n${JPEG}`);
  const jpeg = await heicToJpeg('h1', PHOTO);
  expect(jpeg.toString('latin1')).toBe('\xff\xd8\xff\xe0small');
  expect(new Uint8Array(readFileSync(join(root, 'copy')))).toEqual(PHOTO);
  const [args, ...more] = asked();
  expect(more).toEqual([]);
  const words = (args ?? '').split(' ');
  expect(words.slice(0, 3)).toEqual(['-s', 'format', 'jpeg']);
  expect(words[4]).toBe('--out');
  // Both by names the hourly sweep knows.
  for (const path of [words[3], words[5]]) {
    expect(path?.startsWith(`${attachmentsDir('h1')}/`)).toBe(true);
    expect(path?.split('/').at(-1)).toMatch(ATTACHMENT_NAME);
  }
  expect(left()).toEqual([]);
});

test('a JPEG larger than Claude takes as one image is made again, smaller', async () => {
  sips(
    `case "$*" in *' -Z '*) ${JPEG} ;; *) head -c ${PROMPT_IMAGES.each + 1} /dev/zero > "$out" ;; esac`,
  );
  expect((await heicToJpeg('h1', PHOTO)).length).toBe(9);
  expect(asked().map((line) => line.includes('-Z 2576'))).toEqual([false, true]);
});

test('refused in words: no sips, a failure, a hang, no picture, one too large; nothing stays', async () => {
  const refusal = (timeoutMs?: number) =>
    heicToJpeg('h1', PHOTO, timeoutMs).then(
      () => null,
      (error: { status: number; message: string }) => [error.status, error.message],
    );
  const failed = [
    415,
    'This HEIC photo could not be turned into a JPEG: attach it as a JPEG or a PNG.',
  ];
  process.env.VITRINE_SIPS_BIN = join(root, 'no-such-sips');
  expect(existsSync(join(root, 'no-such-sips'))).toBe(false);
  expect(await refusal()).toEqual([
    415,
    'HEIC photos can only be attached where Vitrine runs on a Mac: attach a JPEG or a PNG.',
  ]);
  sips('exit 1');
  expect(await refusal()).toEqual(failed);
  sips('exec sleep 30');
  expect(await refusal(200)).toEqual(failed);
  // It ends well and wrote nothing, or no JPEG.
  sips('exit 0');
  expect(await refusal()).toEqual(failed);
  sips('echo no > "$out"');
  expect(await refusal()).toEqual(failed);
  sips(`head -c ${ATTACHMENT_MAX + 1} /dev/zero > "$out"`);
  expect(await refusal()).toEqual([413, 'As a JPEG this photo is larger than 10 MB.']);
  expect(left()).toEqual([]);
});
