// The guard of heavy test files in a real `bun test` (docs/testing.md, "Heavy test files"): a small
// repository with this one's bunfig.toml and guard, a light test and one that opens a port, and a
// Vitrine folder whose slot is free, held by another session or held by the one that runs.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSlotDb } from '../src/core/slot.ts';
import { ROOT } from './heavy.ts';
import { child } from './run-cli.ts';

const TEMP = mkdtempSync(join(tmpdir(), 'vitrine-heavy-guard-'));
const REPO = join(TEMP, 'repo');
const SLOT = join(TEMP, 'home/slot');

const LIGHT = `import { expect, test } from 'bun:test';
test('light ran', () => expect(1).toBe(1));
`;
const HEAVY = `import { expect, test } from 'bun:test';
test('heavy ran', () => {
  const server = Bun.serve({ port: 0, fetch: () => new Response('') });
  expect(server.port).toBeGreaterThan(0);
  server.stop(true);
});
`;

/** Runs `bun test` there as the session `mine`; both streams as one text. */
async function bunTest(files: string[], env: Record<string, string> = {}) {
  const ran = await child([process.execPath, 'test', ...files], {
    cwd: REPO,
    env: {
      HOME: TEMP,
      PATH: '/usr/bin:/bin',
      VITRINE_HOME: join(TEMP, 'home'),
      CLAUDE_CODE_SESSION_ID: 'mine',
      ...env,
    },
  });
  return { code: ran.code, said: ran.out + ran.err };
}

function hold(session: string | null): void {
  const db = openSlotDb(SLOT);
  db.exec('DELETE FROM holds');
  if (session) {
    db.query(
      `INSERT INTO holds (slot, session, label, phrase, command, acquired_at, last_active)
       VALUES (1, ?, 'a session', 'a build', 'bun run build', 1, 1)`,
    ).run(session);
  }
  db.close();
}

beforeAll(() => {
  mkdirSync(join(REPO, 'tests'), { recursive: true });
  mkdirSync(SLOT, { recursive: true });
  const copied = [
    'bunfig.toml',
    'tests/heavy.ts',
    'tests/heavy-preload.ts',
    'tests/own-environment.ts',
  ];
  for (const file of copied) {
    copyFileSync(join(ROOT, file), join(REPO, file));
  }
  writeFileSync(join(REPO, 'tests/a-light.test.ts'), LIGHT);
  writeFileSync(join(REPO, 'tests/heavy.test.ts'), HEAVY);
  writeFileSync(join(SLOT, 'config.json'), JSON.stringify({ enabled: true }));
});
afterAll(() => rmSync(TEMP, { recursive: true, force: true }));

describe('bun test with the guard', () => {
  test('a light file runs without the slot', async () => {
    hold(null);
    const { code, said } = await bunTest(['tests/a-light.test.ts']);
    expect(said).toContain('1 pass');
    expect(code).toBe(0);
  });

  test('a heavy one is refused while the slot is free or another session holds it', async () => {
    for (const session of [null, 'another']) {
      hold(session);
      const { code, said } = await bunTest(['tests/heavy.test.ts']);
      expect(said).toContain('tests/heavy.test.ts was not run');
      expect(said).toContain('vitrine slot acquire');
      expect(said).not.toContain('1 pass');
      expect(code).toBe(1);
    }
  }, 30_000);

  test('a run of several files is refused at the heavy one', async () => {
    hold(null);
    const { code, said } = await bunTest(['tests']);
    expect(said).toContain('tests/heavy.test.ts was not run');
    expect(code).toBe(1);
  });

  test('a slot that cannot be read: refused after a few tries, with why', async () => {
    hold(null);
    for (const end of ['-wal', '-shm']) rmSync(join(SLOT, `slot.db${end}`), { force: true });
    writeFileSync(join(SLOT, 'slot.db'), 'no database '.repeat(50));
    const { code, said } = await bunTest(['tests/heavy.test.ts']);
    expect(said).toContain('could not be read, in 5 tries: file is not a database');
    expect(code).toBe(1);
    expect((await bunTest(['tests/a-light.test.ts'])).code).toBe(0);
  }, 30_000);

  test('it runs once this session holds the slot, in CI, and with the override', async () => {
    hold('mine');
    expect((await bunTest(['tests'])).said).toContain('2 pass');
    hold(null);
    expect((await bunTest(['tests/heavy.test.ts'], { CI: 'true' })).code).toBe(0);
    expect((await bunTest(['tests/heavy.test.ts'], { VITRINE_SLOT: 'light' })).code).toBe(0);
  }, 30_000);
});
