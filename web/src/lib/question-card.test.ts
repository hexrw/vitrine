import { describe, expect, test } from 'bun:test';
import type { Item, QuestionAttachment, QuestionRecord } from '@shared/types';
import {
  clock,
  composeAnswer,
  drawable,
  FOLD_AT,
  folds,
  questionView,
  secondsLeft,
} from './question-card';

const question = (extra: Partial<QuestionRecord> = {}): QuestionRecord =>
  ({
    id: 'r1',
    kind: 'question',
    state: 'open',
    text: 'Where should the cart total go?',
    defaultAction: null,
    answer: null,
    ...extra,
  }) as QuestionRecord;

const item = (extra: Partial<Item>): Item => ({
  id: 41,
  sessionId: 's1',
  kind: 'image',
  title: 'Cart today',
  caption: null,
  section: null,
  objectKey: 's1/cart.png',
  posterKey: null,
  thumbKey: null,
  url: null,
  body: null,
  meta: {},
  size: 2048,
  width: 1200,
  height: 800,
  createdAt: 0,
  ...extra,
});

const attached = (
  it: Item | null | undefined,
  title: string | null = null,
): QuestionAttachment => ({
  kind: 'item',
  itemId: 41,
  title,
  item: it,
});

describe('questionView', () => {
  test('a plain question shows as before: no rich parts, its own words allowed, one answer', () => {
    const view = questionView(question({ options: ['Yes', 'No'] }));
    expect(view.rich).toBe(false);
    expect(view.detail).toBeNull();
    expect(view.attachments).toEqual([]);
    expect(view.freeText).toBe(true);
    expect(view.multiple).toBe(false);
    expect(view.choices.map((c) => [c.label, c.tip, c.detail])).toEqual([
      ['Yes', null, null],
      ['No', null, null],
    ]);
    expect(view.plainOptions).toBe(true);
  });

  test('choices follow the options, matched by label when the order differs', () => {
    const view = questionView(
      question({
        options: ['Sidebar', 'Under the items'],
        choices: [
          { label: 'Under the items', tip: 'Where it is today', detail: null, attachments: [] },
          { label: 'Sidebar', tip: 'Always visible', detail: 'Stays in view.', attachments: [] },
        ],
      }),
    );
    expect(view.choices.map((c) => [c.label, c.tip])).toEqual([
      ['Sidebar', 'Always visible'],
      ['Under the items', 'Where it is today'],
    ]);
    expect(view.choices[0]?.more).toBe(true);
    expect(view.choices[1]?.more).toBe(false);
    expect(view.rich).toBe(true);
    expect(view.plainOptions).toBe(false);
  });

  test('options only hides the text box; without options the text box stays', () => {
    expect(questionView(question({ options: ['A'], freeText: false })).freeText).toBe(false);
    expect(questionView(question({ freeText: false })).freeText).toBe(true);
  });

  test('several choices need options; blank descriptions count as none', () => {
    expect(questionView(question({ multiple: true })).multiple).toBe(false);
    const view = questionView(question({ options: ['A', 'B'], multiple: true, detail: '  ' }));
    expect(view.multiple).toBe(true);
    expect(view.plainOptions).toBe(false);
    expect(view.detail).toBeNull();
  });

  test('the default the session takes meanwhile, only while the question is open', () => {
    expect(questionView(question({ defaultAction: 'keep it under the items' })).meanwhile).toBe(
      'keep it under the items',
    );
    expect(
      questionView(question({ defaultAction: 'keep it', state: 'answered' })).meanwhile,
    ).toBeNull();
  });
});

describe('folds', () => {
  test('open up to the limit, folded beyond it', () => {
    expect(folds('a'.repeat(FOLD_AT))).toBe(false);
    expect(folds('a'.repeat(FOLD_AT + 1))).toBe(true);
    expect(folds(`  ${'a'.repeat(FOLD_AT)}  `)).toBe(false);
  });
});

