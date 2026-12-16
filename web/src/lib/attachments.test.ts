import { describe, expect, test } from 'bun:test';
import {
  ATTACH_MAX,
  attachmentsIn,
  closesMenu,
  sizeWords,
  tooBig,
  withAttachments,
} from './attachments';

const path = (name: string) => `/Users/me/vitrine/data/attachments/h-1/${name}`;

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
