// `vitrine session ...`, each command, against a daemon process and a fake claude.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { getHosted, listHosted } from '../src/core/hosted.ts';
import type { HostedSession } from '../src/shared/types.ts';
import { type Daemon, MAIN, sandbox, startDaemon, until, vitrine } from './sessions-env.ts';

// Real processes and terminals: slower machines (CI) need more than the default 5 s.
setDefaultTimeout(30_000);

const box = sandbox('vitrine-cli-');
process.env.VITRINE_HOME = box.data;
process.env.CLAUDE_CONFIG_DIR = box.claudeDir;
const db = open();
let daemon: Daemon | null = null;

const run = (...args: string[]) => vitrine(box, args);

function folder(name: string): string {
  const path = join(box.work, name);
  mkdirSync(path, { recursive: true });
  return path;
}

function listJson(): { daemon: boolean; sessions: HostedSession[] } {
  const r = run('session', 'list', '--json');
  expect(r.code).toBe(0);
  return JSON.parse(r.out);
}

/** Starts a session with `vitrine session new` and returns its record once claude is ready. */
async function started(name: string, ...extra: string[]): Promise<HostedSession> {
  const r = run('session', 'new', folder(name), '-t', name, ...extra);
  expect(r.code).toBe(0);
  const id = /started (\S+)/.exec(r.out)?.[1] ?? '';
  return until(
    () => listJson().sessions.find((s) => s.id === id && s.status === 'idle' && s.claudeSessionId),
    `${name} to be ready`,
  );
}

beforeAll(async () => {
  daemon = await startDaemon(box);
});

afterAll(async () => {
  await daemon?.stop();
  db.sqlite.close();
  box.cleanup();
});

