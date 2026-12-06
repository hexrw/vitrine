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
