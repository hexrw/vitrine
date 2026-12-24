import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { SETTINGS } from '@shared/settings-registry';
import type { HostedSession } from '@shared/types';
import { CONTEXT_INK, type ContextStep } from './context';
import { contrast, deltaE, over, parseColour, type Rgb } from './contrast';
import { CONTEXT } from './glossary-context';
import { LIFECYCLE } from './glossary-terminal';
import {
  type FactWords,
  factTone,
  factWords,
  ROW_FACTS,
  type RowShade,
  type RowWorld,
  rowDetails,
  rowLine,
  rowLook,
  rowShade,
  shownFacts,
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

  test('running: what it does now, else Working, Starting or Idle, and nothing after it', () => {
    expect(line({ state: 'running', status: 'busy' }, { words: 'Running tests' })).toBe(
      'Running tests',
    );
    expect(line({ state: 'running', status: 'busy' }, { words: null })).toBe('Working');
    expect(line({ state: 'running', status: null })).toBe('Starting');
    expect(line({ state: 'running', status: 'idle' })).toBe('Idle');
  });

  test('the project is named only where no heading over the row does', () => {
    const idle = hosted({ state: 'running', status: 'idle' });
    expect(rowLine(idle, null, false, NOW).text).toBe('Idle · shop');
    expect(rowLine(hosted(), null, false, NOW).text).toBe('Sleeping · shop');
  });

  test('a turn a restart cut off is said on the row; one resumed whole only in its details', () => {
    const back = { state: 'running', status: 'idle', restartResumedAt: NOW } as const;
    const cut = rowLine(hosted({ ...back, cutBusy: true }), null, true, NOW);
    expect(cut.text).toMatch(/^Idle · ./);
    expect(cut.tone).toBe('needs');
    const whole = hosted({ ...back, cutBusy: false });
    expect(rowLine(whole, null, true, NOW)).toEqual({ text: 'Idle', tone: 'plain' });
    expect(rowDetails(whole, {}, null, true, NOW)[1]).toBe(LIFECYCLE.resumedAfterRestart);
  });

  test('needs you: what it waits on, in its tone', () => {
    const r = rowLine(
      hosted({ state: 'running', status: 'waiting', waitingFor: 'permission prompt' }),
      null,
      true,
      NOW,
    );
    expect(r).toEqual({ text: 'Asking now · permission prompt', tone: 'needs' });
  });

  test('asleep or archived in one word; why and since when are in the details', () => {
    const slept = { state: 'sleeping', sleptWhy: 'idle', sleptAt: NOW - 7 * HOUR } as const;
    expect(line(slept)).toBe('Sleeping');
    expect(line({ state: 'exited', exitReason: 'stopped', exitedAt: NOW })).toBe('Sleeping');
    expect(line({ state: 'sleeping', archivedAt: NOW - HOUR, archivedWhy: 'owner' })).toBe(
      'Archived',
    );
    const details = (over: Partial<HostedSession>) =>
      rowDetails(hosted(over), {}, null, true, NOW).slice(0, 2);
    expect(details(slept)).toEqual(['Slept after 6 h idle, 7h ago', 'shop-coupon']);
    // Stopped, it is as asleep as any other: the word its page and its box use.
    expect(details({ state: 'exited', exitReason: 'stopped', exitedAt: NOW })[0]).toBe(
      'Sleeping, stopped by you, just now',
    );
    expect(details({})[0]).toBe('Sleeping');
  });
});

