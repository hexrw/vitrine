// How a hosted session starts, with the fake login shell of tests/sessions-env.ts: claude straight
// from the environment the shell's start-up files build, read once without a terminal; through
// the shell as before when that cannot be read; and a shell that waits on the owner before Claude
// is up, which is reported with its last line and never answered.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { call } from '../src/daemon/client.ts';
import { watchTrust } from '../src/daemon/trust.ts';
import type { HostedSession } from '../src/shared/types.ts';
import { type Daemon, sandbox, startDaemon, until, vitrine } from './sessions-env.ts';

// Real processes and terminals: slower machines (CI) need more than the default 5 s.
setDefaultTimeout(30_000);

const box = sandbox('vitrine-launch-');
process.env.VITRINE_HOME = box.data;
process.env.CLAUDE_CONFIG_DIR = box.claudeDir;
const db = open();
let daemon: Daemon;

// `claude` by name: only the fake shell's start-up puts it on PATH. The environment is read with
// a short deadline, so a slow start-up falls back to the shell within a test.
const DAEMON_ENV = { VITRINE_SESSION_CLAUDE: 'claude', VITRINE_SESSIONS_ENV_MS: '2000' };

beforeAll(async () => {
  daemon = await startDaemon(box, DAEMON_ENV);
});

afterAll(async () => {
  await daemon?.stop();
  db.sqlite.close();
  box.cleanup();
});

/** A folder of its own, holding the fake shell's marker files (name, content). */
function folder(name: string, ...markers: (string | [string, string])[]): string {
  const path = join(box.work, name);
  mkdirSync(path, { recursive: true });
  for (const marker of markers) {
    const [file, content] = typeof marker === 'string' ? [marker, ''] : marker;
    writeFileSync(join(path, file), content);
  }
  return path;
}

const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '');
const screen = async (id: string) => (await call('read', { id })).text;
const get = (id: string) => call('get', { id });

/** Waits until Claude (the fake) is up in the session: its own status says idle. */
const up = (session: HostedSession, timeoutMs = 10_000) =>
  until(
    async () => (await get(session.id)).status === 'idle',
    `claude to be up in ${session.title}`,
    timeoutMs,
    () => `shell.log: ${read(join(session.cwd, 'shell.log')).trim().replace(/\n/g, ' | ')}`,
  );

const QUESTION = '[fake-shell] Would you like to update? [Y/n]';

describe('starting claude', () => {
  test('claude starts straight from the environment the start-up files build, found on their PATH', async () => {
    const cwd = folder('direct', '.shell-noise');
    const session = await call('create', { cwd, title: 'direct', prompt: 'hello' });
    await up(session);
    const env = read(join(cwd, 'claude.env'));
    expect(env).toContain('FAKE_SHELL_VAR=set by the start-up files\n');
    expect(env).toContain(`PATH=${join(box.root, 'bin')}:`);
    expect(env).toContain(`VITRINE_TERMINAL=${session.id}\n`);
    expect(env).toContain('TERM=xterm-256color\n');
    expect(read(join(cwd, 'claude.args')).trim()).toBe('hello');
    // The shell ran once, without a terminal; what it printed never reached the session.
    expect(read(join(cwd, 'shell.log'))).toBe('start (none)\n');
    expect(await screen(session.id)).not.toContain('fake shell');
    // Claude is the terminal's own process.
    expect(read(join(box.claudeDir, 'sessions', `${session.pid}.json`))).toContain(session.cwd);
    // Never an environment in the log.
    expect(daemon.log()).not.toContain('fake-secret-0f4c2a');
    expect(daemon.log()).not.toContain('FAKE_SHELL_VAR');
  });

  test('a question the start-up files ask on a terminal never shows: Claude starts', async () => {
    const cwd = folder('asks', '.shell-ask', '.shell-ask-tty');
    const session = await call('create', { cwd, title: 'asks', prompt: 'not lost' });
    await up(session);
    expect(read(join(cwd, 'shell.log'))).toBe('start (none)\nno terminal to ask on\n');
    const shown = await screen(session.id);
    expect(shown).not.toContain('Would you like to update');
    expect(shown).toContain('first prompt: not lost');
  });

  test('when the environment is not read in time, the session starts through the shell, and the log says why', async () => {
    const cwd = folder('slow', ['.shell-slow', '3']);
    const session = await call('create', { cwd, title: 'slow' });
    await up(session, 15_000);
    expect(read(join(cwd, 'shell.log'))).toBe('start (none)\nstart (terminal)\n');
    expect(read(join(cwd, 'claude.env'))).toContain('FAKE_SHELL_VAR=set by the start-up files\n');
    expect(daemon.log()).toMatch(/did not finish its start-up files within 2 s/);
    expect(daemon.log()).toContain(`started ${session.id}`);
    expect(daemon.log()).toMatch(/through the login shell/);
  });

  test('a start-up that fails without a terminal: through the shell as well', async () => {
    const cwd = folder('fails', '.shell-fail');
    const session = await call('create', { cwd, title: 'fails' });
    await up(session);
    expect(read(join(cwd, 'shell.log'))).toBe('start (none)\nstart (terminal)\n');
    expect(daemon.log()).toMatch(/exited with code 7 before it printed its environment/);
  });

  test('an alias named claude is not what runs, as before; the log says so', async () => {
    const cwd = folder('alias', '.shell-alias');
    const session = await call('create', { cwd, title: 'alias' });
    await up(session);
    expect(await screen(session.id)).not.toContain('from the alias');
    expect(read(join(cwd, 'shell.log'))).toBe('start (none)\n');
    expect(daemon.log()).toMatch(/claude is an alias in .*start-up files/);
  });
});

