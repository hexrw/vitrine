// One thing, one colour, on every Usage page; and the colours themselves: the same checks the
// palette was chosen by, on the tokens as app.css has them.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { contrast, over, parseColour } from './contrast';
import { type ColourBook, coloured, inkOfSlot, parseBook, SLOTS } from './usage-colour';

const slotsOf = (book: ColourBook, sort: 'model' | 'project' | 'account', keys: string[]) =>
  Object.fromEntries(coloured(book, sort, keys).slots);

describe('which colour a thing has', () => {
  test('a model’s family has its own, whatever its rank; a second one of a family takes a free one', () => {
    expect(slotsOf({}, 'model', ['claude-opus-5-6', 'claude-sonnet-5-6'])).toEqual({
      'claude-opus-5-6': 1,
      'claude-sonnet-5-6': 2,
    });
    expect(slotsOf({}, 'model', ['claude-sonnet-5-6', 'claude-opus-5-6'])).toEqual({
      'claude-sonnet-5-6': 2,
      'claude-opus-5-6': 1,
    });
    expect(slotsOf({}, 'model', ['claude-opus-5-6', 'claude-opus-4-8'])).toEqual({
      'claude-opus-5-6': 1,
      'claude-opus-4-8': 2,
    });
  });

  test('a longer range or another order repaints nothing', () => {
    const week = coloured({}, 'project', ['shop', 'blog']);
    const month = coloured(week.book, 'project', ['docs', 'blog', 'shop', 'infra']);
    expect(Object.fromEntries(month.slots)).toEqual({ docs: 3, blog: 2, shop: 1, infra: 4 });
    expect(slotsOf(month.book, 'project', ['blog'])).toEqual({ blog: 2 });
  });

  test('six at most; past them the one unseen for longest gives its colour up', () => {
    const first = coloured({}, 'project', ['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    expect(first.slots.size).toBe(6);
    expect(first.slots.get('g')).toBeUndefined();
    expect(new Set(first.slots.values()).size).toBe(6);
    // All but a and b are seen again, then a new one comes: it takes b's or a's, never another's.
    const again = coloured(first.book, 'project', ['c', 'd', 'e', 'f']);
    const next = coloured(again.book, 'project', ['new', 'c', 'd', 'e', 'f']);
    expect([1, 2]).toContain(next.slots.get('new') ?? 0);
    expect(next.slots.get('c')).toBe(first.slots.get('c'));
    expect(new Set(next.slots.values()).size).toBe(5);
  });

  test('sorts do not meet: a project and a model may share a colour', () => {
    const models = coloured({}, 'model', ['claude-opus-5-6']);
    const both = coloured(models.book, 'project', ['shop']);
    expect(both.slots.get('shop')).toBe(1);
    expect(both.book.model).toEqual([['claude-opus-5-6', 1]]);
  });

  test('a kept book reads back; a broken one is empty', () => {
    const { book } = coloured({}, 'account', ['ana', 'ben']);
    expect(parseBook(JSON.stringify(book))).toEqual(book);
    for (const raw of [null, '', '[]', 'x', '{"model":3}']) {
      expect(coloured(parseBook(raw), 'project', ['a']).slots.get('a')).toBe(1);
    }
    expect(parseBook('{"project":[["a",9],["b",2],["c",2],[4,1]]}').project).toEqual([['b', 2]]);
  });

  test('its name in the styles', () => {
    expect([inkOfSlot(3), inkOfSlot(undefined)]).toEqual([
      'var(--series-3)',
      'var(--series-other)',
    ]);
  });
});

describe('the colours of use, in both themes', () => {
  const CSS = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8');
  const tokens = (selector: string): Record<string, string> =>
    Object.fromEntries(
      [...CSS.matchAll(new RegExp(`^${selector.replace('.', '\\.')} \\{([^}]*)\\}`, 'gm'))]
        .flatMap((rule) => [...(rule[1] ?? '').matchAll(/(--[\w-]+):\s*([^;]+);/g)])
        .map((m) => [m[1] ?? '', (m[2] ?? '').trim()]),
    );
  const light = tokens(':root');
  const dark = { ...light, ...tokens(':root.dark') };
  const rgb = (t: Record<string, string>, name: string) => parseColour(t[name] ?? '').rgb;
  const themes = [
    ['light', light],
    ['dark', dark],
  ] as const;

  test('every mark holds 3:1 on a card', () => {
    const marks = [
      ...SLOTS.map((s) => `--series-${s}`),
      '--series-other',
      '--level-ok',
      '--level-near',
      '--level-spent',
    ];
    const below = themes.flatMap(([name, t]) =>
      marks
        .filter((m) => contrast(rgb(t, m), rgb(t, '--session-card')) < 3)
        .map((m) => `${name} ${m}`),
    );
    expect(below).toEqual([]);
  });

  test('a limit’s word holds 4.5:1 on a card and on its own wash', () => {
    const below = themes.flatMap(([name, t]) =>
      ['ok', 'near', 'spent'].flatMap((level) => {
        const card = rgb(t, '--session-card');
        const share = Number.parseFloat(t['--level-wash'] ?? '') / 100;
        const wash = over(rgb(t, `--level-${level}`), share, card);
        return [card, wash]
          .filter((ground) => contrast(rgb(t, `--level-${level}-ink`), ground) < 4.5)
          .map(() => `${name} ${level}`);
      }),
    );
    expect(below).toEqual([]);
  });

  test('a tile’s name holds 4.5:1 on a card, in the colour of its columns', () => {
    const below = themes.flatMap(([name, t]) =>
      ['cost', 'tokens', 'sessions', 'work']
        .filter((of) => contrast(rgb(t, `--measure-${of}-ink`), rgb(t, '--session-card')) < 4.5)
        .map((of) => `${name} ${of}`),
    );
    expect(below).toEqual([]);
  });

  test('any two stay apart, for a person who sees red and green alike too', () => {
    // How far apart two colours look, as OKLab has it (×100), seen in full and with the red or the
    // green cones missing (Machado, Oliveira and Fernandes 2009, severity 1).
    const sees: Record<string, readonly number[]> = {
      all: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      noRed: [0.152, 1.053, -0.205, 0.115, 0.786, 0.099, -0.004, -0.048, 1.052],
      noGreen: [0.367, 0.861, -0.228, 0.28, 0.673, 0.047, -0.012, 0.043, 0.969],
    };
    const linear = (v: number) => (v <= 10.31 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    const look = (colour: readonly number[], eye: readonly number[]) => {
      const lin = colour.map(linear);
      const row = (m: readonly number[], i: number, v: readonly number[]) =>
        (m[i] ?? 0) * (v[0] ?? 0) + (m[i + 1] ?? 0) * (v[1] ?? 0) + (m[i + 2] ?? 0) * (v[2] ?? 0);
      const seen = [0, 3, 6].map((i) => Math.min(1, Math.max(0, row(eye, i, lin))));
      const cones = [0.4122, 0.5363, 0.0514, 0.2119, 0.6807, 0.1074, 0.0883, 0.2817, 0.63];
      const lms = [0, 3, 6].map((i) => Math.cbrt(row(cones, i, seen)));
      const lab = [0.2105, 0.7936, -0.0041, 1.978, -2.4286, 0.4506, 0.0259, 0.7828, -0.8087];
      return [0, 3, 6].map((i) => 100 * row(lab, i, lms));
    };
    const apart = (a: readonly number[], b: readonly number[]) =>
      Math.hypot(...a.map((v, i) => v - (b[i] ?? 0)));
    const close: string[] = [];
    for (const [name, t] of themes) {
      for (const set of [
        SLOTS.map((s) => `--series-${s}`),
        ['--level-ok', '--level-near', '--level-spent'],
      ]) {
        for (const [eye, sight] of Object.entries(sees)) {
          const seen = set.map((m) => look(rgb(t, m), sight));
          for (let i = 0; i < set.length; i++) {
            for (let j = i + 1; j < set.length; j++) {
              const far = apart(seen[i] ?? [], seen[j] ?? []);
              if (far < (eye === 'all' ? 15 : 8)) {
                close.push(`${name}, ${eye}: ${set[i]} and ${set[j]} ${far.toFixed(1)}`);
              }
            }
          }
        }
      }
    }
    expect(close).toEqual([]);
  });

  test('the steps of an amount move away from the card, one after another', () => {
    for (const [, t] of themes) {
      const from = [1, 2, 3, 4].map((n) =>
        contrast(rgb(t, `--amount-${n}`), rgb(t, '--session-card')),
      );
      expect(from).toEqual([...from].sort((a, b) => a - b));
      expect(from[0]).toBeGreaterThan(2);
      // The day's number on each.
      for (const n of [1, 2, 3, 4]) {
        expect(
          contrast(rgb(t, `--amount-${n}-ink`), rgb(t, `--amount-${n}`)),
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
