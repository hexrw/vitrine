import { describe, expect, test } from 'bun:test';
import type { Item, ItemKind } from '@shared/types';
import { groupSections, isAfter, isBefore, kindRuns, layoutSections, orderItems } from './sections';

let nextId = 1;
function item(kind: ItemKind, createdAt: number, section: string | null = null): Item {
  return {
    id: nextId++,
    sessionId: 's',
    kind,
    title: null,
    caption: null,
    section,
    objectKey: null,
    posterKey: null,
    thumbKey: null,
    url: null,
    body: null,
    meta: {},
    size: null,
    width: null,
    height: null,
    createdAt,
  };
}

const kinds = (items: Item[]) => items.map((i) => i.kind);
const names = (groups: { name: string | null }[]) => groups.map((g) => g.name);

describe('orderItems', () => {
  test('puts pictures first: videos, screenshots, diagrams, then files, notes and links', () => {
    const items = [
      item('link', 1),
      item('note', 2),
      item('file', 3),
      item('text', 4),
      item('pdf', 5),
      item('html', 6),
      item('diagram', 7),
      item('image', 8),
      item('video', 9),
    ];
    expect(kinds(orderItems(items))).toEqual([
      'video',
      'image',
      'diagram',
      'html',
      'pdf',
      'text',
      'file',
      'note',
      'link',
    ]);
  });

  test("keeps the owner's order inside a kind: the order of the list it is given", () => {
    const late = item('image', 30);
    const early = item('image', 10);
    const video = item('video', 20);
    const tie = item('image', 20);
    expect(orderItems([late, tie, video, early]).map((i) => i.id)).toEqual([
      video.id,
      late.id,
      tie.id,
      early.id,
    ]);
  });

  test('does not change the list it is given', () => {
    const items = [item('link', 1), item('video', 2)];
    orderItems(items);
    expect(kinds(items)).toEqual(['link', 'video']);
  });
});

describe('groupSections', () => {
  test('puts items without a section first, then sections in order of first appearance', () => {
    const groups = groupSections([
      item('image', 1, 'After'),
      item('image', 2),
      item('image', 3, 'Before'),
      item('note', 4, 'After'),
      item('video', 5),
    ]);
    expect(names(groups)).toEqual([null, 'After', 'Before']);
    expect(kinds(groups[0]?.items ?? [])).toEqual(['video', 'image']);
    expect(kinds(groups[1]?.items ?? [])).toEqual(['image', 'note']);
  });

  test('reads appearance by time, whatever order the list is in', () => {
    const groups = groupSections([item('image', 9, 'Second'), item('image', 1, 'First')]);
    expect(names(groups)).toEqual(['First', 'Second']);
  });

  test("keeps the owner's order of the items inside a section", () => {
    const a = item('image', 1, 'Login');
    const b = item('image', 2, 'Login');
    const groups = groupSections([b, a]);
    expect(groups[0]?.items.map((i) => i.id)).toEqual([b.id, a.id]);
  });

  test('treats blank section names as no section and trims the rest', () => {
    const groups = groupSections([item('image', 1, '  '), item('image', 2, ' Login ')]);
    expect(names(groups)).toEqual([null, 'Login']);
  });

  test('has no unsectioned group when every item has a section', () => {
    expect(names(groupSections([item('image', 1, 'Only')]))).toEqual(['Only']);
  });

  test('is empty for no items', () => {
    expect(groupSections([])).toEqual([]);
  });
});

describe('isBefore and isAfter', () => {
  test('match the words alone or with a colon and a subject, in any case', () => {
    expect(isBefore('Before')).toBe(true);
    expect(isBefore('before')).toBe(true);
    expect(isBefore('BEFORE: login form')).toBe(true);
    expect(isBefore('Before:login')).toBe(true);
    expect(isAfter('After')).toBe(true);
    expect(isAfter('after: login form')).toBe(true);
  });

  test('do not match other names', () => {
    expect(isBefore('Beforehand')).toBe(false);
    expect(isBefore('The before state')).toBe(false);
    expect(isAfter('Aftermath')).toBe(false);
    expect(isBefore(null)).toBe(false);
  });
});

describe('layoutSections', () => {
  const group = (name: string | null) => ({ name, items: [item('image', 1, name)] });

  test('pairs a Before section with the After section right after it', () => {
    const blocks = layoutSections([group(null), group('Before'), group('After'), group('Notes')]);
    expect(blocks.map((b) => b.kind)).toEqual(['single', 'pair', 'single']);
    const pair = blocks[1];
    expect(pair?.kind === 'pair' && [pair.before.name, pair.after.name]).toEqual([
      'Before',
      'After',
    ]);
  });

  test('pairs prefixed names, in any case', () => {
    const blocks = layoutSections([group('before: login'), group('AFTER: login')]);
    expect(blocks.map((b) => b.kind)).toEqual(['pair']);
  });

  test('leaves Before alone when After does not follow it directly', () => {
    const blocks = layoutSections([group('Before'), group('Middle'), group('After')]);
    expect(blocks.map((b) => b.kind)).toEqual(['single', 'single', 'single']);
  });

  test('leaves After then Before alone', () => {
    const blocks = layoutSections([group('After'), group('Before')]);
    expect(blocks.map((b) => b.kind)).toEqual(['single', 'single']);
  });

  test('pairs two runs separately', () => {
    const blocks = layoutSections([
      group('Before: a'),
      group('After: a'),
      group('Before: b'),
      group('After: b'),
    ]);
    expect(blocks.map((b) => b.kind)).toEqual(['pair', 'pair']);
  });

  test('never pairs the unsectioned group', () => {
    const blocks = layoutSections([group(null), group('After')]);
    expect(blocks.map((b) => b.kind)).toEqual(['single', 'single']);
  });
});

describe('kindRuns', () => {
  test('keeps screenshots that follow each other together, everything else apart', () => {
    const items = [
      item('video', 1),
      item('image', 2),
      item('image', 3),
      item('diagram', 4),
      item('link', 5),
    ];
    expect(kindRuns(items).map((r) => [r.kind, r.items.length])).toEqual([
      ['other', 1],
      ['shots', 2],
      ['other', 2],
    ]);
  });

  test('is empty for no items', () => {
    expect(kindRuns([])).toEqual([]);
  });
});
