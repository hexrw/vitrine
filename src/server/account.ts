// Whether a request from this machine comes from the account that runs Vitrine. The gate lets every
// loopback caller in as the owner, and any account of the computer can call from there; the process
// at the other end of the connection tells them apart (accountBehind, src/core/vault/caller.ts).
// Another account's request is from then on one from outside (gate.ts): without the board access
// token it gets no terminal token, terminal, vault, mailbox, SQL page, backup or settings change.
//
// It is not refused whole. A reverse proxy or a Tailscale forward the owner set up runs as an account
// of its own (www-data, root) and may send no proxy header, and what it brings is an outside
// caller's: the board's pages and the writes that need no token. Another account could put a proxy
// header on its own requests and be taken for one, so refusing it more would only stop such a proxy.
//
// What cannot be told is let in as before, so that the owner is never locked out. But a caller that
// hung up before it was looked at waits for no answer, and its write would still be done: it counts
// as one from outside, or any account could change a setting by not staying for the reply.
import type { FindAccount, PeerAccount, PeerAddress } from '../core/vault/caller.ts';
import { asOtherAccount, asOutside, clip, verdictOf } from './gate.ts';
import { macOnlyRoute } from './mac-only.ts';
import { rememberPeers } from './owner-only.ts';

const READS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);
/** Claude Code's hooks report here, each over a connection of its own, with their own secret. */
const HOOKS = '/api/hooks/';
/** At most one line in the log per this long: another account may ask in a loop. */
const LINE_MS = 60_000;

/**
 * Whether the answer to this request depends on the account: any write, the bridge's routes, and
 * the reads kept to this machine. The board's other reads are an outside caller's too.
 */
export function asksAccount(req: Request, bridge: (path: string) => boolean): boolean {
  if (verdictOf(req, () => null).kind !== 'local') return false;
  const { pathname } = new URL(req.url);
  if (pathname.startsWith(HOOKS)) return false;
  return (
    !READS.has(req.method.toUpperCase()) || bridge(pathname) || macOnlyRoute(req.method, pathname)
  );
}

export interface AccountCheckOptions {
  find: FindAccount;
  /** The port the server listens on, known once it does. */
  serverPort: () => number;
  now?: () => number;
  log?: (line: string) => void;
}

/**
 * Whether the caller closed its connection. Looked at a second time after a turn of the event loop:
 * the close may be waiting there behind the answer about it.
 */
async function hungUp(req: Request): Promise<boolean> {
  if (req.signal.aborted) return true;
  await Bun.sleep(1);
  return req.signal.aborted;
}

/**
 * Marks a request of another account as one from outside. A connection's answer is kept for a while
 * (rememberPeers), but never "another account" or "gone": its port may be another caller's next.
 */
export function accountCheck({
  find,
  serverPort,
  now = Date.now,
  log = (line) => console.warn(line),
}: AccountCheckOptions): (req: Request, peer: PeerAddress) => Promise<void> {
  const ask = rememberPeers<PeerAccount>(
    (peer) => find(peer, serverPort()).catch(() => 'unknown' as const),
    (account) => account === 'this' || account === 'unknown',
    now,
  );
  let said = Number.NEGATIVE_INFINITY;
  return async (req, peer) => {
    const account = await ask(peer);
    if (account === 'gone' && (await hungUp(req))) return asOutside(req);
    if (account !== 'other') return;
    asOtherAccount(req);
    if (now() - said < LINE_MS) return;
    said = now();
    const path = clip(new URL(req.url).pathname, 120);
    log(
      `vitrine: another account of this computer asked ${clip(req.method, 16)} ${path}: treated as a caller from outside`,
    );
  };
}
