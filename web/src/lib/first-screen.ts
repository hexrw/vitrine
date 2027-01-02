// What the page draws first, once it knows who it is (main.tsx). Apart from remote.ts, the logic of
// Settings' Remote access: a module the first load imports goes into it whole.

/**
 * Whether the page asks the server who it is before it draws (GET /api/remote/whoami): only over
 * HTTPS, the way a paired device comes in; this Mac's own page over http draws at once.
 */
export const asksWho = (protocol: string): boolean => protocol === 'https:';

/**
 * What the page draws first, once it knows who it is (main.tsx): this Mac's page over http draws
 * the app at once; over HTTPS an unpaired caller sees the pairing screen alone, and a page whose
 * "who am I" got no answer sees that the Mac did not answer, never the app, which it may not be
 * let into.
 */
export function firstScreen(
  protocol: string,
  who: { caller: string } | null,
): 'app' | 'pairing' | 'no-answer' {
  if (!asksWho(protocol)) return 'app';
  if (who === null) return 'no-answer';
  return who.caller === 'unpaired' ? 'pairing' : 'app';
}
