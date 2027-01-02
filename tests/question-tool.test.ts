// The question tool's registration and refusal (src/hooks/question-tool.ts, src/cli/hook.ts,
// src/cli/slot-hook.ts): `vitrine hooks install` adds the user-scope MCP entry through a stand-in
// `claude`, again changes nothing, follows another binary, takes it out with the setting off and
// on uninstall, and says so when no claude is there; the doctor's line; PreToolUse on
// AskUserQuestion, denied only while questionToolOnly is on.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { setSettings } from '../src/core/settings.ts';
import {
  ASK_REFUSAL,
  claudeJsonPath,
  questionToolLine,
  readMcpEntry,
} from '../src/hooks/question-tool.ts';
import { askHooked, installHooks } from '../src/hooks/settings.ts';
import { makeCli } from './run-cli.ts';

setDefaultTimeout(30_000);
const cli = makeCli('vitrine-question-tool-', 'question-tool');
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
const STUB = join(cli.home, 'stub');
const CLAUDE = join(STUB, 'claude');
const CALLS = join(STUB, 'calls.log');
const SETTINGS = join(cli.claude, 'settings.json');
const CLAUDE_JSON = join(cli.claude, '.claude.json');
const BIN = '/Users/me/.local/bin/vitrine';
let db: Db | null = null;
const store = () => {
  db ??= open();
  return db;
};

