// Start options (src/shared/start-options.ts): the registry's words and defaults, how they become
// claude's arguments (src/daemon/launch.ts) with the line of today kept byte for byte, what the
// check refuses, a daemon without the feature, the rule for a caller away from the Mac, their
// settings (Mac-only, never the helper's), vitrine session new's flags, and the starts that may
// carry the defaults only. Nothing here starts a process.
import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CliError } from '../src/cli/args.ts';
import { startOptionsOf } from '../src/cli/session.ts';
import { TERMINAL_ENV } from '../src/core/hosted.ts';
import { parseSettingsPatch } from '../src/core/settings.ts';
import { FEATURES } from '../src/daemon/daemon.ts';
import { claudeArgs, directArgv, planLaunch, terminalArgv } from '../src/daemon/launch.ts';
import {
  backingRefusal,
  SDK_FEATURE,
  SDK_NOT_YET,
  START_OPTIONS_FEATURE,
  startOptionsRefusal,
} from '../src/daemon/protocol.ts';
import { MAC_ONLY_SETTINGS } from '../src/server/mac-only.ts';
import { settingOf } from '../src/shared/settings-registry.ts';
import {
  CLAUDE_DEFAULT,
  checkStartOptions,
  EFFORTS,
  isDefaultStart,
  MAX_ADD_DIRS,
  OWNER_ONLY,
  PERMISSION_MODES,
  RESTART_FIRST,
  readStartOptions,
  remoteStartRefusal,
  SDK_ABOUT,
  START_OPTION_SETTINGS,
  START_OPTIONS,
  StartOptionsError,
  startArgs,
  startDefaults,
  startOptionsRecord,
} from '../src/shared/start-options.ts';
import type { HostedStartOptions } from '../src/shared/types.ts';

const root = mkdtempSync(join(tmpdir(), 'vitrine-start-options-unit-'));
const dirA = join(root, 'a');
const dirB = join(root, 'b');
mkdirSync(dirA);
mkdirSync(dirB);
const exists = (path: string) => path === dirA || path === dirB;

