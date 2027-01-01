// Several sessions chosen on the map, and one text to each of them (docs/map.md, "Several at once"):
// who can be chosen, which choice is a whole team's, and what will happen to the text for each,
// said before it goes. Each gets a message of its own, as its chat would send it; what a session
// asks is never answered for several at once.
import { type ColdRule, coldSend } from '@shared/cold-send';
import type { HostedSession } from '@shared/types';
import { coldWords, sendReadsContext } from '../context';
import { type BoxState, boxState, canSend } from '../conversation';
import { MAP_SEVERAL } from '../glossary-map';
import { isArchived } from '../lifecycle';
import type { MapNode } from './scene';

/** How many are written to at once at most. */
export const MOST_PICKED = 20;
/** So many of the messages are on their way at a time: one that sleeps starts a Claude Code. */
export const SENT_TOGETHER = 3;
/** The most characters of one (src/server/chat-routes.ts). */
export const TEXT_MAX = 100_000;

export type Picked = ReadonlySet<string>;
export const NONE: Picked = new Set();

/** A linked computer's session is opened there, never written to from here. */
export const canPick = (node: Pick<MapNode, 'session'>): boolean =>
  node.session !== null && !isArchived(node.session);

/**
 * These into the choice; `turn`: out of it, when all of them were in it already. `left`: how many
 * found no place in it.
 */
export function pick(
  was: Picked,
  nodes: readonly Pick<MapNode, 'key' | 'session'>[],
  how: 'add' | 'turn',
): { picked: Picked; left: number } {
  const keys = nodes.filter(canPick).map((n) => n.key);
  const fresh = keys.filter((key) => !was.has(key));
  if (how === 'turn' && fresh.length === 0) {
    const out = new Set(keys);
    return { picked: new Set([...was].filter((key) => !out.has(key))), left: 0 };
  }
  const room = Math.max(0, MOST_PICKED - was.size);
  return {
    picked: new Set([...was, ...fresh.slice(0, room)]),
    left: Math.max(0, fresh.length - room),
  };
}

/** The team whose sessions these are, all of them: what is written to it is kept on its page. */
export function wholeTeam(
  chosen: readonly HostedSession[],
  all: readonly HostedSession[],
): string | null {
  const team = chosen[0]?.team?.id;
  if (!team || chosen.length < 2) return null;
  const ids = new Set(chosen.map((s) => s.id));
  const members = all.filter((s) => s.team?.id === team && !isArchived(s));
  return chosen.every((s) => s.team?.id === team) && members.every((s) => ids.has(s.id))
    ? team
    : null;
}

export type Takes = BoxState | 'moving';

export interface SendRow {
  id: string;
  session: HostedSession;
  /** It takes the message from here. */
  can: boolean;
  /** What happens to it there, or why it cannot go. */
  words: string;
  /** That it reads a large context again, where the owner's rule asks before that. */
  cost: string | null;
}

/** What happens to the text for each of them when it is sent now. */
export function sendRows(
  sessions: readonly HostedSession[],
  { text, rule, now, daemon }: { text: string; rule: ColdRule; now: number; daemon: boolean },
): SendRow[] {
  return sessions.map((session) => {
    const takes: Takes = session.moving ? 'moving' : boxState(session, daemon);
    const can = takes !== 'moving' && canSend(takes);
    const cold = coldSend(session, now, rule);
    return {
      id: session.id,
      session,
      can,
      words: MAP_SEVERAL.takes[takes],
      cost: can && cold.confirm && sendReadsContext(text) ? coldWords(cold) : null,
    };
  });
}

/** What became of one of them. */
export type Sent = { state: 'sending' | 'sent' } | { state: 'failed'; why: string };

/** Calls `send` for each, no more than `together` at a time, in their order. */
export async function inTurn<T>(
  all: readonly T[],
  together: number,
  send: (one: T) => Promise<void>,
): Promise<void> {
  const left = [...all];
  const next = async (): Promise<void> => {
    for (let one = left.shift(); one !== undefined; one = left.shift()) await send(one);
  };
  await Promise.all(Array.from({ length: Math.min(together, left.length) }, next));
}
