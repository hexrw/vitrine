import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { SETTINGS } from '@shared/settings-registry';
import type { HostedSession } from '@shared/types';
import { CONTEXT_INK, type ContextStep } from './context';
import { contrast, deltaE, over, parseColour, type Rgb } from './contrast';
import {
  cutOrder,
  LINE_FACTS,
  LINE_KEPT,
  type RowShade,
  rowLine,
  rowLook,
  rowShade,
} from './session-row';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

const hosted = (over: Partial<HostedSession> = {}): HostedSession => ({
  id: 'a',
  title: 'Fix the cart total',
  cwd: '/Users/me/Work/shop-coupon',
  claudeSessionId: 'c-a',
  backing: 'terminal',
  state: 'sleeping',
  position: 0,
  origin: 'new',
  originRef: null,
  pid: null,
  exitCode: null,
  cols: 80,
  rows: 24,
  createdAt: 1,
  updatedAt: 1,
  startedAt: null,
  exitedAt: null,
  lastAttachedAt: null,
  promptedAt: null,
  exitReason: null,
  status: null,
  waitingFor: null,
  viewers: 0,
  dialog: null,
  project: { id: 'p', name: 'shop', forge: null, forgeHost: null, repoPath: null },
  claudeTitle: null,
  tickets: [],
  pullRequest: null,
  activeAt: 1,
  statusAt: null,
  ...over,
});

describe('rowShade', () => {
  test('what runs here is shaded by its state; what does not, never', () => {
    const shades = [
      hosted({ state: 'running', status: 'waiting' }),
      hosted({ state: 'running', status: 'busy' }),
      hosted({ state: 'running', status: null }),
      hosted({ state: 'running', status: 'idle' }),
      hosted({ state: 'sleeping' }),
      hosted({ state: 'exited', exitReason: 'stopped', exitedAt: NOW }),
      hosted({ state: 'sleeping', archivedAt: NOW, archivedWhy: 'owner' }),
      hosted({ state: 'sleeping', liveElsewhere: true }),
    ].map(rowShade);
    expect(shades).toEqual(['needs', 'working', 'working', 'idle', null, null, null, null]);
  });
});

describe('rowLine: the state in words first, so no state rests on the shade alone', () => {
  const line = (over: Partial<HostedSession>, doing: { words: string | null } | null = null) =>
    rowLine(hosted(over), doing ? { ...doing, browser: false } : null, true, NOW).text;

  test('running: what it does now, else Working; Idle; then the folder', () => {
    expect(line({ state: 'running', status: 'busy' }, { words: 'Running tests' })).toBe(
      'Running tests · shop-coupon',
    );
    expect(line({ state: 'running', status: 'busy' }, { words: null })).toBe(
      'Working · shop-coupon',
    );
    expect(line({ state: 'running', status: null })).toBe('Starting · shop-coupon');
    expect(line({ state: 'running', status: 'idle' })).toBe('Idle · shop-coupon');
  });

  test('needs you: what it waits on, in its tone', () => {
    const r = rowLine(
      hosted({ state: 'running', status: 'waiting', waitingFor: 'permission prompt' }),
      null,
      true,
      NOW,
    );
    expect(r).toEqual({ text: 'Needs you · permission prompt', tone: 'needs' });
  });

  test('asleep: why and since when, or Sleeping; archived says so', () => {
    expect(line({ state: 'sleeping', sleptWhy: 'idle', sleptAt: NOW - 7 * HOUR })).toBe(
      'Slept after 6 h idle · 7h ago · shop-coupon',
    );
    expect(line({ state: 'sleeping' })).toBe('Sleeping · shop-coupon');
    // Stopped, it is as asleep as any other: the word its page and its box use.
    expect(line({ state: 'exited', exitReason: 'stopped', exitedAt: NOW })).toBe(
      'Sleeping, stopped by you · just now · shop-coupon',
    );
    expect(line({ state: 'sleeping', archivedAt: NOW - HOUR, archivedWhy: 'owner' })).toMatch(
      /^Archived/,
    );
  });
});

describe('line 2 facts', () => {
  test('in the order they show; cut from the end; the cache, context and time never', () => {
    expect([...LINE_FACTS]).toEqual([
      'start',
      'answers',
      'wake',
      'routine',
      'kind',
      'slot',
      'marks',
      'heavy',
      'auto',
      'awake',
      'inbox',
    ]);
    expect(cutOrder()).toEqual([
      'inbox',
      'awake',
      'auto',
      'heavy',
      'marks',
      'slot',
      'kind',
      'routine',
      'wake',
      'answers',
      'start',
    ]);
    expect([...LINE_KEPT]).toEqual(['cache', 'context', 'time']);
  });
});

// ---------------------------------------------------------------- the rows' colours

const APP_CSS = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8');

