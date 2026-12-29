// How a line that opens is drawn on a session's page: a row of the index's lists, the Verified
// block, a project section, the suggestions. One row of a group (`panel-group`, styles/app.css):
// 40 px, 44 for a finger, 48 on a phone.
export const ROW_TRIGGER =
  'group/row flex min-h-(--panel-row-h) w-full min-w-0 items-center gap-2 rounded-md px-(--panel-pad) text-left outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset';

/** What it opened, from where its words start. */
export const ROW_BODY = 'px-(--panel-pad) pt-2 pb-4 sm:pl-[calc(var(--panel-pad)+1.25rem)]';

/** What a group is called, over it on the ground: where its rows' words start. */
export const GROUP_NAME = 'px-(--panel-pad) pb-1.5 type-section';