beforeAll(() => {
  mkdirSync(STUB, { recursive: true });
  // A stand-in for Claude Code's `claude mcp add|remove --scope user`: it edits .claude.json in
  // CLAUDE_CONFIG_DIR, or in the home folder without one, as Claude Code does, and logs each call.
  writeFileSync(
    CLAUDE,
    `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(CALLS)}, args.join(' ') + '\\n');
const file = (process.env.CLAUDE_CONFIG_DIR ?? process.env.HOME) + '/.claude.json';
const root = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
root.mcpServers ??= {};
if (args[1] === 'add') {
  const dash = args.indexOf('--');
  root.mcpServers[args[4]] = { type: 'stdio', command: args[dash + 1], args: args.slice(dash + 2), env: {} };
} else if (args[1] === 'remove') {
  if (!root.mcpServers[args[4]]) { console.error('not found'); process.exit(1); }
  delete root.mcpServers[args[4]];
}
fs.writeFileSync(file, JSON.stringify(root, null, 2));
`,
  );
  chmodSync(CLAUDE, 0o755);
  writeFileSync(CLAUDE_JSON, JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
});
afterAll(() => {
  db?.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

const install = (bin = BIN, claude = CLAUDE) =>
  cli.run(['hooks', 'install', '--settings', SETTINGS, '--bin', bin], {
    env: { VITRINE_CLAUDE_BIN: claude },
  });
const calls = () => (existsSync(CALLS) ? readFileSync(CALLS, 'utf8').trim().split('\n') : []);
const servers = () => JSON.parse(readFileSync(CLAUDE_JSON, 'utf8')).mcpServers;

describe('registration', () => {
  test('added once, unchanged when installed again, replaced for another binary', async () => {
    const first = await install();
    expect(first.code).toBe(0);
    expect(first.out).toStartWith('changed: ask_owner added in');
    expect(calls()).toEqual([`mcp add --scope user vitrine -- ${BIN} mcp`]);
    expect(readMcpEntry(CLAUDE_JSON)).toEqual({ command: BIN, args: ['mcp'] });
    expect(servers().other).toEqual({ command: 'x' });
    expect(askHooked(readFileSync(SETTINGS, 'utf8'))).toBe(true);

    const again = await install();
    expect(again.out).not.toContain('ask_owner');
    expect(calls()).toHaveLength(1);

    const moved = await install('/opt/vitrine/bin/vitrine');
    expect(moved.out).toStartWith('changed: ask_owner replaced in');
    expect(calls().slice(1)).toEqual([
      'mcp remove --scope user vitrine',
      'mcp add --scope user vitrine -- /opt/vitrine/bin/vitrine mcp',
    ]);
  });

  test('taken out with the setting off and on uninstall; a missing claude is a note', async () => {
    setSettings(store(), { questionTool: false });
    const off = await install();
    expect(off.out).toStartWith('changed: ask_owner taken out of');
    expect(readMcpEntry(CLAUDE_JSON)).toBeNull();
    expect(askHooked(readFileSync(SETTINGS, 'utf8'))).toBe(false);
    expect((await install()).out).not.toContain('ask_owner');

    setSettings(store(), { questionTool: true });
    await install();
    expect(readMcpEntry(CLAUDE_JSON)).not.toBeNull();
    const removed = await cli.run(['hooks', 'uninstall', '--settings', SETTINGS], {
      env: { VITRINE_CLAUDE_BIN: CLAUDE },
    });
    expect(removed.out).toStartWith('changed: ask_owner taken out of');
    expect(readMcpEntry(CLAUDE_JSON)).toBeNull();

    const none = await install(BIN, join(STUB, 'missing'));
    expect(none.code).toBe(0);
    expect(none.err).toContain('ask_owner not registered: no claude command on PATH');
  });

  test("kept with the question tool off while Composio is on, with the reading tools' rule", async () => {
    setSettings(store(), { questionTool: false, composio: true });
    await install();
    expect(readMcpEntry(CLAUDE_JSON)).toEqual({ command: BIN, args: ['mcp'] });
    const text = readFileSync(SETTINGS, 'utf8');
    expect(askHooked(text)).toBe(false);
    expect(text).toContain('"mcp__vitrine__app_read_*"');
    setSettings(store(), { composio: false });
    const off = await install();
    expect(off.out).toStartWith('changed: ask_owner taken out of');
    expect(readMcpEntry(CLAUDE_JSON)).toBeNull();
    expect(readFileSync(SETTINGS, 'utf8')).not.toContain('app_read_');
    setSettings(store(), { questionTool: true });
    await install();
  });

  test('a CLAUDE_CONFIG_DIR that names the default folder is not where sessions read', async () => {
    expect(claudeJsonPath({ HOME: '/Users/me' })).toBe('/Users/me/.claude.json');
    expect(claudeJsonPath({ HOME: '/Users/me', CLAUDE_CONFIG_DIR: '/srv/claude' })).toBe(
      '/srv/claude/.claude.json',
    );
    expect(claudeJsonPath({ HOME: '/Users/me', CLAUDE_CONFIG_DIR: '/Users/me/.claude' })).toBe(
      '/Users/me/.claude.json',
    );
    // An install whose environment names ~/.claude (a service's, a deploy's): the entry goes to
    // ~/.claude.json, which a session started without the variable reads, not into the folder.
    const home = join(cli.home, 'home');
    mkdirSync(join(home, '.claude'), { recursive: true });
    const ran = await cli.run(
      ['hooks', 'install', '--settings', join(home, '.claude', 'settings.json'), '--bin', BIN],
      { env: { VITRINE_CLAUDE_BIN: CLAUDE, HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude') } },
    );
    expect(ran.code).toBe(0);
    expect(existsSync(join(home, '.claude', '.claude.json'))).toBe(false);
    expect(JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8')).mcpServers.vitrine).toEqual(
      {
        type: 'stdio',
        command: BIN,
        args: ['mcp'],
        env: {},
      },
    );
  });

  test("the doctor's line", () => {
    const here = { command: process.execPath, args: ['mcp'] };
    expect(questionToolLine(true, false, here)).toBe(
      `on; ask_owner registered for every session (user scope, ${process.execPath} mcp)`,
    );
    expect(questionToolLine(true, true, null)).toBe(
      "on; ask_owner NOT registered (vitrine hooks install); Claude Code's own question tool refused",
    );
    expect(questionToolLine(true, false, { command: '/gone/vitrine', args: ['mcp'] })).toContain(
      'registered but starts /gone/vitrine mcp',
    );
    expect(questionToolLine(false, false, here)).toBe(
      'off; ask_owner still registered (vitrine hooks install takes it out)',
    );
    expect(questionToolLine(false, false, null)).toBe('off (questionTool)');
    // Composio on: the entry stays for its apps' tools, and its absence is said.
    expect(questionToolLine(false, false, here, true)).toBe(
      "off; the vitrine MCP server stays registered for Composio's apps",
    );
    expect(questionToolLine(false, false, null, true)).toContain('NOT registered');
  });
});

describe('the PreToolUse hook on AskUserQuestion', () => {
  test('one group with the heavy slot, and the same text when installed again', () => {
    const both = installHooks('', BIN, { slot: true, ask: true });
    const groups = JSON.parse(both).hooks.PreToolUse;
    expect(groups.map((g: { matcher: string }) => g.matcher)).toEqual([
      'Bash|Monitor|AskUserQuestion',
    ]);
    expect(installHooks(both, BIN, { slot: true, ask: true })).toBe(both);
    const askOnly = installHooks(both, BIN, { slot: false, ask: true });
    expect(JSON.parse(askOnly).hooks.PreToolUse[0].matcher).toBe('AskUserQuestion');
    expect(JSON.parse(askOnly).hooks.SessionEnd).toBeUndefined();
    expect(JSON.parse(installHooks(askOnly, BIN)).hooks.PreToolUse).toBeUndefined();
  });

  test('denied with one line while questionToolOnly is on; left alone while it is off', async () => {
    const stdin = JSON.stringify({
      session_id: 'question-tool',
      hook_event_name: 'PreToolUse',
      tool_name: 'AskUserQuestion',
      tool_input: { questions: [{ question: 'Which?' }] },
    });
    setSettings(store(), { questionToolOnly: false });
    const off = await cli.run(['hook', 'pre-tool'], { stdin });
    expect(off.out).toBe('');
    setSettings(store(), { questionToolOnly: true });
    const on = await cli.run(['hook', 'pre-tool'], { stdin });
    expect(JSON.parse(on.out)).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: ASK_REFUSAL,
      },
    });
    expect(ASK_REFUSAL).not.toContain('\n');
  });
});

describe('vitrine hooks install', () => {
  test('a settings file it cannot read is one line on stderr and exit code 1', async () => {
    const broken = join(cli.home, 'broken-settings.json');
    writeFileSync(broken, '{ "hooks": ');
    const run = await cli.run(['hooks', 'install', '--settings', broken, '--bin', BIN], {
      env: { VITRINE_CLAUDE_BIN: CLAUDE },
    });
    expect(run.code).toBe(1);
    expect(run.err.trim()).toStartWith(`vitrine: hooks: ${broken}:`);
  });
});
