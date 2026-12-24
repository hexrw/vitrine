// A row of the Sessions list, two lines: the title alone on the first; on the second its state in
// words and everything else it shows, in the order a person looking for "which session needs me"
// wants. The running state is the row's shade (rowShade), said in words on line 2 as well, so no
// state rests on colour alone. Plain data in, plain data out.
import type { HostedSession } from '@shared/types';
import { hostedLook } from './hosted';
import { DEFAULT_LIMITS, type LifecycleLimits, restartWords, wakeWords } from './lifecycle';
import { sessionCan } from './session-can';
import { type RowDetail, rowDetail, sleepFacts, stateOf } from './terminal-list';

/**
 * The row's shade: needs you (the waiting wash), works, or idles while it runs here; none for
 * what does not run here (asleep, ended, archived, elsewhere), which reads quiet instead.
 */
export type RowShade = 'needs' | 'working' | 'idle' | null;

export function rowShade(s: HostedSession): RowShade {
  const state = stateOf(s);
  if (state === 'needs') return 'needs';
  if (state === 'working') return 'working';
  if (state === 'idle') return 'idle';
  return null;
}

/**
 * A row's look, as class names (session-list.tsx draws them; session-row.test.ts reads them for
 * its contrast and its tell-apart tables). The fill says the state and nothing changes it: a
 * hover draws a thin ring, so a hovered row never reads as another state (a hovered idle row
 * looked like a working one when the hover deepened the shade). The open row has a stronger ring,
 * on its shade or on the plain fill; chosen ones the accent's wash and ring, a deeper ring hovered.
 */
export const ROW_LOOK = {
  needs: 'bg-waiting-wash',
  working: 'bg-busy-wash',
  idle: 'bg-idle-wash',
  hover: 'hover:ring-1 hover:ring-foreground/15 hover:ring-inset',
  open: 'ring-[1.5px] ring-foreground/25 ring-inset',
  openPlain: 'bg-fill',
  chosen: 'bg-primary/10 ring-1 ring-primary/40 ring-inset hover:ring-primary/70',
} as const;

/** The classes of a row's look; the chosen look takes the place of the others. */
export function rowLook(shade: RowShade, open: boolean, chosen: boolean): string[] {
  if (chosen) return [ROW_LOOK.chosen];
  const fill: string | null = shade ? ROW_LOOK[shade] : open ? ROW_LOOK.openPlain : null;
  return [fill, open ? ROW_LOOK.open : ROW_LOOK.hover].filter((c): c is string => c !== null);
}

/** What a running session does now (api/now.ts), as far as line 2 needs it. */
export interface RowDoing {
  words: string | null;
  browser: boolean;
}

/**
 * Line 2's words: its state first, then what tells it from its neighbours (rowDetail). Needs you
 * says what it waits on; working says what it does now (else Working); idle says Idle; a session
 * that does not run says why it sleeps, or Sleeping, or that it runs elsewhere. On a phone, where
 * no tooltip or button beside the row says it, that one says first what can be done with it
 * (session-can.ts).
 */
export function rowLine(
  s: HostedSession,
  doing: RowDoing | null,
  byProject: boolean,
  now = Date.now(),
  limits: LifecycleLimits = DEFAULT_LIMITS,
  phone = false,
): RowDetail {
  const detail = rowDetail(s, byProject, now, limits);
  const join = (parts: readonly (string | null | undefined)[]) => parts.filter(Boolean).join(' · ');
  const look = hostedLook(s);
  const state = stateOf(s);
  // A wake waiting its turn says so instead.
  const can = phone && !wakeWords(s) ? sessionCan({ hosted: s }) : null;
  if (can?.short) {
    // Why it sleeps follows; that it does, where it runs and that it is archived are said already.
    const why =
      can.place === 'sleeping'
        ? detail.text.replace(/^Sleeping, ./, (words) => words.slice(-1).toUpperCase())
        : null;
    return { text: join([can.short, why]), tone: detail.tone };
  }
  if (state === 'needs' || state === 'elsewhere') return detail;
  if (state === 'working' || state === 'idle') {
    // Starting reads as itself; working says what it does, when known.
    const words = state === 'working' ? doing?.words || look.label : look.label;
    return { text: join([words, detail.text]), tone: detail.tone };
  }
  // Asleep: the line says why and since when, a wake waiting its turn, or else that it sleeps.
  if (wakeWords(s) || restartWords(s) || sleepFacts(s, now, limits)) return detail;
  return { text: join([look.label, detail.text]), tone: detail.tone };
}

/**
 * The facts after line 2's words, in the order they show. When the list is too narrow for all of
 * them, the last ones go first: the Inbox's bell, kept awake, accepting prompts by itself, heavy
 * use, the state marks, the slot, the routine that started it, its next wake-up, answers waiting. The cache, the context and the time are never
 * cut: they end every row on one edge, so they read as columns.
 */
export const LINE_FACTS = [
  'start',
  'answers',
  'wake',
  'routine',
  'kind',
  'slot',
  'marks',
  'heavy',
  'auto',
  'awake',
  'inbox',
] as const;
export const LINE_KEPT = ['cache', 'context', 'time'] as const;
export type LineFact = (typeof LINE_FACTS)[number] | (typeof LINE_KEPT)[number];

/** The facts in the order they go when the line is too narrow: first gone, first. */
export const cutOrder = (): LineFact[] => [...LINE_FACTS].reverse();
