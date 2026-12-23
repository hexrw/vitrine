// Paired devices: what the gate's check 7 (src/server/gate.ts) finds a remote request's device in,
// and the record of each write a device made and each session it opened. A device holds a random token in a cookie; the store
// keeps only the token's SHA-256, so a copy of the store lets no one in. Pairing, the device list
// and Revoke are remote access's routes (src/server/remote/routes.ts).
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import { sessionTitle } from '../shared/session-title.ts';
import type { RemoteDeviceOpening } from '../shared/types.ts';
import { atomic, type Db, newId } from './db.ts';
import { givenTitleOf } from './given-titles.ts';
import { listHosted } from './hosted.ts';
import * as t from './schema.ts';

/** A device unused this long is no longer let in; it pairs again at the Mac. */
export const DEVICE_IDLE_DAYS = 30;
/** A device is let in this long after it was paired, however much it is used: its cookie's life. */
export const DEVICE_DAYS = 90;
/** "Last seen" is written at most this often for one device. */
export const SEEN_EVERY_MS = 60_000;
const DAY = 86_400_000;

export interface Device {
  id: string;
  name: string;
  login: string;
  pairedAt: number;
  lastSeenAt: number | null;
  revokedAt: number | null;
}

/** The SHA-256 of a token, hex: what the store keeps. */
export const tokenHash = (token: string): string =>
  createHash('sha256').update(token, 'utf8').digest('hex');

const toDevice = (row: typeof t.devices.$inferSelect): Device => ({
  id: row.id,
  name: row.name,
  login: row.login,
  pairedAt: row.pairedAt,
  lastSeenAt: row.lastSeenAt,
  revokedAt: row.revokedAt,
});

/** Pairs a device: its row, and its token, which is returned once and never stored. */
export function createDevice(
  db: Db,
  { name, login, now = Date.now() }: { name: string; login: string; now?: number },
): { device: Device; token: string } {
  const token = randomBytes(32).toString('base64url');
  const row = {
    id: newId(),
    name: name.trim().slice(0, 80) || 'Device',
    login,
    tokenHash: tokenHash(token),
    pairedAt: now,
    lastSeenAt: null,
    revokedAt: null,
  };
  db.insert(t.devices).values(row).run();
  return { device: toDevice(row), token };
}

/**
 * The device a token belongs to, when it was paired in the last DEVICE_DAYS, is not revoked and
 * was used in the last DEVICE_IDLE_DAYS; null otherwise. Every live device's hash is compared, in constant time and to
 * the end, so the time taken says nothing about which hash, or how much of one, matched.
 */
export function findDevice(db: Db, token: string, now = Date.now()): Device | null {
  if (!token) return null;
  const given = Buffer.from(tokenHash(token), 'hex');
  let found: typeof t.devices.$inferSelect | null = null;
  for (const row of db.select().from(t.devices).where(isNull(t.devices.revokedAt)).all()) {
    const stored = Buffer.from(row.tokenHash, 'hex');
    const same = stored.byteLength === given.byteLength && timingSafeEqual(stored, given);
    if (same && found === null) found = row;
  }
  if (!found) return null;
  return now > deviceExpiresAt(found) ? null : toDevice(found);
}

/** When a device is let in no more unless it is seen again: unused too long, or paired too long ago. */
export const deviceExpiresAt = (d: Pick<Device, 'pairedAt' | 'lastSeenAt'>): number =>
  Math.min((d.lastSeenAt ?? d.pairedAt) + DEVICE_IDLE_DAYS * DAY, d.pairedAt + DEVICE_DAYS * DAY);

/** Notes a device was seen now: written at most once a minute. */
export function touchDevice(db: Db, id: string, now = Date.now()): void {
  const row = db.select().from(t.devices).where(eq(t.devices.id, id)).get();
  if (!row || (row.lastSeenAt !== null && now - row.lastSeenAt < SEEN_EVERY_MS)) return;
  db.update(t.devices).set({ lastSeenAt: now }).where(eq(t.devices.id, id)).run();
}

/** Revokes a device: its cookie no longer lets it in. False when there is no such live device. */
export function revokeDevice(db: Db, id: string, now = Date.now()): boolean {
  const done = db
    .update(t.devices)
    .set({ revokedAt: now })
    .where(and(eq(t.devices.id, id), isNull(t.devices.revokedAt)))
    .run();
  return done.changes > 0;
}

/** Every device, the most recently paired first, revoked ones included. */
export function listDevices(db: Db): Device[] {
  return db.select().from(t.devices).orderBy(desc(t.devices.pairedAt)).all().map(toDevice);
}

