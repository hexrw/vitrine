// A session's card: whose colour it has, and that every word, mark and icon on it can be read, with
// each colour of the icon palette, at rest, hovered, open and chosen, in both themes and with every
// accent. The shares and the grounds are read from app.css, so a stronger tint fails here.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { defaultColor, ICON_COLORS, markLook } from '@shared/icons';
import type { SessionCard } from '@shared/types';
import { marksOf } from './card-mark';
import { CONTEXT_INK, type ContextStep } from './context';
import { contrast, over, parseColour, type Rgb } from './contrast';
import { sessionMark, tintOf } from './session-tint';

const APP_CSS = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8');
const LIST = readFileSync(
  new URL('../features/terminal/session-list.tsx', import.meta.url),
  'utf8',
);

describe('whose colour a card has', () => {
  const bug = { name: 'lucide:bug', color: 'violet', by: 'agent' } as const;
  const shelf = { name: 'lucide:library', color: 'olive', by: 'owner' } as const;
  const project = {
    id: 'p1',
    name: 'shop',
    forge: null,
    forgeHost: null,
    repoPath: null,
    icon: shelf,
  };
  const session = { id: 'h1', claudeSessionId: 'c1' };

  test('its own icon’s, before its project’s', () => {
    const mark = sessionMark({ ...session, icon: bug, project }, 'Fix the cart');
    expect(mark).toEqual({ icon: bug, label: 'Fix the cart', seed: 'c1' });
    expect(tintOf(mark)).toBe('var(--icon-violet)');
  });

  test('its project’s, where it has none', () => {
    const mark = sessionMark({ ...session, icon: null, project }, 'Fix the cart');
    expect(mark.icon).toEqual(shelf);
    expect(tintOf(mark)).toBe('var(--icon-olive)');
  });

  test('else its letter’s, from its Claude session, or from itself until it has one', () => {
    const bare = { ...project, icon: null };
    const mark = sessionMark({ ...session, icon: null, project: bare }, 'Fix the cart');
    expect(tintOf(mark)).toBe(`var(--icon-${defaultColor('c1')})`);
    expect(sessionMark({ id: 'h1', claudeSessionId: null }, 'Fix').seed).toBe('h1');
  });

  test('a colour no palette has is passed over, on the card as on its icon', () => {
    const odd = { name: 'lucide:bug', color: 'mauve', by: 'owner' } as unknown as typeof bug;
    expect(tintOf(sessionMark({ ...session, icon: odd, project }, 'Fix'))).toBe(
      'var(--icon-olive)',
    );
  });

  test('the card and its icon are one answer', () => {
    for (const color of ICON_COLORS) {
      const mark = sessionMark({ ...session, icon: { ...bug, color }, project }, 'Fix');
      expect(tintOf(mark)).toBe(`var(--icon-${markLook(mark.icon, mark.label, mark.seed).color})`);
    }
    // The row draws both from the one mark.
    expect(LIST).toContain('style={cardTint(mark)}');
    expect(LIST).toContain('mark={mark}');
  });
});

describe('a mark by a session’s or a project’s id, for a list that names it', () => {
  const bug = { name: 'lucide:bug', color: 'violet', by: 'agent' } as const;
  const shelf = { name: 'lucide:library', color: 'olive', by: 'owner' } as const;
  const shop = { id: 'p1', name: 'shop', forge: null, forgeHost: null, repoPath: null };
  const card = (id: string, over: Partial<SessionCard> = {}) =>
    ({
      id,
      name: 'Fix the cart',
      cwd: '/x',
      ticket: null,
      projectId: 'p1',
      ...over,
    }) as SessionCard;

  test('the one its card in the Sessions list draws', () => {
    const marks = marksOf([card('c1', { icon: bug }), card('c2')], [{ ...shop, icon: shelf }]);
    const project = { ...shop, icon: shelf };
    for (const [id, icon] of [
      ['c1', bug],
      ['c2', null],
    ] as const) {
      expect(marks.session(id, 'An older name')).toEqual(
        sessionMark({ id: 'h1', claudeSessionId: id, icon, project }, 'Fix the cart'),
      );
    }
  });

  test('a session the board does not hold keeps its letter and its colour', () => {
    const mark = marksOf([], []).session('c9', 'Rename the settings');
    expect(mark).toEqual({ icon: null, label: 'Rename the settings', seed: 'c9' });
    expect(tintOf(mark)).toBe(`var(--icon-${defaultColor('c9')})`);
  });

  test('a project’s own; none for one nobody knows', () => {
    const marks = marksOf([], [{ ...shop, icon: shelf }]);
    expect(marks.project('p1')).toEqual({ icon: shelf, label: 'shop', seed: 'shop' });
    expect(marks.project('p2')).toBeNull();
    expect(marks.project(null)).toBeNull();
  });
});

