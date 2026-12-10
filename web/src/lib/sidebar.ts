// The sidebar's pages in the owner's order, without the hidden ones (Settings, Layout). The
// stored order may come from an older or newer build: pages this build lacks are dropped, and a
// page it has that the order lacks takes its usual place, next to the page it usually follows.
import { SIDEBAR_ITEMS, SIDEBAR_KEPT, SIDEBAR_SYSTEM } from '@shared/sidebar-items';
import type { SidebarItem } from '@shared/types';

const isItem = (value: unknown): value is SidebarItem =>
  SIDEBAR_ITEMS.some((item) => item === value);

export const isSystem = (item: SidebarItem): boolean => SIDEBAR_SYSTEM.includes(item);

/** Every page this build has, once each, in the stored order where it says. */
export function sidebarOrder(stored: readonly unknown[] | null | undefined): SidebarItem[] {
  const order: SidebarItem[] = [];
  for (const value of stored ?? []) if (isItem(value) && !order.includes(value)) order.push(value);
  SIDEBAR_ITEMS.forEach((item, usual) => {
    if (order.includes(item)) return;
    // After the nearest page that usually comes before it, else first.
    let at = 0;
    for (let i = usual - 1; i >= 0; i--) {
      const before = order.indexOf(SIDEBAR_ITEMS[i] as SidebarItem);
      if (before >= 0) {
        at = before + 1;
        break;
      }
    }
    order.splice(at, 0, item);
  });
  return order;
}

/** The pages the sidebar shows: its main list and its system pages, each in order. */
export interface SidebarLayout {
  main: SidebarItem[];
  system: SidebarItem[];
}

/** What the sidebar lists, given the stored order and hidden pages. Settings always shows. */
export function sidebarLayout(
  stored: readonly unknown[] | null | undefined,
  hidden: readonly unknown[] | null | undefined,
): SidebarLayout {
  const out = new Set((hidden ?? []).filter(isItem).filter((item) => item !== SIDEBAR_KEPT));
  const shown = sidebarOrder(stored).filter((item) => !out.has(item));
  return { main: shown.filter((i) => !isSystem(i)), system: shown.filter(isSystem) };
}

/** The order split into its two lists, every page kept (hidden ones too). */
export function sidebarSections(order: readonly SidebarItem[]): SidebarLayout {
  return { main: order.filter((i) => !isSystem(i)), system: order.filter(isSystem) };
}

/** One page moved within its own list: by places (keyboard), clamped at the list's ends. */
export function moveBy(
  order: readonly SidebarItem[],
  item: SidebarItem,
  by: number,
): SidebarItem[] {
  const { main, system } = sidebarSections(order);
  const list = isSystem(item) ? system : main;
  const from = list.indexOf(item);
  if (from < 0) return [...order];
  const to = Math.max(0, Math.min(list.length - 1, from + by));
  list.splice(from, 1);
  list.splice(to, 0, item);
  return [...main, ...system];
}

/** One page dropped where another is (a drag), when both are in the same list. */
export function moveOnto(
  order: readonly SidebarItem[],
  item: SidebarItem,
  onto: SidebarItem,
): SidebarItem[] {
  if (isSystem(item) !== isSystem(onto)) return [...order];
  const list = isSystem(item) ? sidebarSections(order).system : sidebarSections(order).main;
  return moveBy(order, item, list.indexOf(onto) - list.indexOf(item));
}
