// Reordering a session's items: by dragging one onto another, or a step at a time from the keyboard.

/** The ids with `active` moved to where `over` is (the drop target's place). */
export function moveId<T>(ids: readonly T[], active: T, over: T): T[] {
  const from = ids.indexOf(active);
  const to = ids.indexOf(over);
  if (from < 0 || to < 0 || from === to) return [...ids];
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, active);
  return next;
}

/**
 * The ids with `id` moved one place earlier (-1) or later (1) among the items
 * shown with it (`run`, in page order); null when it is already at that end.
 */
export function stepId<T>(ids: readonly T[], run: readonly T[], id: T, by: 1 | -1): T[] | null {
  const at = run.indexOf(id);
  const neighbour = at < 0 ? undefined : run[at + by];
  if (neighbour === undefined) return null;
  return moveId(ids, id, neighbour);
}
