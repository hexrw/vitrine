// What a person can do with a session, by where it runs, and why not the rest: the one place every
// page asks (docs/sessions.md, "Running elsewhere"). The chat's box, the Sessions list's row (in
// full on a phone), the open session's bar, a session's page and the menus all say it in these
// words. Plain data in, plain data out.
import { type ColdRule, coldSend } from '@shared/cold-send';
import type { CacheStatus, HostedSession, LiveWhere, Session } from '@shared/types';
import { tokensWords } from './format';
import { BOX } from './glossary-chat';
import { ROW_MENU } from './glossary-menus';
import { CAN, TERMINAL } from './glossary-terminal';
import { isArchived } from './lifecycle';
import type { MenuEntry } from './row-menu';
import { whereFull, wherePhrase } from './where-running';

export type SessionPlace =
  /** Vitrine runs it now. */
  | 'running'
  /** In Vitrine, asleep: a message wakes it. */
  | 'sleeping'
  /** In Vitrine, archived: a message brings it back. */
  | 'archived'
  /** Its Claude session runs in another process, in Vitrine's list or not. */
  | 'elsewhere'
  /** Ended, and not in Vitrine: it can go on here. */
  | 'ended'
  /** Ran on another machine. */
  | 'other-machine';

/** An act offered here: why it cannot be done now, null when it can. */
export interface Offered {
  disabled: string | null;
}

export interface SessionCan {
  place: SessionPlace;
  /** Its conversation can be read, wherever it runs. */
  read: true;
  /**
   * An answer to its question: `now`, Claude reads it at once (one asleep wakes for it); `next`,
   * it goes with the next prompt typed there. A permission request it holds is answered here
   * either way.
   */
  answers: 'now' | 'next';
  /** Why nothing can be typed into it here; null when it can. */
  type: string | null;
  /** Wake; null where there is nothing to wake (it runs, is archived, or is not in Vitrine). */
  wake: Offered | null;
  /** Continue in Vitrine; null where it is in Vitrine already or can never come here. */
  continueHere: Offered | null;
  /** The same in a few words, for a row and a bar; null for the plain case, one that runs here. */
  short: string | null;
}

export interface CanTarget {
  /** Vitrine's record of it; null when it has none. */
  hosted?: Pick<HostedSession, 'state' | 'archivedAt' | 'liveElsewhere' | 'liveWhere'> | null;
  /** The Claude session, where the page has it: what is known of one with no record. */
  session?: Pick<Session, 'status' | 'cwd' | 'host' | 'archived'> | null;
  /** With no record: where it runs (SessionResponse.liveWhere). */
  liveWhere?: LiveWhere | null;
  /** This machine, as the board names it. */
  host?: string | null;
  /** The session daemon answers. */
  daemon?: boolean;
  /** Sessions are off on this server: nothing can be started. */
  off?: boolean;
  now?: number;
}

const elsewhere = (
  where: LiveWhere | null | undefined,
  now: number | undefined,
): Pick<SessionCan, 'place' | 'read' | 'answers' | 'type' | 'short'> => ({
  place: 'elsewhere',
  read: true,
  answers: 'next',
  type: CAN.elsewhere(whereFull(where, now)),
  short: CAN.elsewhereShort(wherePhrase(where)),
});

export function sessionCan(target: CanTarget): SessionCan {
  const { hosted, session, liveWhere, host, daemon = true, off = false, now } = target;
  const noDaemon = daemon ? null : ROW_MENU.noDaemon;
  if (hosted) {
    const typed = daemon ? null : BOX.noDaemon;
    const here = { read: true, answers: 'now', type: typed, continueHere: null } as const;
    if (hosted.state === 'running') return { ...here, place: 'running', wake: null, short: null };
    if (hosted.liveElsewhere) {
      return {
        ...elsewhere(hosted.liveWhere, now),
        wake: isArchived(hosted) ? null : { disabled: noDaemon ?? TERMINAL.elsewhereRow },
        continueHere: null,
      };
    }
    if (isArchived(hosted)) {
      return { ...here, place: 'archived', wake: null, short: CAN.archivedShort };
    }
    return {
      ...here,
      place: 'sleeping',
      wake: { disabled: noDaemon },
      short: CAN.sleepingShort,
    };
  }
  const none = { read: true, answers: 'next', wake: null } as const;
  if (session?.host && host && session.host !== host) {
    return {
      ...none,
      place: 'other-machine',
      type: TERMINAL.otherHost(session.host),
      continueHere: null,
      short: CAN.otherMachineShort,
    };
  }
  if (session && session.status !== 'ended') {
    return {
      ...elsewhere(liveWhere, now),
      wake: null,
      continueHere: off ? null : { disabled: TERMINAL.elsewhereRow },
    };
  }
  const ended = { ...none, place: 'ended', short: CAN.endedShort } as const;
  if (off || !session) return { ...ended, type: CAN.endedOnly, continueHere: null };
  if (session.archived) {
    return { ...ended, type: CAN.archived, continueHere: { disabled: CAN.archivedFirst } };
  }
  if (!session.cwd) {
    return { ...ended, type: CAN.noFolder, continueHere: { disabled: CAN.noFolder } };
  }
  return { ...ended, type: CAN.ended, continueHere: { disabled: noDaemon } };
}

/**
 * What the first message after Continue in Vitrine costs, by the rule the chat's send asks by
 * (src/shared/cold-send.ts): Claude Code builds a resumed session's request anew, so it is read
 * whole again whatever its cache's clock says. Null under the owner's threshold, with the asking
 * off, or when its size is not known.
 */
export function continueCost(cache: CacheStatus | null | undefined, rule: ColdRule): string | null {
  if (!cache) return null;
  const cold = coldSend(
    { state: 'sleeping', cache, context: { tokens: cache.tokens } },
    cache.refreshedAt,
    rule,
  );
  return cold.confirm && cold.tokens !== null ? CAN.cost(tokensWords(cold.tokens)) : null;
}

/** Continue in Vitrine as a menu's entry (a card's, a session's page), with what it costs. */
export function continueEntry(
  can: Pick<SessionCan, 'continueHere'> | null | undefined,
  cost: string | null = null,
): MenuEntry<'continueHere'> | null {
  if (!can?.continueHere) return null;
  return {
    id: 'continueHere',
    label: CAN.continueHere,
    group: 'state',
    disabled: can.continueHere.disabled,
    note: cost ?? CAN.continueNote,
  };
}
