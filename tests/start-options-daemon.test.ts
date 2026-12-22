// Start options in the session daemon (src/daemon/daemon.ts, launch.ts), with the fake claude of
// tests/sessions-env.ts, which writes its arguments to claude.args: a create's options are checked,
// kept with the session (hosted_sessions.start_options) and given to claude at its first start and
// at every later one; a create without them gets the defaults as they are then, and a later change
// of the defaults leaves the session as it was. With no option, claude's line is today's.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { getHosted, listHosted } from '../src/core/hosted.ts';
import { resetSettings, setSettings } from '../src/core/settings.ts';
import { call, DaemonError } from '../src/daemon/client.ts';
import { type CreateParams, START_OPTIONS_FEATURE } from '../src/daemon/protocol.ts';
import type { HostedSession, HostedStartOptions } from '../src/shared/types.ts';
import { type Daemon, sandbox, startDaemon, until } from './sessions-env.ts';

// Real processes and terminals: slower machines (CI) need more than the default 5 s.
setDefaultTimeout(30_000);

const box = sandbox('vitrine-start-options-');
process.env.VITRINE_HOME = box.data;
process.env.CLAUDE_CONFIG_DIR = box.claudeDir;
const db = open();
let daemon: Daemon;

beforeAll(async () => {
  resetSettings(db, null);
  daemon = await startDaemon(box);
});

afterAll(async () => {
  await daemon?.stop();
  db.sqlite.close();
  box.cleanup();
});

function folder(name: string): string {
  const path = join(box.work, name);
  mkdirSync(path, { recursive: true });
  return path;
}

const argsOf = (cwd: string) => {
  const path = join(cwd, 'claude.args');
  return existsSync(path) ? readFileSync(path, 'utf8').split('\n').slice(0, -1) : [];
};

/** Waits for claude (the fake) to have written its arguments since `after` (a former line). */
const started = (cwd: string, after: string[] | null = null) =>
  until(() => {
    const now = argsOf(cwd);
    return now.length > 0 && JSON.stringify(now) !== JSON.stringify(after) ? now : null;
  }, `claude to start in ${cwd}`);

/** Stops the session and starts it again; claude's arguments the second time. */
async function restart(session: HostedSession): Promise<string[]> {
  const before = argsOf(session.cwd);
  await until(() => !!getHosted(db, session.id)?.claudeSessionId, 'its Claude session id');
  await call('stop', { id: session.id });
  await call('wake', { id: session.id });
  return started(session.cwd, before);
}

async function refusal(params: CreateParams): Promise<string> {
  try {
    await call('create', params);
  } catch (error) {
    expect(error).toBeInstanceOf(DaemonError);
    return (error as Error).message;
  }
  throw new Error('not refused');
}

describe('a create', () => {
  test('the daemon says it applies start options', async () => {
    expect((await call('hello', {})).features).toContain(START_OPTIONS_FEATURE);
  });

  test('with no option and Claude Code’s defaults: claude’s line is today’s', async () => {
    const cwd = folder('plain');
    const session = await call('create', { cwd, title: 'plain', prompt: 'hello' });
    expect(await started(cwd)).toEqual(['hello']);
    expect(session.startOptions ?? null).toBeNull();
    expect(getHosted(db, session.id)?.startOptions).toBeNull();
    const again = await restart(session);
    expect(again[0]).toBe('--resume');
    expect(again).toHaveLength(2);
  });

  test('options asked for are kept with the session and given again at every start', async () => {
    const cwd = folder('optioned');
    const other = folder('optioned-docs');
    const startOptions: HostedStartOptions = {
      permissionMode: 'plan',
      effort: 'high',
      addDirs: [other],
    };
    const session = await call('create', { cwd, title: 'optioned', prompt: 'go', startOptions });
    const options = ['--permission-mode', 'plan', '--effort', 'high', `--add-dir=${other}`];
    expect(await started(cwd)).toEqual([...options, 'go']);
    expect(session.startOptions).toEqual(startOptions);
    expect(JSON.parse(getHosted(db, session.id)?.startOptions ?? 'null')).toEqual(startOptions);
    // A later change of the defaults leaves it as it was; a resume carries its own.
    setSettings(db, { startPermissionMode: 'bypassPermissions', startEffort: 'low' });
    try {
      const again = await restart(session);
      expect(again.slice(0, 1)).toEqual(['--resume']);
      expect(again.slice(2)).toEqual(options);
    } finally {
      resetSettings(db, null);
    }
  });

  test('a create naming none gets the defaults as they are then, kept', async () => {
    setSettings(db, { startEffort: 'max' });
    const cwd = folder('defaulted');
    try {
      const session = await call('create', { cwd, title: 'defaulted' });
      expect(await started(cwd)).toEqual(['--effort', 'max']);
      expect(session.startOptions).toEqual({ effort: 'max' });
      resetSettings(db, null);
      const again = await restart(session);
      expect(again.slice(2)).toEqual(['--effort', 'max']);
    } finally {
      resetSettings(db, null);
    }
    // An explicit none is none, whatever the defaults.
    setSettings(db, { startEffort: 'max' });
    try {
      const none = folder('explicit-none');
      await call('create', { cwd: none, title: 'none', prompt: 'x', startOptions: {} });
      expect(await started(none)).toEqual(['x']);
    } finally {
      resetSettings(db, null);
    }
  });
});

describe('what the daemon refuses itself', () => {
  test('an unknown mode, an unknown effort, a relative or missing folder, a ninth folder', async () => {
    const cwd = folder('refused');
    const before = listHosted(db).length;
    expect(await refusal({ cwd, startOptions: { permissionMode: 'yolo' as never } })).toContain(
      'start options: Permissions: not one of',
    );
    expect(await refusal({ cwd, startOptions: { effort: 'extreme' as never } })).toContain(
      'start options: Effort: not one of',
    );
    expect(await refusal({ cwd, startOptions: { addDirs: ['relative/docs'] } })).toContain(
      'not an absolute folder path',
    );
    expect(await refusal({ cwd, startOptions: { addDirs: [join(box.work, 'gone')] } })).toContain(
      'no such folder',
    );
    const nine = Array.from({ length: 9 }, (_, i) => folder(`many-${i}`));
    expect(await refusal({ cwd, startOptions: { addDirs: nine } })).toContain('at most 8 folders');
    expect(
      await refusal({ cwd, startOptions: { extra: '--dangerously-skip-permissions' } as never }),
    ).toContain('not a start option: extra');
    // Nothing was started or kept.
    expect(listHosted(db).length).toBe(before);
    expect(argsOf(cwd)).toEqual([]);
  });

  test('a folder gone since the create refuses the next start, in words', async () => {
    const cwd = folder('folder-gone');
    const docs = folder('folder-gone-docs');
    const session = await call('create', {
      cwd,
      title: 'folder gone',
      startOptions: { addDirs: [docs] },
    });
    await started(cwd);
    await until(() => !!getHosted(db, session.id)?.claudeSessionId, 'its Claude session id');
    await call('stop', { id: session.id });
    rmSync(docs, { recursive: true, force: true });
    try {
      await call('wake', { id: session.id });
      throw new Error('not refused');
    } catch (error) {
      expect((error as Error).message).toContain('its start options cannot be applied');
      expect((error as Error).message).toContain('no such folder');
    }
  });
});
