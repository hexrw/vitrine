// Remote access's logic for the pages (docs/remote.md): what the switch's state says, the pairing
// code as shown and its countdown, a typed code tidied, and whether the page asks who it is.
import type { RemoteCodeState, RemoteDevice, RemoteStatusResponse } from '@shared/types';
import { REMOTE } from './glossary-remote';

/**
 * The Mac's address as Settings shows it to take to a phone: the host name to type (the app adds
 * `https://` itself), and the full address for the Copy button and the QR code.
 */
export function addressParts(address: string): { host: string; full: string } {
  const full = address.trim();
  const host = full.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  return { host, full };
}

/** A code as the Mac shows it: two groups of four, "K7MP-Q4RW". */
export const shownCode = (code: string): string =>
  code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;

/** A code as typed: upper case, only letters and digits, at most 8, a dash after the fourth. */
export function typedCode(input: string): string {
  const bare = input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  return bare.length > 4 ? `${bare.slice(0, 4)}-${bare.slice(4)}` : bare;
}

/** What is left of a code's 5 minutes, "4:51"; null once it is over. */
export function countdown(expiresAt: number, now: number): string | null {
  const left = Math.ceil((expiresAt - now) / 1000);
  if (left <= 0) return null;
  const minutes = Math.floor(left / 60);
  const seconds = left % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * What a shown code has seen: how many wrong codes were typed while it was live. Nothing for no
 * wrong try, an older server, or another code (one shown on another page).
 */
export function codeTries(
  state: RemoteCodeState | null | undefined,
  shown: { expiresAt: number },
): string | null {
  if (!state || state.expiresAt !== shown.expiresAt || state.wrongTries === 0) return null;
  return REMOTE.wrongTries(state.wrongTries);
}

/** The switch's line under its name: on, off, or waiting to go on again after a start. */
export function switchLine(status: RemoteStatusResponse): string {
  if (status.on) return REMOTE.switchOn;
  if (status.waiting) return REMOTE.switchWaiting(status.way);
  return REMOTE.switchOff;
}

/**
 * The numbered steps under the switch while Tailscale is not on this Mac: what the phone needs too
 * is not in the server's sentence. None otherwise, as each other refusal has one thing to do.
 */
export function setupSteps(status: RemoteStatusResponse): readonly string[] {
  return !status.on && status.refusal?.code === 'not-installed' ? REMOTE.setup : [];
}

/** What the owner changes in another program, of which no event tells this page. */
const SET_UP_ELSEWHERE: ReadonlySet<string> = new Set([
  'not-installed',
  'not-running',
  'signed-out',
]);

/**
 * How often Settings reads the status again while it is open, in ms: soon while the way in is
 * waited for; now and then while Tailscale is being set up, so the switch comes alive by itself.
 */
export function statusEvery(status: RemoteStatusResponse | undefined): number | false {
  if (status?.waiting) return 5_000;
  const code = status && !status.on ? status.refusal?.code : undefined;
  return code && SET_UP_ELSEWHERE.has(code) ? 10_000 : false;
}

/** The way in's line: ready, serving, or its refusal with what to do (the steps say it if shown). */
export function wayLine(status: RemoteStatusResponse): string {
  if (status.on) return REMOTE.wayOn(status.way);
  if (status.refusal && setupSteps(status).length > 0) return status.refusal.words;
  if (status.refusal && status.refusal.code !== 'certificates') {
    return [status.refusal.words, status.refusal.todo].filter(Boolean).join(' ');
  }
  return status.ready ? REMOTE.wayReady(status.way) : '';
}

/** Whether On must show the certificate logs' warning first. */
export const needsWarning = (status: RemoteStatusResponse): boolean =>
  !status.on && status.warnCertificates;

/** A device unused this long is let in no more (DEVICE_IDLE_DAYS, src/core/devices.ts). */
const IDLE_MS = 30 * 86_400_000;

/** A device's state in a few words: revoked, expired, or when it was seen and until when it is let in. */
export function deviceLine(
  device: RemoteDevice,
  now: number,
  when: (ms: number) => string,
): string {
  const paired = REMOTE.pairedOn(when(device.pairedAt));
  if (device.revokedAt !== null) return `${paired}, ${REMOTE.revoked(when(device.revokedAt))}`;
  // Which of the two limits comes first: 30 days unused, or 90 days since it was paired.
  const unused = device.expiresAt - (device.lastSeenAt ?? device.pairedAt) >= IDLE_MS;
  if (now >= device.expiresAt) {
    return `${paired}, ${unused ? REMOTE.expired : REMOTE.tooOld}`;
  }
  const seen = device.lastSeenAt === null ? REMOTE.neverSeen : REMOTE.seen(when(device.lastSeenAt));
  const ends = when(device.expiresAt);
  return `${paired}, ${seen}, ${unused ? REMOTE.untilUnused(ends) : REMOTE.until(ends)}`;
}

/** The session a device opened last, and when; null when none, or from an older server. */
export function openedLine(
  device: Pick<RemoteDevice, 'opened'>,
  when: (ms: number) => string,
): string | null {
  const last = device.opened?.[0];
  return last ? REMOTE.lastOpened(last.title, when(last.at)) : null;
}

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
