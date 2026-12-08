import { describe, expect, test } from 'bun:test';
import type { SkillDestination } from '@shared/types';
import { destinationChoices, lastPart, returnTrip, switchState } from './skills-manage';

const DESTINATIONS: SkillDestination[] = [
  { key: 'personal', kind: 'personal', name: null, checkouts: ['/home/me/.claude'] },
  {
    key: 'project:p1',
    kind: 'project',
    name: 'shop',
    checkouts: ['/work/shop', '/work/shop-hotfix'],
  },
  { key: 'project:p2', kind: 'project', name: 'garden', checkouts: ['/work/garden'] },
];

describe('where a skill can go', () => {
  test('every place but its own, each project with its checkouts', () => {
    const choices = destinationChoices(DESTINATIONS, 'project:p1');
    expect(choices.map((c) => [c.key, c.label])).toEqual([
      ['personal', 'Personal'],
      ['project:p2', 'garden'],
    ]);
    const shop = destinationChoices(DESTINATIONS, 'personal').find((c) => c.key === 'project:p1');
    expect(shop?.checkouts).toEqual([
      { index: 0, label: 'shop', path: '/work/shop' },
      { index: 1, label: 'shop-hotfix', path: '/work/shop-hotfix' },
    ]);
    expect(lastPart('/work/shop/')).toBe('shop');
  });

  test('the way back after a move: the place and checkout whose skills folder held it', () => {
    expect(returnTrip('/home/me/.claude/skills/notes', DESTINATIONS)).toEqual({
      to: 'personal',
      checkout: 0,
    });
    expect(returnTrip('/work/shop-hotfix/.claude/skills/notes', DESTINATIONS)).toEqual({
      to: 'project:p1',
      checkout: 1,
    });
    expect(returnTrip('/elsewhere/skills/notes', DESTINATIONS)).toBeNull();
  });
});

describe('a switch in words', () => {
  test('on, off, its plugin off, listed by name only, only in the / menu', () => {
    expect(switchState({ off: false, override: null, switchable: 'skill' })).toBe('on');
    expect(switchState({ off: true, override: 'off', switchable: 'skill' })).toBe('off');
    expect(switchState({ off: true, override: null, switchable: 'plugin' })).toBe('pluginOff');
    expect(switchState({ off: false, override: 'name-only', switchable: 'skill' })).toBe(
      'nameOnly',
    );
    expect(switchState({ off: false, override: 'user-invocable-only' })).toBe('menuOnly');
    // Older servers send none of it: on.
    expect(switchState({})).toBe('on');
  });
});
