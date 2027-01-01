import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { iconName } from '@shared/icon-sets';
import { defaultColor, defaultGlyph, ICON_COLORS, isIconColor, markLook } from '@shared/icons';
import { gridStep } from './icon-grid';
import {
  BATCH_MAX,
  cardMark,
  glyphSource,
  glyphUrl,
  hitMark,
  letterUrl,
  nextBatch,
  projectMark,
} from './icons';

const APP_CSS = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8');

describe('one check of a name', () => {
  test('set:name in Iconify’s form, from an offered set', () => {
    expect(iconName('lucide:bug')).toEqual({ prefix: 'lucide', name: 'bug' });
    expect(iconName('simple-icons:github')).toEqual({ prefix: 'simple-icons', name: 'github' });
    expect(iconName('mdi:numeric-1-box')).toEqual({ prefix: 'mdi', name: 'numeric-1-box' });
    for (const bad of [
      'bug',
      'lucide:',
      ':bug',
      'lucide:Bug',
      'lucide:bug--off',
      'lucide:-bug',
      'lucide:bug ',
      'lucide:bug/../x',
      'nope:bug',
      'lucide:bug:x',
      `lucide:${'a'.repeat(80)}`,
      42,
      null,
    ]) {
      expect(iconName(bad), String(bad)).toBeNull();
    }
  });

  test('colours are names of the palette', () => {
    expect(ICON_COLORS.length).toBeGreaterThanOrEqual(12);
    expect(isIconColor('teal')).toBe(true);
    expect(isIconColor('#00ff00')).toBe(false);
    expect(isIconColor('orange')).toBe(false);
  });
});

