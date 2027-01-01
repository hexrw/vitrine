// Who has the focus in a popover whose contents came after it opened (components/lazy-popover.tsx).
// The stock popover gives the focus to its first field as it opens; with only a loading line in it,
// to its own box, and what a person typed next went nowhere. Plain data: the elements are the page's.

/** `take`: the field takes the focus now. `wait`: no field is there yet. `over`: somebody has it. */
export type LateFocus = 'take' | 'wait' | 'over';

export function lateFocus<T>({
  active,
  body,
  box,
  field,
}: {
  /** What has the focus now. */
  active: T | null;
  /** The page's body, which has it while nothing does. */
  body: T;
  /** The popover's own box. */
  box: T;
  /** The first field or control in it; null while there is none. */
  field: T | null;
}): LateFocus {
  if (active !== null && active !== body && active !== box) return 'over';
  return field === null ? 'wait' : 'take';
}
