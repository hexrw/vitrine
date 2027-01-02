// Whether a turn is over while a command of the session runs in the background (src/core/turn-end.ts,
// `turnEnded` in src/cli/hosted-status.ts), which a compaction waits for: Claude Code's live file says
// `shell` then, and the end of the transcript decides.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { statusNow, turnEnded } from '../src/cli/hosted-status.ts';
import { type Db, open } from '../src/core/db.ts';
import { createHosted, getHosted, type HostedRow, updateHosted } from '../src/core/hosted.ts';
import { endOfTurn, turnOver } from '../src/core/turn-end.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-turn-end-'));
const LIVE = join(HOME, 'claude', 'sessions');
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
mkdirSync(LIVE, { recursive: true });
const db: Db = open();
const SID = 'aaaaaaaa-0000-4000-8000-000000000001';
const FILE = join(HOME, 'transcript.jsonl');

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const user = (content: unknown, more = {}) => ({ type: 'user', message: { content }, ...more });
const reply = (stop: string | null, content: unknown[] = [{ type: 'text', text: 'Done.' }]) => ({
  type: 'assistant',
  message: { role: 'assistant', stop_reason: stop, content },
});
const RUNS = [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'make' } }];

describe('the end of a transcript', () => {
  test('a finished reply, an error in its place and a summary end the turn', () => {
    expect(turnOver([user('Go'), reply('end_turn')])).toBe(true);
    expect(turnOver([user('Go'), { type: 'assistant', isApiErrorMessage: true }])).toBe(true);
    expect(turnOver([user('Summary', { isCompactSummary: true })])).toBe(true);
    // Without a reason on the reply, the line that says how long the turn took ends it.
    expect(turnOver([reply(null), { type: 'system', subtype: 'turn_duration' }])).toBe(true);
    // A command of Claude Code's own, which nothing answers.
    expect(turnOver([user('<command-name>/model</command-name>')])).toBe(true);
    expect(turnOver([user('<local-command-stdout>Set</local-command-stdout>')])).toBe(true);
  });

  test('a tool that runs, a prompt nobody answered yet and no transcript do not', () => {
    expect(turnOver([user('Go'), reply('tool_use', RUNS)])).toBe(false);
    expect(turnOver([reply('end_turn'), user('One more thing')])).toBe(false);
    expect(turnOver([reply(null)])).toBe(false);
    expect(turnOver([reply(null, RUNS), { subtype: 'turn_duration' }])).toBe(false);
    expect(turnOver([])).toBe(false);
  });
});

describe('how the last turn ended', () => {
  const failed = (error: string, apiError?: string) =>
    endOfTurn([{ type: 'assistant', isApiErrorMessage: true, error, apiError }]).error;

  test('what only the owner can put right, a usage limit, and all else', () => {
    expect(failed('authentication_failed')).toBe('login');
    expect(failed('billing_error')).toBe('billing');
    expect(failed('model_not_found')).toBe('model');
    expect(failed('rate_limit', 'usage_limit_reached')).toBe('limit');
    expect(failed('server_error', 'computer_slept')).toBe('cut');
    expect(failed('constructor')).toBe('cut');
    expect(endOfTurn([reply('end_turn')]).error).toBeNull();
  });

  test('the person stopped it', () => {
    const stopped = [{ type: 'text', text: '[Request interrupted by user for tool use]' }];
    expect(endOfTurn([reply('tool_use', RUNS), user(stopped)]).interrupted).toBe(true);
    expect(endOfTurn([user('Go'), reply('end_turn')])).toEqual({
      over: true,
      at: null,
      error: null,
      interrupted: false,
    });
  });
});

describe('a session with a command in the background', () => {
  const row = (): HostedRow => {
    const made = createHosted(db, { cwd: '/tmp/shop', state: 'running', origin: 'new' });
    updateHosted(db, made.id, { claudeSessionId: SID, pid: process.pid });
    return getHosted(db, made.id) as HostedRow;
  };
  const says = (status: string) =>
    writeFileSync(
      join(LIVE, 'a.json'),
      JSON.stringify({ pid: process.pid, sessionId: SID, cwd: '/tmp/shop', status, startedAt: 1 }),
    );
  const ends = (...entries: unknown[]) =>
    writeFileSync(FILE, entries.map((e) => `${JSON.stringify(e)}\n`).join(''));

  test('its turn is over once its last reply is, though it still reads as working', async () => {
    const session = row();
    says('shell');
    ends(user('Start the server'), reply('end_turn'));
    expect(await statusNow(session)).toBe('busy');
    expect(await turnEnded(session, () => FILE)).toBe(true);
    ends(user('Start the server'), reply('tool_use', RUNS));
    expect(await turnEnded(session, () => FILE)).toBe(false);
    expect(await turnEnded(session, () => null)).toBe(false);
  });

  test('without one the live file alone decides', async () => {
    const session = row();
    ends(user('Go'), reply('end_turn'));
    says('busy');
    expect(await turnEnded(session, () => FILE)).toBe(false);
    says('idle');
    expect(await turnEnded(session, () => null)).toBe(true);
  });
});
