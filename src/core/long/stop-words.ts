// What the Inbox says when a long-living session stops (docs/long-living.md, "When it stops"): what
// stopped it, and the one thing to do. And which permission modes ask for nothing.
import {
  FAILED_COMPACTIONS,
  IDLE_NUDGES,
  SAME_FAILURES,
  type StopWhy,
} from '../../shared/long-keep.ts';
import type { HostedStartOptions } from '../../shared/types.ts';
import type { KeepFacts, Left } from './keep.ts';

const usd = (n: number) => `$${n.toFixed(2)}`;
const steps = (n: number) => (n === 1 ? 'One other step waits' : `${n} other steps wait`);

export const stopTitle = (session: string): string => `Stopped: ${session}`;

export function stopWords(
  why: StopWhy,
  f: {
    left: Left;
    spend: KeepFacts['spend'];
    pace: KeepFacts['pace'];
    error: string | null;
    /** It runs in a terminal; false: through the Agent SDK, where /login and /model have no screen. */
    terminal: boolean;
  },
): string {
  const next = f.left.kind === 'next' ? ` It was at ${f.left.item.ref}: ${f.left.item.text}` : '';
  const write = 'Write to it, or press Go on on its page.';
  switch (why) {
    case 'owner': {
      const items = f.left.kind === 'owner' ? f.left.items : [];
      const [first] = items;
      const others = items.length - 1;
      return [
        first
          ? `It needs you for ${first.waits ?? 'its next step'}: ${first.text}`
          : 'Every step it has left waits for you.',
        others > 0 ? `${steps(others)} for you as well.` : null,
        'It goes on once that is settled.',
      ]
        .filter(Boolean)
        .join(' ');
    }
    case 'budget':
      return `Today’s budget is used: ${usd(f.spend.usd)} of ${usd(f.spend.dayUsd)}.${next} It goes on tomorrow, or once you raise the budget on its page.`;
    case 'budget-all':
      return `All long-living sessions together used today’s budget: ${usd(f.spend.allUsd)} of ${usd(f.spend.allDayUsd)}.${next} It goes on tomorrow, or once you raise the budget in Settings, Sessions.`;
    case 'week':
      return `Your plan’s weekly use runs ${Math.round(f.pace?.ahead ?? 0)} points ahead of the week.${next} It goes on once the week has caught up.`;
    case 'no-progress':
      return `It was asked to go on ${IDLE_NUDGES} times and nothing came of it.${next} ${write}`;
    case 'failure':
      return `The same command failed in ${SAME_FAILURES} turns.${next} ${write}`;
    case 'login':
      return f.terminal
        ? 'Claude Code is not logged in any more. Log in on its page (type /login in its terminal), then write to it.'
        : 'Claude Code is not logged in any more. Log in (run claude in a terminal and type /login), then write to it.';
    case 'billing':
      return 'Claude refused it because of billing. Put that right with your account, then write to it.';
    case 'model':
      return f.terminal
        ? 'Its model is not available. Choose another one in the session (/model), then write to it.'
        : 'Its model is not available. Wake it and choose another one in its bar, then write to it.';
    case 'compaction':
      return `Its compaction failed ${FAILED_COMPACTIONS} times, so its context keeps filling. Compact it yourself (/compact in the session), or write to it.`;
    case 'unreachable':
      return `Vitrine could not type into it${f.error ? `: ${f.error}` : '.'}${next} Open the session and look at it, then press Go on on its page.`;
  }
}

/** Bypass permissions and Don't ask: whatever it does, nobody is asked. */
const ASKS_NOTHING: readonly (string | null | undefined)[] = ['bypassPermissions', 'dontAsk'];

/** Whether a session acts without asking, by the mode it is in, or before it said one the mode it started with. */
export const asksNothing = (mode: string | null, start: HostedStartOptions | null): boolean =>
  ASKS_NOTHING.includes(mode ?? start?.permissionMode);
