// `vitrine instructions`: what a session is told and how long that is, and the way back to the
// block in CLAUDE.md, which only the owner takes. Runs the command, on temporary folders.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { textFlags, textOf } from '../src/core/instructions/compose.ts';
import { makeCli } from './run-cli.ts';

setDefaultTimeout(30_000);

const cli = makeCli('vitrine-instructions-', 'told-here');
afterAll(() => rmSync(cli.home, { recursive: true, force: true }));
const DEFAULTS = textFlags({}, false);
const memory = join(cli.claude, 'CLAUDE.md');
/** The owner at a shell, outside any session. */
const owner = { CLAUDE_CODE_SESSION_ID: '', VITRINE_TERMINAL: '', VITRINE_SESSION: '' };
const run = (args: string[], env: Record<string, string> = owner) =>
  cli.run(['instructions', ...args], { env });

describe('vitrine instructions', () => {
  test('prints each text as it is given, its size apart', async () => {
    const rules = await run([]);
    expect(rules.out.trimEnd()).toBe(textOf('full', DEFAULTS));
    expect(rules.err).toMatch(/a session Vitrine runs: full, \d+ characters, about \d+ tokens/);
    expect((await run(['--outside'])).out.trimEnd()).toBe(textOf('pointer', DEFAULTS));
    expect((await run(['--subagent'])).out.trimEnd()).toBe(textOf('subagent', DEFAULTS));
    // Inside a session: what that one is told.
    const outside = { ...owner, CLAUDE_CODE_SESSION_ID: 'told-here' };
    expect((await run([], outside)).out.trimEnd()).toBe(textOf('pointer', DEFAULTS));
    const hosted = { ...outside, VITRINE_TERMINAL: 'some-terminal' };
    expect((await run([], hosted)).out.trimEnd()).toBe(textOf('full', DEFAULTS));
  });

  test('a session may not move the text into the owner’s file', async () => {
    for (const flag of ['--as-block', '--as-hook']) {
      const ran = await run([flag], { ...owner, CLAUDE_CODE_SESSION_ID: 'told-here' });
      expect(ran.code).toBe(2);
      expect(ran.err).toContain('only the owner changes');
    }
    expect(existsSync(memory)).toBe(false);
  });

  test('--as-block writes the block and quiets the hook; --as-hook waits for the hooks', async () => {
    writeFileSync(memory, '# Mine\n');
    expect((await run(['--as-block'])).code).toBe(0);
    const text = readFileSync(memory, 'utf8');
    expect(text).toStartWith('# Mine\n\n<!-- vitrine:start');
    expect(text).toContain(textOf('full', DEFAULTS));
    const hook = await cli.run(['hook', 'instructions'], {
      stdin: JSON.stringify({ source: 'startup' }),
      env: owner,
    });
    expect(hook.out).toBe('');
    // No hooks are installed here, so nothing would tell sessions what the block says.
    const back = await run(['--as-hook']);
    expect(back.code).toBe(1);
    expect(back.err).toContain('are not installed');
    expect(readFileSync(memory, 'utf8')).toBe(text);
  });
});
