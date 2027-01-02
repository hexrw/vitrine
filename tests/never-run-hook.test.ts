// The hook before every shell command and the never-run list (src/cli/slot-hook.ts): the refusal it
// prints whatever the permission mode and with the heavy slot off, what it keeps after that, and the
// hook an install writes for it (src/hooks/settings.ts). Called as a function: starts nothing.
import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-never-run-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

const { preTool } = await import('../src/cli/slot-hook.ts');
const { open } = await import('../src/core/db.ts');
const { listInbox } = await import('../src/core/inbox.ts');
const { refusalsOf } = await import('../src/core/refusals.ts');
const schema = await import('../src/core/schema.ts');
const { setSettings } = await import('../src/core/settings.ts');
const { installCheck } = await import('../src/hooks/install-check.ts');
const { installHooks, neverRunHooked, preToolSees, slotHooked, slotHookStatus } = await import(
  '../src/hooks/settings.ts'
);

afterAll(() => rmSync(HOME, { recursive: true, force: true }));

const BIN = '/opt/vitrine/vitrine';
/**
 * The home folder as the hook reads it. Other test files set process.env.HOME for the rest of a
 * `bun test tests` run, and homedir() does not follow: the real home would then be on another line of
 * the list (`rm -r /home/*`), which is a notice of its own.
 */
const OWN = process.env.HOME || homedir();
const call = (command: string, over: Record<string, unknown> = {}) => ({
  session_id: 'cart',
  hook_event_name: 'PreToolUse',
  permission_mode: 'bypassPermissions',
  cwd: join(OWN, 'shop'),
  tool_name: 'Bash',
  tool_input: { command },
  ...over,
});

describe('a command on the list', () => {
  test('is refused in bypass mode with the slot off, and kept once per try', async () => {
    const db = open();
    db.insert(schema.sessions).values({ id: 'cart', startedAt: 1, updatedAt: 1 }).run();
    expect(await preTool(call('rm -rf ./build'))).toBeNull();
    expect(listInbox(db).notifications).toEqual([]);
    const out = JSON.parse((await preTool(call('rm -rf "$HOME"'))) ?? '{}').hookSpecificOutput;
    expect(out).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: 'deny' });
    expect(out.permissionDecisionReason).toContain(`never-run list ("rm -r ~")`);
    expect(out.permissionDecisionReason).toContain('ask the owner');
    // The folder it is in counts.
    expect(await preTool(call('rm -rf *', { cwd: OWN }))).not.toBeNull();
    expect(await preTool(call('rm -rf *'))).toBeNull();
    expect(listInbox(db).notifications.map((n) => [n.kind, n.sessionId])).toEqual([
      ['never-run', 'cart'],
    ]);
    expect(refusalsOf(db, 'cart').map((r) => r.target)).toEqual(['rm -rf *', 'rm -rf "$HOME"']);
  });

  test('is refused in Monitor as in Bash, and another tool has none', async () => {
    expect(await preTool(call('mkfs /dev/sda', { tool_name: 'Monitor' }))).toContain('deny');
    expect(await preTool(call('tail -f log', { tool_name: 'Monitor' }))).toBeNull();
    expect(await preTool(call('mkfs /dev/sda', { tool_name: 'Grep' }))).toBeNull();
  });

  test('is refused before anything is kept, and while another process has the store', async () => {
    const other = new Database(join(HOME, 'vitrine.db'));
    other.exec('BEGIN IMMEDIATE');
    const start = performance.now();
    let said = Number.POSITIVE_INFINITY;
    try {
      await preTool(call('mkfs /dev/sdb'), () => {
        said = performance.now() - start;
      });
    } finally {
      other.exec('ROLLBACK');
      other.close();
    }
    expect(said).toBeLessThan(900);
    // The hook has ten seconds for all it does.
    expect(performance.now() - start).toBeLessThan(5000);
  });

  test('is refused too when nothing can be kept of it', async () => {
    expect(await preTool(call('mkfs /dev/sda', { session_id: '../x' }))).toContain('deny');
  });

  test('is the owner’s list, read anew each time', async () => {
    const db = open();
    setSettings(db, { neverRun: ['terraform destroy'] });
    expect(await preTool(call('rm -rf ~'))).toBeNull();
    expect(await preTool(call('terraform destroy -auto-approve'))).toContain('deny');
    setSettings(db, { neverRun: [] });
    expect(await preTool(call('terraform destroy'))).toBeNull();
  });
});

describe('its hook', () => {
  test('is one with the slot’s and the question tool’s, and stays when the slot’s go', () => {
    const matcher = (text: string) => JSON.parse(text).hooks.PreToolUse?.[0]?.matcher;
    const both = installHooks('', BIN, { slot: true, ask: true, never: true });
    expect(matcher(both)).toBe('Bash|Monitor|AskUserQuestion');
    expect(JSON.parse(both).hooks.PreToolUse).toHaveLength(1);
    const never = installHooks(both, BIN, { never: true });
    expect(matcher(never)).toBe('Bash|Monitor');
    expect(JSON.parse(never).hooks.SessionEnd).toBeUndefined();
    expect(matcher(installHooks(never, BIN))).toBeUndefined();
    // It does not pass for the slot's.
    expect([slotHooked(both), slotHooked(never)]).toEqual([true, false]);
    expect(preToolSees(never, 'Bash')).toBe(true);
    const file = join(HOME, 'settings.json');
    writeFileSync(file, never);
    expect(neverRunHooked(file)).toBe(true);
    expect(slotHookStatus(file).installed).toBe(false);
    expect(neverRunHooked(join(HOME, 'none.json'))).toBe(false);
  });

  test('is missed by the doctor while a line is on the list', () => {
    const without = installHooks('', BIN, { ask: true });
    expect(installCheck(without, { chat: false, never: true }).missing).toEqual([
      'PreToolUse (Bash)',
      'PreToolUse (Monitor)',
    ]);
    // One that sees Bash alone is an earlier install's.
    const before = installHooks('', BIN, { never: true }).replace('"Bash|Monitor"', '"Bash"');
    expect(installCheck(before, { chat: false, ask: false, never: true }).missing).toEqual([
      'PreToolUse (Monitor)',
    ]);
    expect(installCheck(without, { chat: false }).missing).toEqual([]);
  });
});
