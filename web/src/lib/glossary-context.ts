// Words for how full a session's context is and for sending to a session whose prompt cache is
// gone, wherever they show: the Sessions list's rows, the bars, the chat's send confirm, the
// terminal's notice and To do's answer box. Small, so the pages that need them carry it cheaply.

/** How full a session's context is (lib/context.ts). */
export const CONTEXT = {
  word: 'Context',
  long: (tokens: string, window: string, percent: number) =>
    `Context ${tokens} of ${window} tokens, ${percent}%`,
  longNoWindow: (tokens: string) => `Context ${tokens} tokens`,
  /** What the bar's figure adds to the tokens ("571k of 1M · 57%"); a narrow bar leaves it out. */
  windowShare: (window: string, percent: number) => ` of ${window} · ${percent}%`,
  /** How fresh it is: the transcript's last write. */
  asOf: (ago: string) => `as of ${ago} ago`,
  asOfNow: 'as of now',
} as const;

/**
 * Sending to a session whose prompt cache is gone (src/shared/cold-send.ts): what it costs, said
 * the same in the chat's confirm, the terminal's notice and To do's answer box.
 */
export const COLD = {
  expired: (tokens: string) => `Cache expired: all ${tokens} tokens will be read again.`,
  asleep: (tokens: string) => `It sleeps: waking it reads all ${tokens} tokens again.`,
  expiredNoSize: 'Cache expired: the whole conversation will be read again.',
  asleepNoSize: 'It sleeps: waking it reads the whole conversation again.',
  unknown: 'Its cache may have expired: sending now may re-read its whole context.',
  /** Why it costs, for someone who never heard of a prompt cache. */
  why: 'Claude reads a conversation cheaply only for a while after its last message; after that, the next message pays for all of it again.',
  sendAnyway: 'Send anyway',
  compactFirst: 'Compact first',
  back: 'Back',
  dismiss: 'Dismiss',
  /** The confirm's group, for screen readers. */
  confirmName: 'Send with the cache expired?',
  /** The terminal's notice, for screen readers. */
  noticeName: 'The cache has expired',
  /** Enter's second press. */
  enterAgain: 'Enter again sends it',
} as const;
