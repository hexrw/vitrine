// The simple mode and Advanced mode, what the column needs of them: the mode on this screen, and the
// answers for every page, every button of the column, the keys and the parts of a page. Apart from
// modes.ts, which has the menus, the palette and Settings, tells how the mode works and exports all
// of this too: a module the first load imports goes into it whole. Types only from the modules it
// names.
import type { SidebarItem } from '@shared/types';
import type { ShortcutId } from './keymap';

export type Mode = 'simple' | 'advanced';

/**
 * Where something belongs: in both modes, in Advanced mode only, in Advanced mode and, while the
 * vault is on (its setting), in the simple mode too, in Advanced mode and on a phone or a paired
 * device whatever its mode, or in Advanced mode at the Mac only ('mac': all it does is on the
 * Mac-only list, src/server/mac-only.ts, so no paired device is offered it).
 */
export type Belongs = 'both' | 'advanced' | 'vault' | 'device' | 'mac';

/** A table with an answer for each of its names. */
export type Table<K extends string> = Readonly<Record<K, Belongs>>;

/** What decides whether something shows: the mode on this screen and whether the vault is on. */
export interface ModeContext {
  mode: Mode;
  vault: boolean;
  /** This is a phone or a paired device; absent: neither. */
  device?: boolean;
  /** This is a paired device, whatever its screen; absent: it is not. */
  paired?: boolean;
}

/** The vault opens only on the Mac, so on a paired device it counts as off whatever its setting. */
export const modeContext = (
  mode: Mode,
  vaultOn: boolean,
  paired: boolean,
  phone = false,
): ModeContext => ({
  mode,
  vault: vaultOn && !paired,
  device: paired || phone,
  ...(paired ? { paired } : {}),
});

/** Every route of web/src/router.tsx, by its path. */
export const PAGES = {
  // Where `/` goes: the start page, which is never Everything in the simple mode (startIn).
  '/': 'both',
  '/everything': 'advanced',
  // A session's own page (its videos, screenshots, checks): reached from the session's menu, its
  // Overview and a search hit, with no entry in the column.
  '/s/$id': 'both',
  // A ticket's and a work item's page: reached from a session, a search hit or To do.
  '/t/$ticket': 'both',
  '/w/$id': 'both',
  // A team's page: reached from its heading on the Sessions list and a session's bar. A session can
  // make a team by itself, so whoever meets one can look into it.
  '/team/$id': 'both',
  // All sessions at once.
  '/blocked': 'both',
  '/map': 'both',
  '/sessions/{-$id}': 'both',
  // The old address of Sessions, which sends on to it.
  '/terminals/{-$id}': 'both',
  '/todo': 'both',
  // What waits on the owner, one at a time: To do's own cards, reached from To do and the palette.
  '/panel': 'both',
  // A box for a prompt, in a small window of the desktop app.
  '/capture': 'both',
  '/inbox': 'both',
  '/search': 'both',
  '/settings': 'both',
  '/usage': 'both',
  '/usage/limits': 'both',
  '/guide': 'both',
  '/vault': 'vault',
  '/calendar': 'advanced',
  '/agenda': 'advanced',
  '/routines': 'advanced',
  '/improvements': 'advanced',
  '/master': 'advanced',
  '/master/memory': 'advanced',
  '/master/earlier': 'advanced',
  '/days': 'advanced',
  '/projects': 'advanced',
  '/p/$id': 'advanced',
  // A project's tickets, by status.
  '/p/$id/tickets': 'mac',
  '/skills/{-$id}': 'advanced',
  '/skills/plugins/{-$plugin}': 'advanced',
  '/data': 'mac',
  '/storage': 'advanced',
  '/trash': 'advanced',
} as const satisfies Table<string>;

export type PagePath = keyof typeof PAGES;

/** The column's parts that are not pages of the owner's order. */
export type ColumnPart = 'search' | 'master' | 'helper' | 'shortcuts' | 'theme' | 'mode';

/** The column: its pages (the owner's order, lib/sidebar.ts) and its other buttons. */
export const COLUMN: Table<SidebarItem | ColumnPart> = {
  board: 'advanced',
  unread: 'advanced',
  inbox: 'both',
  todo: 'both',
  calendar: 'advanced',
  routines: 'advanced',
  improvements: 'advanced',
  vault: 'vault',
  sessions: 'both',
  map: 'both',
  skills: 'advanced',
  days: 'advanced',
  projects: 'advanced',
  usage: 'both',
  blocked: 'both',
  data: 'mac',
  storage: 'advanced',
  trash: 'advanced',
  // How to do something in the app: a newcomer's page as much as anyone's.
  guide: 'both',
  settings: 'both',
  search: 'both',
  master: 'advanced',
  // The helper is how a newcomer finds and changes things (the plan keeps it).
  helper: 'both',
  shortcuts: 'both',
  theme: 'both',
  mode: 'both',
};

/**
 * Every key that answers on every page, which goes to a page or opens a panel, and the keys of
 * a shown screen that the simple mode leaves out. A key not named here follows its screen.
 */
export const KEYS: Readonly<Partial<Record<ShortcutId, Belongs>>> = {
  help: 'both',
  palette: 'both',
  helper: 'both',
  sidebar: 'both',
  switcher: 'both',
  speak: 'both',
  leaveBox: 'both',
  search: 'both',
  nextNeeds: 'both',
  lineMenu: 'both',
  filters: 'both',
  goSettings: 'both',
  goTerminals: 'both',
  goTodo: 'both',
  goInbox: 'both',
  goUsage: 'both',
  goVault: 'vault',
  goBoard: 'advanced',
  goUnread: 'advanced',
  goTrash: 'advanced',
  goDays: 'advanced',
  goProjects: 'advanced',
  goData: 'mac',
  goStorage: 'advanced',
  goSkills: 'advanced',
  goMaster: 'advanced',
  goCalendar: 'advanced',
  goRoutines: 'advanced',
  goMap: 'both',
  goImprovements: 'advanced',
  // Back to the board, which the simple mode has not.
  'session.back': 'advanced',
  // The Activity panel.
  'terminals.activity': 'advanced',
};

