// How the desktop app knows an answer it acts on for its own server's (docs/desktop.md,
// "Security"): with the server down another program can take its port, and the app would open
// whatever folder that one names. So the server keeps a key in the data folder, for this account
// alone, and answers with an HMAC over what was asked and what is said. The app reads the same key
// (desktop/src-tauri/src/proof.rs) and acts on nothing without it. What the app says is proved the
// same way, so that no other program answers a request, takes a piece of work or ends one in its
// name by asking alone. No wall against a program of the same account, which can read the key, and
// could open the folder itself.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Context } from 'hono';
import { homeDir } from '../core/paths.ts';
import { privateDir, writePrivate } from '../daemon/paths.ts';

/** What the app made up for this one request, 16 bytes in hex. */
export const NONCE_HEADER = 'X-Vitrine-Nonce';
/** The HMAC-SHA256 of the request, and of its answer, in hex. */
export const PROOF_HEADER = 'X-Vitrine-Proof';

const NONCE = /^[0-9a-f]{32}$/;
const KEY = /^[0-9a-f]{64}$/;

export const desktopKeyPath = () => join(homeDir(), 'desktop', 'key');

/** The install's key, made on first use; one that cannot be read as one is made again. */
export function desktopKey(): string {
  const path = desktopKeyPath();
  try {
    const key = readFileSync(path, 'utf8').trim();
    if (KEY.test(key)) return key;
  } catch {
    // none yet
  }
  privateDir(join(homeDir(), 'desktop'));
  const key = randomBytes(32).toString('hex');
  writePrivate(path, `${key}\n`);
  return key;
}

/** The proof of an answer: over the app's nonce, the path asked for and the body, a line each. */
export const proofOf = (key: string, nonce: string, path: string, body: string): string =>
  createHmac('sha256', Buffer.from(key, 'hex')).update(`${nonce}\n${path}\n${body}`).digest('hex');

/** The proof of a request: over its nonce, its method and path, and its body, a line each. */
export const askProofOf = (
  key: string,
  nonce: string,
  method: string,
  path: string,
  body: string,
): string => proofOf(key, nonce, `${method} ${path}`, body);

/** Whether the app itself sent this. */
export async function byApp(c: Context): Promise<boolean> {
  const nonce = c.req.header(NONCE_HEADER) ?? '';
  const proof = c.req.header(PROOF_HEADER) ?? '';
  if (!NONCE.test(nonce) || !KEY.test(proof)) return false;
  const made = askProofOf(desktopKey(), nonce, c.req.method, c.req.path, await c.req.text());
  return timingSafeEqual(Buffer.from(made, 'hex'), Buffer.from(proof, 'hex'));
}

/** 400 for a request without a nonce, which nobody could prove an answer to; else null. */
const unprovable = (c: Context): Response | null =>
  NONCE.test(c.req.header(NONCE_HEADER) ?? '')
    ? null
    : c.json({ error: `expected ${NONCE_HEADER}` }, 400);

/** Answers with its proof; 400 without a nonce, as nothing else asks here. */
export function proven(c: Context, said: object): Response {
  const refused = unprovable(c);
  if (refused) return refused;
  const nonce = c.req.header(NONCE_HEADER) ?? '';
  const body = JSON.stringify(said);
  const proof = proofOf(desktopKey(), nonce, c.req.path, body);
  return c.body(body, 200, { 'Content-Type': 'application/json', [PROOF_HEADER]: proof });
}