describe('vitrine session', () => {
  test('help lists the session commands', () => {
    const r = run('--help');
    for (const name of ['session list', 'session new', 'session attach', 'session import-herdr']) {
      expect(r.out).toContain(name);
    }
    expect(run('session', 'wait', '--help').out).toContain('--until');
    expect(run('session', 'nope').code).toBe(2);
  });

  test('new starts claude in the folder with a title and a first prompt; list shows it', async () => {
    const s = await started('alpha', '-p', 'first words');
    expect(s.title).toBe('alpha');
    expect(s.cwd).toBe(join(box.work, 'alpha'));
    const table = run('session', 'list').out;
    expect(table).toContain(s.id.slice(0, 8));
    expect(table).toMatch(/idle\s+fake-/);
    const read = run('session', 'read', s.id.slice(0, 6));
    expect(read.out).toContain('first prompt: first words');
  });

  test('new refuses a folder that does not exist', () => {
    const r = run('session', 'new', join(box.work, 'missing'));
    expect(r.code).toBe(1);
    expect(r.err).toContain('no such folder');
  });

  test('prompt types and submits; --wait returns when the turn ends', async () => {
    const s = await started('beta');
    const r = run('session', 'prompt', s.id, 'busy 1', '--wait', '--timeout', '20');
    expect(r.err).toBe('');
    expect(r.out.trim()).toBe('idle');
    expect(run('session', 'read', s.id, '--lines', '3').out).toContain('done');
    // a slash command, by the Claude session id
    const sid = s.claudeSessionId ?? '';
    expect(run('session', 'prompt', sid, '/clear').code).toBe(0);
    await until(
      () => getHosted(db, s.id)?.claudeSessionId?.startsWith('fake-clear-'),
      'the new id',
    );
  });

  test('keys presses named keys and characters', async () => {
    const s = await started('gamma');
    expect(run('session', 'keys', s.id, 'h', 'i', 'space', 'x', 'enter').code).toBe(0);
    await until(() => run('session', 'read', s.id).out.includes('reply: hi x'), 'the reply');
    const bad = run('session', 'keys', s.id, 'nosuchkey');
    expect(bad.code).toBe(2);
    expect(bad.err).toContain("unknown key 'nosuchkey'");
  });

  test('wait follows Claude: waiting on the owner, a timeout, and exited', async () => {
    const s = await started('delta');
    run('session', 'prompt', s.id, 'ask');
    const waiting = run('session', 'wait', s.id, '--until', 'waiting', '--timeout', '10');
    expect(waiting.out.trim()).toBe('waiting');
    const timeout = run('session', 'wait', s.id, '--until', 'busy', '--timeout', '0.5');
    expect(timeout.code).toBe(1);
    expect(timeout.err).toContain('timed out (waiting)');
    const refused = run('session', 'prompt', s.id, 'more');
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('waiting on a question');
    expect(run('session', 'prompt', s.id, '/exit', '--force').code).toBe(0);
    const exited = run('session', 'wait', s.id, '--until', 'exited', '--timeout', '10');
    expect(exited.out.trim()).toBe('exited');
    expect(run('session', 'wait', s.id, '--timeout', '1').err).toContain('the session exited');
  });

  test('stop ends a session; wake resumes it by its Claude session id', async () => {
    const s = await started('epsilon');
    const stop = run('session', 'stop', s.id);
    expect(stop.out).toContain('exited');
    expect(getHosted(db, s.id)?.state).toBe('exited');
    const wake = run('session', 'wake', s.id);
    expect(wake.code).toBe(0);
    expect(wake.out).toContain(`resuming ${s.claudeSessionId}`);
    await until(
      () =>
        run('session', 'read', s.id, '--lines', '3').out.includes(
          `fake claude ${s.claudeSessionId} ready`,
        ),
      'the resumed claude',
    );
    expect(run('session', 'wake', s.id).out).toContain('running');
  });

  test('rename and rm', async () => {
    const s = await started('zeta');
    expect(run('session', 'rename', s.id, 'Renamed one').out).toContain('"Renamed one"');
    expect(getHosted(db, s.id)?.title).toBe('Renamed one');
    const rm = run('session', 'rm', s.id.slice(0, 8));
    expect(rm.out).toContain('removed');
    expect(getHosted(db, s.id)).toBeNull();
    expect(run('session', 'read', s.id).code).toBe(1);
  });

  test('attach shows the screen, types, and detaches with Ctrl-\\', async () => {
    const s = await started('eta');
    const decoder = new TextDecoder();
    let screen = '';
    const env = { ...box.env };
    const proc = Bun.spawn([process.execPath, MAIN, 'session', 'attach', s.id], {
      cwd: box.root,
      env,
      terminal: {
        cols: 100,
        rows: 30,
        data: (_t, data) => {
          screen += decoder.decode(data, { stream: true });
        },
      },
    });
    const term = proc.terminal;
    if (!term) throw new Error('no terminal');
    await until(() => screen.includes(`fake claude ${s.claudeSessionId} ready`), 'the snapshot');
    term.write('from attach\r');
    await until(() => screen.includes('reply: from attach'), 'the reply');
    term.write('\x1c');
    const code = await proc.exited;
    term.close();
    expect(code).toBe(0);
    expect(screen).toContain(`detached from ${s.id.slice(0, 8)}`);
    // the session took the attached terminal's size, and still runs
    const now = listJson().sessions.find((x) => x.id === s.id);
    expect([now?.cols, now?.rows, now?.state]).toEqual([100, 30, 'running']);
    // without a terminal, attach is refused
    const plain = run('session', 'attach', s.id);
    expect(plain.code).toBe(1);
    expect(plain.err).toContain('needs a terminal');
  }, 30_000);

  test('import-herdr makes sleeping sessions of Claude panes, read-only, and never twice', async () => {
    const sid = 'herdr-session-0001';
    // The transcript names the folder the session was started in.
    const project = join(box.claudeDir, 'projects', '-work-theta');
    mkdirSync(project, { recursive: true });
    writeFileSync(
      join(project, `${sid}.jsonl`),
      `${JSON.stringify({ type: 'user', cwd: folder('theta'), sessionId: sid })}\n`,
    );
    const herdr = join(box.root, 'herdr');
    const panes = {
      id: 'cli:pane:list',
      result: {
        panes: [
          {
            agent: 'claude',
            agent_session: { agent: 'claude', kind: 'id', value: sid },
            agent_status: 'idle',
            cwd: '/somewhere/else',
            label: 'Theta ticket',
            pane_id: 'w1:p1',
            workspace_id: 'w1',
          },
          { agent: null, cwd: '/tmp', pane_id: 'w1:p2', label: 'a shell' },
        ],
      },
    };
    // The fake herdr answers pane list and records anything else it is asked.
    writeFileSync(
      herdr,
      `#!/bin/sh\nif [ "$1 $2" = "pane list" ]; then cat <<'EOF'\n${JSON.stringify(panes)}\nEOF\nelse echo "$@" >> "${box.root}/herdr-writes"; fi\n`,
    );
    chmodSync(herdr, 0o755);
    const env = { VITRINE_HERDR_BIN: herdr };
    const dry = vitrine(box, ['session', 'import-herdr', '--dry-run'], { env });
    expect(dry.code).toBe(0);
    expect(dry.out).toContain('would add  "Theta ticket"');
    expect(dry.out).toContain('skipped: no Claude session');
    expect(listHosted(db).some((r) => r.claudeSessionId === sid)).toBe(false);
    const real = vitrine(box, ['session', 'import-herdr'], { env });
    expect(real.out).toContain('1 session added, sleeping');
    const row = listHosted(db).find((r) => r.claudeSessionId === sid);
    expect(row).toMatchObject({
      state: 'sleeping',
      origin: 'herdr',
      originRef: 'w1:p1',
      title: 'Theta ticket',
      cwd: join(box.work, 'theta'),
    });
    const again = vitrine(box, ['session', 'import-herdr'], { env });
    expect(again.out).toContain('skipped: hosted already');
    expect(Bun.file(join(box.root, 'herdr-writes')).size).toBe(0);
  });

  test('list and rm work on the records alone without the daemon', async () => {
    await daemon?.stop();
    daemon = null;
    const listed = listJson();
    expect(listed.daemon).toBe(false);
    expect(listed.sessions.length).toBeGreaterThan(0);
    expect(run('session', 'list').out).toContain('the session daemon is not running');
    const herdr = listed.sessions.find((x) => x.origin === 'herdr');
    if (!herdr) throw new Error('no imported session');
    expect(run('session', 'rm', herdr.id).code).toBe(0);
    expect(getHosted(db, herdr.id)).toBeNull();
    const wake = run('session', 'wake', listed.sessions[0]?.id ?? '');
    expect(wake.code).toBe(1);
    expect(wake.err).toContain('the session daemon is not running');
    expect(run('doctor').out).toMatch(/sessions\s+daemon NOT running/);
  });
});
