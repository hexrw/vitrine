// What this page says of where it is shown, with each write and with a terminal it opens
// (docs/sent-from.md): in the desktop app, on a narrow screen, used by touch. The server takes it
// as a hint only (src/server/sent-from.ts): a paired device stays that device whatever is said here.
import type { FromHint } from '@shared/sent-hint';
import { PHONE_WIDTH } from './phone';

export interface PageSigns {
  /** The desktop app's start script was here (desktop/src-tauri/src/start.js). */
  desktop: boolean;
  /** The page's width, in CSS pixels. */
  width: number;
  /** How many fingers the screen takes at once. */
  touches: number;
}

/** The words for the server, "narrow,touch"; empty for a browser at a desk. */
export function pageHints({ desktop, width, touches }: PageSigns): string {
  const hints: FromHint[] = [];
  if (desktop) hints.push('desktop');
  if (width > 0 && width < PHONE_WIDTH) hints.push('narrow');
  if (touches > 1) hints.push('touch');
  return hints.join(',');
}
