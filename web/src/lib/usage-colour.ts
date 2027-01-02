// Which colour a thing has wherever its use is drawn (docs/usage.md, "The colours"): a model, a
// project, a kind of subagent, a subscription, or what cost goes on. One answer for every chart,
// list and card, kept in this browser, so that a longer range or another page never repaints what
// a person has learnt. The six colours are `--series-1` to `--series-6` in styles/app.css; any two
// of them can stand side by side. What is past the sixth is `--series-other`.

/** What is coloured: things of one sort share the six colours, things of two sorts do not meet. */
export type SeriesSort = 'model' | 'project' | 'kind' | 'account' | 'spend';
export type Slot = 1 | 2 | 3 | 4 | 5 | 6;

export const SLOTS: readonly Slot[] = [1, 2, 3, 4, 5, 6];

/** The colours given so far, by sort: a thing and its colour, the one seen last at the end. */
export type ColourBook = Partial<Record<SeriesSort, readonly (readonly [string, Slot])[]>>;

/**
 * In which order a sort hands the colours out. A subscription's stands beside the green, gold and
 * red of its limits, so those like them come last.
 */
const ORDER: Partial<Record<SeriesSort, readonly Slot[]>> = { account: [1, 5, 2, 3, 6, 4] };

/** The colour a thing takes when it is free: the same on every device, before any choice is kept. */
const FAMILY: readonly (readonly [RegExp, Slot])[] = [
  [/opus/i, 1],
  [/sonnet/i, 2],
  [/mythos/i, 3],
  [/haiku/i, 4],
  [/fable/i, 5],
];
const SPEND: Readonly<Record<string, Slot>> = {
  output: 1,
  cacheRead: 2,
  webSearch: 3,
  input: 4,
  cacheWrite: 5,
  subagents: 6,
};

function wished(sort: SeriesSort, key: string): Slot | undefined {
  if (sort === 'model') return FAMILY.find(([name]) => name.test(key))?.[1];
  if (sort === 'spend') return SPEND[key];
  // The sessions' own part of the kinds.
  return sort === 'kind' && key === '' ? 1 : undefined;
}

/**
 * The colours of `keys`, the most important first, of which the first six get one. A thing keeps
 * the colour it has; a new one takes the one it wishes for, else the first that is free, else that
 * of the thing not seen for longest. Gives the book to keep as well.
 */
export function coloured(
  book: ColourBook,
  sort: SeriesSort,
  keys: readonly string[],
): { slots: ReadonlyMap<string, Slot>; book: ColourBook } {
  const shown = [...new Set(keys)].slice(0, SLOTS.length);
  const kept = new Map(book[sort] ?? []);
  const slots = new Map<string, Slot>();
  for (const key of shown) {
    const slot = kept.get(key);
    if (slot) slots.set(key, slot);
    kept.delete(key);
  }
  const order = ORDER[sort] ?? SLOTS;
  for (const key of shown) {
    if (slots.has(key)) continue;
    const taken = new Set(slots.values());
    const held = new Set(kept.values());
    const wish = wished(sort, key);
    const slot =
      (wish && !taken.has(wish) && !held.has(wish) ? wish : undefined) ??
      order.find((s) => !taken.has(s) && !held.has(s)) ??
      // None is free: the one of what has not been seen for longest.
      [...kept.values()].find((s) => !taken.has(s));
    if (!slot) break;
    slots.set(key, slot);
    for (const [other, its] of kept) if (its === slot) kept.delete(other);
  }
  const seen = shown.flatMap((key) => {
    const slot = slots.get(key);
    return slot ? [[key, slot] as const] : [];
  });
  return { slots, book: { ...book, [sort]: [...kept, ...seen.reverse()] } };
}

/** The colour as the page writes it; past the sixth thing the one of all others. */
export const inkOfSlot = (slot: Slot | undefined): string =>
  slot ? `var(--series-${slot})` : 'var(--series-other)';

/** A kept book; anything that is not one is an empty book. */
export function parseBook(raw: string | null): ColourBook {
  try {
    const read: unknown = JSON.parse(raw ?? '');
    if (!read || typeof read !== 'object') return {};
    const book: ColourBook = {};
    for (const sort of ['model', 'project', 'kind', 'account', 'spend'] as const) {
      const pairs: unknown = (read as Record<string, unknown>)[sort];
      if (!Array.isArray(pairs)) continue;
      const used = new Set<Slot>();
      book[sort] = pairs.flatMap((pair: unknown) => {
        if (!Array.isArray(pair) || typeof pair[0] !== 'string') return [];
        const slot = SLOTS.find((s) => s === pair[1]);
        if (!slot || used.has(slot)) return [];
        used.add(slot);
        return [[pair[0], slot] as const];
      });
    }
    return book;
  } catch {
    return {};
  }
}