/** The tokens every rule of app.css for exactly `selector` sets. */
function tokens(selector: string): Record<string, string> {
  const rule = new RegExp(`(?:^|\\n)${selector.replace(/[.[\]"=]/g, '\\$&')} \\{([^}]*)\\}`, 'g');
  return Object.fromEntries(
    [...APP_CSS.matchAll(rule)].flatMap((m) =>
      [...(m[1] ?? '').matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((t) => [
        t[1] ?? '',
        (t[2] ?? '').trim(),
      ]),
    ),
  );
}

const THEMES = [':root', ':root.dark'].map((scheme) => {
  const t = { ...tokens(':root'), ...tokens(scheme) };
  const at = (name: string): Rgb => {
    const value = t[name];
    if (!value) throw new Error(`${scheme} has no ${name}`);
    return parseColour(value).rgb;
  };
  const share = (state: string) => {
    const value = t[`--session-tint-${state}`];
    if (!value?.endsWith('%')) throw new Error(`${scheme} has no share for ${state}`);
    return Number.parseFloat(value) / 100;
  };
  const rings = ['blue', 'teal', 'pink', 'graphite'].map((accent) => {
    const own = accent === 'blue' ? undefined : tokens(`${scheme}[data-accent="${accent}"]`);
    return [accent, parseColour(own?.['--ring'] ?? t['--ring'] ?? '').rgb] as const;
  });
  /** Every ground a card can have, named. */
  const cards: [string, Rgb][] = [
    ...ICON_COLORS.flatMap((color) =>
      ['rest', 'hover', 'open'].map((state): [string, Rgb] => [
        `${color}, ${state}`,
        over(at(`--icon-${color}`), share(state), at('--session-card')),
      ]),
    ),
    ...rings.map(([accent, ring]): [string, Rgb] => [
      `chosen, ${accent}`,
      over(ring, share('open'), at('--session-card')),
    ]),
  ];
  return { scheme, at, share, cards };
});

const STEPS = Object.keys(CONTEXT_INK) as ContextStep[];

describe('what is on a card can be read, with every colour, in both themes', () => {
  for (const { scheme, at, cards } of THEMES) {
    test(`${scheme}: words 4.5:1`, () => {
      const inks = new Set([
        ...STEPS.map((step) => CONTEXT_INK[step].replace('text-', '--')),
        '--foreground',
        '--muted-foreground',
        '--waiting-ink',
        '--destructive',
      ]);
      const below = cards.flatMap(([card, ground]) =>
        [...inks]
          .map((ink) => ({ ink, ratio: contrast(at(ink), ground) }))
          .filter(({ ratio }) => ratio < 4.5)
          .map(({ ink, ratio }) => `${ink} on ${card}: ${ratio.toFixed(2)}`),
      );
      expect(below).toEqual([]);
    });

    test(`${scheme}: the state’s marks and the card’s own icon 3:1`, () => {
      const below = cards.flatMap(([card, ground]) => {
        const icon = card.split(',')[0] ?? '';
        const marks = ['--mark-waiting', '--mark-busy', '--mark-quiet', '--destructive'];
        if (icon !== 'chosen') marks.push(`--icon-${icon}`);
        return marks
          .map((mark) => ({ mark, ratio: contrast(at(mark), ground) }))
          .filter(({ ratio }) => ratio < 3)
          .map(({ mark, ratio }) => `${mark} on ${card}: ${ratio.toFixed(2)}`);
      });
      expect(below).toEqual([]);
    });
  }
});

describe('the tint is slight, and says no state', () => {
  test('at rest under a tenth of the colour, and each step stronger than the last', () => {
    for (const { share } of THEMES) {
      expect(share('rest')).toBeLessThan(0.1);
      expect(share('hover')).toBeGreaterThan(share('rest'));
      expect(share('open')).toBeGreaterThan(share('hover'));
      expect(share('open')).toBeLessThanOrEqual(0.2);
    }
  });

  test('what waits wears a ring in the waiting colour; the card’s fill stays its icon’s', () => {
    const start = APP_CSS.indexOf('@utility session-card {');
    const rule = APP_CSS.slice(start, APP_CSS.indexOf('\n}\n', start));
    const needs = /&\[data-needs="true"\] \{([^}]*)\}/.exec(rule)?.[1] ?? '';
    expect(needs).toContain('var(--mark-waiting)');
    expect(needs).not.toMatch(/background|--session-share|--session-tint:/);
  });
});