describe('defaults', () => {
  test('stable: the same seed gives the same colour; the letter is the label’s first', () => {
    expect(defaultColor('PRJ-123')).toBe(defaultColor('PRJ-123'));
    expect(defaultColor('0193f1a2-7c1e-7d55-9b0a-3f2d1c0b9a88')).toBe(
      defaultColor('0193f1a2-7c1e-7d55-9b0a-3f2d1c0b9a88'),
    );
    expect(defaultGlyph('fix the cart')).toBe('F');
    expect(defaultGlyph('  ✨ émigré')).toBe('É');
    expect(defaultGlyph('')).toBe('·');
    expect(defaultGlyph(null)).toBe('·');
  });

  test('spread over the palette: no colour far from its share over many sessions', () => {
    const counts = new Map<string, number>();
    const n = 2600;
    for (let i = 0; i < n; i++) {
      const id = `0193f1a2-${(i * 7919).toString(16).padStart(4, '0')}-7d55-9b0a-${i.toString(16).padStart(12, '0')}`;
      const c = defaultColor(id);
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    const share = n / ICON_COLORS.length;
    for (const color of ICON_COLORS) {
      const got = counts.get(color) ?? 0;
      expect(got, color).toBeGreaterThan(share * 0.7);
      expect(got, color).toBeLessThan(share * 1.3);
    }
  });

  test('a chosen icon shows; a broken one falls back to the default', () => {
    expect(markLook({ name: 'lucide:bug', color: 'teal', by: 'agent' }, 'Fix', 's1')).toEqual({
      kind: 'icon',
      name: 'lucide:bug',
      color: 'teal',
      by: 'agent',
    });
    expect(markLook({ name: 'lucide:bug', color: 'mauve', by: 'owner' }, 'Fix', 's1')).toEqual({
      kind: 'default',
      glyph: 'F',
      color: defaultColor('s1'),
    });
    expect(markLook(null, 'shop', 'p1').kind).toBe('default');
  });
});

describe('marks where the palette and search name a project or a session', () => {
  const bug = { name: 'lucide:bug', color: 'violet', by: 'owner' } as const;
  test('a project: its icon, its name, its default from its name', () => {
    expect(projectMark({ name: 'shop', icon: bug })).toEqual({
      icon: bug,
      label: 'shop',
      seed: 'shop',
    });
    expect(projectMark({ name: 'shop' })).toEqual({ icon: null, label: 'shop', seed: 'shop' });
  });

  test('a session’s card: its icon, the name it shows under, its default from its id', () => {
    const card = { id: 'c1', name: 'PRJ-12 Fix the cart', cwd: '/Users/me/shop', ticket: 'PRJ-12' };
    expect(cardMark({ ...card, icon: bug })).toEqual({
      icon: bug,
      label: 'Fix the cart',
      seed: 'c1',
    });
    expect(cardMark(card).icon).toBeNull();
  });

  test('a hit that is a session shows its mark; a hit inside one, or a ticket, shows its kind', () => {
    const hit = { kind: 'session', sessionId: 'c1', title: 'Fix the cart' } as const;
    const card = { icon: bug, label: 'Fix the cart', seed: 'c1' };
    expect(hitMark(hit, card)).toEqual(card);
    // Not on the board (its card not loaded): its default, as the board would draw it.
    expect(hitMark(hit, undefined)).toEqual({ icon: null, label: 'Fix the cart', seed: 'c1' });
    expect(hitMark({ ...hit, kind: 'prompt' }, card)).toBeNull();
    expect(hitMark({ kind: 'workItem', sessionId: null, title: 'PRJ-12' }, undefined)).toBeNull();
  });
});

describe('drawing', () => {
  test('the body becomes an SVG image address, nothing of it left raw', () => {
    const url = glyphUrl({ body: '<path d="M0 0h4"/>', width: 24, height: 24 });
    expect(url).toStartWith('url("data:image/svg+xml,%3Csvg%20xmlns');
    expect(url).not.toContain('<');
    expect(url).not.toContain('"/>');
    expect(decodeURIComponent(url.slice(24, -2))).toContain(
      'viewBox="0 0 24 24"><path d="M0 0h4"/>',
    );
  });

  test('for a canvas it has a size and a colour of its own', () => {
    const body = '<path fill="currentColor" d="M0 0h4"/>';
    const svg = decodeURIComponent(glyphSource({ body, width: 24, height: 16 }, 'rgb(1, 2, 3)'));
    expect(svg).toStartWith('data:image/svg+xml,<svg ');
    expect(svg).toContain('width="24" height="16" viewBox="0 0 24 16" color="rgb(1, 2, 3)">');
    expect(svg).toContain(body);
    expect(glyphSource({ body, width: 1, height: 1 }, '"><x')).not.toContain('%22%3E%3Cx');
  });

  test('a default’s letter is an image too, with nothing of markup let through', () => {
    expect(decodeURIComponent(letterUrl('É'))).toContain('sans-serif">É</text>');
    expect(decodeURIComponent(letterUrl('<x>&"'))).toContain('>x</text>');
  });

  test('batches: what is neither known nor asked, sorted, at most BATCH_MAX', () => {
    // Known, or being asked (known as undefined): left out.
    const known = new Map([
      ['lucide:bug', null],
      ['lucide:a', undefined],
    ]);
    expect(nextBatch(['tabler:x', 'lucide:bug', 'lucide:a', 'tabler:x'], known)).toEqual([
      'tabler:x',
    ]);
    const many = Array.from({ length: 150 }, (_, i) => `mdi:n${i}`);
    expect(nextBatch(many, new Map())).toHaveLength(BATCH_MAX);
  });
});

describe('the picker’s grid by keys', () => {
  test('arrows by one and by a row, the ends, and up out of the first row', () => {
    // 10 icons, 4 wide: rows 0-3, 4-7, 8-9.
    expect(gridStep(0, 'ArrowRight', 10, 4)).toBe(1);
    expect(gridStep(9, 'ArrowRight', 10, 4)).toBe(9);
    expect(gridStep(0, 'ArrowLeft', 10, 4)).toBe(0);
    expect(gridStep(1, 'ArrowDown', 10, 4)).toBe(5);
    expect(gridStep(6, 'ArrowDown', 10, 4)).toBe(6);
    expect(gridStep(5, 'ArrowUp', 10, 4)).toBe(1);
    expect(gridStep(2, 'ArrowUp', 10, 4)).toBe(-1);
    expect(gridStep(5, 'Home', 10, 4)).toBe(0);
    expect(gridStep(0, 'End', 10, 4)).toBe(9);
    expect(gridStep(0, 'a', 10, 4)).toBeNull();
    expect(gridStep(0, 'ArrowDown', 0, 4)).toBeNull();
  });
});

// ------------------------------------------------------------------ contrast

type Rgb = [number, number, number];
const hex = (h: string): Rgb => {
  const v = h.trim().replace('#', '');
  return [0, 2, 4].map((i) => Number.parseInt(v.slice(i, i + 2), 16) / 255) as Rgb;
};
const over = (c: Rgb, alpha: number, bg: Rgb): Rgb =>
  c.map((v, i) => v * alpha + (bg[i] ?? 0) * (1 - alpha)) as Rgb;
/** `#rrggbb`, or `rgb(r g b / a)` laid over `bg`. */
const colour = (value: string, bg: Rgb, scale = 1): Rgb => {
  const m = /rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*([\d.]+)\s*\)/.exec(value);
  if (!m) return hex(value);
  return over(
    [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255],
    Number(m[4]) * scale,
    bg,
  );
};
const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

