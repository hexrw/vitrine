// Paired devices (src/core/devices.ts): the store the gate's check 7 looks a remote request's
// cookie up in. Only the token's hash is kept; a revoked, unknown or long-unused device is no one.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import {
  createDevice,
  DEVICE_DAYS,
  DEVICE_IDLE_DAYS,
  deviceActions,
  deviceBook,
  deviceOpenings,
  findDevice,
  listDevices,
  OPENINGS_KEPT,
  recordDeviceAction,
  recordDeviceOpening,
  revokeDevice,
  SAME_VISIT_MS,
  SEEN_EVERY_MS,
  sessionOfPath,
  tokenHash,
  touchDevice,
} from '../src/core/devices.ts';
import { createHosted } from '../src/core/hosted.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-devices-'));
const before = process.env.VITRINE_HOME;
process.env.VITRINE_HOME = HOME;
const db = open();
const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

afterAll(() => {
  db.sqlite.close();
  if (before === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = before;
  rmSync(HOME, { recursive: true, force: true });
});

describe('paired devices', () => {
  test('pairing returns the token once; the store keeps only its hash', () => {
    const { device, token } = createDevice(db, {
      name: ' Phone, Safari ',
      login: 'owner@example.com',
      now: NOW,
    });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(device).toMatchObject({ name: 'Phone, Safari', login: 'owner@example.com' });
    const row = db.sqlite
      .query('SELECT token_hash AS hash FROM devices WHERE id = ?')
      .get(device.id) as { hash: string };
    expect(row.hash).toBe(tokenHash(token));
    expect(row.hash).not.toContain(token);
    // Nowhere in the store, in any column of any row.
    const dump = JSON.stringify(db.sqlite.query('SELECT * FROM devices').all());
    expect(dump).not.toContain(token);
  });

  test('found by its token; not by another, an empty one or its hash', () => {
    const { device, token } = createDevice(db, {
      name: 'Tablet',
      login: 'owner@example.com',
      now: NOW,
    });
    expect(findDevice(db, token, NOW)?.id).toBe(device.id);
    expect(findDevice(db, `${token}x`, NOW)).toBeNull();
    expect(findDevice(db, '', NOW)).toBeNull();
    expect(findDevice(db, tokenHash(token), NOW)).toBeNull();
  });

  test('revoked: no longer found, and revoking twice says so', () => {
    const { device, token } = createDevice(db, {
      name: 'Old phone',
      login: 'owner@example.com',
      now: NOW,
    });
    expect(revokeDevice(db, device.id, NOW + 1)).toBe(true);
    expect(findDevice(db, token, NOW + 2)).toBeNull();
    expect(revokeDevice(db, device.id, NOW + 3)).toBe(false);
    expect(listDevices(db).find((d) => d.id === device.id)?.revokedAt).toBe(NOW + 1);
  });

  test(`unused for ${DEVICE_IDLE_DAYS} days: no longer found; seen keeps it`, () => {
    const { device, token } = createDevice(db, {
      name: 'Laptop',
      login: 'owner@example.com',
      now: NOW,
    });
    const later = NOW + (DEVICE_IDLE_DAYS + 1) * DAY;
    expect(findDevice(db, token, later)).toBeNull();
    touchDevice(db, device.id, NOW + 20 * DAY);
    expect(findDevice(db, token, later)?.id).toBe(device.id);
  });

  test(`paired ${DEVICE_DAYS} days ago: no longer found, however much it is used`, () => {
    const { device, token } = createDevice(db, {
      name: 'Daily phone',
      login: 'owner@example.com',
      now: NOW,
    });
    touchDevice(db, device.id, NOW + (DEVICE_DAYS - 1) * DAY);
    expect(findDevice(db, token, NOW + DEVICE_DAYS * DAY)?.id).toBe(device.id);
    expect(findDevice(db, token, NOW + DEVICE_DAYS * DAY + 1)).toBeNull();
  });

  test('last seen is written at most once a minute', () => {
    const { device } = createDevice(db, { name: 'Watch', login: 'owner@example.com', now: NOW });
    const seen = () => listDevices(db).find((d) => d.id === device.id)?.lastSeenAt;
    touchDevice(db, device.id, NOW + 1000);
    expect(seen()).toBe(NOW + 1000);
    touchDevice(db, device.id, NOW + 1000 + SEEN_EVERY_MS - 1);
    expect(seen()).toBe(NOW + 1000);
    touchDevice(db, device.id, NOW + 1000 + SEEN_EVERY_MS);
    expect(seen()).toBe(NOW + 1000 + SEEN_EVERY_MS);
  });

  test("the gate's book: find and seen, on the store's clock", () => {
    const { device, token } = createDevice(db, { name: 'Book', login: 'owner@example.com' });
    const book = deviceBook(db);
    expect(book.find(token)).toMatchObject({ id: device.id, login: 'owner@example.com' });
    book.seen(device.id);
    expect(listDevices(db).find((d) => d.id === device.id)?.lastSeenAt).toBeNumber();
    expect(book.find('nope')).toBeNull();
  });
});

describe("a device's writes", () => {
  test('recorded with the device, the session the path names and the status, newest first', () => {
    const { device } = createDevice(db, { name: 'Writer', login: 'owner@example.com', now: NOW });
    const path = '/api/hosted-sessions/abc-123/chat/prompt';
    recordDeviceAction(db, {
      deviceId: device.id,
      at: NOW,
      method: 'POST',
      path,
      sessionId: sessionOfPath(path),
      status: 200,
    });
    recordDeviceAction(db, {
      deviceId: device.id,
      at: NOW + 1,
      method: 'PATCH',
      path: '/api/settings',
      sessionId: sessionOfPath('/api/settings'),
      status: 403,
    });
    expect(deviceActions(db, device.id)).toEqual([
      {
        deviceId: device.id,
        at: NOW + 1,
        method: 'PATCH',
        path: '/api/settings',
        sessionId: null,
        status: 403,
      },
      { deviceId: device.id, at: NOW, method: 'POST', path, sessionId: 'abc-123', status: 200 },
    ]);
  });

  test('the sessions it opened: terminal and chat, by title, newest first; a reconnect is one visit', () => {
    const { device } = createDevice(db, { name: 'Opener', login: 'owner@example.com', now: NOW });
    const claude = 'c0ffee00-0000-4000-8000-0000000000aa';
    const hosted = createHosted(db, {
      cwd: '/Users/me/code/shop',
      title: 'Cart total',
      claudeSessionId: claude,
      state: 'running',
      origin: 'new',
    });
    const chat = (at: number) =>
      recordDeviceOpening(db, { deviceId: device.id, sessionId: claude, view: 'chat', at });
    recordDeviceOpening(db, {
      deviceId: device.id,
      sessionId: hosted.id,
      view: 'terminal',
      at: NOW,
    });
    chat(NOW + 1);
    chat(NOW + SAME_VISIT_MS);
    chat(NOW + 1 + SAME_VISIT_MS);
    expect(deviceOpenings(db, device.id)).toEqual([
      { at: NOW + 1 + SAME_VISIT_MS, view: 'chat', sessionId: claude, title: 'Cart total' },
      { at: NOW + 1, view: 'chat', sessionId: claude, title: 'Cart total' },
      { at: NOW, view: 'terminal', sessionId: hosted.id, title: 'Cart total' },
    ]);
    // A terminal is a write, and stays among them; reading a chat is not.
    expect(deviceActions(db, device.id).map((a) => `${a.method} ${a.path}`)).toEqual([
      `WS /api/hosted-sessions/${hosted.id}/terminal`,
    ]);
  });

  test(`the last ${OPENINGS_KEPT} opened are kept for each device, its writes all`, () => {
    const names = ['One', 'Two'] as const;
    const [one, two] = names.map(
      (name) => createDevice(db, { name, login: 'owner@example.com', now: NOW }).device.id,
    ) as [string, string];
    const terminal = (deviceId: string, n: number) =>
      recordDeviceOpening(db, { deviceId, sessionId: `gone-${n}`, view: 'terminal', at: NOW + n });
    terminal(two, 0);
    recordDeviceAction(db, {
      deviceId: one,
      at: NOW,
      method: 'POST',
      path: '/api/remote/pair',
      sessionId: null,
      status: 200,
    });
    for (let n = 0; n < OPENINGS_KEPT + 5; n++) terminal(one, n);
    const kept = deviceOpenings(db, one);
    expect(kept).toHaveLength(OPENINGS_KEPT);
    // A session no longer in the store shows by its id.
    expect(kept[0]).toMatchObject({
      sessionId: `gone-${OPENINGS_KEPT + 4}`,
      title: `gone-${OPENINGS_KEPT + 4}`.slice(0, 8),
    });
    expect(kept.at(-1)?.sessionId).toBe('gone-5');
    expect(deviceOpenings(db, two)).toHaveLength(1);
    expect(deviceActions(db, one).some((a) => a.method === 'POST')).toBe(true);
  });

  test('the session a path names', () => {
    expect(sessionOfPath('/api/sessions/s1/viewed')).toBe('s1');
    expect(sessionOfPath('/api/hosted-sessions/h1')).toBe('h1');
    expect(sessionOfPath('/api/hosted-sessions/a%20b/stop')).toBeNull();
    expect(sessionOfPath('/api/inbox')).toBeNull();
  });
});