describe('the registry', () => {
  test('every option and every choice has words; bypass says what it risks', () => {
    expect(START_OPTIONS.map((o) => o.key)).toEqual(['permissionMode', 'effort', 'addDirs']);
    for (const option of START_OPTIONS) {
      expect(option.label.length).toBeGreaterThan(0);
      expect(option.description.length).toBeGreaterThan(10);
      if (option.kind !== 'choice') continue;
      expect(option.defaultLabel).toBe('Claude Code’s own default');
      for (const choice of option.choices) {
        expect(choice.label.length).toBeGreaterThan(0);
        expect(choice.description.length).toBeGreaterThan(10);
      }
    }
    expect(PERMISSION_MODES.map((m): string => m.value).sort()).toEqual(
      ['acceptEdits', 'auto', 'bypassPermissions', 'dontAsk', 'manual', 'plan'].sort(),
    );
    expect(EFFORTS.map((e) => e.value)).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(PERMISSION_MODES.find((m) => m.value === 'bypassPermissions')?.description).toBe(
      'Bypass permissions: no asking and most safety checks off (deny rules still apply). Claude Code advises it only in isolated containers and VMs.',
    );
  });

  test('each mode’s words say what Claude Code’s documentation says it does', () => {
    const words = (mode: string) => PERMISSION_MODES.find((m) => m.value === mode)?.description;
    // manual is the CLI's name for Claude Code's default mode: it asks before edits, commands
    // and the network.
    expect(words('manual')).toContain('reaches the network');
    // plan explores (shell commands included); only its edits wait for the plan.
    expect(words('plan')).toContain('explores');
    expect(words('plan')).not.toContain('changes nothing');
    // acceptEdits also runs common file commands (mkdir, mv, cp, rm) without asking.
    expect(words('acceptEdits')).toContain('mkdir, mv, cp, rm');
    // auto: a classifier model decides, and not every model or plan offers it.
    expect(words('auto')).toContain('classifier model');
    expect(words('dontAsk')).toContain('refused the rest');
    expect(words('bypassPermissions')).not.toContain('every command');
  });

  test('the defaults: Claude Code’s own for each, so nothing changes until the owner chooses', () => {
    for (const key of START_OPTION_SETTINGS) {
      const def = settingOf(key);
      expect(def?.group).toBe('sessions');
      expect(def?.default).toEqual(def?.type === 'list' ? [] : CLAUDE_DEFAULT);
    }
    expect(startDefaults({})).toEqual({});
    expect(
      startDefaults({ startPermissionMode: 'default', startEffort: 'default', startAddDirs: [] }),
    ).toEqual({});
    expect(
      startDefaults({ startPermissionMode: 'plan', startEffort: 'high', startAddDirs: [dirA] }),
    ).toEqual({ permissionMode: 'plan', effort: 'high', addDirs: [dirA] });
  });

  test('a default folder that does not pass is refused in words that name folders', () => {
    expect(() => parseSettingsPatch({ startAddDirs: ['relative/docs'] })).toThrow(
      'startAddDirs: a list of at most 8 absolute folder paths',
    );
    expect(() => parseSettingsPatch({ startPermissionMode: 'yolo' })).toThrow(
      'startPermissionMode: one of default, manual, plan, acceptEdits, auto, dontAsk, bypassPermissions',
    );
  });

  test('their settings are the owner’s alone: Mac-only and never the helper’s', () => {
    expect(START_OPTION_SETTINGS).toEqual(['startPermissionMode', 'startEffort', 'startAddDirs']);
    for (const key of START_OPTION_SETTINGS) {
      expect(MAC_ONLY_SETTINGS.has(key)).toBe(true);
      expect(settingOf(key)?.helper).toBe('never');
    }
  });

  test('what a session runs in: off and a terminal by default, the owner’s alone', () => {
    expect(settingOf('sdkSessions')?.default).toBe(false);
    // What it is, what it gives and what it takes: the page draws a line for each.
    expect(SDK_ABOUT).toHaveLength(3);
    expect(settingOf('sdkSessions')?.description).toBe(SDK_ABOUT.join(' '));
    expect(settingOf('startBacking')?.default).toBe('terminal');
    for (const key of ['sdkSessions', 'startBacking'] as const) {
      expect(MAC_ONLY_SETTINGS.has(key)).toBe(true);
      expect(settingOf(key)?.helper).toBe('never');
      expect(settingOf(key)?.group).toBe('sessions');
    }
    expect(parseSettingsPatch({ startBacking: 'chat' })).toEqual({ startBacking: 'chat' });
    expect(() => parseSettingsPatch({ startBacking: 'sdk' })).toThrow(
      'startBacking: one of terminal, chat',
    );
  });

  test('the record kept with a session: null when none, read back as written', () => {
    expect(startOptionsRecord({})).toBeNull();
    expect(startOptionsRecord({ permissionMode: null, addDirs: [] })).toBeNull();
    const record = startOptionsRecord({ permissionMode: 'plan', addDirs: [dirA] });
    expect(record).toBe(JSON.stringify({ permissionMode: 'plan', addDirs: [dirA] }));
    expect(readStartOptions(record)).toEqual({ permissionMode: 'plan', addDirs: [dirA] });
    expect(readStartOptions(null)).toEqual({});
    expect(readStartOptions('{not json')).toEqual({});
    expect(readStartOptions('{"permissionMode":"yolo"}')).toEqual({});
  });
});

