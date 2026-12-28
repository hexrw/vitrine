// How a line that opens is drawn on a session's page: a row of the index's lists, the Verified
// block, a project section, the suggestions. One line of 28 px (44 for a finger), no card round it.
export const ROW_TRIGGER =
  'group/row flex min-h-(--row-h) w-full min-w-0 items-center gap-2 rounded-sm px-1 text-left outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset';

/** What it opened, from where its words start. */
export const ROW_BODY = 'pt-1 pb-4 sm:pl-6';
