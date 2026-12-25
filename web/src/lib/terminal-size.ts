// Who may say a hosted session's size. A session has one terminal and one size, and Claude Code
// draws its whole screen again whenever it changes, so only a Terminal view a person sees asks for
// one: never the terminal the Chat view keeps under itself, hidden (docs/chat.md), whose box can
// still be measured. The daemon resizes for every viewer that attaches with a size, so the attach
// asks here too. Pure, for terminal-size.test.ts; features/terminal/terminal-view.tsx asks it
// before every size it sends.
import { sameSize, type TerminalSize } from './terminal-protocol';

/** Why a view would send its size now. */
export type SizeAsk =
  /** It attaches for the first time: the person opened it here. */
  | 'attach'
  /** It attaches again by itself: after a drop, a restart of the server or a hidden page. */
  | 'again'
  /** The terminal took the keys. */
  | 'focus'
  /** The person asked: Fit to this window, or back from full window. */
  | 'pressed'
  /** Its box, font or text size changed. */
  | 'box'
  /** The server said the session's size. */
  | 'heard'
  /** Fit to this phone (lib/phone-fit.ts). */
  | 'phone';

export interface SizeViewer {
  /** Under the Chat view, or in a page that does not know yet which view it shows. */
  hidden: boolean;
  /** A paired device's page (docs/remote.md). */
  device: boolean;
  /** Its terminal has the keys. */
  focused: boolean;
  /** It told a size on this connection already. */
  told: boolean;
}

/** Whether this view may send its size now. */
export function mayClaimSize(viewer: SizeViewer, ask: SizeAsk): boolean {
  if (viewer.hidden) return false;
  // A device never sizes the Mac's terminal, except by Fit to this phone; the Mac has no such fit.
  if (viewer.device || ask === 'phone') return viewer.device && ask === 'phone';
  switch (ask) {
    case 'attach':
    case 'focus':
    case 'pressed':
      return true;
    case 'again':
      // Every open page comes back at once when the server restarts, in any order, and the last
      // would size the terminal for all. Nobody asked, so only the one with the keys says its size;
      // another leaves the terminal as it is and tells its own once it takes the keys.
      return viewer.focused;
    case 'box':
      return viewer.focused;
    case 'heard':
      // Attached under the chat, then shown and focused before the attach was answered: that
      // focus could not send its size yet.
      return viewer.focused && !viewer.told;
  }
}

/**
 * Whether what the terminal sends must be held back. The daemon draws the terminal at the size a
 * viewer last told whenever that viewer types, and xterm answers a program's questions (a focus
 * or cursor report) as typing. So a hidden view that told a size while it was shown, and is no
 * longer the one the terminal is drawn at, would bring its size back without anyone typing.
 */
export function holdsInput(
  hidden: boolean,
  told: TerminalSize | null,
  drawn: TerminalSize | null,
): boolean {
  return hidden && told !== null && !sameSize(told, drawn);
}
