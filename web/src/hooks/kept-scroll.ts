// A list that a page of its own replaces on a phone (a session over the Sessions list) is gone from
// the page meanwhile, and its place with it. This keeps the place, while the app is loaded, so Back
// finds the list where it was left.

/** How far each list was scrolled when it was last shown, by its name. */
const left = new Map<string, number>();

/** The ref for a list's scroller: puts it where it was left, and remembers where it goes. */
export function keptScroll(name: string): (el: HTMLElement | null) => (() => void) | undefined {
  return (el) => {
    if (!el) return undefined;
    el.scrollTop = left.get(name) ?? 0;
    const keep = () => left.set(name, el.scrollTop);
    el.addEventListener('scroll', keep, { passive: true });
    return () => el.removeEventListener('scroll', keep);
  };
}
