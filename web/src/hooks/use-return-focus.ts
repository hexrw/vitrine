import { useState } from 'react';

/**
 * For a dialog that is drawn only while it is open and has no trigger of its own: its content's
 * `onCloseAutoFocus`, which gives the focus back to what it was opened from. Without it the focus
 * is on nothing once the dialog goes, and the keyboard starts at the top of the page.
 */
export function useReturnFocus(): (event: Event) => void {
  const [from] = useState(() => document.activeElement);
  return (event) => {
    event.preventDefault();
    if (from instanceof HTMLElement && from.isConnected) from.focus();
  };
}