describe('a grouped list (To do, the Inbox, Routines, Improvements)', () => {
  const rule = (name: string) => {
    const start = APP_CSS.indexOf(`@utility ${name} {`);
    expect(start).toBeGreaterThan(0);
    return APP_CSS.slice(start, APP_CSS.indexOf('\n}\n', start));
  };

  // Hovered, open and chosen, a row has a session's card's ground, read above for every colour.
  test('a row takes its colour by a card’s shares, and none at rest', () => {
    const row = rule('tinted-row');
    expect(row).toContain('--session-share: 0%;');
    expect(row).toContain('var(--session-tint, var(--icon-slate)) var(--session-share)');
    expect(row).toContain('--session-share: var(--session-tint-hover);');
    expect(row).toContain('--session-share: var(--session-tint-open);');
  });

  for (const { scheme, at } of THEMES) {
    test(`${scheme}: words 4.5:1, marks and every icon 3:1, on the sheet and on its ground`, () => {
      const least: [string, number][] = [
        ...['--foreground', '--muted-foreground', '--waiting-ink', '--destructive', '--link'].map(
          (ink): [string, number] => [ink, 4.5],
        ),
        ...['--mark-waiting', '--mark-busy', '--mark-quiet'].map((m): [string, number] => [m, 3]),
        ...ICON_COLORS.map((color): [string, number] => [`--icon-${color}`, 3]),
      ];
      const below = ['--session-card', '--glass'].flatMap((ground) =>
        least
          .map(([ink, ratio]) => ({ ink, ratio, has: contrast(at(ink), at(ground)) }))
          .filter(({ ratio, has }) => has < ratio)
          .map(({ ink, has }) => `${ink} on ${ground}: ${has.toFixed(2)}`),
      );
      expect(below).toEqual([]);
    });
  }
});

