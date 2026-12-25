// The body of a request that carries the owner's own words (a prompt, a message to the master or
// the helper), sent so that it outlives its page. The server looks at who asks before it takes a
// write (docs/sessions.md, "What a session is refused"); a page left in that moment would close the
// connection, and the words with it, since the box they stood in is cleared as they are sent.

/** Browsers allow 64 kB at once for all requests that outlive a page; a longer one goes as any other. */
export const LASTING_MAX = 30_000;

/**
 * Whether a request with this body may outlive its page. In bytes, as browsers count: they refuse a
 * longer one outright, and a letter with a mark is two bytes, an emoji four.
 */
export const lasts = (body: string, max: number = LASTING_MAX): boolean =>
  new Blob([body]).size <= max;

export function wordsBody(value: unknown): { body: string; keepalive: boolean } {
  const body = JSON.stringify(value);
  return { body, keepalive: lasts(body) };
}
