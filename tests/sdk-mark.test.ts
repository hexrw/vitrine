// The mark that Vitrine ran a session through the Agent SDK (src/core/sdk-mark.ts), and what the
// Resume list makes of it once the session's record is gone (src/core/resumable.ts).
import { afterAll, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { createHosted } from '../src/core/hosted.ts';
import { resumableCatalogue } from '../src/core/resumable.ts';
import { markSdkSessions } from '../src/core/sdk-mark.ts';

const before = { home: process.env.VITRINE_HOME, claude: process.env.CLAUDE_CONFIG_DIR };
const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-sdk-mark-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const shop = join(root, 'shop');
mkdirSync(shop, { recursive: true });
const db = open();

const OURS = '11111111-1111-4111-8111-111111111111';
const SCRIPT = '22222222-2222-4222-8222-222222222222';
const TERMINAL = '33333333-3333-4333-8333-333333333333';

function transcript(id: string, text: string, entrypoint: string): void {
  const folder = join(root, 'claude', 'projects', 'shop');
  mkdirSync(folder, { recursive: true });
  const line = {
    type: 'user',
    uuid: crypto.randomUUID(),
    sessionId: id,
    cwd: shop,
    entrypoint,
    timestamp: '2026-03-02T10:00:00.000Z',
    message: { role: 'user', content: text },
  };
  writeFileSync(join(folder, `${id}.jsonl`), `${JSON.stringify(line)}\n`);
}

const marks = () =>
  Object.fromEntries(
    (
      db.sqlite.query('SELECT id, sdk_at AS at FROM sessions').all() as {
        id: string;
        at: number | null;
      }[]
    ).map((r) => [r.id, r.at]),
  );
const held = async (id: string) =>
  (await resumableCatalogue(db)).find((e) => e.session.id === id)?.session.held;

beforeEach(() => {
  db.sqlite.exec('DELETE FROM hosted_sessions; DELETE FROM sessions;');
  for (const id of [OURS, SCRIPT, TERMINAL])
    db.sqlite.query("INSERT INTO sessions (id, status) VALUES (?, 'ended')").run(id);
  createHosted(db, {
    cwd: shop,
    title: null,
    state: 'sleeping',
    origin: 'new',
    backing: 'chat',
    claudeSessionId: OURS,
  });
  createHosted(db, {
    cwd: shop,
    title: null,
    state: 'sleeping',
    origin: 'new',
    claudeSessionId: TERMINAL,
  });
});

afterAll(() => {
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
  if (before.home === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = before.home;
  if (before.claude === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = before.claude;
});

test('a session whose record runs through the Agent SDK is marked, once', () => {
  expect(markSdkSessions(db, 1000)).toEqual([OURS]);
  expect(marks()).toEqual({ [OURS]: 1000, [SCRIPT]: null, [TERMINAL]: null });
  expect(markSdkSessions(db, 2000)).toEqual([]);
  expect(marks()[OURS]).toBe(1000);
});

test('moved to a terminal and taken off the list, it keeps the mark', () => {
  markSdkSessions(db, 1000);
  db.sqlite.exec("UPDATE hosted_sessions SET backing = 'terminal'");
  expect(markSdkSessions(db, 2000)).toEqual([]);
  db.sqlite.exec('DELETE FROM hosted_sessions');
  expect(marks()[OURS]).toBe(1000);
});

test('off the list, Resume offers it; a script’s stays held back', async () => {
  transcript(OURS, 'Fix the cart total', 'sdk-ts');
  transcript(SCRIPT, 'Classify this session', 'sdk-ts');
  transcript(TERMINAL, 'Speed up search', 'cli');
  expect(await held(OURS)).toBe('hosted');
  db.sqlite.exec('DELETE FROM hosted_sessions');
  // Before the mark it reads as a script's.
  expect(await held(OURS)).toBe('print');
  db.sqlite.query('UPDATE sessions SET sdk_at = 1000 WHERE id = ?').run(OURS);
  expect(await held(OURS)).toBeNull();
  expect(await held(TERMINAL)).toBeNull();
  expect(await held(SCRIPT)).toBe('print');
});
