// The grounds of grouped rows (`panel-group` in app.css: New session, a session's Overview and
// Activity) and what stands on them: every word 4.5:1 and every mark 3:1, on the ground, on a group,
// and on a row hovered or chosen in it, on a page and in a dialog, in both themes and with each
// accent. The colours are read from app.css, so a new value fails here.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { contrast, over, parseColour, type Rgb } from './contrast';

const APP_CSS = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8');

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
const FLOAT = tokens('  .panel-float');
const FLOAT_DARK = { ...FLOAT, ...tokens('  .dark .panel-float') };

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
  '--waiting-ink',
  '--destructive',
  '--link',
] as const;
const MARKS = ['--mark-busy', '--mark-waiting', '--mark-quiet', '--ring'] as const;

describe('grouped rows', () => {
  test('a dialog’s ground is told from its groups, as a page’s is', () => {
    for (const [, t] of PLACES) expect(at(t, '--panel-ground')).not.toEqual(at(t, '--panel-card'));
    expect(FLOAT_DARK['--panel-ground']).toBeDefined();
  });

  test('words 4.5:1 and marks 3:1 on the ground, a group, a hovered row and a chosen result, everywhere', () => {
    const below: string[] = [];
    for (const [place, t] of PLACES) {
      const fill = colour(t, '--fill');
      const strong = colour(t, '--fill-strong');
      const grounds: [string, Rgb][] = [
        ['the ground', at(t, '--panel-ground')],
        ['a group', at(t, '--panel-card')],
        ['a hovered row', over(fill.rgb, fill.alpha, at(t, '--panel-card'))],
        // The palette's and the switcher's rows stand on the ground itself (picks.tsx).
        // A record in a group, and the bar under a terminal that does not run.
        ['a card in a card', at(t, '--card-nested')],
        ['a chosen result', over(strong.rgb, strong.alpha, at(t, '--panel-ground'))],
      ];
      for (const [name, ground] of grounds) {
        for (const [inks, least] of [
          [WORDS, 4.5],
          [MARKS, 3],
        ] as const) {
          for (const ink of inks) {
            // No link stands in a result.
            if (ink === '--link' && name === 'a chosen result') continue;
            const ratio = contrast(at(t, ink), ground);
            if (ratio < least) below.push(`${place}, ${name}: ${ink} ${ratio.toFixed(2)}`);
          }
        }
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
        const ground = over(tint.rgb, tint.alpha, at(t, '--panel-card'));
        const ratio = contrast(at(t, '--tint-ink'), ground);
        if (ratio < 4.5) below.push(`${place} ${accent}: ${ratio.toFixed(2)}`);
      }
    }
    expect(below).toEqual([]);
  });
});
