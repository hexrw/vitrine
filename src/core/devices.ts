// Paired devices: what the gate's check 7 (src/server/gate.ts) finds a remote request's device in,
// and the record of each write a device made. A device holds a random token in a cookie; the store
// keeps only the token's SHA-256, so a copy of the store lets no one in. Nothing pairs a device yet:
// pairing, the device list and Revoke come with remote access's switch (P4); until then these
// functions have no caller but the gate's lookup and their tests.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { type Db, newId } from './db.ts';
import * as t from './schema.ts';

/** A device unused this long is no longer let in; it pairs again at the Mac. */
export const DEVICE_IDLE_DAYS = 30;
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
 * The device a token belongs to, when it is paired, not revoked and was used in the last
 * DEVICE_IDLE_DAYS; null otherwise. Every live device's hash is compared, in constant time and to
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
  const used = found.lastSeenAt ?? found.pairedAt;
  return now - used > DEVICE_IDLE_DAYS * DAY ? null : toDevice(found);
}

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

/** A device's writes, newest first. */
export function deviceActions(db: Db, deviceId: string, limit = 100): DeviceAction[] {
  return db
    .select()
    .from(t.deviceActions)
    .where(eq(t.deviceActions.deviceId, deviceId))
    .orderBy(desc(t.deviceActions.at))
    .limit(limit)
    .all()
    .map(({ id: _id, ...action }) => action);
}

/** The gate's view of the store (src/server/gate.ts, DeviceBook). */
export const deviceBook = (db: Db, now: () => number = Date.now) => ({
  find: (token: string) => findDevice(db, token, now()),
  seen: (id: string) => touchDevice(db, id, now()),
});
