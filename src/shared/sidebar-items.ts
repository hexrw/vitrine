// The sidebar's pages, shared by the settings registry (which checks their order and which are
// hidden) and the web app's sidebar, which loads with the board and so takes only this list.
import type { SidebarItem } from './types.ts';

/** The sidebar's pages, in their usual order: the main list, then the system pages. */
export const SIDEBAR_ITEMS: readonly SidebarItem[] = [
  'board',
  'unread',
  'todo',
  'sessions',
  'skills',
  'days',
  'projects',
  'usage',
  'data',
  'storage',
  'trash',
  'settings',
];

/** The system pages, at the sidebar's foot; the rest are its main list. */
export const SIDEBAR_SYSTEM: readonly SidebarItem[] = ['data', 'storage', 'trash', 'settings'];

/** The page the sidebar always shows. */
export const SIDEBAR_KEPT: SidebarItem = 'settings';
