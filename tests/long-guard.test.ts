// What a long-living session may not do with nobody there (src/hooks/long-guard.ts): one refusal for
// each thing its owner has not ticked, let through once they have, or while they are there.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preTool } from '../src/cli/slot-hook.ts';
import { guardInstalled, installGuard } from '../src/hooks/guard-install.ts';
import {
  guarded,
  guardFile,
  longGuard,
  noteOwner,
  OWNER_AWAY_MS,
  writeGuard,
} from '../src/hooks/long-guard.ts';
import { installHooks, preToolSees } from '../src/hooks/settings.ts';
import type { LongMay } from '../src/shared/types.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-long-guard-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
mkdirSync(join(root, 'claude'), { recursive: true });
afterAll(() => rmSync(root, { recursive: true, force: true }));

const NOW = 1_900_000_000_000;
const CWD = '/Users/me/Work/shop';
const SID = 'long-1';
const bash = (command: string, session_id = SID) => ({
  session_id,
  tool_name: 'Bash',
  tool_input: { command },
  cwd: CWD,
});
const ticked = (...may: LongMay[]) =>
  writeGuard({ sessions: { [SID]: { may, deploy: ['./scripts/ship.sh prod'] } } });
const REFUSED: readonly (readonly [LongMay, string])[] = [
  ['merge', 'gh pr merge 12 --squash'],
  ['deploy', 'npm publish'],
  ['force-push', 'git push --force-with-lease origin fix'],
  ['delete', 'git push origin --delete fix'],
  ['people', 'gh pr comment 12 --body "Done"'],
];

beforeEach(() => {
  rmSync(join(root, 'data'), { recursive: true, force: true });
  ticked();
});

describe('with nobody there', () => {
  for (const [what, command] of REFUSED) {
    test(`${what} is refused until it is ticked, and then let through`, () => {
      const why = longGuard(bash(command), NOW) ?? '';
      expect(why).toContain('its owner has not ticked that');
      // It reads what to do instead, and that it may propose the change.
      expect(why).toContain('vitrine next');
      expect(why).toContain('vitrine charter propose');
      ticked(what);
      expect(longGuard(bash(command), NOW)).toBeNull();
      ticked(...REFUSED.map(([w]) => w).filter((w) => w !== what));
      expect(longGuard(bash(command), NOW)).not.toBeNull();
    });
  }

  test('the owner wrote within 30 minutes: they are there', () => {
    noteOwner(SID, NOW - OWNER_AWAY_MS + 1);
    expect(longGuard(bash('gh pr merge 12'), NOW)).toBeNull();
    noteOwner(SID, NOW - OWNER_AWAY_MS);
    expect(longGuard(bash('gh pr merge 12'), NOW)).not.toBeNull();
  });

  test('another session, another tool, no file: nothing is held back', () => {
    expect(longGuard(bash('gh pr merge 12', 'another'), NOW)).toBeNull();
    expect(longGuard({ ...bash('gh pr merge 12'), tool_name: 'Read' }, NOW)).toBeNull();
    rmSync(guardFile());
    expect(longGuard(bash('gh pr merge 12'), NOW)).toBeNull();
  });

  test('the pre-tool hook answers with it, with the heavy slot off too', async () => {
    const said = JSON.parse((await preTool(bash('gh pr merge 12'))) ?? '{}');
    expect(said.hookSpecificOutput).toMatchObject({
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
    });
    expect(await preTool(bash('git status'))).toBeNull();
  });
});

describe('which commands it knows', () => {
  const what = (command: string) =>
    guarded(command, { cwd: CWD, deploy: ['./scripts/ship.sh prod'] });

  test('behind another command, in a shell, from a variable', () => {
    expect(what('git push && gh pr merge 12')).toBe('merge');
    expect(what("bash -c 'gh pr merge 12'")).toBe('merge');
    expect(what('git -C ../shop push -f')).toBe('force-push');
    expect(what('VITRINE_SLOT=light npm run deploy')).toBe('deploy');
    expect(what('git push origin +fix')).toBe('force-push');
    expect(what('git push origin HEAD:main')).toBe('merge');
  });

  test('the project’s own deploy, as the owner wrote it', () => {
    expect(what('./scripts/ship.sh prod --now')).toBe('deploy');
    expect(what('bash scripts/ship.sh prod')).toBe('deploy');
    expect(what('./scripts/ship.sh staging')).toBeNull();
  });

  test('files outside its folder, not its own and not the temporary ones', () => {
    expect(what('rm -rf ../other')).toBe('delete');
    expect(what('rm -rf ~/Documents/notes')).toBe('delete');
    expect(what('rm -rf dist ./build /Users/me/Work/shop/tmp /tmp/shop')).toBeNull();
  });

  test('what looks like one and is none', () => {
    for (const command of [
      'git push origin fix',
      'git push -u origin maintenance',
      'gh pr create --title "Merge the carts"',
      'gh pr view 12 --comments',
      'gh pr merge --help',
      'echo "gh pr merge 12"',
      'git commit -m "npm publish works again"',
      'npm run build',
      'git branch -d fix',
    ]) {
      expect([command, what(command)]).toEqual([command, null]);
    }
  });
});

describe('the file and the hook', () => {
  test('is written only when it says something else, and again when it is gone', () => {
    expect(ticked()).toBe(false);
    expect(ticked('merge')).toBe(true);
    rmSync(guardFile());
    expect(ticked('merge')).toBe(true);
    expect(existsSync(guardFile())).toBe(true);
  });

  test('is asked only where Claude Code calls Vitrine before a Bash command', () => {
    const settings = join(root, 'claude', 'settings.json');
    expect(guardInstalled(settings)).toBe(false);
    const hook = (matcher: string) =>
      writeFileSync(
        settings,
        JSON.stringify({
          hooks: {
            PreToolUse: [
              { matcher, hooks: [{ type: 'command', command: '/bin/vitrine hook pre-tool' }] },
            ],
          },
        }),
      );
    hook('AskUserQuestion');
    expect(guardInstalled(settings)).toBe(false);
    hook('Bash|AskUserQuestion');
    expect(guardInstalled(settings)).toBe(true);
  });

  test('the first long-living session has it asked, with the command the install wrote', () => {
    const settings = join(root, 'claude', 'settings.json');
    // Vitrine's hooks are not installed: a person's file is left alone.
    const mine = '{\n  "model": "opus" // mine\n}\n';
    writeFileSync(settings, mine);
    expect(installGuard(settings)).toBe(false);
    expect(readFileSync(settings, 'utf8')).toBe(mine);
    writeFileSync(settings, installHooks(mine, '/opt/vitrine', { ask: true }));
    expect(installGuard(settings)).toBe(true);
    const text = readFileSync(settings, 'utf8');
    expect(text).toContain('// mine');
    expect(preToolSees(text, 'AskUserQuestion')).toBe(true);
    // As a whole install writes it: another one changes nothing.
    expect(installHooks(text, '/opt/vitrine', { ask: true, guard: true })).toBe(text);
    // Without a long-living session an install takes it out again.
    expect(preToolSees(installHooks(text, '/opt/vitrine', { ask: true }), 'Bash')).toBe(false);
  });
});
