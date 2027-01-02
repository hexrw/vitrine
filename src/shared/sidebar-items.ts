// The sidebar's pages, shared by the settings registry (which checks their order and which are
// hidden) and the web app's sidebar, which loads with the board and so takes only this list.
import type { SidebarItem } from './types.ts';

/** The sidebar's pages, in their usual order: the main list, then the system pages. */
export const SIDEBAR_ITEMS: readonly SidebarItem[] = [
  'board',
  'inbox',
  'todo',
  'calendar',
  'routines',
  'improvements',
  'vault',
  'sessions',
  'map',
  'skills',
  'days',
  'projects',
  'usage',
  'blocked',
  'data',
  'storage',
  'trash',
  'guide',
  'settings',
];

/** The system pages, at the sidebar's foot; the rest are its main list. */
export const SIDEBAR_SYSTEM: readonly SidebarItem[] = [
  'blocked',
  'data',
  'storage',
  'trash',
  'guide',
  'settings',
];

/**
 * The page the sidebar always shows: it cannot be hidden, and it sits at the sidebar's foot,
 * always in view whatever the window's height, outside the order the owner sets.
 */
export const SIDEBAR_KEPT: SidebarItem = 'settings';