describe('a shell that waits before Claude is up', () => {
  test('is reported with its last line, counts as waiting on the owner, and is never answered', async () => {
    // The environment cannot be read, so the shell starts on the terminal, where it asks.
    const cwd = folder('waits', '.shell-fail', '.shell-ask');
    const session = await call('create', { cwd, title: 'waits' });
    const waiting = await until(async () => {
      const s = await get(session.id);
      return s.dialog === 'shell' ? s : null;
    }, 'the shell question in the record');
    expect(waiting).toMatchObject({ state: 'running', status: null, dialogText: QUESTION });
    const listed = (await vitrine(box, ['session', 'list'])).out;
    expect(listed).toContain(`waiting in the shell before Claude starts: "${QUESTION}"`);
    // Nothing answers it.
    await Bun.sleep(1500);
    expect(read(join(cwd, 'shell.log'))).not.toContain('answered');
    expect((await get(session.id)).dialog).toBe('shell');
    // The owner answers: Claude starts and the state goes.
    await call('send', { id: session.id, data: 'n\r' });
    await up(session);
    expect(read(join(cwd, 'shell.log'))).toContain('answered: n\n');
    const after = await get(session.id);
    expect(after.dialog ?? null).toBeNull();
    expect(after.dialogText ?? null).toBeNull();
  });

  test('Claude arriving late still gets its trust dialog answered and the first prompt', async () => {
    const cwd = folder('late', '.shell-fail', '.shell-ask', '.untrusted');
    const session = await call('create', { cwd, title: 'late', prompt: 'after the shell' });
    // Watches as the server's POST with trust does, with a deadline shorter than the shell's wait.
    const watched = watchTrust(db, session.id, true, { timeoutMs: 1500 });
    await until(async () => (await get(session.id)).dialog === 'shell', 'the shell question');
    await Bun.sleep(1000);
    await call('send', { id: session.id, data: 'y\r' });
    expect(await watched).toBe('trusted');
    await up(session);
    const shown = await screen(session.id);
    expect(shown).toContain('trusted');
    expect(shown).toContain('first prompt: after the shell');
  });

  test('without an answer to give, the watch says the session waits in the shell', async () => {
    const cwd = folder('told', '.shell-fail', '.shell-ask');
    const session = await call('create', { cwd, title: 'told' });
    expect(await watchTrust(db, session.id, false, { timeoutMs: 10_000 })).toBe('shell');
    await call('send', { id: session.id, data: 'n\r' });
    await up(session);
  });
});