describe('claude’s arguments', () => {
  // Today's lines: with no option they stay exactly these.
  const TODAY: [Parameters<typeof claudeArgs>[0], string[]][] = [
    [{}, []],
    [{ prompt: 'hi there' }, ['hi there']],
    [{ resume: 'abc' }, ['--resume', 'abc']],
    [{ resume: 'abc', prompt: 'hi' }, ['--resume', 'abc', 'hi']],
    [{ model: 'opus', prompt: 'hi' }, ['--model', 'opus', 'hi']],
    [
      { resume: 'abc', model: 'sonnet', prompt: 'go' },
      ['--resume', 'abc', '--model', 'sonnet', 'go'],
    ],
  ];

  test('with no option the line is today’s, byte for byte, both ways a terminal starts', () => {
    process.env.VITRINE_SESSION_CLAUDE = '';
    for (const [start, args] of TODAY) {
      for (const none of [{}, { startOptions: null }, { startOptions: {} }]) {
        const given = { ...start, ...none };
        expect(claudeArgs(given)).toEqual(args);
        expect(terminalArgv(given, '/bin/zsh')).toEqual([
          '/bin/zsh',
          '-l',
          '-i',
          '-c',
          'exec "$0" "$@"',
          'claude',
          ...args,
        ]);
        expect(directArgv('/opt/bin/claude', given)).toEqual(['/opt/bin/claude', ...args]);
      }
    }
  });

  test('each option alone, after --resume and --model and before the prompt', () => {
    const base = { resume: 'abc', model: 'opus', prompt: 'hi' };
    const cases: [HostedStartOptions, string[]][] = [
      [{ permissionMode: 'plan' }, ['--permission-mode', 'plan']],
      [{ permissionMode: 'bypassPermissions' }, ['--permission-mode', 'bypassPermissions']],
      [{ effort: 'xhigh' }, ['--effort', 'xhigh']],
      [{ addDirs: [dirA] }, [`--add-dir=${dirA}`]],
    ];
    for (const [startOptions, args] of cases) {
      expect(claudeArgs({ ...base, startOptions })).toEqual([
        '--resume',
        'abc',
        '--model',
        'opus',
        ...args,
        'hi',
      ]);
      // A new session: no --resume, the same order.
      expect(claudeArgs({ prompt: 'hi', startOptions })).toEqual([...args, 'hi']);
    }
  });

  test('all together, in the registry’s order, whatever order they were given in', () => {
    const startOptions: HostedStartOptions = {
      addDirs: [dirA, dirB],
      effort: 'low',
      permissionMode: 'acceptEdits',
    };
    const options = [
      '--permission-mode',
      'acceptEdits',
      '--effort',
      'low',
      `--add-dir=${dirA}`,
      `--add-dir=${dirB}`,
    ];
    expect(claudeArgs({ resume: 'abc', startOptions })).toEqual(['--resume', 'abc', ...options]);
    expect(claudeArgs({ prompt: 'go', startOptions })).toEqual([...options, 'go']);
    expect(startArgs(startOptions)).toEqual(options);
    // Never the other spelling of bypass.
    expect(claudeArgs({ startOptions: { permissionMode: 'bypassPermissions' } })).not.toContain(
      '--dangerously-skip-permissions',
    );
  });

  test('the plan of a start carries them, straight and through the shell', () => {
    const plan = (shellEnv: Parameters<typeof planLaunch>[0]['shellEnv']) =>
      planLaunch({
        id: 'fx-rec',
        cwd: dirA,
        start: { prompt: 'hi', startOptions: { effort: 'max' } },
        shell: '/bin/sh',
        command: 'sh',
        base: { PATH: '/bin:/usr/bin' },
        shellEnv,
      });
    expect(plan({ ok: false, reason: 'test' }).argv.slice(-3)).toEqual(['--effort', 'max', 'hi']);
    const direct = plan({ ok: true, env: { PATH: '/bin:/usr/bin' }, claudeIs: null });
    expect(direct.how).toBe('direct');
    expect(direct.argv.slice(-3)).toEqual(['--effort', 'max', 'hi']);
  });

  test('nothing unchecked reaches the line', () => {
    const odd = {
      permissionMode: '--dangerously-skip-permissions',
    } as unknown as HostedStartOptions;
    expect(() => claudeArgs({ startOptions: odd })).toThrow(StartOptionsError);
  });
});

describe('the check', () => {
  const refused = (input: unknown, isDir: ((p: string) => boolean) | null = exists) => {
    try {
      checkStartOptions(input, isDir);
      return null;
    } catch (error) {
      expect(error).toBeInstanceOf(StartOptionsError);
      return (error as Error).message;
    }
  };

  test('an unknown mode, an unknown effort, a relative or missing folder, a ninth folder', () => {
    expect(refused({ permissionMode: 'yolo' })).toContain('Permissions: not one of default');
    expect(refused({ permissionMode: 'default ' })).toContain('not one of');
    expect(refused({ effort: 'extreme' })).toContain('Effort: not one of default');
    expect(refused({ addDirs: ['relative/docs'] })).toContain('not an absolute folder path');
    expect(refused({ addDirs: [join(root, 'gone')] })).toContain('no such folder');
    expect(refused({ addDirs: ['/Users/me/x\nrm'] }, null)).toContain('not an absolute');
    const nine = Array.from({ length: MAX_ADD_DIRS + 1 }, (_, i) => `/Users/me/f${i}`);
    expect(refused({ addDirs: nine }, null)).toContain(`at most ${MAX_ADD_DIRS} folders`);
    expect(refused({ addDirs: nine.slice(0, MAX_ADD_DIRS) }, null)).toBeNull();
  });

  test('anything else is refused too: a key it does not know, a wrong kind of value', () => {
    expect(refused({ extraArgs: ['--x'] })).toBe('not a start option: extraArgs');
    expect(refused({ permissionMode: 3 })).toContain('expected one of its names');
    expect(refused({ addDirs: '/Users/me' })).toContain('expected a list of folders');
    expect(refused('plan')).toBe('start options must be an object');
    expect(refused([])).toBe('start options must be an object');
  });

  test('what passes: only the options other than Claude Code’s own default', () => {
    expect(checkStartOptions(undefined)).toEqual({});
    expect(checkStartOptions(null)).toEqual({});
    expect(
      checkStartOptions({ permissionMode: 'default', effort: null, addDirs: [] }, exists),
    ).toEqual({});
    expect(checkStartOptions({ effort: 'high', addDirs: [dirA, dirA] }, exists)).toEqual({
      effort: 'high',
      addDirs: [dirA],
    });
    expect(isDefaultStart({})).toBe(true);
    expect(isDefaultStart({ effort: 'low' })).toBe(false);
  });
});

