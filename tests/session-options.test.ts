// The Agent SDK's options for a hosted session with no terminal (src/core/agent/session-options.ts):
// what each start option becomes, what is always passed, and what is refused. Starts nothing.
import { describe, expect, test } from 'bun:test';
import type { Options } from '@anthropic-ai/claude-agent-sdk';
import {
  SDK_NO_BYPASS,
  type SessionStart,
  sessionOptions,
} from '../src/core/agent/session-options.ts';
import type { StartEffort, StartPermissionMode } from '../src/shared/types.ts';

const start = (over: Partial<SessionStart> = {}): SessionStart => ({
  record: { cwd: '/Users/me/shop', claudeSessionId: null },
  startOptions: null,
  env: { PATH: '/usr/bin', HOME: '/Users/me', VITRINE_TERMINAL: 'hosted-1' },
  claude: '/Users/me/.local/bin/claude',
  ...over,
});

function optionsOf(over: Partial<SessionStart> = {}): Options {
  const made = sessionOptions(start(over));
  if (!made.ok) throw new Error(made.why);
  return made.options;
}

describe('what every session gets', () => {
  test('its folder, the claude to run and everything a terminal’s claude loads', () => {
    expect(optionsOf()).toEqual({
      cwd: '/Users/me/shop',
      env: { PATH: '/usr/bin', HOME: '/Users/me', VITRINE_TERMINAL: 'hosted-1' },
      pathToClaudeCodeExecutable: '/Users/me/.local/bin/claude',
      settingSources: ['user', 'project', 'local'],
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      tools: { type: 'preset', preset: 'claude_code' },
      permissionMode: 'default',
      includePartialMessages: true,
      enableFileCheckpointing: true,
    });
  });

  test('none of the switches that narrow the helper’s turns', () => {
    const options = optionsOf({
      record: { cwd: '/Users/me/shop', claudeSessionId: 'c-1' },
      startOptions: { permissionMode: 'auto', effort: 'high', addDirs: ['/Users/me/docs'] },
      model: 'sonnet',
      prompt: 'Start on PRJ-123',
    });
    for (const key of [
      'skills',
      'mcpServers',
      'strictMcpConfig',
      'allowedTools',
      'disallowedTools',
      'maxTurns',
      'maxBudgetUsd',
      'plugins',
      'settings',
      'allowDangerouslySkipPermissions',
    ]) {
      expect(options).not.toHaveProperty(key);
    }
  });

  test('the environment as given, a copy, with $VITRINE_TERMINAL', () => {
    const env = { PATH: '/usr/bin', VITRINE_TERMINAL: 'hosted-2' };
    const options = optionsOf({ env });
    expect(options.env).toEqual(env);
    expect(options.env).not.toBe(env);
  });
});

describe('the start options', () => {
  test('the permission mode is always passed, and Ask first is the SDK’s default', () => {
    const modes: [StartPermissionMode | null, string][] = [
      [null, 'default'],
      ['manual', 'default'],
      ['plan', 'plan'],
      ['acceptEdits', 'acceptEdits'],
      ['auto', 'auto'],
      ['dontAsk', 'dontAsk'],
    ];
    for (const [permissionMode, passed] of modes) {
      expect(optionsOf({ startOptions: { permissionMode } }).permissionMode as string).toBe(passed);
    }
    expect(optionsOf({ startOptions: undefined }).permissionMode).toBe('default');
    expect(optionsOf({ startOptions: {} }).permissionMode).toBe('default');
  });

  test('each effort by its name, none when it is Claude Code’s own', () => {
    const efforts: StartEffort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
    for (const effort of efforts)
      expect(optionsOf({ startOptions: { effort } }).effort).toBe(effort);
    expect(optionsOf()).not.toHaveProperty('effort');
  });

  test('the other folders', () => {
    const addDirs = ['/Users/me/docs', '/Users/me/notes'];
    expect(optionsOf({ startOptions: { addDirs } }).additionalDirectories).toEqual(addDirs);
    expect(optionsOf({ startOptions: { addDirs: [] } })).not.toHaveProperty(
      'additionalDirectories',
    );
  });

  test('a model only when the start names one', () => {
    expect(optionsOf({ model: 'opus' }).model).toBe('opus');
    expect(optionsOf({ model: null })).not.toHaveProperty('model');
  });

  test('bypass is refused in words', () => {
    expect(
      sessionOptions(start({ startOptions: { permissionMode: 'bypassPermissions' } })),
    ).toEqual({ ok: false, why: SDK_NO_BYPASS });
  });

  test('a record that does not pass is refused, never started without its options', () => {
    const made = sessionOptions(start({ startOptions: { addDirs: ['docs'] } }));
    expect(made.ok).toBe(false);
    expect(made.ok ? '' : made.why).toContain('not an absolute folder path: docs');
  });
});

describe('going on and starting', () => {
  test('a session with a Claude id resumes it', () => {
    expect(optionsOf({ record: { cwd: '/Users/me/shop', claudeSessionId: 'c-1' } }).resume).toBe(
      'c-1',
    );
    expect(optionsOf()).not.toHaveProperty('resume');
  });

  test('the first prompt is a message beside the options', () => {
    const made = sessionOptions(start({ prompt: '  Start on PRJ-123\n' }));
    expect(made.ok && made.first).toEqual({
      type: 'user',
      message: { role: 'user', content: 'Start on PRJ-123' },
      parent_tool_use_id: null,
    });
    for (const prompt of [undefined, null, '  ']) {
      const none = sessionOptions(start({ prompt }));
      expect(none.ok && none.first).toBeNull();
    }
  });
});
