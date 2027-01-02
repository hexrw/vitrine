// The grounds of a grouped list (`grouped` in app.css: every page of lists, Settings, New session, a
// session's Overview and Activity, a phone's sheets) and what stands on them: every word 4.5:1 and
// every mark 3:1, on the ground, on a group, and on a row hovered or chosen in it, on a page and on
// what floats, in both themes and with each accent. The colours are read from app.css, so a new value
// fails here.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { contrast, over, parseColour, type Rgb } from './contrast';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const APP_CSS = read('styles/app.css');

type Tokens = Record<string, string>;

/** The tokens every rule with exactly this selector sets, outside any at-rule's block. */
function tokens(selector: string): Tokens {
  const found: Tokens = {};
  const rule = `\n${selector} {`;
  for (let from = APP_CSS.indexOf(rule); from >= 0; from = APP_CSS.indexOf(rule, from + 1)) {
    const body = APP_CSS.slice(from, APP_CSS.indexOf('}', from));
    for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g))
      found[m[1] ?? ''] = (m[2] ?? '').trim();
  }
  return found;
}

const LIGHT = tokens(':root');
const DARK = { ...LIGHT, ...tokens(':root.dark') };
const FLOAT = tokens('  .grouped-float');
const FLOAT_DARK = { ...FLOAT, ...tokens('  .dark .grouped-float') };

const colour = (t: Tokens, name: string) => {
  let value = t[name];
  for (let i = 0; i < 5; i++) {
    const other = /^var\((--[\w-]+)\)$/.exec(value ?? '')?.[1];
    if (!other) break;
    value = t[other];
  }
  if (!value) throw new Error(`no token ${name}`);
  return parseColour(value);
};
const at = (t: Tokens, name: string): Rgb => colour(t, name).rgb;

/** What floats reads its second ink from the frame's (app.css, "What floats"). */
const floats = (t: Tokens): Tokens => ({ ...t, '--muted-foreground': 'var(--glass-ink-soft)' });

const PLACES: [string, Tokens][] = [
  ['a page, light', LIGHT],
  ['a page, dark', DARK],
  ['a dialog, light', floats({ ...LIGHT, ...FLOAT })],
  ['a dialog, dark', floats({ ...DARK, ...FLOAT_DARK })],
];

const WORDS = [
  '--foreground',
  '--muted-foreground',
  '--glass-ink-soft',
  '--waiting-ink',
  '--destructive',
  '--link',
] as const;
const MARKS = ['--mark-busy', '--mark-waiting', '--mark-quiet', '--ring'] as const;

