// What a session asked for itself and still waits for its turn to end (docs/sessions.md, "A session
// ends itself"), as the pages say it: the mark on its row and bar, the Scheduled block's line and
// the menu's Cancel. Plain data, no DOM. Words: SELF_CONTROL in glossary-terminal.ts.
import type { HostedSession, SelfControlView } from '@shared/types';
import { SELF_CONTROL } from './glossary-terminal';

/** The line in full: what will happen, and the why it gave. */
export const selfControlLine = (v: Pick<SelfControlView, 'action' | 'why'>): string =>
  SELF_CONTROL.detail(SELF_CONTROL.line[v.action], v.why);

export interface SelfControlMark {
  action: SelfControlView['action'];
  /** Shown on the row and the bar. */
  short: string;
  /** Its tooltip and accessible name. */
  label: string;
}

/** The mark of a session that asked to sleep or to be archived; null when it asked for nothing. */
export function selfControlMark(s: Pick<HostedSession, 'selfControl'>): SelfControlMark | null {
  const v = s.selfControl;
  if (!v) return null;
  return {
    action: v.action,
    short: SELF_CONTROL.short[v.action],
    label: `${selfControlLine(v)} ${SELF_CONTROL.note}`,
  };
}

/**
 * What the mark's Cancel button is called: what it cancels and, in the list, of which session. Null
 * when it asked for nothing.
 */
export function selfControlCancel(
  s: Pick<HostedSession, 'selfControl'>,
  title?: string,
): string | null {
  if (!s.selfControl) return null;
  const cancel = SELF_CONTROL.cancel[s.selfControl.action];
  return title ? `${cancel}: ${title}` : cancel;
}
