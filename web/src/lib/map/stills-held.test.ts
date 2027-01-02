import { afterAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import type { ChatItem, MapPreviewEvent, MapStill } from '@shared/types';
import type { MapNode } from './scene';
import { Stills } from './stills-held';

const AT = 1_800_000_000_000;
const node = (id: string | null): MapNode =>
  ({ key: `s:${id}`, session: id ? { id } : null }) as unknown as MapNode;
const nodes = ['a', 'b', 'c', 'd', 'e'].map(node);
const shown = (id: string, v = '1'): MapStill => ({
  t: 'screen',
  id,
  v,
  text: `of ${id}`,
  cols: 80,
});
const says = (id: string, text: string): MapPreviewEvent => ({
  t: 'chat',
  id,
  items: [{ kind: 'text', id: 't', text } as unknown as ChatItem],
  writing: null,
});
const inView =
  (...ids: string[]) =>
  (n: MapNode) =>
    ids.includes(n.session?.id ?? '');
const pane = () => 'chat' as const;
const next = (stills: Stills, seen: (n: MapNode) => boolean) =>
  stills.wanted(nodes, seen, pane).wanted.map((w) => w.id);

describe('the stills a page holds', () => {
  let stills = new Stills();
  afterAll(() => void setSystemTime());
  beforeEach(() => {
    stills = new Stills();
    setSystemTime(new Date(AT));
  });

  test('all are asked for once, those in view first; then those in view, the longest ago first', () => {
    expect(next(stills, inView('c', 'd'))).toEqual(['c', 'd', 'a', 'b', 'e']);
    expect(stills.wanted(nodes, inView('c'), pane).fresh).toBe(true);
    stills.take([shown('a'), shown('b'), shown('c')]);
    setSystemTime(new Date(AT + 5000));
    stills.take([shown('d'), { t: 'none', id: 'e' }]);
    expect(next(stills, inView('d', 'c', 'e'))).toEqual(['c', 'd', 'e']);
    expect(stills.wanted(nodes, inView('d'), pane)).toMatchObject({
      wanted: [{ id: 'd', pane: 'chat', v: '1' }],
      fresh: false,
    });
    expect(next(stills, () => false)).toEqual([]);
  });

  test('one on a linked computer has none to ask for', () => {
    expect(stills.wanted([node(null)], () => true, pane).wanted).toEqual([]);
  });

  test('one that is live is not asked for, and what the stream said is not overwritten', () => {
    stills.nowLive(new Set(['a']));
    // Until the stream said something it is asked for, or its tile would stay empty.
    expect(next(stills, inView('a'))).toContain('a');
    stills.hear(says('a', 'Live'));
    expect(next(stills, inView('a', 'b'))).not.toContain('a');
    stills.take([shown('a')]);
    expect(stills.get('a')).toMatchObject({ t: 'chat', lines: [{ text: 'Live' }] });
    stills.nowLive(new Set());
    // What the stream said has no version: the server sends the whole of it.
    expect(stills.wanted(nodes, inView('a'), pane).wanted.find((w) => w.id === 'a')?.v).toBeNull();
    stills.take([shown('a')]);
    expect(stills.get('a')).toMatchObject({ t: 'screen' });
  });

  test('it says its age once nobody looked for a minute, never while it is live', () => {
    stills.take([shown('a'), shown('b')]);
    stills.nowLive(new Set(['b']));
    const later = AT + 90_000;
    expect([stills.agedFrom('a', later), stills.agedFrom('b', later)]).toEqual([AT, null]);
    setSystemTime(new Date(later));
    stills.take([{ t: 'same', id: 'a' }]);
    stills.nowLive(new Set());
    expect([stills.agedFrom('a', later + 1000), stills.agedFrom('b', later + 1000)]).toEqual([
      null,
      null,
    ]);
    expect(stills.agedFrom('c', later)).toBeNull();
  });

  test('only who changed is told, and the canvas of each change', () => {
    const told: string[] = [];
    const leave = stills.follow('a', () => told.push('a'));
    stills.follow('b', () => told.push('b'));
    stills.followAll(() => told.push('any'));
    stills.take([shown('a'), { t: 'same', id: 'b' }]);
    expect(told).toEqual(['a', 'any']);
    const held = stills.get('a');
    stills.take([{ t: 'same', id: 'a' }]);
    expect(stills.get('a')).toBe(held);
    leave();
    stills.take([shown('a', '2')]);
    expect(told).toEqual(['a', 'any', 'any']);
  });
});
