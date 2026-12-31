import { describe, expect, test } from 'bun:test';
import type { KeptDraft } from '@shared/types';
import {
  copyKept,
  draftInput,
  type HeldDraft,
  heldDraft,
  withDropped,
  withoutDropped,
} from './card-drop';
import type { ChatDraft, PreparedPrompt } from './chat-draft';

const file = (name: string) => ({ path: `/kept/${name}`, name, original: name, bytes: 1 });
const prompt = (id: string): PreparedPrompt => ({ id, text: id, files: [], at: 1 });
const kept = (over: Partial<KeptDraft> = {}): KeptDraft => ({
  text: 'as saved',
  caret: 2,
  files: [file('a.png')],
  prepared: [],
  textAt: 50,
  page: 'phone-1',
  ...over,
});
const copy = (over: Partial<ChatDraft> = {}): ChatDraft => ({
  text: 'as copied',
  caret: 9,
  files: [],
  from: 50,
  at: 60,
  ...over,
});
const PAGE = 'mac-1';
const held = (over: Partial<HeldDraft> = {}): HeldDraft => ({
  text: '',
  caret: 0,
  files: [],
  prepared: [],
  preparedToo: false,
  ...over,
});

describe('the draft a file is put in', () => {
  test('nothing written: an empty one', () => {
    expect(heldDraft(null, null, PAGE)).toEqual(held());
  });

  test('the server’s, with no copy here or one that holds no more', () => {
    const theirs = held({ text: 'as saved', caret: 2, files: [file('a.png')] });
    expect(heldDraft(null, kept(), PAGE)).toEqual(theirs);
    // An older text of this browser's: another device has written since.
    expect(heldDraft(copy({ from: 40 }), kept(), PAGE)).toEqual(theirs);
  });

  test('the copy’s, while the server does not have it yet, its prepared prompts too', () => {
    const mine = copy({ unsent: true, prepared: [prompt('p')] });
    expect(heldDraft(mine, kept(), PAGE)).toEqual(
      held({ text: 'as copied', caret: 9, prepared: [prompt('p')], preparedToo: true }),
    );
  });

  test('none when the box would ask which of two texts to keep', () => {
    expect(heldDraft(copy({ unsent: true, from: 40 }), kept(), PAGE)).toBeNull();
  });
});

describe('a file put in and taken out', () => {
  test('stands after those there, the text untouched', () => {
    const was = held({ text: 'Look at this', caret: 4, files: [file('a.png')] });
    const now = withDropped(was, [file('b.png')], '');
    expect(now).toEqual({ ...was, files: [file('a.png'), file('b.png')] });
    expect(withoutDropped(now, ['b.png'], '')).toEqual(was);
  });

  test('a path goes to the end of the text, the caret after it', () => {
    const now = withDropped(held({ text: 'Look at' }), [], '@src/a.ts');
    expect(now).toMatchObject({ text: 'Look at @src/a.ts ', caret: 18 });
    expect(withoutDropped(now, [], '@src/a.ts')?.text.trim()).toBe('Look at');
  });

  test('nothing to take out once the message was sent', () => {
    expect(withoutDropped(held(), ['b.png'], '@src/a.ts')).toBeNull();
    expect(withoutDropped(held({ text: 'Next' }), ['b.png'], '')).toBeNull();
  });
});

test('the prepared prompts are saved only when they wait to be', () => {
  expect(draftInput(held({ text: 'x', prepared: [prompt('p')] }))).toEqual({
    text: 'x',
    caret: 0,
    files: [],
  });
  expect(draftInput(held({ prepared: [prompt('p')], preparedToo: true }))).toMatchObject({
    prepared: [prompt('p')],
    known: ['p'],
  });
});

test('the copy of this browser is level with what the server kept, and gone with it', () => {
  const all = copyKept({ other: copy() }, 'h', kept({ prepared: [prompt('p')] }), 70);
  expect(all.h).toEqual({
    text: 'as saved',
    caret: 2,
    files: [file('a.png')],
    prepared: [prompt('p')],
    from: 50,
    at: 70,
  });
  expect(Object.keys(copyKept(all, 'h', null, 80))).toEqual(['other']);
});
