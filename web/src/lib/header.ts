// The page header's one row (components/app-header.tsx): what folds at which window width, so the
// row never wraps. A part that folds leaves its action in the page's "more" menu, or, for words, its
// icon with the words as its name and tooltip (docs/web.md, "The header").

/** Tailwind's breakpoints, in px of the window's width. */
export const BREAKPOINTS = { sm: 640, md: 768, lg: 1024 } as const;
export type Breakpoint = keyof typeof BREAKPOINTS;

export type HeaderPart =
  /** The sidebar's toggle. */
  | 'toggle'
  /** The session switcher's button, when shown (switcherShown, below). */
  | 'switcher'
  /** "Sessions" on the switcher's button off a session's page; its icon stays. */
  | 'switcherWords'
  /** The pages above this one in the breadcrumb. */
  | 'parents'
  /** The page's title, cut with an ellipsis when it does not fit. */
  | 'title'
  /** A session's state mark beside its title. */
  | 'stateMark'
  /** A session's views (Overview, Chat, Terminal). */
  | 'views'
  /** The views' words; their icons stay. */
  | 'viewWords'
  /** The session page's Pin: its words fold (an icon with its name), never the button. */
  | 'pin'
  /** The session page's Copy resume command, also in its menu. */
  | 'copyResume'
  /** The page's "more" menu. */
  | 'more';

export const HEADER_PARTS: readonly HeaderPart[] = [
  'toggle',
  'switcher',
  'switcherWords',
  'parents',
  'title',
  'stateMark',
  'views',
  'viewWords',
  'pin',
  'copyResume',
  'more',
];

/** Below which breakpoint each part folds. A part not named never folds. */
export const FOLDS_BELOW: Readonly<Partial<Record<HeaderPart, Breakpoint>>> = {
  switcherWords: 'sm',
  parents: 'sm',
  copyResume: 'sm',
  viewWords: 'lg',
};

/** Words fold to their icon (still named for a screen reader); a control folds away. */
const WORDS: ReadonlySet<HeaderPart> = new Set(['switcherWords', 'viewWords']);

/** Whether the part shows at a window `width` (px). */
export function headerShows(part: HeaderPart, width: number): boolean {
  const below = FOLDS_BELOW[part];
  return below === undefined || width >= BREAKPOINTS[below];
}

/** The parts shown at a window `width`, in the row's order. */
export const headerParts = (width: number): HeaderPart[] =>
  HEADER_PARTS.filter((part) => headerShows(part, width));

// Whole class names, so Tailwind finds them in this file.
const HIDDEN: Record<Breakpoint, string> = {
  sm: 'max-sm:hidden',
  md: 'max-md:hidden',
  lg: 'max-lg:hidden',
};
const SR_ONLY: Record<Breakpoint, string> = {
  sm: 'max-sm:sr-only',
  md: 'max-md:sr-only',
  lg: 'max-lg:sr-only',
};

/** The class that folds the part below its breakpoint; empty for a part that never folds. */
export function foldClass(part: HeaderPart): string {
  const below = FOLDS_BELOW[part];
  if (below === undefined) return '';
  return (WORDS.has(part) ? SR_ONLY : HIDDEN)[below];
}

/**
 * Whether the header shows the session switcher: when the column's list is out of sight, that is
 * the column folded to its strip of icons on a wide screen, or a narrow screen where the column is
 * a drawer. With the column open its list is there, and the header leaves the switcher out: one
 * way to the same thing at a time.
 */
export function switcherShown(column: { mobile: boolean; open: boolean }): boolean {
  return column.mobile || !column.open;
}

/**
 * Where the page's own title is: not on the page (loading, a failure), in view, passing under the
 * bar, or scrolled off.
 */
export type TitlePlace = 'none' | 'in-view' | 'passing' | 'away';

/**
 * Whether the bar says the page's name. A session's page always does: there the bar's title is the
 * page's. Any other page has its title at its top, so the bar says it only while that is out of
 * sight, and never the same name twice.
 */
export const nameInBar = (page: { session: boolean; title: TitlePlace }): boolean =>
  page.session || page.title === 'none' || page.title === 'away';

/** How much of a title must show for it to count as in view, a rounded pixel aside. */
export const TITLE_WHOLE = 0.95;

/** Where a title is, by whether any of it shows below the bar and how much. */
export function titlePlace(seen: { any: boolean; ratio: number }): TitlePlace {
  if (!seen.any) return 'away';
  return seen.ratio >= TITLE_WHOLE ? 'in-view' : 'passing';
}

/**
 * Whether the bar draws its glass: only round something. A page at its top with no action and no
 * page above it leaves nothing in the bar but the way to the list, so that button stands on the
 * page alone; the glass comes as soon as the page's title starts to pass under it. The box is the
 * same either way, so nothing moves. `wide`: the only words are the pages above this one, which
 * fold under 640 px, and the glass with them.
 */
export type BarGlass = 'always' | 'wide' | 'none';

export function barGlass(page: {
  session: boolean;
  title: TitlePlace;
  /** The page has actions of its own in the bar. */
  actions: boolean;
  /** Pages above this one are named in the bar. */
  parents: boolean;
}): BarGlass {
  if (page.session || page.actions || page.title !== 'in-view') return 'always';
  return page.parents ? 'wide' : 'none';
}

// Whole class names, so Tailwind finds them in this file.
export const BAR_GLASS: Record<BarGlass, string> = { always: 'glass', wide: 'sm:glass', none: '' };
