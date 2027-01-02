// A session's colour on the board's pages is the one it has in the Sessions list; and the words the
// board adds to a tinted card (what is new, a picture's stand-in ground) can be read on every colour.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { ICON_COLORS } from '@shared/icons';
import type { ProjectRef } from '@shared/types';
import { boardMark, marksOf, projectsByName } from './card-mark';
import { contrast, over, parseColour, type Rgb } from './contrast';
import { sessionMark, tintOf } from './session-tint';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const APP_CSS = read('styles/app.css');

const shelf = { name: 'lucide:library', color: 'olive', by: 'owner' } as const;
const bug = { name: 'lucide:bug', color: 'violet', by: 'agent' } as const;
const project = (name: string, icon: typeof shelf | null = null) => ({
  id: `p-${name}`,
  name,
  forge: null,
  forgeHost: null,
  repoPath: null,
  icon,
});
const card = {
  id: 'c1',
  name: 'Fix the cart',
  cwd: '/work/shop',
  ticket: null,
  icon: null,
  project: null,
};

describe('a session’s mark on the board’s pages', () => {
  test('is the Sessions list’s, for the same session', () => {
    for (const icon of [null, bug]) {
      for (const of of [null, project('shop'), project('shop', shelf)]) {
        const listed = sessionMark(
          { id: 'h1', claudeSessionId: card.id, icon, project: of },
          card.name,
        );
        expect(boardMark({ ...card, icon }, of)).toEqual(listed);
      }
    }
  });

  test('a project is found by its name; of two of one name, the one with an icon', () => {
    const by = projectsByName([
      project('shop'),
      project('shop', shelf),
      project('shop'),
      project('catalog'),
    ]);
    expect(by.get('shop')?.icon).toEqual(shelf);
    expect(by.get('catalog')?.icon).toBeNull();
    expect(by.get('nothing')).toBeUndefined();
  });
});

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
      expect(marksOf([], [project]).card({ ...card, icon })).toEqual(
        sessionMark({ ...hosted, icon, project }, 'Fix the cart'),
      );
    }
    expect(tintOf(marksOf([], [shop]).card({ ...card, icon: null }))).toBe('var(--icon-olive)');
  });

  test('a session of no project the page knows has its letter’s colour', () => {
    expect(marksOf([], [shop]).card({ ...card, icon: null, project: 'other' })).toEqual({
      icon: null,
      label: 'Fix the cart',
      seed: 'c1',
    });
  });
});

/** The tokens every rule of app.css for exactly `selector` sets. */
function tokens(selector: string): Record<string, string> {
  const rule = new RegExp(`(?:^|\\n)${selector.replace(/[.]/g, '\\$&')} \\{([^}]*)\\}`, 'g');
  return Object.fromEntries(
    [...APP_CSS.matchAll(rule)].flatMap((m) =>
      [...(m[1] ?? '').matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((t) => [
        t[1] ?? '',
        (t[2] ?? '').trim(),
      ]),
    ),
  );
}

describe('a card on Everything, with every colour, at rest and hovered', () => {
  // The ground of what stands where the pictures would (FACE in entry-card.tsx).
  const FACE = {
    ':root': [[0, 0, 0], 0.03] as const,
    ':root.dark': [[255, 255, 255], 0.04] as const,
  };
  test('the ground of a card’s words is the one worked out here', () => {
    expect(read('features/board/entry-card.tsx')).toContain(
      "const FACE = 'bg-black/[0.03] dark:bg-white/[0.04]'",
    );
  });

  for (const scheme of [':root', ':root.dark'] as const) {
    test(`${scheme}: words 4.5:1 on the card and on that ground`, () => {
      const t = { ...tokens(':root'), ...tokens(scheme) };
      const at = (name: string): Rgb => {
        const value = t[name];
        if (!value) throw new Error(`${scheme} has no ${name}`);
        return parseColour(value).rgb;
      };
      const [face, share] = FACE[scheme];
      const below: string[] = [];
      for (const color of ICON_COLORS) {
        for (const state of ['rest', 'hover']) {
          const tint = Number.parseFloat(t[`--session-tint-${state}`] ?? '') / 100;
          const ground = over(at(`--icon-${color}`), tint, at('--session-card'));
          for (const [where, on] of [
            ['card', ground],
            ['face', over([...face] as Rgb, share, ground)],
          ] as const) {
            for (const ink of [
              '--foreground',
              '--muted-foreground',
              '--waiting-ink',
              '--tint-ink',
              '--destructive',
            ]) {
              const ratio = contrast(at(ink), on);
              if (ratio < 4.5)
                below.push(`${ink} on ${color}, ${state}, ${where}: ${ratio.toFixed(2)}`);
            }
          }
        }
      }
      expect(below).toEqual([]);
    });
  }

  test('what waits wears the Sessions list’s orange edge, and no other fill', () => {
    const rule = (name: string) => {
      const start = APP_CSS.indexOf(`@utility ${name} {`);
      return APP_CSS.slice(start, APP_CSS.indexOf('\n}\n', start));
    };
    const edge = 'color-mix(in srgb, var(--mark-waiting) 50%, transparent)';
    const needs = (name: string) =>
      /&\[data-needs="true"\] \{([^}]*)\}/.exec(rule(name))?.[1] ?? '';
    expect(needs('session-card')).toContain(edge);
    expect(needs('entry-card')).toContain(edge);
    expect(needs('entry-card')).not.toMatch(/background|--session-share|--session-tint:/);
  });
});
