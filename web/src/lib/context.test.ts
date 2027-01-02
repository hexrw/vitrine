import { describe, expect, test } from 'bun:test';
import { contextFigure, contextPercent, contextStep } from './context';
import { sendReadsContext } from './sends-context';

describe('contextFigure', () => {
  test('short in tokens, exact in the long words, the share of its own window', () => {
    expect(contextFigure({ tokens: 571_204, window: 1_000_000 })).toEqual({
      short: '571k',
      exact: '571,204',
      percent: 57,
      step: 'half',
      long: 'Context 571,204 of 1,000,000 tokens, 57%',
    });
    expect(contextFigure({ tokens: 950, window: 200_000 })?.short).toBe('950');
    expect(contextFigure({ tokens: 1_250_000, window: 1_000_000 })?.percent).toBe(100);
  });

  test('a window not known: tokens only, calm; nothing known: null, never zero', () => {
    expect(contextFigure({ tokens: 42_000, window: null })).toMatchObject({
      percent: null,
      step: 'calm',
      long: 'Context 42,000 tokens',
    });
    expect(contextFigure(null)).toBeNull();
    expect(contextFigure(undefined)).toBeNull();
    expect(contextFigure({ tokens: 0, window: 1_000_000 })).toBeNull();
  });
});

describe('contextStep', () => {
  test('calm below half, half to the reminder, warn from it, full near the limit', () => {
    const steps = [0, 49, 50, 59, 60, 84, 85, 100].map((p) => contextStep(p));
    expect(steps).toEqual(['calm', 'calm', 'half', 'half', 'warn', 'warn', 'full', 'full']);
  });

  test('follows the reminder setting; full stays past it', () => {
    expect(contextStep(45, 40)).toBe('warn');
    expect(contextStep(70, 80)).toBe('half');
    expect(contextStep(88, 90)).toBe('half');
    expect(contextStep(92, 90)).toBe('warn');
    expect(contextStep(95, 90)).toBe('full');
    expect(contextStep(null)).toBe('calm');
  });

  test('the share rounds as the State section and the reminders do', () => {
    expect(contextPercent(599_499, 1_000_000)).toBe(60);
    expect(contextPercent(5, null)).toBeNull();
    expect(contextPercent(5, 0)).toBeNull();
  });
});

describe('sendReadsContext: what the send confirm asks about', () => {
  test('a prompt and a skill’s command read the conversation', () => {
    expect(sendReadsContext('Is the rounding done?')).toBe(true);
    expect(sendReadsContext('/review the cart')).toBe(true);
    expect(sendReadsContext('/statusline')).toBe(true);
    expect(sendReadsContext('see /status')).toBe(true);
  });
  test('a command Claude Code runs itself does not; nor /compact, the confirm’s own offer', () => {
    expect(sendReadsContext('/status ')).toBe(false);
    expect(sendReadsContext('/model opus')).toBe(false);
    expect(sendReadsContext('/config')).toBe(false);
    expect(sendReadsContext('/clear')).toBe(false);
    expect(sendReadsContext('/compact the totals')).toBe(false);
  });
});
