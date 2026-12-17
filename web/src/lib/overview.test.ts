import { describe, expect, test } from 'bun:test';
import type { ActivityFacts, Item, ItemKind } from '@shared/types';
import { heroProof, overviewSummary } from './overview';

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
