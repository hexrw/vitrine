// Where the focus goes back to when a dialog another page opened closes: the command palette hands
// over what had the focus before it opened, and the New session dialog it opens on the Sessions
// page gives the focus back there when it closes without a session.

let handed: HTMLElement | null = null;

/** Hands over an element to take the focus back (nothing for the page's body). */
export function handFocus(element: Element | null): void {
  handed = element instanceof HTMLElement && element !== document.body ? element : null;
}

/** The element handed over, once; null when none is, or it has left the page. */
export function takeFocus(): HTMLElement | null {
  const element = handed;
  handed = null;
  return element?.isConnected ? element : null;
}

let menuOn: HTMLElement | null = null;

/** A row's menu opened (components/row-menu.tsx): what it was opened on. */
export function menuOpenedOn(element: HTMLElement | null): void {
  menuOn = element;
}

/**
 * What the row's menu an entry is being chosen in was opened on (a message, a row), for a dialog
 * the entry opens to give the focus back to; null when nothing in a row's menu has the focus.
 */
export const rowOfMenu = (): HTMLElement | null =>
  document.activeElement?.closest('[data-row-menu]') ? menuOn : null;
