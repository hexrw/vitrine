// Who sends the system notifications (src/server/desktop-lease.ts): a daemon that reads the store
// at each notice, as every build of it does, falls silent while the desktop app says it notifies
// and speaks again when the app says so, goes quiet or its server stops; the owner's switches; and
// the value chosen before there was a second one to choose, taken over once.

import { Database } from 'bun:sqlite';
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MIGRATIONS, open } from '../src/core/db.ts';
import {
  getSettings,
  letDaemonNotify,
  parseSettingsPatch,
  resetSettings,
  SettingsError,
  setSettings,
} from '../src/core/settings.ts';
import { Notifier } from '../src/daemon/notify.ts';
import { DesktopLease, LEASE_MS } from '../src/server/desktop-lease.ts';

const dir = mkdtempSync(join(tmpdir(), 'vl-'));
process.env.VITRINE_HOME = join(dir, 'data');
process.env.VITRINE_NOTIFY_LOG = join(dir, 'notices');
const db = open();
let now = 1_000_000;
let lease = new DesktopLease(db, () => now);
afterAll(() => {
  lease.stop();
  db.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  lease.stop();
  resetSettings(db, null);
  letDaemonNotify(db, true);
  lease = new DesktopLease(db, () => now);
});

// The daemon's own connection to the store and the line it asks at each notice, spelled out: one
// started from an earlier build does this, whatever this build's settings are called.
const daemon = new Database(join(dir, 'data', 'vitrine.db'), { readonly: true });
afterAll(() => daemon.close());
const row = daemon.query("SELECT value FROM settings WHERE key = 'sessionNotifications'");
let session = 0;
const speaks = () => {
  const said = row.get() as { value: string } | null;
  const notifier = new Notifier(() => (said ? JSON.parse(said.value) !== false : true));
  return notifier.notify({ session: `s${++session}`, title: 'Bake needs you', body: 'npm test' });
};

test('silent while the app notifies, and heard again when it no longer does', () => {
  expect(speaks()).toBe(true);
  lease.take(true);
  expect(speaks()).toBe(false);
  lease.take(false);
  expect(speaks()).toBe(true);
  expect(readFileSync(join(dir, 'notices'), 'utf8').trim().split('\n')).toHaveLength(2);
});

test('heard again when the app goes quiet, 75 seconds after its last word', () => {
  lease.take(true);
  now += LEASE_MS - 1;
  lease.settle();
  expect(speaks()).toBe(false);
  lease.take(true);
  now += LEASE_MS - 1;
  lease.settle();
  expect(speaks()).toBe(false);
  now += 1;
  lease.settle();
  expect(speaks()).toBe(true);
});

test('heard again once the server stops, and the app’s next word does not change that', () => {
  lease.take(true);
  lease.stop();
  expect(speaks()).toBe(true);
  lease.take(true);
  expect(speaks()).toBe(true);
});

test('put right at the start, after a server that was cut off', () => {
  lease.take(true);
  // The next server, on the store as that one left it.
  const next = new DesktopLease(db, () => now);
  expect(speaks()).toBe(false);
  next.settle();
  expect(speaks()).toBe(true);
  next.stop();
});

test('the owner’s switch off silences both, and no lease nor stop turns the daemon on', () => {
  setSettings(db, { systemNotifications: false });
  expect(speaks()).toBe(false);
  lease.take(true);
  lease.take(false);
  expect(speaks()).toBe(false);
  lease.stop();
  expect(speaks()).toBe(false);
  // Turned on by the command, with no server to say so.
  setSettings(db, { systemNotifications: true });
  expect(speaks()).toBe(true);
});

test('with the app’s own switch off its lease counts for nothing', () => {
  lease.take(true);
  setSettings(db, { desktopNotifications: false });
  lease.settle();
  expect(speaks()).toBe(true);
  setSettings(db, { desktopNotifications: true });
  lease.settle();
  expect(speaks()).toBe(false);
});

test('whether the daemon notifies is no setting: not listed, set or reset', () => {
  letDaemonNotify(db, false);
  expect(() => parseSettingsPatch({ sessionNotifications: true })).toThrow(SettingsError);
  resetSettings(db, ['theme']);
  expect(getSettings(db).sessionNotifications).toBe(false);
});

test('the value chosen before is taken over once, and none is made of a default', () => {
  const step = MIGRATIONS.find((m) => typeof m === 'string' && m.includes("'systemNotifications'"));
  if (typeof step !== 'string') throw new Error('no such step');
  const chosen = () =>
    db.sqlite.query("SELECT value FROM settings WHERE key = 'systemNotifications'").get();
  db.sqlite.exec("DELETE FROM settings WHERE key LIKE 's%Notifications'");
  db.sqlite.exec(step);
  expect(chosen()).toBeNull();
  db.sqlite.exec("INSERT INTO settings VALUES ('sessionNotifications', 'false', 1)");
  db.sqlite.exec(step);
  expect(chosen()).toEqual({ value: 'false' });
  expect(getSettings(db).systemNotifications).toBe(false);
  // Once: what the owner chooses afterwards stays, whatever the daemon's row says by then.
  setSettings(db, { systemNotifications: true });
  letDaemonNotify(db, false);
  db.sqlite.exec(step);
  expect(chosen()).toEqual({ value: 'true' });
  db.sqlite.exec("DELETE FROM settings WHERE key LIKE 's%Notifications'");
  db.sqlite.exec("INSERT INTO settings VALUES ('sessionNotifications', 'true', 1)");
  db.sqlite.exec(step);
  expect(chosen()).toEqual({ value: 'true' });
});

describe('whether the app runs', () => {
  test('it says so with every word of its notifications, for 75 seconds, until it quits', () => {
    now = 1_000_000;
    const app = new DesktopLease(db, () => now);
    expect(app.open()).toBe(false);
    app.take(false);
    expect(app.open()).toBe(true);
    expect(app.held()).toBe(false);
    now += LEASE_MS;
    expect(app.open()).toBe(false);
    app.take(true);
    app.take(false);
    app.closed();
    expect(app.open()).toBe(false);
    app.stop();
  });
});

test('silent from the start to the end of a server that sends them itself, app or none', () => {
  lease.stop();
  const tells = new DesktopLease(db, () => now, true);
  tells.settle();
  expect(speaks()).toBe(false);
  tells.take(true);
  tells.take(false);
  expect(speaks()).toBe(false);
  tells.stop();
  expect(speaks()).toBe(true);
});

test('says which app notifies: one that shows what the server makes, an older one, or none', () => {
  expect(lease.app()).toBeNull();
  lease.take(true);
  expect(lease.app()).toBe('older');
  lease.take(true, true);
  expect(lease.app()).toBe('rich');
  lease.take(false, true);
  expect(lease.app()).toBeNull();
});
