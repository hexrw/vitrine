// How a line that opens is drawn on a session's page: a row of the index's lists, the Verified
// block, a project section, the suggestions. One row of a group (`grouped`, styles/app.css):
// 40 px, 44 for a finger, 50 on a phone.
export const ROW_TRIGGER =
  'group/row flex min-h-(--group-row-h) w-full min-w-0 items-center gap-2 px-(--group-pad) text-left outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset';

/** What it opened, from where its words start. */
export const ROW_BODY = 'px-(--group-pad) pt-2 pb-4 sm:pl-[calc(var(--group-pad)+1.25rem)]';

/** What a group is called, over it on the ground: where its rows' words start. */
export const GROUP_NAME =
  'grouped-head pb-1.5 font-semibold text-muted-foreground text-xs phone:text-sm';