describe('a grouped list', () => {
  test('its ground is the frame’s, its groups cards, drawn one way everywhere', () => {
    expect(LIGHT['--group-ground']).toBe('var(--glass)');
    expect(LIGHT['--group-card']).toBe('var(--session-card)');
    expect(APP_CSS).toMatch(
      /:has\(\[data-ground="grouped"\]\) \{\s*background: var\(--group-ground\);/,
    );
    expect(APP_CSS).toMatch(/\n {2}\.grouped \{[^}]*background-color: var\(--group-card\);/);
    expect(read('components/page-group.tsx')).toContain(
      "export const GROUP = 'grouped grouped-rows grouped-inset'",
    );
  });

  test('a dialog’s ground is told from its groups, as a page’s is', () => {
    for (const [, t] of PLACES) expect(at(t, '--group-ground')).not.toEqual(at(t, '--group-card'));
    expect(FLOAT_DARK['--group-ground']).toBeDefined();
  });

  test('words 4.5:1 and marks 3:1 on the ground, a group, a hovered row and a chosen result, everywhere', () => {
    const below: string[] = [];
    for (const [place, t] of PLACES) {
      const fill = colour(t, '--fill');
      const strong = colour(t, '--fill-strong');
      const grounds: [string, Rgb][] = [
        ['the ground', at(t, '--group-ground')],
        ['a group', at(t, '--group-card')],
        ['a hovered row', over(fill.rgb, fill.alpha, at(t, '--group-card'))],
        // A list whose rows stay open beside what they lead to stands on a page.
        ...(place.startsWith('a page')
          ? [
              ['an open row', over(strong.rgb, strong.alpha, at(t, '--group-card'))] as [
                string,
                Rgb,
              ],
            ]
          : []),
        ['a hovered row on the ground', over(fill.rgb, fill.alpha, at(t, '--group-ground'))],
        // The palette's and the switcher's rows stand on the ground itself (picks.tsx).
        // A record in a group, and the bar under a terminal that does not run.
        ['a card in a card', at(t, '--group-nested')],
        ['a chosen result', over(strong.rgb, strong.alpha, at(t, '--group-ground'))],
      ];
      for (const [name, ground] of grounds) {
        for (const [inks, least] of [
          [WORDS, 4.5],
          [MARKS, 3],
        ] as const) {
          for (const ink of inks) {
            // No link stands in a result, nor in an open row on the ground (Data's tables).
            if (ink === '--link' && name === 'a chosen result') continue;
            const ratio = contrast(at(t, ink), ground);
            if (ratio < least) below.push(`${place}, ${name}: ${ink} ${ratio.toFixed(2)}`);
          }
        }
      }
    }
    expect(below).toEqual([]);
  });

  test('a text to copy and code in a group: a ground told from the group’s, every ink 4.5:1 on it', () => {
    const own = tokens('.dark .grouped');
    const below: string[] = [];
    for (const [place, t] of [
      ['light', LIGHT],
      ['dark', { ...DARK, ...own }],
      ['a dialog, dark', { ...DARK, ...FLOAT_DARK, ...own }],
    ] as [string, Tokens][]) {
      const ground = at(t, '--code-bg');
      const off = Math.max(...ground.map((c, i) => Math.abs(c - (at(t, '--group-card')[i] ?? 0))));
      if (off < 6) below.push(`${place}: the group’s own fill`);
      const inks = Object.keys(LIGHT).filter((k) => /^--code-(?!bg$)/.test(k));
      for (const ink of [...inks, '--foreground', '--muted-foreground']) {
        const ratio = contrast(at(t, ink), ground);
        if (ratio < 4.5) below.push(`${place}: ${ink} ${ratio.toFixed(2)}`);
      }
    }
    expect(below).toEqual([]);
  });

  test('a chosen row’s words on the accent’s tint: 4.5:1, with each accent', () => {
    const below: string[] = [];
    for (const accent of [
      '',
      '[data-accent="teal"]',
      '[data-accent="pink"]',
      '[data-accent="graphite"]',
    ]) {
      for (const [place, base] of PLACES) {
        const own = accent ? tokens(`:root${place.endsWith('dark') ? '.dark' : ''}${accent}`) : {};
        const t = { ...base, ...own };
        const tint = colour(t, '--tint');
        const ground = over(tint.rgb, tint.alpha, at(t, '--group-card'));
        const ratio = contrast(at(t, '--tint-ink'), ground);
        if (ratio < 4.5) below.push(`${place} ${accent}: ${ratio.toFixed(2)}`);
      }
    }
    expect(below).toEqual([]);
  });

  test('Back’s words, in the colour of links, on the ground and in a group, with every accent', () => {
    const below: string[] = [];
    for (const accent of ['blue', 'teal', 'pink', 'graphite']) {
      for (const [place, base] of PLACES) {
        // Blue is the root's own; graphite's links are too.
        const own =
          accent === 'blue' || accent === 'graphite'
            ? {}
            : tokens(`:root${place.endsWith('dark') ? '.dark' : ''}[data-accent="${accent}"]`);
        const t = { ...base, ...own };
        for (const surface of ['--group-ground', '--group-card']) {
          const ratio = contrast(at(t, '--link'), at(t, surface));
          if (ratio < 4.5) below.push(`${place} ${accent} on ${surface}: ${ratio.toFixed(2)}`);
        }
      }
    }
    expect(below).toEqual([]);
  });
});