describe('the facts of line 2', () => {
  const MIN = 60_000;
  const world = (over: Partial<RowWorld> = {}): RowWorld => ({
    now: NOW,
    slot: null,
    marks: [],
    inbox: null,
    ...over,
  });
  const cache = (left: number) =>
    ({ expiresAt: NOW + left, lifetimeMs: HOUR, tokens: 412_000 }) as HostedSession['cache'];
  const context = (tokens: number) =>
    ({ tokens, window: 1_000_000, at: NOW }) as HostedSession['context'];
  const heavy = { step: 1, factor: 4.2 } as HostedSession['heavy'];
  const shown = (
    over: Partial<HostedSession>,
    w: Partial<RowWorld> = {},
    view = { byProject: true, byCache: false },
  ) => {
    const s = hosted(over);
    return shownFacts(s, factWords(s, world(w)), world(w), view);
  };
  const IDLE = { state: 'running', status: 'idle' } as const;

  test('at rest none: a cache alive or expired and a context below the reminder stay off', () => {
    expect(shown({ ...IDLE, cache: cache(40 * MIN), context: context(300_000) })).toEqual([]);
    expect(shown({ cache: cache(-HOUR), context: context(590_000) })).toEqual([]);
  });

  test('past a limit they show: the cache in its last ten minutes, the context from the reminder', () => {
    expect(shown({ ...IDLE, cache: cache(8 * MIN), context: context(610_000) })).toEqual([
      'cache',
      'context',
    ]);
    expect(shown({ ...IDLE, context: context(300_000) }, { remindAt: 25 })).toEqual(['context']);
  });

  test('two at most, picked by the state', () => {
    const all = { cache: cache(8 * MIN), context: context(700_000), heavy, answersWaiting: 2 };
    const holds: Partial<RowWorld> = {
      slot: { role: 'holds' },
      marks: ['Goal: ship it'],
      inbox: { unread: 3, warning: false },
    };
    expect(shown({ ...all, state: 'running', status: 'waiting' }, holds)).toEqual([
      'cache',
      'heavy',
    ]);
    expect(shown({ ...all, state: 'running', status: 'busy' }, holds)).toEqual(['slot', 'heavy']);
    expect(shown({ ...all, ...IDLE }, holds)).toEqual(['cache', 'answers']);
    expect(shown(all, holds)).toHaveLength(ROW_FACTS);
  });

  test('what it scheduled for itself takes no fact’s place: it has a line of its own', () => {
    const asked = { id: 's1', action: 'sleep', why: null, at: NOW } as HostedSession['selfControl'];
    const over = { state: 'running', status: 'busy', selfControl: asked } as const;
    expect(shown(over)).toEqual([]);
    const s = hosted(over);
    const known = factWords(s, world({}));
    expect(known.self).toBeTruthy();
    expect(rowDetails(s, known, null, true, NOW)).toContain(known.self ?? '');
  });

  test('the project named on the line counts as one', () => {
    const over = { ...IDLE, cache: cache(8 * MIN), context: context(700_000) };
    expect(shown(over, {}, { byProject: false, byCache: false })).toEqual(['cache']);
  });

  test('ordered by cache, every row shows its own first, whatever its state', () => {
    const view = { byProject: true, byCache: true };
    expect(shown({ cache: cache(-HOUR) }, {}, view)).toEqual(['cache']);
    const busy = { state: 'running', status: 'busy', cache: cache(40 * MIN), heavy } as const;
    expect(shown(busy, { slot: { role: 'holds' } }, view)).toEqual(['cache', 'slot']);
    expect(shown({}, {}, view)).toEqual([]);
  });

  test('what the row leaves out is in its details, in words', () => {
    const s = hosted({ ...IDLE, cache: cache(-HOUR), context: context(300_000), heavy });
    const w = world({ slot: { role: 'waits', place: 2 }, inbox: { unread: 1, warning: false } });
    const known: FactWords = factWords(s, w);
    expect(Object.keys(known).sort()).toEqual(['cache', 'context', 'heavy', 'inbox', 'slot']);
    const details = rowDetails(s, known, null, true, NOW);
    expect(details[0]).toBe('Idle');
    for (const words of Object.values(known)) expect(details).toContain(words);
    expect(details).toContain('Context 300,000 of 1,000,000 tokens, 30%');
    expect(details).toContain('Waits for the heavy slot, 2 in line');
    expect(details.at(-1)).toMatch(/^Last active /);
  });
});

describe('factTone: the warning colours are for a session that runs or is about to wake', () => {
  test('asleep, ended or archived: quiet, whatever its numbers', () => {
    expect(factTone(hosted())).toBe('quiet');
    expect(factTone(hosted({ state: 'exited' }))).toBe('quiet');
    expect(factTone(hosted({ archivedAt: NOW }))).toBe('quiet');
  });

  test('running, whatever it does, and running elsewhere: they warn', () => {
    for (const status of ['busy', 'idle', 'waiting'] as const) {
      expect(factTone(hosted({ state: 'running', status }))).toBe('warns');
    }
    expect(factTone(hosted({ liveElsewhere: true }))).toBe('warns');
  });

  test('a wake asked and waiting its turn: they warn', () => {
    expect(factTone(hosted({ wakeAhead: 2 }))).toBe('warns');
  });

  test('what the colour said is in the details, in words', () => {
    const at = (tokens: number) =>
      factWords(
        hosted({ context: { tokens, window: 1_000_000, at: NOW } as HostedSession['context'] }),
        { now: NOW, remindAt: 60, slot: null, marks: [], inbox: null },
      ).context;
    expect(at(300_000)).toBe('Context 300,000 of 1,000,000 tokens, 30%');
    expect(at(700_000)).toBe(`Context 700,000 of 1,000,000 tokens, 70%. ${CONTEXT.pastReminder}`);
    expect(at(900_000)).toBe(`Context 900,000 of 1,000,000 tokens, 90%. ${CONTEXT.nearlyFull}`);
  });
});

describe('the list’s type', () => {
  test('nothing in a row is under 12 px, at either size of the list', () => {
    const sizes = [...APP_CSS.matchAll(/--list-(?:title|line|count|heading)-size: ([\d.]+)rem;/g)];
    expect(sizes.length).toBeGreaterThanOrEqual(8);
    for (const [rule, rem] of sizes) expect(Number(rem) * 16, rule).toBeGreaterThanOrEqual(12);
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
    expect(line({})).toBe('Sleeping: a message wakes it');
    expect(line({ state: 'exited', exitReason: 'stopped', exitedAt: NOW })).toBe(
      'Sleeping: a message wakes it',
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
