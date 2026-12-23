// How a session's items are laid out: by section, pictures first, Before beside After.
import type { Item, ItemKind } from '@shared/types';

/** Display order of kinds inside a section: pictures first, links last. */
export const KIND_ORDER: readonly ItemKind[] = [
  'video',
  'image',
  'diagram',
  'html',
  'pdf',
  'text',
  'file',
  'note',
  'link',
];

const rank = (kind: ItemKind) => {
  const i = KIND_ORDER.indexOf(kind);
  return i < 0 ? KIND_ORDER.length : i;
};

const byTime = (a: Item, b: Item) => a.createdAt - b.createdAt || a.id - b.id;

/**
 * Videos, screenshots, diagrams, files, notes, links; within a kind, the
 * owner's order (the order of the list given, which is the server's).
 */
export function orderItems(items: readonly Item[]): Item[] {
  // Array sort is stable: items of one kind keep the order they came in.
  return [...items].sort((a, b) => rank(a.kind) - rank(b.kind));
}

export interface SectionGroup {
  /** Null for the items that have no section; they come first, with no heading. */
  name: string | null;
  items: Item[];
}

const sectionOf = (item: Item) => item.section?.trim() || null;

/**
 * Items grouped by section, sections in order of first appearance in time,
 * each group in display order (by kind, then the owner's order).
 */
export function groupSections(items: readonly Item[]): SectionGroup[] {
  const order = new Map<string | null, number>();
  order.set(null, -1);
  for (const item of [...items].sort(byTime)) {
    const name = sectionOf(item);
    if (!order.has(name)) order.set(name, order.size);
  }
  const groups = new Map<string | null, Item[]>([...order.keys()].map((name) => [name, []]));
  for (const item of items) groups.get(sectionOf(item))?.push(item);
  return [...groups]
    .filter(([, list]) => list.length > 0)
    .map(([name, list]) => ({ name, items: orderItems(list) }));
}

/**
 * A section that holds one set of shots taken at several widths (`vitrine shot --widths`): its
 * items per width, the widths in the order they were taken. Null for any other section.
 */
export function widthGroups(items: readonly Item[]): { width: number; items: Item[] }[] | null {
  const groups = new Map<number, Item[]>();
  for (const item of items) {
    const width = item.meta.widths?.length ? item.meta.viewport?.width : null;
    if (!width) return null;
    groups.set(width, [...(groups.get(width) ?? []), item]);
  }
  return groups.size < 2 ? null : [...groups].map(([width, list]) => ({ width, items: list }));
}

export const isBefore = (name: string | null) => /^before\s*(?::.*)?$/is.test(name?.trim() ?? '');
export const isAfter = (name: string | null) => /^after\s*(?::.*)?$/is.test(name?.trim() ?? '');

export type SectionBlock =
  | { kind: 'single'; group: SectionGroup }
  | { kind: 'pair'; before: SectionGroup; after: SectionGroup };

/** Sections in order, a "Before" directly followed by an "After" joined into a pair. */
export function layoutSections(groups: readonly SectionGroup[]): SectionBlock[] {
  const blocks: SectionBlock[] = [];
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    const next = groups[i + 1];
    if (!group) continue;
    if (next && group.name !== null && isBefore(group.name) && isAfter(next.name)) {
      blocks.push({ kind: 'pair', before: group, after: next });
      i++;
    } else {
      blocks.push({ kind: 'single', group });
    }
  }
  return blocks;
}

export interface KindRun {
  /** Screenshots hang together on one wall; anything else stands on its own. */
  kind: 'shots' | 'other';
  items: Item[];
}

/** A section's items, in order, cut where screenshots start and stop. */
export function kindRuns(items: readonly Item[]): KindRun[] {
  const runs: KindRun[] = [];
  for (const item of items) {
    const kind = item.kind === 'image' ? 'shots' : 'other';
    const last = runs[runs.length - 1];
    if (last && last.kind === kind) last.items.push(item);
    else runs.push({ kind, items: [item] });
  }
  return runs;
}
