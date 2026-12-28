// The small things that read too faint: axis words, key hints, a control's edge, a select's arrow.
// Each is worked out from the tokens in app.css and the classes the components are written with:
// 4.5:1 for words, 3:1 for a control's edge or an icon.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { SETTINGS } from '@shared/settings-registry';
import { contrast, over, parseColour, type Rgb } from './contrast';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const APP_CSS = read('styles/app.css');

/** The tokens one rule of app.css sets. */
function tokens(selector: string): Record<string, string> {
  const start = APP_CSS.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no rule ${selector}`);
  const body = APP_CSS.slice(start, APP_CSS.indexOf('}', start));
  return Object.fromEntries(
    [...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1] ?? '', (m[2] ?? '').trim()]),
  );
}

const LIGHT = tokens(':root');
const DARK: Record<string, string> = { ...LIGHT, ...tokens(':root.dark') };
const at = (t: Record<string, string>, name: string): Rgb => {
  const value = t[name];
  if (!value) throw new Error(`no token ${name}`);
  return parseColour(value).rgb;
};
/** What a control stands on: the page, a card, a card inside a card. */
const SURFACES = ['--background', '--card', '--card-nested'] as const;

describe('words: 4.5:1', () => {
  test('a chart’s axes take the muted ink, which holds on a card in both themes', () => {
    const chart = read('features/usage/spend-chart.tsx');
    expect(chart).toContain("const TICK = { fill: 'var(--muted-foreground)' }");
    expect(chart.match(/tick=\{TICK\}/g)).toHaveLength(2);
    for (const t of [LIGHT, DARK]) {
      expect(contrast(at(t, '--muted-foreground'), at(t, '--card'))).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('a key hint on a filled button: white on the accent under a fifth of black, every accent', () => {
    for (const file of [
      'features/terminal/terminals-page.tsx',
      'features/database/sql-panel.tsx',
    ]) {
      expect(read(file)).toMatch(/<Kbd[^>]*bg-black\/20 text-current/);
      expect(read(file)).not.toContain('bg-white/20');
    }
    const accent = SETTINGS.find((s) => s.key === 'accent');
    const accents = accent?.type === 'choice' ? accent.options.map((o) => o.value) : [];
    expect(accents.length).toBeGreaterThan(1);
    for (const [scheme, base] of [
      [':root', LIGHT],
      [':root.dark', DARK],
    ] as const) {
      for (const name of accents) {
        const own = name === 'blue' ? {} : tokens(`${scheme}[data-accent="${name}"]`);
        const filled = over([0, 0, 0], 0.2, at({ ...base, ...own }, '--primary'));
        expect(contrast([255, 255, 255], filled)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('the muted ink on a grey fill: 4.5:1', () => {
  test('a toggle’s word and a field’s placeholder, on the page and on a card, in both themes', () => {
    for (const t of [LIGHT, DARK]) {
      const fill = parseColour(t['--fill'] ?? '');
      for (const surface of ['--background', '--card'] as const) {
        const under = over(fill.rgb, fill.alpha, at(t, surface));
        expect(contrast(at(t, '--muted-foreground'), under)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('the muted ink on a draft in what waits on the owner: 4.5:1', () => {
  test('the word over it, on the grey fill on the wash, in both themes', () => {
    for (const t of [LIGHT, DARK]) {
      const fill = parseColour(t['--fill'] ?? '');
      const under = over(fill.rgb, fill.alpha, at(t, '--waiting-wash'));
      expect(contrast(at(t, '--muted-foreground'), under)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('a control’s edge and its icon: 3:1', () => {
  test('an empty checkbox, in both themes', () => {
    expect(APP_CSS).toMatch(/\[data-slot="checkbox"\] \{\s*--input: var\(--mark-quiet\);/);
    // Its fill is made from the same token, and would read as a mark.
    expect(APP_CSS).toMatch(
      /\.dark \[data-slot="checkbox"\]\[data-state="unchecked"\] \{\s*background-color: transparent;/,
    );
    for (const t of [LIGHT, DARK]) {
      for (const surface of SURFACES) {
        expect(contrast(at(t, '--mark-quiet'), at(t, surface))).toBeGreaterThanOrEqual(3);
      }
    }
  });

  test('a text field and a select, in dark', () => {
    const share =
      /border-color: color-mix\(in srgb, var\(--mark-quiet\) (\d+)%, transparent\)/.exec(
        APP_CSS,
      )?.[1];
    expect(share).toBeDefined();
    // Only where the registry's own edge stands: a field given another border keeps that.
    expect(APP_CSS).toMatch(/\[data-slot="select-trigger"\]\)\.border-input:not\(/);
    for (const surface of SURFACES) {
      const under = at(DARK, surface);
      const edge = over(at(DARK, '--mark-quiet'), Number(share) / 100, under);
      expect(contrast(edge, under)).toBeGreaterThanOrEqual(3);
    }
  });

  test('the icons on a heading of the Sessions list are the muted ink, whole', () => {
    expect(read('features/terminal/session-list.tsx')).not.toMatch(/text-muted-foreground\/55/);
    for (const t of [LIGHT, DARK]) {
      expect(contrast(at(t, '--muted-foreground'), at(t, '--card'))).toBeGreaterThanOrEqual(3);
    }
  });

  test('a select’s arrow, in both themes', () => {
    const strength = /> svg\.opacity-50 \{\s*opacity: ([\d.]+);/.exec(APP_CSS)?.[1];
    expect(strength).toBeDefined();
    for (const t of [LIGHT, DARK]) {
      for (const surface of SURFACES) {
        const under = at(t, surface);
        const arrow = over(at(t, '--muted-foreground'), Number(strength), under);
        expect(contrast(arrow, under)).toBeGreaterThanOrEqual(3);
      }
    }
  });
});
