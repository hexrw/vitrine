// Ask on the pages (docs/sessions.md, "Ask"): what the panel says before a question is sent, which
// of a session's asks it shows open, and what an answer cost, in words. features/ask/ draws it.
import type { ColdRule } from '@shared/cold-send';
import type { HostedSession, SessionAsk } from '@shared/types';
import { branchCost } from './branch';
import { ASK } from './glossary-terminal';
import { money } from './usage-history';

/**
 * What the answer reads again, when the session's prompt cache is gone; else null. By Branch's
 * rule: both read a copy, so a sleeping session whose cache still lives costs little.
 */
export const askCost = (
  session: Pick<HostedSession, 'cache' | 'context'> | null,
  now: number,
  rule?: ColdRule,
): string | null => branchCost(session, null, now, rule);

/** While the session works, its answer can know only what its transcript holds. */
export const askWorking = (session: Pick<HostedSession, 'status'> | null): string | null =>
  session?.status === 'busy' || session?.status === 'waiting' ? ASK.working : null;

export const askRunning = (asks: readonly SessionAsk[]): SessionAsk | null =>
  asks.find((ask) => ask.state === 'running') ?? null;

/** The ask shown open (the one that runs, else the one asked here) and those before it. */
export function splitAsks(
  asks: readonly SessionAsk[],
  askedId: string | null,
): { current: SessionAsk | null; earlier: SessionAsk[] } {
  const current = askRunning(asks) ?? asks.find((ask) => ask.id === askedId) ?? null;
  return { current, earlier: asks.filter((ask) => ask !== current) };
}

/** `$0.02 at list price · read from its prompt cache`; null when nothing was counted. */
export function askSpent(ask: Pick<SessionAsk, 'costUsd' | 'cacheRead'>): string | null {
  const parts = [
    ask.costUsd === null ? null : ASK.cost(money(ask.costUsd)),
    ask.cacheRead === null ? null : ask.cacheRead ? ASK.cacheRead : ASK.cacheGone,
  ].filter((part) => part !== null);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** Why an ask that is over has no answer; null for one that has, or that runs. */
export function askTrouble(ask: Pick<SessionAsk, 'state' | 'error'>): string | null {
  if (ask.state === 'running' || ask.state === 'answered') return null;
  return ask.state === 'stopped' ? ASK.stopped : (ask.error ?? ASK.noAnswer);
}

/** How long an ask has run: `12 s`, `1 min 5 s`. Never below zero: the clocks may differ. */
export function askSeconds(since: number, now: number): string {
  const s = Math.max(0, Math.floor((now - since) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}
