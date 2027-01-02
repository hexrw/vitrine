// What can be done about a notice from the Inbox itself (docs/inbox.md, "Acting in place"): each
// act the server offers with the word its own page uses, what the toast says once it is done, and
// which one a key may run. Which acts a notice has is the server's to say, from the state of the
// matter now (InboxNotification.acts); a permission, a plan or a question that waits is never among
// them, only one that was declined while the owner was away.
import type { InboxAct, InboxNotification } from '@shared/types';
import { SESSION_DAEMON } from './glossary-daemon';
import { DECLINED } from './glossary-inbox';
import { ROUTINE_ACTIONS, ROUTINES } from './glossary-routines';
import { TEAM } from './glossary-team';
import { AFTER_SLEEP, WAKE_UP } from './glossary-terminal';

export type ActName = InboxAct['act'];

export interface ActWords {
  label: string;
  /** What it does, where the label alone would not say. */
  note?: string;
  /** Once done; `what` is what the notice is about (a routine's name). */
  done: (what: string) => string;
  failed: string;
}

const routine = (
  act: 'run' | 'resume' | 'accept' | 'decline',
  done: ActWords['done'],
): ActWords => ({
  label: ROUTINE_ACTIONS[act],
  done,
  failed: ROUTINES.failed.action(ROUTINE_ACTIONS[act]),
});

export const ACTS: Record<ActName, ActWords> = {
  run: routine('run', ROUTINES.toast.started),
  resume: routine('resume', ROUTINES.toast.resumed),
  accept: routine('accept', ROUTINES.toast.accepted),
  decline: routine('decline', ROUTINES.toast.declined),
  wake: {
    label: WAKE_UP.wakeNow,
    note: WAKE_UP.wakeNowNote,
    done: () => WAKE_UP.woken,
    failed: WAKE_UP.failed,
  },
  carryOn: {
    label: AFTER_SLEEP.carryOn,
    note: AFTER_SLEEP.carryOnNote,
    done: () => AFTER_SLEEP.carriedOn,
    failed: AFTER_SLEEP.failed,
  },
  allow: {
    label: DECLINED.allow,
    note: DECLINED.allowNote,
    done: () => DECLINED.allowed,
    failed: DECLINED.failed,
  },
  // Undo of a team a session made (docs/teams.md).
  endTeam: {
    label: TEAM.undo,
    note: `${TEAM.end}. ${TEAM.endNote}`,
    done: () => TEAM.undone,
    failed: TEAM.failed,
  },
  // A restart of the session daemon that a session asked for, while it waits.
  cancelRestart: {
    label: SESSION_DAEMON.cancel,
    done: () => SESSION_DAEMON.cancelled,
    failed: SESSION_DAEMON.refused,
  },
};

type Acting = Pick<InboxNotification, 'acts' | 'dismissedAt'>;

/**
 * The acts this build knows, the main one first; none from an older server, nor on a dismissed one,
 * which is brought back first.
 */
export const actsOf = (n: Acting): InboxAct[] =>
  n.dismissedAt ? [] : (n.acts ?? []).filter((a) => Object.hasOwn(ACTS, a.act));

/** It asked for something once and no longer does. */
export const settled = (n: Acting): boolean => n.acts?.length === 0;

const READ_FIRST: ReadonlySet<ActName> = new Set([
  'accept',
  'decline',
  'allow',
  'endTeam',
  'cancelRestart',
]);

/**
 * What the key runs: the main act, never one of a proposal or of a declined command, which is read
 * before it is accepted, nor the end of a team or of a restart that waits, which a key meant for the
 * next line could cause.
 */
export function keyAct(n: Acting): InboxAct | null {
  const main = actsOf(n)[0];
  return main && !READ_FIRST.has(main.act) ? main : null;
}

/** The proposed routine whose prompt, folder and times stand over its Accept; null for the rest. */
export const proposalOf = (n: Acting): string | null =>
  actsOf(n).find((a) => a.act === 'accept')?.id ?? null;

/** The team a notice says was made, to open it; null once it has ended, and for every other. */
export const teamOfNotice = (n: Acting): string | null =>
  actsOf(n).find((a) => a.act === 'endTeam')?.id ?? null;
