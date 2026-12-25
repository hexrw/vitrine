// Inside a Claude Code session a command that writes is about that session alone (namedSession in
// src/cli/common.ts): --session with another one's id is refused, so no allow rule lets a session
// write another's handoff or take back what it scheduled. Commands that only read still name any,
// and the owner at a shell names any for all of them.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Input } from '../src/cli/args.ts';
import { COMMANDS } from '../src/cli/commands.ts';
import { namedSession, READS_ANY } from '../src/cli/common.ts';
import { makeCli } from './run-cli.ts';

// The command runs as a child process, several times a test.
setDefaultTimeout(30_000);

// Their first 8 characters differ: a handoff's file name holds those.
const ME = 'caller-own-session';
const OTHER = 'another-own-session';
const cli = makeCli('vitrine-own-session-', ME);
afterAll(() => rmSync(cli.home, { recursive: true, force: true }));
const work = join(realpathSync(cli.home), 'work');
const handoffs = join(cli.home, 'handoffs');
mkdirSync(work, { recursive: true });

const BASE = { VITRINE_HANDOFF_DIR: handoffs };
/** As the session ME, as the session OTHER, and as the owner at a shell outside any session. */
const asMe = (args: string[], stdin?: string) =>
  cli.run(args, { cwd: work, stdin, env: { ...BASE, CLAUDE_CODE_SESSION_ID: ME } });
const asOther = (args: string[], stdin?: string) =>
  cli.run(args, { cwd: work, stdin, env: { ...BASE, CLAUDE_CODE_SESSION_ID: OTHER } });
const asOwner = (args: string[], stdin?: string) =>
  cli.run(args, { cwd: work, stdin, env: { ...BASE, CLAUDE_CODE_SESSION_ID: '' } });
const HANDOFF = '# Handoff\n\n## Next\n1. Push the branch as it is.\n';
const saved = () =>
  existsSync(handoffs) ? readdirSync(handoffs).filter((name) => name.endsWith('.md')) : [];

let reminder = '';
let suggestion = '';
beforeAll(async () => {
  const reminded = await asOther(['remind', '--in', '2h', 'Read the release notes']);
  expect(reminded.err).toBe('');
  reminder = /Reminder (\S+) set/.exec(reminded.out)?.[1] ?? 'none';
  const suggested = await asOther([
    'suggest',
    'Run the linter on changed files only',
    '--what',
    'the whole tree was linted',
    '--target',
    'project',
  ]);
  expect(suggested.err).toBe('');
  suggestion = /Suggestion (\S+) filed/.exec(suggested.out)?.[1] ?? 'none';
});

describe('namedSession', () => {
  /** Runs it with these variables alone naming a session. */
  function named(env: Record<string, string>, given: string | undefined, reads?: 'card') {
    const names = ['CLAUDE_CODE_SESSION_ID', 'VITRINE_SESSION', 'VITRINE_TERMINAL'];
    const was = names.map((name) => [name, process.env[name]] as const);
    for (const name of names) delete process.env[name];
    Object.assign(process.env, env);
    try {
      return namedSession(new Input('note', { session: given }), reads);
    } finally {
      for (const [name, value] of was) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  }
  const INSIDE = { CLAUDE_CODE_SESSION_ID: 'a' };

  test('inside a session: its own, named or not; another only to read', () => {
    expect(named(INSIDE, undefined)).toBe('a');
    expect(named(INSIDE, 'a')).toBe('a');
    expect(() => named(INSIDE, 'b')).toThrow(/about that session alone, not session b: leave/);
    expect(() => named({ ...INSIDE, VITRINE_SESSION: 'b' }, undefined)).toThrow(
      /unset VITRINE_SESSION/,
    );
    expect(named(INSIDE, 'b', 'card')).toBe('b');
  });

  test('at a shell: whichever is named, or none', () => {
    expect(named({}, 'b')).toBe('b');
    expect(named({ VITRINE_SESSION: 'c' }, undefined)).toBe('c');
    expect(named({}, undefined)).toBeNull();
  });

  test('the reading commands are commands that take --session', () => {
    const takes = COMMANDS.filter((spec) => spec.session).map((spec) => spec.name);
    for (const use of READS_ANY) {
      const name = use.split(' --')[0] ?? use;
      expect(takes).toContain(name === 'suggest list' ? 'suggest' : name);
    }
  });
});

describe('the commands with an allow rule', () => {
  test('refuse another session’s id and leave what it has as it is', async () => {
    const lines: [string[], string?][] = [
      [['compact', '--save-only'], HANDOFF],
      [['compact', 'Keep the open question'], HANDOFF],
      [['compact', '--cancel']],
      [['compact', 'path']],
      [['wake', '--cancel', 'all']],
      [['wake', '--in', '2h', '--remind-owner', 'Check the deploy']],
      [['remind', '--cancel', reminder]],
      [['remind', '--done', reminder]],
      [['suggest', '--withdraw', suggestion]],
      [['suggest', '--edit', suggestion, 'Skip the linter']],
      [['notify', 'All green']],
    ];
    for (const [args, stdin] of lines) {
      const r = await asMe([...args, '--session', OTHER], stdin);
      expect([args, r.code]).toEqual([args, 2]);
      expect(r.err).toContain(`about that session alone, not session ${OTHER}`);
      expect(r.err).toContain('The owner names another session, in their own terminal');
    }
    expect(saved()).toEqual([]);
    expect((await asOther(['remind', '--list'])).out).toContain(reminder);
    expect((await asOther(['suggest', 'list'])).out).toContain(
      '"Run the linter on changed files only"',
    );
  });

  test('--list beside --cancel does not make a cancel a read', async () => {
    const r = await asMe(['remind', '--list', '--cancel', reminder, '--session', OTHER]);
    expect(r.code).toBe(2);
    expect((await asOther(['remind', '--list'])).out).toContain(reminder);
  });

  test('do for the caller what they did, named or not', async () => {
    expect((await asMe(['compact', '--save-only', '--session', ME], HANDOFF)).code).toBe(0);
    expect(saved()).toHaveLength(1);
    expect((await asMe(['compact', '--cancel'])).out).toContain('nothing scheduled');
  });

  test('reading names any session', async () => {
    for (const args of [
      ['card'],
      ['ls'],
      ['verified'],
      ['wake', '--list'],
      ['compact', '--status'],
      ['remind', '--list'],
      ['suggest', 'list'],
    ]) {
      const r = await asMe([...args, '--session', OTHER]);
      expect([args, r.code, r.err]).toEqual([args, 0, '']);
    }
    expect((await asMe(['remind', '--list', '--session', OTHER])).out).toContain(reminder);
  });

  test('the owner at a shell names any session', async () => {
    const kept = await asOwner(['compact', '--save-only', '--session', OTHER], HANDOFF);
    expect(kept.err).toBe('');
    expect(kept.code).toBe(0);
    expect(saved().some((name) => name.endsWith(`-${OTHER.slice(0, 8)}.md`))).toBe(true);
    expect((await asOwner(['suggest', '--withdraw', suggestion, '--session', OTHER])).out).toBe(
      `withdrew ${suggestion}\n`,
    );
    expect((await asOwner(['remind', '--cancel', reminder, '--session', OTHER])).out).toBe(
      `cancelled ${reminder}\n`,
    );
  });
});
