// Which ways of answering a session's question the owner is offered, from what is known of the
// session: whether Vitrine hosts it, the hosted session's state, and its prompt cache. The web
// app shows these (web/src/lib/answers.ts); `vitrine answer` takes the first as its default.
import { coldSend } from './cold-send.ts';
import type { AnswerGone, CacheStatus, HostedState } from './types.ts';

/**
 * answer: send it now; the cache is alive, so the session reads its context cheaply. next: keep it
 * for the owner's next prompt to the session. wake: send it now although the cache is gone or
 * unknown, waking the session when it sleeps; the session reads its whole context again. Whether
 * the cache is warm is the one rule of src/shared/cold-send.ts: a sleeping session's is not.
 *
 * With the cache warm, Answer is the default and the next prompt the second choice: sending now
 * is cheap, but it is a prompt of its own, a turn queued after the one Claude works on, one turn
 * per answer when several are given, and the owner may want it to go with what they write next.
 */
export type AnswerAction = 'answer' | 'next' | 'wake';

export interface AnswerChoice {
  /** The actions offered, the default first. */
  actions: AnswerAction[];
  /**
   * Why the answer can only go with the next prompt: Vitrine does not host the session, or it runs
   * in another terminal; `gone`: its folder is gone, so it is kept and nobody is told.
   */
  only: 'not-hosted' | 'elsewhere' | 'gone' | null;
  /** Sending now wakes the session first (it sleeps or has ended). */
  wakes: boolean;
  /** Sending now with the cache expired or unknown: the tokens the session reads again, when known. */
  tokens: number | null;
}

export interface AnswerTarget {
  hostedId: string | null;
  hostedState?: HostedState | null;
  liveElsewhere?: boolean;
  cache?: CacheStatus | null;
  /** The session is archived: sending now brings it back. */
  archived?: boolean;
  /** Answers can no longer reach it (TodoSession.gone). */
  gone?: AnswerGone | null;
  /** How full its context is, when known: what a cold send reads again. */
  context?: { tokens: number } | null;
}

/** Whether a cache still lives at `now`. */
export const cacheAlive = (cache: CacheStatus | null | undefined, now: number): boolean =>
  !!cache && cache.lifetimeMs > 0 && cache.expiresAt > now;

export function answerChoice(target: AnswerTarget, now: number): AnswerChoice {
  const state = target.hostedState ?? null;
  if (target.gone === 'folder')
    return { actions: ['next'], only: 'gone', wakes: false, tokens: null };
  if (!target.hostedId)
    return { actions: ['next'], only: 'not-hosted', wakes: false, tokens: null };
  if (target.liveElsewhere && state !== 'running') {
    return { actions: ['next'], only: 'elsewhere', wakes: false, tokens: null };
  }
  const wakes = state !== null && state !== 'running';
  const cold = coldSend({ state, cache: target.cache, context: target.context }, now);
  if (cold.cache === 'warm')
    return { actions: ['answer', 'next'], only: null, wakes, tokens: null };
  return { actions: ['next', 'wake'], only: null, wakes, tokens: cold.tokens };
}