describe('the edge of a long-living session', () => {
  const rule = (name: string) => {
    const from = APP_CSS.indexOf(`@utility ${name} {`);
    return APP_CSS.slice(from, APP_CSS.indexOf('\n}\n', from));
  };
  for (const { scheme, at, cards } of THEMES) {
    test(`${scheme}: gold is 3:1 on every card and on the page`, () => {
      const grounds: [string, Rgb][] = [...cards, ['the page', at('--background')]];
      const below = grounds
        .map(([card, ground]) => [card, contrast(at('--gold'), ground)] as const)
        .filter(([, ratio]) => ratio < 3)
        .map(([card, ratio]) => `${card}: ${ratio.toFixed(2)}`);
      expect(below).toEqual([]);
    });

    test(`${scheme}: gold is no colour of what waits`, () => {
      for (const waits of ['--waiting', '--mark-waiting', '--waiting-ink'])
        expect(at('--gold')).not.toEqual(at(waits));
    });
  }

  test('stays when the session waits, is open or is chosen: their ring goes inside it', () => {
    const card = rule('session-card');
    const long = card.slice(card.indexOf('data-long'));
    expect(long).toContain('var(--gold)');
    // Nothing after it draws over it.
    expect(long.slice(long.indexOf('}')).includes('box-shadow')).toBe(false);
    expect(rule('entry-card')).toContain('0 0 0 1.5px var(--gold)');
  });

  describe('beside the edge of what waits, neither over the other', () => {
    /** What `selector` sets in a card's rule, and where the block stands in it. */
    const block = (name: string, selector: string) => {
      const from = rule(name).indexOf(`&${selector} {`);
      expect(from).toBeGreaterThan(-1);
      const text = rule(name).slice(from);
      return { from, text: text.slice(text.indexOf('{') + 1, text.indexOf('}')) };
    };
    const LONG = '[data-long="true"]';
    const NEEDS = '[data-needs="true"]';

    test('in the Sessions list the orange line lies inside the gold one', () => {
      const long = block('session-card', LONG);
      const lines =
        /inset 0 0 0 ([\d.]+)px var\(--gold\),\s*inset 0 0 0 ([\d.]+)px var\(--session-ring\);/;
      const [, gold, both] = (lines.exec(long.text) ?? []).map(Number);
      expect(gold).toBeGreaterThanOrEqual(1);
      expect((both ?? 0) - (gold ?? 0)).toBeGreaterThanOrEqual(1);
      // The waiting one only names the colour of that second line, and says so last.
      const needs = block('session-card', NEEDS);
      expect(needs.text.trim()).toStartWith(
        '--session-ring: color-mix(in srgb, var(--mark-waiting)',
      );
      expect(needs.text).not.toContain('box-shadow');
      expect(needs.from).toBeGreaterThan(long.from);
    });

    test('on Everything the border is orange and the gold line lies round it', () => {
      const needs = block('entry-card', NEEDS);
      expect(needs.text).toContain('border-color: color-mix(in srgb, var(--mark-waiting)');
      expect(needs.from).toBeGreaterThan(block('entry-card', LONG).from);
      const both = block('entry-card', LONG + NEEDS).text;
      expect(both.trim()).toBe('box-shadow: 0 0 0 1.5px var(--gold);');
    });

    for (const { scheme, at, cards } of THEMES) {
      test(`${scheme}: the two lines are told apart on every card`, () => {
        for (const name of ['session-card', 'entry-card']) {
          const share = /var\(--mark-waiting\) (\d+)%, transparent/.exec(block(name, NEEDS).text);
          const close = cards
            .map(([card, ground]) => {
              const orange = over(at('--mark-waiting'), Number(share?.[1]) / 100, ground);
              return [card, contrast(at('--gold'), orange)] as const;
            })
            .filter(([, ratio]) => !(ratio >= 1.7))
            .map(([card, ratio]) => `${name}, ${card}: ${ratio.toFixed(2)}`);
          expect(close).toEqual([]);
        }
      });
    }
  });

  test('is never there without the mark that says it in a word', () => {
    const files = [
      'features/terminal/session-list.tsx',
      'features/terminal/computer-group.tsx',
      'features/terminal/home-pane.tsx',
      'features/switcher/switcher-list.tsx',
      'features/palette/command-palette.tsx',
      'features/master/master-arrival.tsx',
      'features/board/entry-card.tsx',
      'features/map/map-card.tsx',
      'components/session-line.tsx',
    ];
    for (const file of files) {
      const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
      expect([file, source.includes('data-long')]).toEqual([file, true]);
      expect([file, /<LongMark|<LongTitle|long=\{/.test(source)]).toEqual([file, true]);
    }
  });
});