describe('a daemon without start-options', () => {
  test('a create with options other than the default is refused with what applies them', () => {
    const old = { features: ['wake-queue', 'restart-resume', 'draft', 'model'] };
    expect(startOptionsRefusal({ permissionMode: 'plan' }, old)).toBe(RESTART_FIRST);
    expect(startOptionsRefusal({ addDirs: [dirA] }, {})).toBe(RESTART_FIRST);
    expect(startOptionsRefusal({}, old)).toBeNull();
    expect(startOptionsRefusal(undefined, old)).toBeNull();
    expect(
      startOptionsRefusal({ effort: 'low' }, { features: [START_OPTIONS_FEATURE] }),
    ).toBeNull();
    // No daemon answers: the create itself then fails, as for the model.
    expect(startOptionsRefusal({ effort: 'low' }, null)).toBeNull();
    expect(RESTART_FIRST).toContain('vitrine session daemon --stop');
  });
});

describe('a caller away from the Mac', () => {
  const MODES = PERMISSION_MODES.map((m) => m.value);

  test('Claude Code’s default as the default: the default or a mode that asks more', () => {
    for (const mode of MODES) {
      const verdict = remoteStartRefusal({ permissionMode: mode }, {});
      if (mode === 'plan' || mode === 'manual') expect(verdict).toBeNull();
      else expect(verdict).toContain('is chosen only at the Mac');
    }
    expect(remoteStartRefusal({}, {})).toBeNull();
  });

  test('each mode as the default: that one, plan and manual; never another loose one', () => {
    for (const fallback of MODES) {
      for (const mode of MODES) {
        const ok = mode === fallback || mode === 'plan' || mode === 'manual';
        expect([
          fallback,
          mode,
          remoteStartRefusal({ permissionMode: mode }, { permissionMode: fallback }) === null,
        ]).toEqual([fallback, mode, ok]);
      }
      // Claude Code's own default may be looser than the one chosen.
      expect(remoteStartRefusal({}, { permissionMode: fallback })).not.toBeNull();
    }
  });

  test('folders only among the defaults; the effort is anyone’s', () => {
    expect(remoteStartRefusal({ effort: 'max' }, {})).toBeNull();
    expect(remoteStartRefusal({ addDirs: [dirA] }, { addDirs: [dirA, dirB] })).toBeNull();
    expect(remoteStartRefusal({ addDirs: [dirA] }, {})).toContain(dirA);
  });
});

