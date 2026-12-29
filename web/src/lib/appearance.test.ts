import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SETTINGS } from '@shared/settings-registry';
import {
  parseAppearance,
  parseStartPage,
  ROOT_ATTRIBUTES,
  rootAttributes,
  startRedirect,
} from './appearance';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const APP_CSS = read('../styles/app.css');
const TERMINAL_CSS = read('../features/terminal/terminal.css');
const INDEX = read('../../index.html');

describe('settings to attributes on <html>', () => {
  test('each appearance setting is one attribute; an older server’s missing fields are defaults', () => {
    expect(rootAttributes(undefined)).toEqual({
      'data-accent': 'blue',
      'data-glass': 'full',
      'data-density': 'comfortable',
      'data-text-size': 'default',
      'data-motion': 'system',
      'data-term-theme': 'app',
      'data-chat-width': 'wide',
      'data-list-density': 'compact',
    });
    expect(
      rootAttributes({
        accent: 'teal',
        glass: 'solid',
        uiDensity: 'compact',
        textSize: 'largest',
        reduceMotion: 'on',
        terminalTheme: 'midnight',
        chatWidth: 'full',
        sessionsDensity: 'comfortable',
      }),
    ).toEqual({
      'data-accent': 'teal',
      'data-glass': 'solid',
      'data-density': 'compact',
      'data-text-size': 'largest',
      'data-motion': 'on',
      'data-term-theme': 'midnight',
      'data-chat-width': 'full',
      'data-list-density': 'comfortable',
    });
  });

  test('every choice but the default has its rule in the stylesheets', () => {
    const keyOf: Record<string, string> = {
      accent: 'data-accent',
      glass: 'data-glass',
      uiDensity: 'data-density',
      textSize: 'data-text-size',
      reduceMotion: 'data-motion',
      terminalTheme: 'data-term-theme',
      chatWidth: 'data-chat-width',
      sessionsDensity: 'data-list-density',
    };
    for (const setting of SETTINGS) {
      const attribute = keyOf[setting.key];
      if (!attribute || setting.type !== 'choice') continue;
      for (const option of setting.options) {
        if (option.value === setting.default || option.value === 'system') continue;
        const rule = `[${attribute}="${option.value}"]`;
        expect(`${APP_CSS}\n${TERMINAL_CSS}`).toContain(rule);
      }
    }
  });

  test('the cache keeps known attributes with plain words; anything else is dropped', () => {
    const word = JSON.stringify(rootAttributes({ accent: 'pink' }));
    expect(parseAppearance(word)['data-accent']).toBe('pink');
    expect(
      parseAppearance(
        JSON.stringify({
          'data-accent': 'pink;color:red',
          'data-glass': 'solid',
          onclick: 'x',
          'data-density': 7,
        }),
      ),
    ).toEqual({ 'data-glass': 'solid' });
    expect(parseAppearance('not json')).toEqual({});
    expect(parseAppearance(null)).toEqual({});
  });

  test('index.html paints the same attributes, with the same check, before first paint', () => {
    for (const name of ROOT_ATTRIBUTES) expect(INDEX).toContain(`'${name}'`);
    expect(INDEX).toContain('/^[a-z][a-z-]{0,23}$/');
    expect(INDEX).toContain("'vitrine.appearance'");
  });

  test('`/` opens the start page, Sessions when none is chosen', () => {
    expect(startRedirect(parseStartPage('sessions'))).toBe('/sessions');
    expect(startRedirect(parseStartPage('todo'))).toBe('/todo');
    // The board's choice is Everything, where the board now lives.
    expect(startRedirect(parseStartPage('board'))).toBe('/everything');
    expect(startRedirect(null)).toBe('/sessions');
    expect(parseStartPage('settings')).toBe(null);
    expect(parseStartPage(null)).toBe(null);
  });
});

// ---------------------------------------------------------------- the accents' contrast

