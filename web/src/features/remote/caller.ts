// Who this page is, as the server's gate says (GET /api/remote/whoami), asked once before the app
// draws when the page came in over HTTPS (main.tsx). A paired phone sees the app in the simple
// mode; every paired device never sends its terminal's size, and shows Mac-only rows read-only.
import type { RemoteWhoamiResponse } from '@shared/types';
import { linkFor, type SeenLink, type Viewer } from '@/lib/files';
import { ONLY_ON_MAC } from '@/lib/glossary-shell';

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

/**
 * Why an act of the Mac's alone (src/server/mac-only.ts) cannot run here: "Only on the Mac." on a
 * paired device, null at the Mac. A menu's `disabled` takes it as it is; `OnMac` (./on-mac.tsx) puts
 * it in a control's place.
 */
export const onlyOnMac = (): string | null => (isPairedDevice() ? ONLY_ON_MAC : null);

/** The Mac's time zone, on a paired device; undefined at the Mac, whose zone is the page's own. */
export const macZone = (): string | undefined => who?.zone;

/** The paired device this page is, for Settings' This device. */
export const pairedDevice = (): RemoteWhoamiResponse['device'] => who?.device ?? null;

/**
 * A setting a device may never change, on a device: shown read-only, "only on the Mac". Advanced
 * mode's setting is the Mac's own mode; a device has its own choice (features/mode/own-mode-row.tsx).
 */
export const macOnlyHere = (key: string): boolean =>
  isPairedDevice() && (key === 'advancedMode' || (who?.macOnlySettings ?? []).includes(key));

/** Where this page is read, for the links on it (lib/files.ts, linkFor). */
export const viewer = (): Viewer => ({
  remote: isPairedDevice(),
  origin: window.location.origin,
  port: who?.port ?? (Number(window.location.port) || null),
});

/** A link as this page's reader can use it; null when it is not http(s). */
export const linkHere = (url: string | null | undefined): SeenLink | null => linkFor(url, viewer());

/**
 * Opens a link from code: in a new tab, or in place for a page of this Vitrine on a paired
 * device. False when it opens only on the Mac (or is no link), and nothing was opened.
 */
export function openLink(url: string): boolean {
  const link = linkHere(url);
  if (!link?.href) return false;
  if (link.own && isPairedDevice()) window.location.assign(link.href);
  else window.open(link.href, '_blank', 'noopener,noreferrer');
  return true;
}