/** The tokens one rule of app.css sets. */
function tokens(selector: string): Record<string, string> {
  const start = APP_CSS.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no rule ${selector}`);
  const body = APP_CSS.slice(start, APP_CSS.indexOf('}', start));
  return Object.fromEntries(
    [...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1] ?? '', (m[2] ?? '').trim()]),
  );
}

const accentSetting = SETTINGS.find((s) => s.key === 'accent');
const ACCENTS = accentSetting?.type === 'choice' ? accentSetting.options.map((o) => o.value) : [];

/** Each theme with each accent: the tokens a row is drawn with. */
const PALETTES = [':root', ':root.dark'].flatMap((scheme) =>
  ACCENTS.map((accent) => {
    const t: Record<string, string> = {
      ...tokens(':root'),
      ...(scheme === ':root' ? {} : tokens(scheme)),
      ...(accent === 'blue' ? {} : tokens(`${scheme}[data-accent="${accent}"]`)),
    };
    return { name: `${scheme === ':root' ? 'light' : 'dark'}, ${accent}`, t };
  }),
);

/** The colour a class paints with (`bg-busy-wash`, `bg-fill/60`, `text-destructive`) over `under`. */
function paint(t: Record<string, string>, name: string, under: Rgb): Rgb {
  const m = /^(?:bg|text)-([a-z-]+?)(?:\/(\d+))?$/.exec(name);
  const value = m ? t[`--${m[1]}`] : undefined;
  if (!m || !value) throw new Error(`no token for ${name}`);
  const { rgb, alpha } = parseColour(value);
  return over(rgb, alpha * (m[2] ? Number(m[2]) / 100 : 1), under);
}

/** What lies behind a row's line 2 (the list is a card): at rest and under the pointer. */
function behind(t: Record<string, string>, look: string[]): { rest: Rgb; hover: Rgb } {
  const card = paint(t, 'bg-card', [0, 0, 0]);
  const names = look.join(' ').split(/\s+/);
  const rest = names.filter((n) => n.startsWith('bg-')).at(-1);
  const hover =
    names
      .filter((n) => n.startsWith('hover:bg-'))
      .map((n) => n.slice('hover:'.length))
      .at(-1) ?? rest;
  return {
    rest: rest ? paint(t, rest, card) : card,
    hover: hover ? paint(t, hover, card) : card,
  };
}

const SHADES: RowShade[] = [null, 'needs', 'working', 'idle'];
const STEPS = Object.keys(CONTEXT_INK) as ContextStep[];

describe('the rows’ colours, light and dark, with every accent', () => {
  test('every step of the context meter holds 4.5:1 on every row look, at rest and hovered', () => {
    const below: string[] = [];
    for (const { name, t } of PALETTES) {
      for (const shade of SHADES) {
        for (const [open, chosen] of [
          [false, false],
          [true, false],
          [false, true],
          [true, true],
        ] as const) {
          const bg = behind(t, rowLook(shade, open, chosen));
          for (const step of STEPS) {
            for (const [how, under] of [
              ['rest', bg.rest],
              ['hovered', bg.hover],
            ] as const) {
              const ratio = contrast(paint(t, CONTEXT_INK[step], under), under);
              const row = `${shade ?? 'plain'}${open ? ', open' : ''}${chosen ? ', chosen' : ''}`;
              if (ratio < 4.5)
                below.push(`${name}: ${step} on ${row}, ${how}: ${ratio.toFixed(2)}`);
            }
          }
        }
      }
    }
    expect(below).toEqual([]);
  });

  test('a running row is told from a hovered one at a glance: no look is within ΔE 6 of another', () => {
    const near: string[] = [];
    for (const { name, t } of PALETTES.filter((p) => p.name.endsWith(', blue'))) {
      const looks = SHADES.map((shade) => ({
        shade: shade ?? 'plain',
        ...behind(t, rowLook(shade, false, false)),
      }));
      for (const a of looks) {
        for (const b of looks) {
          if (a === b) continue;
          for (const [how, colour] of [
            ['rest', a.rest],
            ['hovered', a.hover],
          ] as const) {
            const d = deltaE(colour, b.rest);
            if (d < 6) near.push(`${name}: ${a.shade} ${how} vs ${b.shade}: ΔE ${d.toFixed(1)}`);
          }
        }
      }
    }
    expect(near).toEqual([]);
  });
});

describe('on a phone, a row says what can be done with its session', () => {
  const line = (over: Partial<HostedSession>, phone = true) =>
    rowLine(hosted(over), null, true, NOW, undefined, phone).text;

  test('one that runs here needs no words of its own', () => {
    for (const status of ['idle', 'busy', 'waiting'] as const) {
      const over = { state: 'running', status } as const;
      expect(line(over)).toBe(line(over, false));
    }
  });

  test('asleep, archived and running elsewhere: what can be done, first', () => {
    expect(line({})).toBe('Sleeping: a message wakes it · shop-coupon');
    expect(line({ state: 'exited', exitReason: 'stopped', exitedAt: NOW })).toBe(
      'Sleeping: a message wakes it · Stopped by you · just now · shop-coupon',
    );
    expect(line({ archivedAt: NOW - HOUR })).toBe('Archived: a message brings it back');
    expect(line({ liveElsewhere: true })).toBe('Running elsewhere · read and answer here');
    // At a desk the row keeps its words: the tooltip and the bar say the rest.
    expect(line({ liveElsewhere: true }, false)).toBe('Running elsewhere: close it there first');
  });

  test('a wake waiting its turn says so instead', () => {
    expect(line({ wakeAhead: 2 })).toBe(line({ wakeAhead: 2 }, false));
  });
});