const hex = (value: string): [number, number, number] => {
  const h = value.replace('#', '');
  return [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255) as [
    number,
    number,
    number,
  ];
};
const rgba = (value: string, under: [number, number, number]): [number, number, number] => {
  const m = /rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)/.exec(value);
  if (!m) return hex(value);
  const a = Number(m[4]);
  return [1, 2, 3].map((i, k) => (Number(m[i]) / 255) * a + (under[k] ?? 0) * (1 - a)) as [
    number,
    number,
    number,
  ];
};
const luminance = (c: [number, number, number]) => {
  const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: [number, number, number], b: [number, number, number]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

/** The tokens one rule of app.css sets. */
function tokens(selector: string): Record<string, string> {
  const start = APP_CSS.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no rule ${selector}`);
  const body = APP_CSS.slice(start, APP_CSS.indexOf('}', start));
  return Object.fromEntries(
    [...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1] ?? '', (m[2] ?? '').trim()]),
  );
}

describe('every accent holds its contrast in light and dark', () => {
  const light = tokens(':root');
  const dark = tokens(':root.dark');
  const accents = SETTINGS.find((s) => s.key === 'accent');
  const values = accents?.type === 'choice' ? accents.options.map((o) => o.value) : [];

  test.each(values)('%s', (accent) => {
    for (const [scheme, base] of [
      ['', light],
      ['.dark', dark],
    ] as const) {
      const own = accent === 'blue' ? {} : tokens(`:root${scheme}[data-accent="${accent}"]`);
      const t: Record<string, string> = { ...base, ...own };
      const at = (name: string) => t[name] ?? '';
      // A filled button is ink on every accent: the accent is for links, focus and a selection.
      expect(own).not.toHaveProperty('--primary');
      const label = contrast(hex(at('--primary-foreground')), hex(at('--primary')));
      expect(label).toBeGreaterThanOrEqual(7);
      // The three surfaces: the frame, the page (a card is its colour), what floats.
      for (const surface of ['--glass', '--background', '--card', '--glass-thick']) {
        const ground = hex(at(surface));
        // A selection's label on its tint.
        const chosen = contrast(hex(at('--tint-ink')), rgba(at('--tint'), ground));
        expect(chosen, `selection on ${surface}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(hex(at('--link')), ground), `link on ${surface}`).toBeGreaterThanOrEqual(
          4.5,
        );
        // The focus ring, drawn at full strength.
        expect(contrast(hex(at('--ring')), ground), `ring on ${surface}`).toBeGreaterThanOrEqual(3);
      }
    }
  });
});

test('a control’s focus ring is the accent at full strength, whatever its utilities say', () => {
  expect(APP_CSS).toMatch(/^:focus-visible:not\([^{]*\{\s*--tw-ring-color:\s*var\(--ring\);/m);
});

describe('link-style buttons hold 4.5:1 in light and dark', () => {
  // The stock Button's link variant colours its text with --primary (text-primary); on a link
  // button that token is --link, the colour links are meant to reach 4.5:1 with.
  test('a link-style button takes --link', () => {
    expect(APP_CSS).toMatch(/\[data-variant="link"\]\s*\{[^}]*--primary:\s*var\(--link\);/);
  });

  const accents = SETTINGS.find((s) => s.key === 'accent');
  const values = accents?.type === 'choice' ? accents.options.map((o) => o.value) : [];
  test.each(values)('%s: on every surface one sits on', (accent) => {
    for (const scheme of ['', '.dark'] as const) {
      const base = tokens(`:root${scheme}`);
      const page = base['--background'] ?? '';
      const card = base['--card'] ?? '';
      const own = accent === 'blue' ? {} : tokens(`:root${scheme}[data-accent="${accent}"]`);
      const t: Record<string, string> = { ...base, ...own };
      const at = (name: string) => t[name] ?? '';
      const link = hex(at('--link'));
      const glassOnPage = rgba(at('--glass-thick'), hex(page));
      const surfaces: Record<string, [number, number, number]> = {
        // The Sessions page's chat, the session's page, Settings.
        page: hex(page),
        card: hex(card),
        // The next prompt's list of answers (Show all).
        'tint over a card': rgba(at('--tint'), hex(card)),
        // Dialogs, sheets and the helper's panel, over the page or a card.
        'glass over the page': glassOnPage,
        'glass over a card': rgba(at('--glass-thick'), hex(card)),
        // The helper's waiting message (foreground at 5% on its glass).
        'the helper’s waiting row': rgba(
          `rgb(${hex(at('--foreground'))
            .map((v) => Math.round(v * 255))
            .join(' ')} / 0.05)`,
          glassOnPage,
        ),
      };
      for (const [where, under] of Object.entries(surfaces)) {
        expect(contrast(link, under), `${accent}${scheme} ${where}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('code holds its contrast in light and dark', () => {
  const kinds = [
    'plain',
    'comment',
    'keyword',
    'string',
    'constant',
    'function',
    'type',
    'variable',
    'property',
    'tag',
    'inserted',
    'deleted',
  ];
  test.each([':root', ':root.dark'])('%s: every token 4.5:1 on the code’s surface', (scheme) => {
    const t = tokens(scheme);
    const bg = hex(t['--code-bg'] ?? '');
    for (const kind of kinds) {
      const value = t[`--code-${kind}`];
      expect(value, kind).toBeDefined();
      expect(contrast(hex(value ?? ''), bg), kind).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('text sizes follow the root font size', () => {
  /** Every .tsx under a folder, but the stock components. */
  const sources = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return name === 'ui' ? [] : sources(path);
      return path.endsWith('.tsx') ? [path] : [];
    });

  test('no component sets its text in px (Text size would leave it behind)', () => {
    const root = new URL('..', import.meta.url).pathname;
    const found = sources(root).flatMap((path) =>
      [...readFileSync(path, 'utf8').matchAll(/\b(text|leading)-\[\d+(\.\d+)?px\]/g)].map(
        (m) => `${path.slice(root.length)}: ${m[0]}`,
      ),
    );
    expect(found).toEqual([]);
  });
});
