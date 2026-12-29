// The small things that read too faint: axis words, key hints, a control's edge, a select's arrow.
// Each is worked out from the tokens in app.css and the classes the components are written with:
// 4.5:1 for words, 3:1 for a control's edge or an icon.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { contrast, over, parseColour, type Rgb } from './contrast';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const APP_CSS = read('styles/app.css');

/** Where app.css has the grouped pages, the chat's box and the sheets, with tokens of their own. */
const GROUPED = APP_CSS.indexOf(' * Settings, a session’s chat, a phone’s Back and its sheets.');

/** The tokens one rule of app.css sets, the first of that selector after `from`. */
function tokens(selector: string, from = 0): Record<string, string> {
  const start = APP_CSS.indexOf(`${selector} {`, from);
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

  test('a key hint on a filled button: its ink on the button under a fifth of black, both themes', () => {
    expect(read('features/database/sql-panel.tsx')).toMatch(/<Kbd[^>]*bg-black\/20 text-current/);
    for (const t of [LIGHT, DARK]) {
      const filled = over([0, 0, 0], 0.2, at(t, '--primary'));
      expect(contrast(at(t, '--primary-foreground'), filled)).toBeGreaterThanOrEqual(4.5);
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

describe('a line of any list, on the frame, the page and what floats', () => {
  // At rest, hovered or current (--fill), open (--fill-strong). A session's card has its own test
  // (session-tint.test.ts).
  test('its words hold 4.5:1 and its marks 3:1 on each, in both themes', () => {
    expect(read('components/line.tsx')).toContain("open ? 'bg-fill-strong' : cn('hover:bg-fill'");
    const below: string[] = [];
    for (const [theme, t] of [
      ['light', LIGHT],
      ['dark', DARK],
    ] as const) {
      for (const surface of ['--glass', '--background', '--glass-thick'] as const) {
        for (const fill of [null, '--fill', '--fill-strong']) {
          const { rgb, alpha } = parseColour(fill ? (t[fill] ?? '') : '#000000');
          const ground = fill ? over(rgb, alpha, at(t, surface)) : at(t, surface);
          for (const [ink, least] of [
            ['--foreground', 4.5],
            ['--muted-foreground', 4.5],
            ['--waiting-ink', 4.5],
            ['--mark-waiting', 3],
            ['--mark-busy', 3],
            ['--mark-quiet', 3],
            ['--destructive', 3],
          ] as const) {
            const ratio = contrast(at(t, ink), ground);
            if (ratio < least)
              below.push(`${theme}: ${ink} on ${surface} ${fill}: ${ratio.toFixed(2)}`);
          }
        }
      }
    }
    expect(below).toEqual([]);
  });
});

describe('grouped pages and sheets', () => {
  const light = { ...LIGHT, ...tokens(':root', GROUPED) };
  const dark = { ...DARK, ...tokens(':root', GROUPED), ...tokens(':root.dark', GROUPED) };
  // A page of groups stands on the frame, its cards on --grouped-card; a phone's sheet has a ground
  // and cards of its own, whose inks are those of what floats.
  test('words hold 4.5:1 and marks 3:1 on the ground and on the cards, in both themes', () => {
    expect(GROUPED).toBeGreaterThan(0);
    const below: string[] = [];
    for (const [theme, t] of [
      ['light', light],
      ['dark', dark],
    ] as const) {
      const fill = parseColour(t['--fill'] ?? '');
      for (const surface of ['--glass', '--grouped-card', '--sheet-ground', '--sheet-card']) {
        const rest = at(t, surface);
        for (const ground of [rest, over(fill.rgb, fill.alpha, rest)]) {
          for (const [ink, least] of [
            ['--foreground', 4.5],
            ['--muted-foreground', 4.5],
            ['--glass-ink-soft', 4.5],
            ['--waiting-ink', 4.5],
            ['--destructive', 4.5],
            ['--mark-quiet', 3],
            ['--mark-waiting', 3],
            ['--mark-busy', 3],
          ] as const) {
            const ratio = contrast(at(t, ink), ground);
            if (ratio < least) below.push(`${theme}: ${ink} on ${surface}: ${ratio.toFixed(2)}`);
          }
        }
      }
    }
    expect(below).toEqual([]);
  });

  test('the edge of what waits holds 3:1 on the grey under it and on its own card, in both themes', () => {
    const share = Number(
      /\[data-chat-foot\]:has\([^{]+\{\s*--waiting-edge: color-mix\(in srgb, var\(--mark-waiting\) (\d+)%, var\(--input\)\);/.exec(
        APP_CSS,
      )?.[1],
    );
    for (const t of [light, dark]) {
      const edge = over(at(t, '--mark-waiting'), share / 100, at(t, '--input'));
      for (const beside of ['--glass', '--glass-thick'] as const) {
        expect(contrast(edge, at(t, beside))).toBeGreaterThanOrEqual(3);
      }
    }
  });

  test('Back’s words, in the colour of links, on a bar and on a card, with every accent', () => {
    const below: string[] = [];
    for (const accent of ['blue', 'teal', 'pink', 'graphite']) {
      const own = (theme: string) =>
        accent === 'blue' || accent === 'graphite'
          ? {}
          : tokens(`:root${theme}[data-accent="${accent}"]`);
      for (const [theme, t] of [
        ['light', { ...light, ...own('') }],
        ['dark', { ...dark, ...own('.dark') }],
      ] as const) {
        for (const surface of ['--glass', '--grouped-card', '--sheet-card']) {
          const ratio = contrast(at(t, '--link'), at(t, surface));
          if (ratio < 4.5) below.push(`${theme} ${accent} on ${surface}: ${ratio.toFixed(2)}`);
        }
      }
    }
    expect(below).toEqual([]);
  });
});

describe('a page of lists: its words on the frame’s grey and in a group, 4.5:1', () => {
  test('ink, facts, links, what failed and what waits, at rest and on a filled row, both themes', () => {
    const below: string[] = [];
    for (const [theme, t] of [
      ['light', LIGHT],
      ['dark', DARK],
    ] as const) {
      for (const surface of ['--glass', '--card'] as const) {
        for (const fill of [null, '--fill', '--fill-strong']) {
          const { rgb, alpha } = parseColour(fill ? (t[fill] ?? '') : '#000000');
          const ground = fill ? over(rgb, alpha, at(t, surface)) : at(t, surface);
          for (const ink of [
            '--foreground',
            '--muted-foreground',
            '--waiting-ink',
            '--link',
            '--destructive',
          ]) {
            // An open row stands in a group, but for Data's tables, which hold no link (4.27 there).
            if (surface === '--glass' && fill === '--fill-strong' && ink === '--link') continue;
            const ratio = contrast(at(t, ink), ground);
            if (ratio < 4.5)
              below.push(`${theme}: ${ink} on ${surface} ${fill}: ${ratio.toFixed(2)}`);
          }
        }
      }
    }
    expect(below).toEqual([]);
  });

  test('the ground is the frame’s, the group a card', () => {
    expect(APP_CSS).toMatch(/:has\(\[data-ground="grouped"\]\) \{\s*background: var\(--glass\);/);
    expect(read('components/page-group.tsx')).toContain("export const GROUP = 'card page-rows'");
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
