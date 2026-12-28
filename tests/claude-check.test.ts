// Claude Code as `vitrine doctor` and install.sh's list say it (src/core/agent/claude.ts): found or
// not, its version against MIN_CLAUDE, and one that does not answer. The fakes only print a version.
import { afterAll, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkInstalledClaude, claudeReport, MIN_CLAUDE } from '../src/core/agent/claude.ts';
import { makeCli } from './run-cli.ts';

const cli = makeCli('vitrine-claude-check-', 'claude-check-1');
afterAll(() => rmSync(cli.home, { recursive: true, force: true }));

/** A folder with a `claude` that runs `body`. */
function fake(name: string, body: string): { dir: string; path: string } {
  const dir = join(cli.home, name);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'claude');
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return { dir, path };
}

describe('claudeReport', () => {
  test('the minimum and newer are fine; older, missing and silent ones say what to do', () => {
    const path = '/Users/me/.local/bin/claude';
    expect(claudeReport(path, MIN_CLAUDE, true)).toMatchObject({ ok: true });
    // Said as good news, never as if a newer one were still wanted.
    expect(claudeReport(path, '99.0.0', true).text).toBe(
      `Claude Code 99.0.0: new enough (${MIN_CLAUDE} or newer), at ${path}`,
    );
    const old = claudeReport(path, '2.0.1', true);
    expect(old.ok).toBe(false);
    expect(old.text).toContain('2.0.1 is too old');
    expect(old.text).toContain(`${MIN_CLAUDE} or newer`);
    expect(old.text).toContain('claude update');
    expect(claudeReport(null, null, false)).toMatchObject({ ok: false });
    expect(claudeReport(null, null, false).text).toContain('NOT found');
    expect(claudeReport(path, null, true).text).toContain('did not answer');
    const off = claudeReport(path, '99.0.0', false);
    expect(off.ok).toBe(false);
    expect(off.text).toContain('NOT on PATH');
  });
});

describe('checkInstalledClaude', () => {
  test('one that hangs is stopped and said not to answer', async () => {
    const { path } = fake('hangs', 'exec sleep 600');
    const before = process.env.VITRINE_CLAUDE_BIN;
    process.env.VITRINE_CLAUDE_BIN = path;
    try {
      const report = await checkInstalledClaude(300);
      expect(report.ok).toBe(false);
      expect(report.text).toContain('did not answer');
    } finally {
      if (before === undefined) delete process.env.VITRINE_CLAUDE_BIN;
      else process.env.VITRINE_CLAUDE_BIN = before;
    }
  });
});

describe('vitrine doctor --claude', () => {
  // The fake is found on PATH, as a person's claude is.
  const doctor = (dir: string, args = ['--claude']) =>
    cli.run(['doctor', ...args], {
      env: { VITRINE_CLAUDE_BIN: '', PATH: `${dir}:/usr/bin:/bin` },
    });

  test('says nothing when it is fine; one line and exit 1 when it is old or broken', async () => {
    const fine = await doctor(fake('fine', `echo "${MIN_CLAUDE} (Claude Code)"`).dir);
    expect(fine).toMatchObject({ code: 0, out: '', err: '' });
    const old = await doctor(fake('old', 'echo "2.0.1 (Claude Code)"').dir);
    expect(old.code).toBe(1);
    expect(old.out.trim().split('\n')).toHaveLength(1);
    expect(old.out).toContain('Claude Code 2.0.1 is too old');
    const broken = await doctor(fake('broken', 'exit 3').dir);
    expect(broken.code).toBe(1);
    expect(broken.out).toContain('did not answer');
    const none = await cli.run(['doctor', '--claude']);
    expect(none.code).toBe(1);
    expect(none.out).toContain('NOT found');
  }, 30_000);

  test('the whole doctor has its line', async () => {
    const { dir } = fake('fine', `echo "${MIN_CLAUDE} (Claude Code)"`);
    // A port nothing answers: never this machine's own board.
    const run = await cli.run(['doctor'], {
      env: { VITRINE_CLAUDE_BIN: join(dir, 'claude'), VITRINE_PORT: '9' },
    });
    expect(run.code).toBe(0);
    const lines = run.out.split('\n');
    const said = lines.find((l) => l.startsWith('claude code '));
    expect(said).toContain(`Claude Code ${MIN_CLAUDE}`);
    // The verdict comes first: no server answers here, and Claude Code is fine.
    expect(lines[0]).toMatch(/^Vitrine does not work as it should\. \d things? to fix: server/);
    expect(lines[0]).not.toContain('claude code');
  }, 30_000);
});