describe('vitrine session new’s flags', () => {
  const input = (values: Record<string, string | string[]>) => ({
    str: (name: string) => {
      const v = values[name];
      return typeof v === 'string' ? v : undefined;
    },
    strs: (name: string) => {
      const v = values[name];
      return Array.isArray(v) ? v : [];
    },
  });

  test('no flag: nothing named, the daemon fills in the defaults', () => {
    expect(startOptionsOf(input({}), { effort: 'low' }, {})).toBeUndefined();
  });

  test('each flag in place of its default; default for Claude Code’s own', () => {
    const defaults: HostedStartOptions = { permissionMode: 'plan', effort: 'low', addDirs: [dirB] };
    expect(startOptionsOf(input({ effort: 'max' }), defaults, {})).toEqual({
      permissionMode: 'plan',
      effort: 'max',
      addDirs: [dirB],
    });
    expect(
      startOptionsOf(input({ 'permission-mode': 'default', 'add-dir': [dirA] }), defaults, {}),
    ).toEqual({ effort: 'low', addDirs: [dirA] });
  });

  test('a value outside the lists is refused with exit code 1', () => {
    expect(() => startOptionsOf(input({ effort: 'extreme' }), {}, {})).toThrow(CliError);
    try {
      startOptionsOf(input({ 'permission-mode': 'yolo' }), {}, {});
    } catch (error) {
      expect((error as CliError).code).toBe(1);
      expect((error as Error).message).toContain('start options: Permissions');
    }
  });

  test('inside any Claude Code session, hosted or not, each flag is refused too', () => {
    for (const env of [{ CLAUDE_CODE_SESSION_ID: 'fx-claude' }, { [TERMINAL_ENV]: 'fx-hosted' }]) {
      try {
        startOptionsOf(input({ 'permission-mode': 'bypassPermissions' }), {}, env);
        throw new Error('not refused');
      } catch (error) {
        expect((error as Error).message).toBe(OWNER_ONLY);
      }
    }
    // An empty value is no session.
    expect(startOptionsOf(input({ effort: 'max' }), {}, { CLAUDE_CODE_SESSION_ID: '' })).toEqual({
      effort: 'max',
    });
  });

  test('inside a hosted session each flag is refused: the owner chooses', () => {
    const flags: Record<string, string | string[]>[] = [
      { 'permission-mode': 'bypassPermissions' },
      { effort: 'max' },
      { 'add-dir': [dirA] },
    ];
    for (const values of flags) {
      try {
        startOptionsOf(input(values), {}, { [TERMINAL_ENV]: 'fx-hosted' });
        throw new Error('not refused');
      } catch (error) {
        expect(error).toBeInstanceOf(CliError);
        expect((error as Error).message).toBe(OWNER_ONLY);
        expect((error as CliError).code).toBe(1);
      }
    }
  });
});

describe('starts nobody chose options for', () => {
  // The master's start and a wake-up "fresh" name no start options: the daemon fills in the
  // defaults. None of them has a parameter for it.
  test('the master and the scheduler pass none to the daemon', () => {
    for (const file of [
      'src/server/master/acts.ts',
      'src/server/master/tools.ts',
      'src/server/scheduler.ts',
      'src/server/helper/tools.ts',
    ]) {
      const source = readFileSync(join(import.meta.dir, '..', file), 'utf8');
      expect([file, /startOptions\s*:/.test(source)]).toEqual([file, false]);
    }
  });

  // A routine passes start options in one place, and only those its owner chose for it: a routine
  // that names none starts as before, with the daemon's defaults.
  test('a routine passes only what its owner chose for it', () => {
    const source = readFileSync(
      join(import.meta.dir, '..', 'src/server/routine-runner.ts'),
      'utf8',
    );
    const passed = source.split('\n').filter((line) => /startOptions\s*:/.test(line));
    expect(passed.map((line) => line.trim())).toEqual([
      '...(named ? { startOptions: options } : {}),',
    ]);
    expect(source).toContain('const named = !isDefaultStart(own);');
  });
});

process.on('exit', () => rmSync(root, { recursive: true, force: true }));

describe('what a session runs in, against the running daemon', () => {
  const old = { features: ['wake-queue', START_OPTIONS_FEATURE] };
  const able = { features: ['wake-queue', START_OPTIONS_FEATURE, SDK_FEATURE] };

  test('a terminal goes to any daemon', () => {
    for (const hello of [old, able, {}, null]) {
      expect(backingRefusal('terminal', hello, [])).toBeNull();
      expect(backingRefusal(undefined, hello, [])).toBeNull();
      expect(backingRefusal(null, hello, [SDK_FEATURE])).toBeNull();
    }
  });

  test('the Agent SDK goes to a daemon that has the feature', () => {
    expect(backingRefusal('chat', able, able.features)).toBeNull();
  });

  test('a restart is named only when this build’s daemon would have it', () => {
    expect(backingRefusal('chat', old, able.features)).toBe(RESTART_FIRST);
    expect(backingRefusal('chat', {}, able.features)).toBe(RESTART_FIRST);
    expect(backingRefusal('chat', old, old.features)).toBe(SDK_NOT_YET);
    expect(SDK_NOT_YET).not.toContain('restart');
  });

  test('no daemon answers: unknown, unless no daemon of this build could', () => {
    expect(backingRefusal('chat', null, able.features)).toBeNull();
    expect(backingRefusal('chat', null, old.features)).toBe(SDK_NOT_YET);
  });

  test('this build’s daemon announces it, so an older one is restarted first', () => {
    expect(FEATURES).toContain(SDK_FEATURE);
    expect(backingRefusal('chat', old, FEATURES)).toBe(RESTART_FIRST);
  });
});
