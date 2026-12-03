// Item kinds, the groups they are counted and filtered in, and their names.
import type { ItemKind } from '@shared/types';

export type GroupKey = 'video' | 'image' | 'diagram' | 'file' | 'link' | 'note';

export interface KindGroup {
  key: GroupKey;
  kinds: readonly ItemKind[];
  one: string;
  many: string;
  label: string;
}

export const KIND_GROUPS: readonly KindGroup[] = [
  { key: 'video', kinds: ['video'], one: 'video', many: 'videos', label: 'Videos' },
  { key: 'image', kinds: ['image'], one: 'screenshot', many: 'screenshots', label: 'Screenshots' },
  { key: 'diagram', kinds: ['diagram'], one: 'diagram', many: 'diagrams', label: 'Diagrams' },
  {
    key: 'file',
    kinds: ['pdf', 'html', 'text', 'file'],
    one: 'file',
    many: 'files',
    label: 'Files',
  },
  { key: 'link', kinds: ['link'], one: 'link', many: 'links', label: 'Links' },
  { key: 'note', kinds: ['note'], one: 'note', many: 'notes', label: 'Notes' },
];

export const KIND_LABEL: Record<ItemKind, string> = {
  video: 'Video',
  image: 'Screenshot',
  diagram: 'Diagram',
  pdf: 'PDF',
  html: 'Page',
  text: 'Text',
  file: 'File',
  link: 'Link',
  note: 'Note',
};

/** Whether a word names an item kind (the storage report's keys are plain strings). */
export const isItemKind = (word: string): word is ItemKind => Object.hasOwn(KIND_LABEL, word);

export type Counts = Partial<Record<ItemKind, number>>;

export function groupOf(kind: ItemKind): GroupKey {
  return KIND_GROUPS.find((g) => g.kinds.includes(kind))?.key ?? 'file';
}

export interface GroupCount extends KindGroup {
  n: number;
}

/** Counts per group, in display order, without the empty ones. */
export function groupCounts(counts: Counts): GroupCount[] {
  return KIND_GROUPS.map((g) => ({
    ...g,
    n: g.kinds.reduce((sum, kind) => sum + (counts[kind] ?? 0), 0),
  })).filter((g) => g.n > 0);
}

export function countLabel(group: KindGroup, n: number): string {
  return `${n} ${n === 1 ? group.one : group.many}`;
}

export function countItems(items: readonly { kind: ItemKind }[]): Counts {
  const counts: Counts = {};
  for (const item of items) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
  return counts;
}

export function totalCount(counts: Counts): number {
  return Object.values(counts).reduce((sum, n) => sum + (n ?? 0), 0);
}
