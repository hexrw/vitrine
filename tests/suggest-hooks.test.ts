// The improvements' nudges (src/hooks/improve.ts) through `vitrine hook` as child processes, fed
// what Claude Code sends: the owner's correction (twice at most, an hour apart; never a prompt the
// master typed, teammate or harness text, or a wake-up's own), the same command failing three
// times (once; not a subagent's, not an interrupted one), the end-of-work line (once, with
// `vitrine summary` or a pull request opened); nothing while the owner has improvements off.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { MASTER_FIRST_LINE, MASTER_NOTE, recordSend } from '../src/core/master-sends.ts';
import { setSettings } from '../src/core/settings.ts';
import {
  CORRECTION,
  CORRECTION_NOTE,
  END_NOTE,
  FAILURE_NOTE,
  ownerTyped,
} from '../src/hooks/improve.ts';
import { makeCli } from './run-cli.ts';

// Several child processes per test: more than the default 5 s on a slow machine.
setDefaultTimeout(30_000);

const cli = makeCli('vitrine-suggest-hooks-', 'unused');
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
const REPO = resolve(import.meta.dir, '..');

let db: Db | null = null;
const store$ = () => {
  db ??= open();
  return db;
};
afterAll(() => {
  db?.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

/** Runs a hook with the input Claude Code would send; its additionalContext and event name. */
async function hook(event: string, input: Record<string, unknown>) {
  const r = await cli.run(['hook', event], {
    stdin: JSON.stringify({ cwd: REPO, permission_mode: 'default', ...input }),
    env: { CLAUDE_CODE_SESSION_ID: '', VITRINE_CLASSIFIER_MODEL: 'off' },
  });
  expect(r.code).toBe(0);
  if (!r.out) return { context: '', event: null };
  const out = JSON.parse(r.out) as {
    hookSpecificOutput: { hookEventName: string; additionalContext: string };
  };
  return {
    context: out.hookSpecificOutput.additionalContext,
    event: out.hookSpecificOutput.hookEventName,
  };
}

const prompt = (sid: string, text: string) =>
  hook('prompt', { session_id: sid, hook_event_name: 'UserPromptSubmit', prompt: text });
const failed = (sid: string, command: string, extra: Record<string, unknown> = {}) =>
  hook('post-tool-failure', {
    session_id: sid,
    hook_event_name: 'PostToolUseFailure',
    tool_name: 'Bash',
    tool_input: { command, description: 'x' },
    tool_use_id: 'toolu_01',
    error: 'Exit code 1',
    is_interrupt: false,
    ...extra,
  });
const prOpened = (sid: string) =>
  hook('post-tool', {
    session_id: sid,
    hook_event_name: 'PostToolUse',
    tool_name: 'Bash',
    tool_input: { command: 'gh pr create --fill' },
    tool_response: { stdout: '' },
  });
const summary = (sid: string, text: string) =>
  cli.run(['summary', text], { env: { CLAUDE_CODE_SESSION_ID: sid } });
/** Moves a claim back in time, as if it was taken `ms` ago. */
const age = (sid: string, name: string, ms: number) =>
  writeFileSync(join(cli.home, 'hooks', sid, name), String(Date.now() - ms));
const HOUR = 3_600_000;

describe('the owner corrected the session', () => {
  test('what reads as a correction, and who typed it', () => {
    for (const text of [
      'No, run one file',
      "Don't push to main",
      'You did it again',
      'Why did you open a pull request?',
      'I said one test file per command',
      'Always ask first',
    ]) {
      expect({ text, hit: CORRECTION.test(text) }).toEqual({ text, hit: true });
    }
    for (const text of ['It is not working on the phone', 'Notice the total', 'Add a nonce']) {
      expect({ text, hit: CORRECTION.test(text) }).toEqual({ text, hit: false });
    }
    expect(ownerTyped("Don't", null)).toBe(true);
    expect(ownerTyped("Don't", 'master')).toBe(false);
    expect(ownerTyped("Don't", 'claimed')).toBe(false);
    expect(ownerTyped('<teammate-message>Don’t</teammate-message>', null)).toBe(false);
    expect(ownerTyped('[Vitrine wake-up w-1a2b3c4d · asked by this session] Don’t', null)).toBe(
      false,
    );
    expect(ownerTyped('/clear', null)).toBe(false);
  });

  test('twice at most, an hour apart', async () => {
    const sid = 'improve-correct-1';
    expect((await prompt(sid, 'Please fix the cart totals')).context).not.toContain(
      CORRECTION_NOTE,
    );
    const first = await prompt(sid, 'No, I said one test file per command');
    expect(first).toEqual({ context: CORRECTION_NOTE, event: 'UserPromptSubmit' });
    expect((await prompt(sid, 'Never run the whole folder again')).context).not.toContain(
      CORRECTION_NOTE,
    );
    age(sid, 'improve-correction-1', HOUR + 60_000);
    expect((await prompt(sid, "Don't push to main")).context).toBe(CORRECTION_NOTE);
    age(sid, 'improve-correction-1', 3 * HOUR);
    age(sid, 'improve-correction-2', 2 * HOUR);
    expect((await prompt(sid, 'Stop doing that')).context).not.toContain(CORRECTION_NOTE);
  });

  test('never for what the master typed, teammate or harness text, or a wake-up', async () => {
    const sid = 'improve-correct-2';
    const typed = 'Do not merge it yet, the owner is away';
    recordSend(store$(), {
      actionId: 'a-improve-1',
      sessionId: sid,
      hostedId: 'h-improve-1',
      text: typed,
      now: Date.now(),
    });
    const master = await prompt(sid, typed);
    expect(master.context).toContain(MASTER_NOTE);
    expect(master.context).not.toContain(CORRECTION_NOTE);
    for (const text of [
      `${MASTER_FIRST_LINE}\nDon't do that again`,
      '<teammate-message teammate_id="lead">Don’t run the suite</teammate-message>',
      '<task-notification>Never mind, it stopped</task-notification>',
      '[Vitrine wake-up w-1a2b3c4d · asked by this session at 12:02 · due 14:00]\nDon’t forget',
    ]) {
      expect({ text, said: (await prompt(sid, text)).context.includes(CORRECTION_NOTE) }).toEqual({
        text,
        said: false,
      });
    }
    // None of them used the first place: the owner's own correction still hears it.
    expect((await prompt(sid, "Don't do that again")).context).toBe(CORRECTION_NOTE);
  });
});

describe('the same command failed three times', () => {
  test('once, at the third failure of the same command; an interrupted one does not count', async () => {
    const sid = 'improve-fail-1';
    expect((await failed(sid, 'bun test  tests')).context).toBe('');
    expect((await failed(sid, 'bun test tests', { is_interrupt: true })).context).toBe('');
    expect((await failed(sid, 'bun run lint')).context).toBe('');
    expect((await failed(sid, 'bun test tests')).context).toBe('');
    // Spaces do not make it another command.
    expect(await failed(sid, ' bun test tests ')).toEqual({
      context: FAILURE_NOTE,
      event: 'PostToolUseFailure',
    });
    expect((await failed(sid, 'bun test tests')).context).toBe('');
    for (let n = 0; n < 3; n++) expect((await failed(sid, 'bun run lint')).context).toBe('');
  });

  test("a subagent's failures are not the session's", async () => {
    const sid = 'improve-fail-2';
    for (let n = 0; n < 3; n++) {
      expect((await failed(sid, 'make', { agent_id: 'a1' })).context).toBe('');
    }
    expect((await failed(sid, 'make')).context).toBe('');
  });
});

describe('the end of the work', () => {
  test('once, with the summary; a pull request opened after it says nothing more', async () => {
    const sid = 'improve-end-1';
    const first = await summary(sid, 'Coupons can be removed.');
    expect(first.err).toContain(`vitrine: ${END_NOTE.replace(/^Vitrine: /, '')}\n`);
    expect((await summary(sid, 'Coupons can be removed, again.')).err).not.toContain(
      'suggest the change',
    );
    expect((await prOpened(sid)).context).not.toContain(END_NOTE);
  });

  test('once, with a pull request opened', async () => {
    const sid = 'improve-end-2';
    expect((await prOpened(sid)).context).toContain(END_NOTE);
    expect((await prOpened(sid)).context).not.toContain(END_NOTE);
  });
});

describe('the improvements setting off', () => {
  test('no nudge at all', async () => {
    const sid = 'improve-off-1';
    setSettings(store$(), { improvements: false });
    try {
      expect((await prompt(sid, "Don't do that again")).context).not.toContain(CORRECTION_NOTE);
      for (let n = 0; n < 3; n++) expect((await failed(sid, 'make')).context).toBe('');
      expect((await summary(sid, 'Done.')).err).not.toContain('suggest the change');
      expect((await prOpened(sid)).context).not.toContain(END_NOTE);
    } finally {
      setSettings(store$(), { improvements: true });
    }
  });
});
