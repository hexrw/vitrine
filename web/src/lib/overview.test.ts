import { describe, expect, test } from 'bun:test';
import type { ActivityFacts, Item, ItemKind, WorkRecord } from '@shared/types';
import { heroProof, overviewGoal, overviewSummary, summaryParts } from './overview';

const facts = (fields: Partial<ActivityFacts>) => ({
  firstPrompt: null,
  recap: null,
  lastMessage: null,
  ...fields,
});

describe('overviewSummary', () => {
  test('the session’s own summary comes first', () => {
    expect(
      overviewSummary('Adds the lightbox', facts({ recap: 'Where it is', firstPrompt: 'Do it' })),
    ).toEqual({ text: 'Adds the lightbox', source: 'session' });
  });

  test('without one: Claude Code’s recap, then the latest report, then the first prompt', () => {
    const all = facts({
      recap: 'Recap here',
      lastMessage: '## Done\n\nThe **report**.',
      firstPrompt: 'Fix the lightbox width',
    });
    expect(overviewSummary(null, all)).toEqual({ text: 'Recap here', source: 'recap' });
    expect(overviewSummary('  ', { ...all, recap: null })).toEqual({
      text: 'Done\n\nThe report.',
      source: 'report',
    });
    expect(overviewSummary(null, { ...all, recap: null, lastMessage: null })).toEqual({
      text: 'Fix the lightbox width',
      source: 'prompt',
    });
  });

  test('nothing to say: null, also while the transcript is not read', () => {
    expect(overviewSummary(null, facts({}))).toBeNull();
    expect(overviewSummary(null, null)).toBeNull();
  });
});

describe('summaryParts', () => {
  const drawn = (text: string) =>
    summaryParts(text).map((p) => [p.kind, ...p.lines.map((l) => l.text)]);

  test('points are a list, the words around them paragraphs', () => {
    expect(drawn('Done.\nAll of it.\n\n• The bug\n• The fix\n\nNext: the docs.')).toEqual([
      ['text', 'Done.', 'All of it.'],
      ['list', 'The bug', 'The fix'],
      ['text', 'Next: the docs.'],
    ]);
    expect(drawn('- one\n\n- two')).toEqual([['list', 'one', 'two']]);
    expect(drawn('One line')).toEqual([['text', 'One line']]);
  });

  test('the pull request’s address at the end is left out, any other words stay', () => {
    const url = 'https://github.com/example/shop/pull/7';
    expect(drawn(`Done.\n\nPull request: ${url}`)).toEqual([['text', 'Done.']]);
    expect(drawn(`Done.\n${url}`)).toEqual([['text', 'Done.']]);
    expect(drawn(`• The fix\n• Checked. Pull request: ${url}`)).toEqual([
      ['list', 'The fix', 'Checked.'],
    ]);
    expect(drawn(`Read more at ${url}`)).toEqual([['text', `Read more at ${url}`]]);
    expect(drawn(url)).toEqual([['text', url]]);
    // Another address stands nowhere else on the page.
    const preview = 'Preview: https://preview.example.com/cart';
    expect(drawn(`Done.\n${preview}`)).toEqual([['text', 'Done.', preview]]);
  });
});

describe('overviewGoal', () => {
  const goal = (text: string, createdAt: number, state = 'active') =>
    ({ id: text, kind: 'goal', text, state, createdAt }) as unknown as WorkRecord;

  test('the newest goal that was not dropped', () => {
    expect(overviewGoal([goal('First', 1), goal('Second', 2)])).toBe('Second');
    expect(overviewGoal([goal('First', 1), goal('Second', 2, 'dropped')])).toBe('First');
    expect(overviewGoal([])).toBeNull();
  });
});

describe('heroProof', () => {
  const item = (id: number, kind: ItemKind, createdAt: number): Item => ({
    id,
    sessionId: 's',
    kind,
    title: `#${id}`,
    caption: null,
    section: null,
    objectKey: `k${id}`,
    posterKey: null,
    thumbKey: null,
    url: null,
    body: null,
    meta: {},
    size: null,
    width: null,
    height: null,
    createdAt,
  });

  test('the newest video, before any picture, however new', () => {
    const items = [item(1, 'video', 10), item(2, 'video', 30), item(3, 'image', 50)];
    expect(heroProof(items)?.id).toBe(2);
  });

  test('else the newest picture; nothing when there is neither', () => {
    expect(heroProof([item(1, 'image', 10), item(2, 'image', 20), item(3, 'file', 30)])?.id).toBe(
      2,
    );
    expect(heroProof([item(1, 'file', 10), item(2, 'link', 20)])).toBeNull();
    expect(heroProof([])).toBeNull();
  });
});