/** Every token the rules for exactly `selector` set, the later rules winning. */
function tokens(selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  const rule = new RegExp(`(?:^|\\n)${selector.replace(/[.[\]"=]/g, '\\$&')} \\{([^}]*)\\}`, 'g');
  for (const m of APP_CSS.matchAll(rule)) {
    for (const t of (m[1] ?? '').matchAll(/(--[\w-]+):\s*([^;]+);/g))
      out[t[1] ?? ''] = (t[2] ?? '').trim();
  }
  return out;
}

describe('every palette colour holds 3:1 on every ground a line has, light and dark', () => {
  const ACCENTS = ['teal', 'pink', 'graphite'];
  for (const scheme of [':root', ':root.dark']) {
    test(scheme, () => {
      const t = tokens(scheme);
      const at = (name: string) => {
        const v = t[name];
        if (!v) throw new Error(`${scheme} has no ${name}`);
        return v;
      };
      const card = hex(at('--card'));
      const tints = [
        at('--tint'),
        ...ACCENTS.map((a) => tokens(`${scheme}[data-accent="${a}"]`)['--tint'] ?? ''),
      ];
      // What a line can stand on, on the page and on the frame: nothing, hovered (--fill), open
      // (--fill-strong), chosen (the tint) with each accent. No state has a ground of its own.
      const rows: Record<string, Rgb> = {};
      for (const [place, under] of [
        ['page', card],
        ['frame', hex(at('--glass'))],
      ] as const) {
        rows[place] = under;
        rows[`${place}, hovered`] = colour(at('--fill'), under);
        rows[`${place}, open`] = colour(at('--fill-strong'), under);
        tints.forEach((tint, i) => {
          rows[`${place}, chosen ${i}`] = colour(tint, under);
        });
      }
      const tile = Number.parseFloat(at('--icon-tile')) / 100;
      const failing: string[] = [];
      for (const name of ICON_COLORS) {
        const ink = hex(at(`--icon-${name}`));
        for (const [row, bg] of Object.entries(rows)) {
          const onTile = contrast(ink, over(ink, tile, bg));
          const bare = contrast(ink, bg);
          if (onTile < 3) failing.push(`${name} icon on ${row}: ${onTile.toFixed(2)}`);
          if (bare < 3) failing.push(`${name} letter on ${row}: ${bare.toFixed(2)}`);
        }
      }
      expect(failing).toEqual([]);
    });
  }
});
