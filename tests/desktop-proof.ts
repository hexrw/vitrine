// What the desktop app puts beside a request of its own (desktop/src-tauri/src/proof.rs), for the
// tests that speak as it does.
import { askProofOf, desktopKey } from '../src/server/desktop-key.ts';

export const NONCE = 'ab'.repeat(16);

export const asApp = (method: string, path: string, body = ''): Record<string, string> => ({
  'X-Vitrine-Nonce': NONCE,
  'X-Vitrine-Proof': askProofOf(desktopKey(), NONCE, method, path, body),
});