describe('drawable', () => {
  test('an image at its file, with its size and a name to enlarge it by', () => {
    expect(drawable(attached(item({})))).toEqual({
      kind: 'image',
      src: '/files/s1/cart.png',
      title: 'Cart today',
      width: 1200,
      height: 800,
    });
  });

  test('the attachment’s own title comes before the item’s', () => {
    expect(drawable(attached(item({}), 'Today')).title).toBe('Today');
  });

  test('a reference that no longer resolves is gone, never a broken picture', () => {
    expect(drawable(attached(null, 'Old shot'))).toEqual({ kind: 'gone', title: 'Old shot' });
    expect(drawable(attached(undefined))).toEqual({ kind: 'gone', title: null });
    expect(drawable(attached(item({ objectKey: null })))).toEqual({
      kind: 'gone',
      title: 'Cart today',
    });
  });

  test('a video plays in place, with its poster', () => {
    expect(
      drawable(attached(item({ kind: 'video', objectKey: 's1/flow.webm', posterKey: 's1/p.jpg' }))),
    ).toEqual({
      kind: 'video',
      src: '/files/s1/flow.webm',
      file: '/files/s1/flow.webm?download=1',
      poster: '/files/s1/p.jpg',
      title: 'Cart today',
    });
  });

  test('a diagram item is drawn from its source', () => {
    expect(
      drawable(attached(item({ kind: 'diagram', objectKey: null, body: 'graph TD; A-->B' }))),
    ).toEqual({ kind: 'mermaid', source: 'graph TD; A-->B', title: 'Cart today' });
  });

  test('any other file is a link to it; a web link opens its address; the rest the session page', () => {
    expect(drawable(attached(item({ kind: 'pdf', objectKey: 's1/a.pdf', title: null })))).toEqual({
      kind: 'link',
      href: '/files/s1/a.pdf',
      title: 'a.pdf',
      external: true,
    });
    expect(
      drawable(attached(item({ kind: 'link', objectKey: null, url: 'https://example.com/x' }))),
    ).toEqual({ kind: 'link', href: 'https://example.com/x', title: 'Cart today', external: true });
    expect(
      drawable(attached(item({ kind: 'link', objectKey: null, url: 'javascript:alert(1)' }))),
    ).toEqual({ kind: 'link', href: '/s/s1', title: 'Cart today', external: false });
    expect(drawable(attached(item({ kind: 'note', objectKey: null, body: 'n' })))).toEqual({
      kind: 'link',
      href: '/s/s1',
      title: 'Cart today',
      external: false,
    });
  });

  test('diagrams and tables are drawn as they came', () => {
    expect(drawable({ kind: 'mermaid', source: 'graph LR; A-->B', title: null })).toEqual({
      kind: 'mermaid',
      source: 'graph LR; A-->B',
      title: null,
    });
    const table = { kind: 'table', columns: ['Size', 'Px'], rows: [['S', '390']], title: 'Sizes' };
    expect(drawable(table as QuestionAttachment)).toEqual(table as ReturnType<typeof drawable>);
  });
});

describe('composeAnswer', () => {
  const options = ['Sidebar', 'Under the items', 'Both'];
  test('the picked options in the session’s order, then the owner’s own words', () => {
    expect(composeAnswer(options, ['Both', 'Sidebar'], '')).toBe('Sidebar, Both');
    expect(composeAnswer(options, ['Sidebar'], '  and on phones too ')).toBe(
      'Sidebar; and on phones too',
    );
    expect(composeAnswer(options, [], ' just text ')).toBe('just text');
    expect(composeAnswer(options, [], '   ')).toBe('');
  });

  test('a pick the options no longer offer is left out', () => {
    expect(composeAnswer(options, ['Gone'], '')).toBe('');
  });
});

describe('the wait', () => {
  test('seconds left while a call waits, none once it ended or when none waits', () => {
    expect(secondsLeft(10_500, 1_000)).toBe(10);
    expect(secondsLeft(1_000, 1_000)).toBeNull();
    expect(secondsLeft(null, 1_000)).toBeNull();
    expect(secondsLeft(undefined, 1_000)).toBeNull();
  });

  test('as a clock', () => {
    expect(clock(5)).toBe('0:05');
    expect(clock(75)).toBe('1:15');
  });
});
