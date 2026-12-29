import { describe, expect, test } from 'bun:test';
import type { ProjectRef } from '@shared/types';
import { boardMark, PALETTE, paletteLine } from './palette';
import { sessionMark, tintOf } from './session-tint';

describe('the mark and colour of a session the board knows', () => {
  const bug = { name: 'lucide:bug', color: 'violet', by: 'agent' } as const;
  const shelf = { name: 'lucide:library', color: 'olive', by: 'owner' } as const;
  const shop: ProjectRef = {
    id: 'p1',
    name: 'shop',
    forge: null,
    forgeHost: null,
    repoPath: null,
    icon: shelf,
  };
  const card = { id: 'c1', name: 'Fix the cart', cwd: '/shop', ticket: null, project: 'shop' };
  const hosted = { id: 'h1', claudeSessionId: 'c1', project: shop };

  test('are those of its card in the Sessions list, with an icon, its project’s or neither', () => {
    for (const [icon, project] of [
      [bug, shop],
      [null, shop],
      [null, { ...shop, icon: null }],
    ] as const) {
      expect(boardMark({ ...card, icon }, [project])).toEqual(
        sessionMark({ ...hosted, icon, project }, 'Fix the cart'),
      );
    }
    expect(tintOf(boardMark({ ...card, icon: null }, [shop]))).toBe('var(--icon-olive)');
  });

  test('a session of no project the page knows has its letter’s colour', () => {
    expect(boardMark({ ...card, icon: null, project: 'other' }, [shop])).toEqual({
      icon: null,
      label: 'Fix the cart',
      seed: 'c1',
    });
  });
});

describe('what Enter does on a line of the palette', () => {
  test('sessions, tickets and things found open; they have an address for a new tab', () => {
    for (const value of ['s:1f2e', 't:PRJ-1', 'hosted:h1', 'hit:0:session:s1:null:null']) {
      expect(paletteLine(value)).toBe('opens');
    }
  });

  test('pages and actions are done, a key leads to the list of keys, the last line searches', () => {
    expect(paletteLine('action:todo')).toBe('runs');
    expect(paletteLine('action:project:p1')).toBe('runs');
    expect(paletteLine('page:rename')).toBe('runs');
    expect(paletteLine('keys:board:board.hide')).toBe('key');
    expect(paletteLine('search:all')).toBe('search');
    expect(PALETTE.enter[paletteLine('search:all')]).toBe('opens the search');
  });
});
