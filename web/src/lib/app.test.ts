import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  badgeText,
  CARD_SIZE,
  cardHeight,
  documentTitle,
  faviconSvg,
  gridColumns,
  resolveTheme,
  sidebarChoice,
  sidebarOpen,
} from './app';

describe('theme', () => {
  test('system follows the system; light and dark are fixed', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});

describe('the window title and icon', () => {
  test('names the page and how many sessions wait on the owner', () => {
    expect(documentTitle(null, 0)).toBe('Vitrine');
    expect(documentTitle('PRJ-1424 Pricing', 0)).toBe('PRJ-1424 Pricing – Vitrine');
    expect(documentTitle('Settings', 2)).toBe('(2) Settings – Vitrine');
  });

  test('the badge counts to nine, then says 9+', () => {
    expect(badgeText(0)).toBeNull();
    expect(badgeText(3)).toBe('3');
    expect(badgeText(12)).toBe('9+');
  });

  test('the icon carries the badge only when something waits', () => {
    expect(faviconSvg(0)).not.toContain('<circle');
    expect(faviconSvg(2)).toContain('>2</text>');
    expect(faviconSvg(2).startsWith('<svg')).toBe(true);
  });

  test('the static favicon is the mark as drawn now (scripts/render-icons.mjs writes it)', () => {
    const file = readFileSync(new URL('../../public/favicon.svg', import.meta.url), 'utf8');
    expect(file.trim()).toBe(faviconSvg(0));
  });
});

describe('sidebar state', () => {
  test('reads the choice from the cookie the stock sidebar writes', () => {
    expect(sidebarChoice('a=1; sidebar_state=false')).toBe(false);
    expect(sidebarChoice('sidebar_state=true')).toBe(true);
    expect(sidebarChoice('')).toBeNull();
  });

  test('without a choice it is folded at half a screen and open in a wider window', () => {
    for (const width of [768, 800, 864, 895]) expect(sidebarOpen(null, width)).toBe(false);
    for (const width of [896, 1024, 1440]) expect(sidebarOpen(null, width)).toBe(true);
  });

  test('a choice holds at every width', () => {
    for (const width of [800, 1440]) {
      expect(sidebarOpen(true, width)).toBe(true);
      expect(sidebarOpen(false, width)).toBe(false);
    }
  });
});

describe('card grids', () => {
  test('fits as many columns of the minimum width as the row holds', () => {
    expect(gridColumns(1000, 240, 12)).toBe(4);
    expect(gridColumns(200, 240, 12)).toBe(1);
    expect(gridColumns(0, 240, 12)).toBe(1);
  });

  test('a comfortable row is tall with pictures in it, short with words, bare with neither', () => {
    const { media, short, body } = CARD_SIZE.comfortable;
    expect(cardHeight('comfortable', 'tall')).toBe(media + body + 2);
    expect(cardHeight('comfortable', 'short')).toBe(short + body + 2);
    expect(cardHeight('comfortable', 'bare')).toBe(body + 2);
  });

  test('a compact card is one row, the same height whatever it holds', () => {
    expect(cardHeight('compact', 'tall')).toBe(cardHeight('compact', 'bare'));
    expect(cardHeight('comfortable', 'bare')).toBeGreaterThan(cardHeight('compact', 'bare'));
  });
});
