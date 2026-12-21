// Who this page is, as the server's gate says (GET /api/remote/whoami), asked once before the app
// draws when the page came in over HTTPS (main.tsx). A paired device sees the app in the simple
// mode at phone width, never sends its terminal's size, and shows Mac-only rows read-only.
import type { RemoteWhoamiResponse } from '@shared/types';

let who: RemoteWhoamiResponse | null = null;

/** The server's answer, kept for the page's life; null when not asked or not answered. */
export function setWho(next: RemoteWhoamiResponse | null): void {
  who = next;
}

/** Asks the server who this page is; null when it does not answer as expected. */
export async function askWho(): Promise<RemoteWhoamiResponse | null> {
  try {
    const res = await fetch('/api/remote/whoami', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as RemoteWhoamiResponse;
    return typeof body?.caller === 'string' ? body : null;
  } catch {
    return null;
  }
}

/** This page is a paired device's, through remote access. */
export const isPairedDevice = (): boolean => who?.caller === 'device';

/** The paired device this page is, for Settings' This device. */
export const pairedDevice = (): RemoteWhoamiResponse['device'] => who?.device ?? null;

/** A setting a device may never change, on a device: shown read-only, "only on the Mac". */
export const macOnlyHere = (key: string): boolean =>
  isPairedDevice() && (who?.macOnlySettings ?? []).includes(key);
