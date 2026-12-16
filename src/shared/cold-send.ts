// Sending to a session whose prompt cache is gone: the next message makes Claude read the whole
// conversation again, at full price. One rule for every place that warns before such a send: the
// chat's confirm in place of its send button, the terminal's notice, To do's answer box (through
// src/shared/answers.ts) and `vitrine answer`. Plain data, no words: the pages say it with
// COLD in web/src/lib/glossary-context.ts.
import type { CacheStatus, HostedState } from './types.ts';

/**
 * warm: the cache is alive, the next message reads it cheaply. gone: it expired, or the session
 * sleeps (a resumed Claude Code session builds its request anew, so it reads everything again,
 * whatever the cache's clock says). unknown: nothing says (a session that never sent a request,
 * or one Vitrine cannot read).
 */
export type CacheVerdict = 'warm' | 'gone' | 'unknown';

export interface ColdTarget {
  /** The hosted session's state; absent or null when Vitrine does not run it. */
  state?: HostedState | null;
  cache?: CacheStatus | null;
  /** How full its context is (HostedSession.context). */
  context?: { tokens: number } | null;
}

/** The owner's settings: whether to ask at all, and from how many tokens. */
export interface ColdRule {
  on: boolean;
  /** Ask when the context is larger than this. */
  overTokens: number;
}

export const DEFAULT_COLD_RULE: ColdRule = { on: true, overTokens: 500_000 };

export interface ColdSend {
  cache: CacheVerdict;
  /** It sleeps: sending wakes it first. */
  asleep: boolean;
  /** What the next message reads again: the context, else the cache's own count; null when unknown. */
  tokens: number | null;
  /**
   * Stop the send and ask: the cache is gone, the context is known and larger than the rule's
   * threshold, and the rule is on. An unknown cache never asks: nothing says it costs.
   */
  confirm: boolean;
}

/** Whether a cache still lives at `now`. */
const alive = (cache: CacheStatus | null | undefined, now: number): boolean =>
  !!cache && cache.lifetimeMs > 0 && cache.expiresAt > now;

export function coldSend(
  target: ColdTarget,
  now: number,
  rule: ColdRule = DEFAULT_COLD_RULE,
): ColdSend {
  const asleep = target.state !== undefined && target.state !== null && target.state !== 'running';
  const cache: CacheVerdict = asleep
    ? 'gone'
    : alive(target.cache, now)
      ? 'warm'
      : target.cache
        ? 'gone'
        : 'unknown';
  const context = target.context?.tokens ?? 0;
  const cached = target.cache?.tokens ?? 0;
  const tokens = context > 0 ? context : cached > 0 ? cached : null;
  const known = target.context && target.context.tokens > 0 ? target.context.tokens : null;
  return {
    cache,
    asleep,
    tokens,
    confirm: rule.on && cache === 'gone' && known !== null && known > rule.overTokens,
  };
}