/** Parts of pages the simple mode shows that it leaves out (each reads this, not the mode). */
export const PARTS: Table<
  | 'activity'
  | 'slot'
  | 'load'
  | 'listView'
  | 'herdr'
  | 'teamsFirst'
  | 'teamArrange'
  | 'teamLimits'
  | 'teamWake'
> = {
  // The Activity panel beside a session.
  activity: 'advanced',
  // The heavy slot's mark over the Sessions list and its panel.
  slot: 'advanced',
  // The machine's load on the rail: there only while something is wrong, which a newcomer must see.
  load: 'both',
  // The Sessions list's grouping and ordering (its view options).
  listView: 'advanced',
  // Bringing sessions over from herdr (Settings' Sessions group).
  herdr: 'advanced',
  // Teams first, in the View menu: how the list is grouped.
  teamsFirst: 'advanced',
  // On a team's page and in New session: putting sessions into a team, and who leads it.
  teamArrange: 'advanced',
  // A team's budget and how many sessions it starts: a used budget pauses it and the Inbox sends the
  // owner there, in either mode.
  teamLimits: 'both',
  // Wake them too, writing to a team: without it nothing reaches one that sleeps, as Wake is in both.
  teamWake: 'both',
};

/** Whether something that belongs where it does shows; one with no answer shows in Advanced mode only. */
export function shows(belongs: Belongs | undefined, ctx: ModeContext): boolean {
  if (belongs === 'both') return true;
  // The Mac's alone, and the vault, which opens only there: never on a paired device.
  if (ctx.paired && (belongs === 'mac' || belongs === 'vault')) return false;
  return (
    ctx.mode === 'advanced' ||
    (belongs === 'vault' && ctx.vault) ||
    (belongs === 'device' && ctx.device === true)
  );
}

/** Whether a page opens only on the Mac: on a paired device it says so itself. */
export const macPage = (path: string | undefined): boolean => {
  const belongs = (PAGES as Readonly<Record<string, Belongs>>)[path ?? ''];
  return belongs === 'mac' || belongs === 'vault';
};

/** Whether a route (its path, as router.tsx names it) shows; the root and not found always do. */
export function pageShows(path: string | undefined, ctx: ModeContext): boolean {
  if (!path || !(path in PAGES)) return true;
  return shows(PAGES[path as PagePath], ctx);
}

/**
 * Whether a pressed key answers: one named in KEYS by its answer; any other belongs to a screen,
 * which answers only while that screen shows, so a hidden page opened by its address keeps its keys.
 */
export const keyAnswers = (id: ShortcutId, ctx: ModeContext): boolean => {
  const own = KEYS[id];
  return own === undefined || shows(own, ctx);
};

/** Whether a page or button of the column shows. */
export const columnShows = (part: SidebarItem | ColumnPart, ctx: ModeContext): boolean =>
  shows(COLUMN[part], ctx);

/** Whether a part of a shown page shows. */
export const partShows = (part: keyof typeof PARTS, ctx: ModeContext): boolean =>
  shows(PARTS[part], ctx);

/** Where `/` goes in a mode: the start page, but Sessions in place of Everything when simple. */
export function startIn<T extends string>(to: T, mode: Mode): T | '/sessions' {
  return mode === 'simple' && to === '/everything' ? '/sessions' : to;
}

/** This browser's own choice, kept in it; absent, it follows the install's setting. */
export type OwnMode = Mode | null;

export const OWN_MODE_KEY = 'vitrine.mode';

export function parseOwnMode(raw: string | null | undefined): OwnMode {
  return raw === 'simple' || raw === 'advanced' ? raw : null;
}

/** What decides the mode on this screen. */
export interface ModeInputs {
  /** The install's `advancedMode` setting; undefined while the settings are not read yet. */
  setting: boolean | undefined;
  /** This browser's own choice. */
  own: OwnMode;
  /** The device always shows the simple view (lib/device.ts alwaysSimple): a phone, first of all. */
  phone: boolean;
  /** A device paired through remote access: the install's setting is the Mac's own mode, not its. */
  paired?: boolean;
}

/** What a browser with no choice of its own shows: the install's setting; simple on a paired device. */
const startsAdvanced = (setting: boolean | undefined, paired: boolean): boolean =>
  !paired && setting === true;

/**
 * The mode here: a phone is always simple; else this browser's choice, else the install's. A paired
 * computer starts simple whatever the install says, and is in Advanced mode only by its own choice.
 */
export function modeOf({ setting, own, phone, paired = false }: ModeInputs): Mode {
  if (phone) return 'simple';
  if (own) return own;
  return startsAdvanced(setting, paired) ? 'advanced' : 'simple';
}

/**
 * What a quick switch (the rail's, the palette's, the line on a hidden page) keeps: this
 * browser's own choice, or none once it matches the install's setting again, so the browser goes
 * back to following the install. Settings changes the install's setting itself. A paired device
 * follows nothing: Advanced mode there is always kept as its own choice.
 */
export function ownChoice(setting: boolean | undefined, on: boolean, paired = false): OwnMode {
  if (on === startsAdvanced(setting, paired)) return null;
  return on ? 'advanced' : 'simple';
}