export interface DeviceAction {
  deviceId: string;
  at: number;
  method: string;
  path: string;
  sessionId: string | null;
  status: number | null;
}

/** The session a path names: /api/sessions/<id>/... or /api/hosted-sessions/<id>/... */
export function sessionOfPath(path: string): string | null {
  const match = /^\/api\/(?:hosted-)?sessions\/([^/]+)/.exec(path);
  if (!match?.[1]) return null;
  try {
    const id = decodeURIComponent(match[1]);
    return /^[\w.-]{1,128}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** Records a write a device made: what, on which session, and the status it was answered. */
export function recordDeviceAction(db: Db, action: DeviceAction): void {
  db.insert(t.deviceActions)
    .values({ id: newId(), ...action })
    .run();
}

/** A device's writes, newest first; a terminal it opened is one of them, a chat it read is not. */
export function deviceActions(db: Db, deviceId: string, limit = 100): DeviceAction[] {
  return db
    .select()
    .from(t.deviceActions)
    .where(and(eq(t.deviceActions.deviceId, deviceId), ne(t.deviceActions.method, 'GET')))
    .orderBy(desc(t.deviceActions.at))
    .limit(limit)
    .all()
    .map(({ id: _id, ...action }) => action);
}

/** The sessions a device opened, newest first, that are kept for each device. */
export const OPENINGS_KEPT = 20;
/** A chat's stream opened again this soon is the same visit: the page reconnected. */
export const SAME_VISIT_MS = 60_000;

/** A session's views a device opens, each as its record holds it: the terminal's WebSocket, the chat's stream. */
const OPENED = {
  terminal: {
    method: 'WS',
    status: 101,
    path: (id: string) => `/api/hosted-sessions/${id}/terminal`,
  },
  chat: { method: 'GET', status: 200, path: (id: string) => `/api/sessions/${id}/chat/events` },
} as const;

const isOpening = or(
  and(eq(t.deviceActions.method, 'WS'), eq(t.deviceActions.status, OPENED.terminal.status)),
  eq(t.deviceActions.method, 'GET'),
);

const openings = (db: Db, deviceId: string) =>
  db
    .select()
    .from(t.deviceActions)
    .where(and(eq(t.deviceActions.deviceId, deviceId), isOpening))
    .orderBy(desc(t.deviceActions.at))
    .all();

/** Records that a device opened a session's terminal or chat; its last OPENINGS_KEPT are kept. */
export function recordDeviceOpening(
  db: Db,
  {
    deviceId,
    sessionId,
    view,
    at = Date.now(),
  }: { deviceId: string; sessionId: string; view: keyof typeof OPENED; at?: number },
): void {
  const { method, status, path } = OPENED[view];
  atomic(db, () => {
    const before = openings(db, deviceId);
    const again = before.find((o) => o.method === method && o.sessionId === sessionId);
    if (view === 'chat' && again && at - again.at < SAME_VISIT_MS) return;
    recordDeviceAction(db, { deviceId, at, method, path: path(sessionId), sessionId, status });
    const past = before.slice(OPENINGS_KEPT - 1).map((o) => o.id);
    if (past.length > 0) {
      db.delete(t.deviceActions).where(inArray(t.deviceActions.id, past)).run();
    }
  });
}

/** The sessions a device opened last, newest first, by their titles as the pages show them. */
export function deviceOpenings(db: Db, deviceId: string): RemoteDeviceOpening[] {
  const opened = openings(db, deviceId).slice(0, OPENINGS_KEPT);
  if (opened.length === 0) return [];
  const hosted = listHosted(db);
  return opened.map((o) => {
    const id = o.sessionId ?? '';
    const record = hosted.find((h) => h.id === id || h.claudeSessionId === id);
    const claude = record?.claudeSessionId ?? id;
    const row = db
      .select({ name: t.sessions.name, cwd: t.sessions.cwd })
      .from(t.sessions)
      .where(eq(t.sessions.id, claude))
      .get();
    return {
      at: o.at,
      view: o.method === OPENED.chat.method ? 'chat' : 'terminal',
      sessionId: id,
      title: sessionTitle({
        id,
        givenTitle: givenTitleOf(db, claude) ?? record?.title ?? null,
        name: row?.name ?? null,
        cwd: row?.cwd ?? record?.cwd ?? null,
      }),
    };
  });
}

/** The gate's view of the store (src/server/gate.ts, DeviceBook). */
export const deviceBook = (db: Db, now: () => number = Date.now) => ({
  find: (token: string) => findDevice(db, token, now()),
  seen: (id: string) => touchDevice(db, id, now()),
});
