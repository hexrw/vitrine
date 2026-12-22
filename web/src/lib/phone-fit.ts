// Fit to this phone (docs/remote.md, "The one time a device sizes the terminal"): a paired device
// asks the server to draw this session's terminal at the phone's columns and rows. The server
// keeps the size from before and gives it back when the phone presses Back to the Mac's size, when
// the phone's connection to the terminal ends, or when a viewer on the Mac attaches, resizes or
// types (the Mac's own size then holds). The page's side of it: what the button says and when the
// fitted state ends. Pure, for phone-fit.test.ts; features/terminal/phone-fit-store.ts holds it.
import { PHONE_FIT } from './glossary-terminal';

export interface FitState {
  /** The server said the terminal is at this phone's size. */
  fitted: boolean;
  /** Asked and not answered yet: the button waits. */
  asking: 'fit' | 'back' | null;
}

export const UNFITTED: FitState = { fitted: false, asking: null };

export type FitEvent =
  /** The phone asked for its size (the button, the sheet, the palette). */
  | { t: 'ask'; fit: boolean }
  /** The server said whether the fit holds (its `fit` message). */
  | { t: 'server'; fitted: boolean }
  /**
   * The phone's connection to the terminal ended or went (page hidden, closed, revoked, a drop):
   * the server gave the size back as it ended, so nothing is fitted any more.
   */
  | { t: 'lost' }
  /** An ask could not go out (not connected). */
  | { t: 'unsent' };

export function fitAfter(state: FitState, event: FitEvent): FitState {
  switch (event.t) {
    case 'ask':
      return { ...state, asking: event.fit ? 'fit' : 'back' };
    case 'server':
      return { fitted: event.fitted, asking: null };
    case 'lost':
      return UNFITTED;
    case 'unsent':
      return { ...state, asking: null };
  }
}

/** What the one button says: Back to the Mac's size while fitted, else Fit to this phone. */
export function fitLabel(state: FitState): string {
  return state.fitted ? PHONE_FIT.back : PHONE_FIT.fit;
}

/** What pressing it asks: to fit when not fitted, to go back when fitted. */
export function fitAsk(state: FitState): boolean {
  return !state.fitted;
}
