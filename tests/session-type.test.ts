// A session's type, short-living or long-living (docs/long-living.md), where the lists and the linked
// computers hear of it, and who may set it. The commands are in long-cli.test.ts and
// session-cli.test.ts, the routes in long-routes.test.ts.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { makeLong, setMode } from '../src/core/long/memory.ts';
import { getSettings } from '../src/core/settings.ts';
import { ensureSession, listSessions } from '../src/core/store.ts';
import { readRow } from '../src/server/link/heard.ts';
import { MAC_ONLY_SETTINGS, sessionMayChange } from '../src/server/mac-only.ts';
import { sessionRefusal } from '../src/server/owner-table.ts';
import { settingOf } from '../src/shared/settings-registry.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-session-type-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

let db: Db;
beforeAll(() => {
  db = open();
  ensureSession(db, 'keeper', {});
  ensureSession(db, 'brief', {});
});
afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const long = () =>
  listSessions(db)
    .filter((s) => s.long)
    .map((s) => s.id);

describe('a session’s type', () => {
  test('is short-living until its owner changes it, and the cards say which are long-living', () => {
    expect(getSettings(db).longDefault).toBe(false);
    expect(long()).toEqual([]);
    const memory = makeLong(db, { sessionId: 'keeper', hostedId: null }, 'Keep the shop up');
    expect(long()).toEqual(['keeper']);
    expect('long' in (listSessions(db).find((s) => s.id === 'brief') ?? {})).toBe(false);
    setMode(db, memory, 'normal');
    expect(long()).toEqual([]);
  });

  test('a linked computer’s row says it, and nothing else is taken for it', () => {
    const row = { key: 'h:1', path: '/sessions/h1', title: 'Shop', updatedAt: 1 };
    expect(readRow({ ...row, long: true })?.long).toBe(true);
    for (const odd of ['yes', 1, {}, false, undefined])
      expect('long' in (readRow({ ...row, long: odd }) ?? {})).toBe(false);
  });
});

describe('who may set it', () => {
  test('no session, its own or another’s, through the server: the route is the owner’s', () => {
    for (const id of ['keeper', 'brief'])
      expect(sessionRefusal('POST', `/api/sessions/${id}/long/mode`)).not.toBeNull();
  });

  test('the type of new sessions is the owner’s alone, at this computer', () => {
    const def = settingOf('longDefault');
    if (!def) throw new Error('no longDefault');
    expect(def).toMatchObject({ default: false, helper: 'never' });
    expect(def.type === 'boolean' && def.names).toEqual({
      on: 'Long-living',
      off: 'Short-living',
    });
    expect(sessionMayChange(def)).toBe(false);
    expect(MAC_ONLY_SETTINGS.has('longDefault')).toBe(true);
  });
});
