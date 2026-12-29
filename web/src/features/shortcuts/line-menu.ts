// The two keys every page shares for what it shows: `.` opens the menu of the line in front of the
// person, `f` the page's filters. Both press the button that is there for a pointer, so neither
// knows any page: a line has its "more" button (components/row-menu.tsx), a page marks the button
// that opens its filters with `data-page-filters`.

const MORE = '[data-row-more]';

/** Presses a button in sight, as Enter on it would; false when it is not there. */
export function press(el: HTMLElement | null | undefined): boolean {
  if (!el || el.getClientRects().length === 0) return false;
  // A stock menu's trigger opens on the pointer going down or on a key, never on a click.
  if (el.getAttribute('aria-haspopup') === 'menu' && !el.matches(MORE)) {
    el.focus();
    el.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
  } else el.click();
  return true;
}

/**
 * The menu of the line that has the focus: from the focus up to the first box with a "more" button,
 * unless that box holds several (then it is past the line). With the focus in no line: the open
 * session's row, else the open session's own menu in its bar.
 */
export function openLineMenu(): boolean {
  let box: Element | null = document.activeElement;
  while (box && box !== document.body) {
    const [more, another] = box.querySelectorAll<HTMLElement>(MORE);
    if (more) {
      if (!another && press(more)) return true;
      break;
    }
    box = box.parentElement;
  }
  const find = (selector: string) => document.querySelector<HTMLElement>(selector);
  return (
    press(find(`[data-session-row][data-active="true"] ${MORE}`)) ||
    press(find('[data-terminal-bar] [aria-haspopup="menu"]'))
  );
}

/** Opens the page's filters; the ? overlay lists the key by the same mark (lib/keymap.ts). */
export const openPageFilters = (): boolean =>
  press(document.querySelector<HTMLElement>('main [data-page-filters]'));
