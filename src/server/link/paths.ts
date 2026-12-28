// Where what crosses a link lives, on both computers (docs/computers.md, "On the wire" and "Acting
// from here"), and the route of the other computer a path names. One spelling each: any other names
// none, so what a check read is what runs.

/** Everything a linked computer may ask for, on the computer that is asked. */
export const LINK_PREFIX = '/api/link';
/** Linking itself: the code instead of a key (link/pair.ts). */
export const LINK_PAIR = `${LINK_PREFIX}/pair`;
/** A route of the computer that is asked, run for the one asking (link/relay.ts). */
export const RELAY_PREFIX = `${LINK_PREFIX}/relay`;
/** The same on the computer of the page: `/api/at/<computer's id>` and the route there (link/door.ts). */
export const AT_PREFIX = '/api/at';

/** On the board's answer: what the computer that asked may do on the one that answers. */
export const LEVEL_HEADER = 'X-Vitrine-Level';

/** On a relayed write: its one-time id. The same one again, within ten minutes, does nothing again. */
export const ONCE_HEADER = 'X-Vitrine-Once';
/** On each answer a route gave a relayed request, and on no other: a gate's or a proxy's has none. */
export const RELAYED_HEADER = 'X-Vitrine-Relayed';
/** On a relayed request made for a device paired with the computer that asks: `device`. */
export const FOR_HEADER = 'X-Vitrine-For';

/** The methods both are registered under, each by itself: no route answers every method. */
export const RELAYED_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

/** The route a relayed request names, with its slash; null when it is no relayed request. */
export const relayTarget = (path: string): string | null =>
  path.startsWith(`${RELAY_PREFIX}/`) ? path.slice(RELAY_PREFIX.length) : null;

/** The computer and the route there that a page's request names; null when it is none such. */
export function atTarget(path: string): { computer: string; path: string } | null {
  if (!path.startsWith(`${AT_PREFIX}/`)) return null;
  const rest = path.slice(AT_PREFIX.length + 1);
  const slash = rest.indexOf('/');
  return slash <= 0 ? null : { computer: rest.slice(0, slash), path: rest.slice(slash) };
}
