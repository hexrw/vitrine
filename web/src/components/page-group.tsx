// The classes of a list on a page that stands on the frame's grey: a group's heading and the group
// that holds its rows (styles/app.css, "The pages"). A row is `Line` or has `PAGE_ROW`; a list of
// sessions or projects, which have colours of their own, is cards instead (`session-card`).

/** Over a group: its name and count, quiet, over its rows' words, as the Sessions list's headings. */
export const GROUP_HEADING =
  'flex min-h-7 items-center gap-1.5 px-3 font-semibold text-muted-foreground text-xs phone:text-sm';

/** A list of sessions, or of anything else that is a card with a colour of its own. */
export const CARDS = 'grid gap-(--session-gap)';

/** One group: its children are its rows, a hairline between two of them. */
export const GROUP = 'card page-rows';

/** The same group on what floats (the helper's panel): its line, with the panel's own ground. */
export const FLOATING_GROUP = 'page-rows rounded-xl border';

/** What a page says over or under a group, in line with its rows' words. */
export const GROUP_NOTE = 'px-3 text-muted-foreground text-xs';

/** A row that is one link or button and no `Line`: its height, its inset, its fill and its ring. */
export const PAGE_ROW =
  'flex min-h-(--row-h) w-full min-w-0 items-center gap-3 rounded-sm px-2 text-left text-foreground text-sm no-underline outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset';
