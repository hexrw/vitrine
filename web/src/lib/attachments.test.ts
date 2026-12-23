import { describe, expect, test } from 'bun:test';
import { imagesRefusal, PROMPT_IMAGES } from '@shared/sdk-control';
import {
  ATTACH_MAX,
  attachmentsIn,
  attachRefusal,
  closesMenu,
  goesAsImage,
  PICKED_IMAGES,
  sizeWords,
  tooBig,
  turned,
  uploadAgain,
  withAttachments,
  withImages,
} from './attachments';
import { BOX } from './glossary-chat';

const path = (name: string) => `/Users/me/vitrine/data/attachments/h-1/${name}`;

describe('uploadAgain', () => {
  test('the connection or the server failed: Try again', () => {
    for (const status of [undefined, 0, 408, 429, 500, 502, 504]) {
      expect(uploadAgain({ status })).toBe(true);
    }
  });
  test('the server refused the file: the same file would be refused again', () => {
    for (const status of [400, 403, 404, 413, 415]) expect(uploadAgain({ status })).toBe(false);
  });
});

describe('attachments', () => {
  test('sent as @path after what is written, then a space; a path with a space quoted; alone they are the prompt', () => {
    // The space closes Claude Code's own @ menu, which would take the Enter.
    expect(withAttachments('What colour is it?', [path('20261212-101500-ab12cd34.png')])).toBe(
      `What colour is it? @${path('20261212-101500-ab12cd34.png')} `,
    );
    expect(
      withAttachments('  ', [path('20261212-101500-ab12cd34.png'), '/Users/me/my data/x.txt']),
    ).toBe(`@${path('20261212-101500-ab12cd34.png')} @"/Users/me/my data/x.txt" `);
    expect(withAttachments('Just text', [])).toBe('Just text');
  });

  test('a prompt ending with an @path typed by hand gets its space too', () => {
    expect(closesMenu('Read @src/cart.ts')).toBe('Read @src/cart.ts ');
    expect(closesMenu('@notes.md')).toBe('@notes.md ');
    expect(closesMenu('mail me@example.com')).toBe('mail me@example.com');
    expect(closesMenu('Read @src/cart.ts please')).toBe('Read @src/cart.ts please');
  });

  test('found again in a prompt: the ones the server named, out of the words, images marked', () => {
    const png = path('20261212-101500-ab12cd34.png');
    const md = path('20261212-101501-ef56ab78.md');
    expect(attachmentsIn(`What is in these? @${png} @"${md}"`)).toEqual({
      text: 'What is in these?',
      files: [
        { hosted: 'h-1', name: '20261212-101500-ab12cd34.png', image: true },
        { hosted: 'h-1', name: '20261212-101501-ef56ab78.md', image: false },
      ],
    });
    // Any other @path is the owner's own words.
    expect(attachmentsIn('Read @src/cart.ts and @/tmp/attachments/x/notes.png')).toEqual({
      text: 'Read @src/cart.ts and @/tmp/attachments/x/notes.png',
      files: [],
    });
  });

  test('the limit checked before sending, and sizes in words', () => {
    expect(ATTACH_MAX).toBe(10 * 1024 * 1024);
    expect(tooBig(5 * 1024 * 1024)).toBe(false);
    expect(tooBig(ATTACH_MAX + 1)).toBe(true);
    expect(sizeWords(512)).toBe('512 B');
    expect(sizeWords(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(sizeWords(2048)).toBe('2 kB');
  });
});

describe('images to a session through the Agent SDK', () => {
  const shot = path('20261212-101500-ab12cd34.png');
  const photo = path('20261212-101501-ab12cd35.jpg');
  const log = path('20261212-101502-ab12cd36.log');

  test('they leave the text, by their names and in their order; another file stays as @path', () => {
    const text = withAttachments('What is wrong here?', [photo, log, shot]);
    expect(withImages(text, 'h-1')).toEqual({
      text: `What is wrong here? @${log}`,
      images: ['20261212-101501-ab12cd35.jpg', '20261212-101500-ab12cd34.png'],
    });
    expect(withImages(withAttachments('', [shot]), 'h-1')).toEqual({
      text: '',
      images: ['20261212-101500-ab12cd34.png'],
    });
  });

  test('without one, or with another session’s, the text is as written', () => {
    for (const text of ['Just text', withAttachments('Read', [log]), 'See @src/logo.png please']) {
      expect(withImages(text, 'h-1')).toEqual({ text, images: [] });
    }
    const other = withAttachments('Look', [shot]);
    expect(withImages(other, 'h-2')).toEqual({ text: other, images: [] });
  });

  test('refused past the limits of one image and of one message, in words', () => {
    const png = (size: number) => ({ type: 'image/png', size });
    const { each, count, total } = PROMPT_IMAGES;
    expect(attachRefusal(png(each), [])).toBeNull();
    expect(attachRefusal(png(each + 1), [])).toBe(imagesRefusal([each + 1]));
    expect(attachRefusal(png(1), Array(count - 1).fill(1))).toBeNull();
    expect(attachRefusal(png(1), Array(count).fill(1))).toContain(`at most ${count} images`);
    expect(attachRefusal(png(each), [each, each])).toContain('together');
    // The words beside the box say the same numbers.
    expect(BOX.attach.imageHint).toContain(`${each / 1024 / 1024} MB`);
    expect(BOX.attach.imageHint).toContain(`${count} to a message`);
    expect(BOX.attach.hintImages).toContain(`${each / 1024 / 1024} MB`);
    // As base64, in one frame to the session daemon (MAX_FRAME, 16 MB) with room for the text.
    expect((total * 4) / 3).toBeLessThan(15 * 1024 * 1024);
  });

  test('any other file, and every file where images go by their path, has the file’s own limit', () => {
    expect(attachRefusal({ type: 'text/plain', size: 5 * 1024 * 1024 }, [])).toBeNull();
    expect(attachRefusal({ type: 'text/plain', size: ATTACH_MAX + 1 }, [])).toBe(BOX.attach.tooBig);
    expect(attachRefusal({ type: 'image/png', size: ATTACH_MAX }, null)).toBeNull();
    expect(attachRefusal({ type: 'image/png', size: ATTACH_MAX + 1 }, null)).toBe(
      BOX.attach.tooBig,
    );
    // A photo the server turned into a JPEG goes as one; what was one already was not turned.
    expect(turned({ type: 'image/heic' }, { type: 'image/jpeg' })).toBe(true);
    expect(turned({ type: 'image/png' }, { type: 'image/png' })).toBe(false);
    expect(turned({ type: 'text/plain' }, { type: 'text/plain' })).toBe(false);
    expect([...PICKED_IMAGES]).toEqual([
      'image/png',
      'image/jpeg',
      'image/gif',
      'image/webp',
      'image/heic',
      'image/heif',
    ]);
    expect(['image/webp', 'image/heic', 'image/svg+xml', ''].map(goesAsImage)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });
});
