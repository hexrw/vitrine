// `vitrine slot ...` and the heavy slot's hooks as child processes, as Claude Code and agents run
// them, each test on a temporary data folder of its own: what the hook prints, the queue across
// processes, lazy reaping with no server, a broken state file, and what a release stops (real
// processes). The coordinator's rules on a test clock are in slot.test.ts.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { SlotResponse } from '../src/shared/types.ts';
import { type Cli, makeCli } from './run-cli.ts';

// Each test runs the command several times, some of them waiting for the slot.
setDefaultTimeout(90_000);

const made: Cli[] = [];
const spawned: number[] = [];
afterAll(() => {
  for (const pid of spawned) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // gone
    }
  }
  for (const cli of made) rmSync(cli.home, { recursive: true, force: true });
});

const REPO = resolve(import.meta.dir, '..');
// No test reaches a real server.
const QUIET = { VITRINE_SLOT_POLL_MS: '100', VITRINE_PORT: '9', VITRINE_URL: 'http://127.0.0.1:9' };

/** A data folder of its own (under the temporary folder: checked), the slot turned on. */
function fresh(on = true): Cli {
  const cli = makeCli('vitrine-slot-cli-', 'unused');
  if (!cli.home.startsWith(tmpdir()) && !cli.home.startsWith('/private/var')) {
    throw new Error(`refusing a data folder outside the temporary folder: ${cli.home}`);
  }
  made.push(cli);
  // Turned on as Settings does: the configuration file.
  mkdirSync(join(cli.home, 'slot'), { recursive: true });
  writeFileSync(join(cli.home, 'slot', 'config.json'), JSON.stringify({ enabled: on }));
  return cli;
}

function slot(cli: Cli, args: string[], session: string, env: Record<string, string> = {}) {
  return cli.run(['slot', ...args], { env: { ...QUIET, CLAUDE_CODE_SESSION_ID: session, ...env } });
}

async function state(cli: Cli): Promise<SlotResponse> {
  const r = await slot(cli, ['status', '--json'], 'reader');
  expect(r.code).toBe(0);
  return JSON.parse(r.out) as SlotResponse;
}

interface HookOut {
  hookSpecificOutput: {
    hookEventName: string;
    permissionDecision?: string;
    permissionDecisionReason?: string;
    additionalContext?: string;
  };
}

/** The PreToolUse hook as Claude Code runs it: through a shell, the event's JSON on stdin. */
async function preTool(
  cli: Cli,
  session: string,
  command: string,
  extra: object = {},
  env: Record<string, string> = {},
) {
  const r = await cli.run(['hook', 'pre-tool'], {
    shell: true,
    stdin: JSON.stringify({
      session_id: session,
      transcript_path: join(cli.claude, 'projects', '-x', `${session}.jsonl`),
      cwd: REPO,
      permission_mode: 'default',
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command, description: 'x', timeout: 120000, run_in_background: false },
      tool_use_id: 'toolu_01',
      ...extra,
    }),
    env: { ...QUIET, CLAUDE_CODE_SESSION_ID: '', ...env },
  });
  expect(r.code).toBe(0);
  expect(r.err).toBe('');
  return r.out.trim() ? (JSON.parse(r.out) as HookOut) : null;
}

describe('the PreToolUse hook', () => {
  test('a light command, another tool, or the slot off: no output, no state touched', async () => {
    const cli = fresh();
    expect(await preTool(cli, 's1', 'git status && ls')).toBeNull();
    expect(await preTool(cli, 's1', 'npm run build', { tool_name: 'Read' })).toBeNull();
    expect(existsSync(join(cli.home, 'slot', 'slot.db'))).toBe(false);
    await slot(cli, ['off'], '');
    expect(await preTool(cli, 's1', 'npm run build')).toBeNull();
    expect(existsSync(join(cli.home, 'slot', 'slot.db'))).toBe(false);
  });

  test('with the helper’s or the classifier’s variable set: the never-run list, and no slot', async () => {
    const cli = fresh();
    for (const name of ['VITRINE_HELPER', 'VITRINE_CLASSIFIER']) {
      const env = { [name]: '1' };
      const never = await preTool(cli, 's1', 'mkfs /dev/sda', {}, env);
      expect(never?.hookSpecificOutput.permissionDecision).toBe('deny');
      expect(await preTool(cli, 's1', 'npm run build', {}, env)).toBeNull();
    }
  });

  test('grants with context only (no decision), refuses another session with deny', async () => {
    const cli = fresh();
    const granted = await preTool(cli, 'sa', 'npm run build');
    expect(Object.keys(granted?.hookSpecificOutput ?? {}).sort()).toEqual([
      'additionalContext',
      'hookEventName',
    ]);
    expect(granted?.hookSpecificOutput.hookEventName).toBe('PreToolUse');
    expect(granted?.hookSpecificOutput.additionalContext).toContain('holds the heavy slot');
    const refused = await preTool(cli, 'sb', 'cd web && npm run dev');
    expect(refused).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: expect.stringContaining('This starts a dev server'),
      },
    });
    expect(refused?.hookSpecificOutput.permissionDecisionReason).toContain('vitrine slot acquire');
    // The holder's subagent: same session id, an agent id of its own; it goes through silently.
    expect(
      await preTool(cli, 'sa', 'npm ci', { agent_id: 'a1', agent_type: 'Explore' }),
    ).toBeNull();
    const s = await state(cli);
    expect(s.holder?.session).toBe('sa');
    expect(s.history.map((e) => e.what)).toEqual(['refused', 'granted']);
  });

  test('a state file that is not a database: repaired, and the command still runs', async () => {
    const cli = fresh();
    mkdirSync(join(cli.home, 'slot'), { recursive: true });
    writeFileSync(join(cli.home, 'slot', 'slot.db'), 'garbage '.repeat(500));
    const out = await preTool(cli, 'sa', 'npm run build');
    expect(out?.hookSpecificOutput.additionalContext).toContain('holds the heavy slot');
    expect(readdirSync(join(cli.home, 'slot')).some((f) => f.startsWith('slot.db.corrupt-'))).toBe(
      true,
    );
    expect(readFileSync(join(cli.home, 'hooks', 'errors.log'), 'utf8')).toContain('moved to');
  });

  test('a state folder that cannot be made: fails open, says why in the log', async () => {
    const cli = fresh();
    // The configuration stays readable; no database can be opened where a folder is.
    mkdirSync(join(cli.home, 'slot', 'slot.db'));
    expect(await preTool(cli, 'sa', 'npm run build')).toBeNull();
    expect(readFileSync(join(cli.home, 'hooks', 'errors.log'), 'utf8')).toContain('slot pre-tool');
  });

  test('time: a light command and a heavy one', async () => {
    const cli = fresh();
    const time = async (command: string) => {
      const started = performance.now();
      await preTool(cli, 'sa', command);
      return performance.now() - started;
    };
    await time('ls');
    const light = Math.min(await time('git status'), await time('ls -la'));
    const heavy = Math.min(await time('npm run build'), await time('npm run build'));
    console.log(
      `hook from source, child process included: light ${light.toFixed(0)} ms, heavy ${heavy.toFixed(0)} ms`,
    );
    // From source through bun (transpiling included): a loose bound. The built binary is measured
    // in docs/slot.md.
    expect(light).toBeLessThan(2000);
    expect(heavy).toBeLessThan(3000);
  });
});

describe('vitrine slot', () => {
  test('release by another session is refused; keep, unkeep, release', async () => {
    const cli = fresh();
    await preTool(cli, 'sa', 'npm run build');
    const refused = await slot(cli, ['release'], 'sb');
    expect(refused.code).toBe(1);
    expect(refused.out).toContain('It is not held by this session; nothing released');
    const kept = await slot(cli, ['keep', '240'], 'sb');
    expect(kept.out).toContain('kept until');
    expect((await state(cli)).holder?.keptUntil).not.toBeNull();
    expect((await slot(cli, ['keep', 'forever'], 'sa')).out).toContain('kept until released');
    expect((await slot(cli, ['unkeep'], 'sa')).out).toContain('The reaper is active again');
    expect((await slot(cli, ['keep', 'soon'], 'sa')).code).toBe(2);
    expect((await slot(cli, ['release'], 'sa')).out).toBe('heavy slot: released\n');
    expect((await slot(cli, ['release'], 'sa')).out).toBe('heavy slot: already free\n');
    expect((await slot(cli, ['keep'], 'sa')).code).toBe(1);
  });

  test('acquire: exit 3 with --no-wait while held; waiters wake in the order they came', async () => {
    const cli = fresh();
    await preTool(cli, 'holder', 'npm run build');
    const busy = await slot(cli, ['acquire', '--no-wait'], 'w0');
    expect(busy.code).toBe(3);
    expect(busy.out).toContain('held by');
    // Three waiters, one after another, each in the queue before the next starts.
    const waiting: Promise<{ code: number }>[] = [];
    for (const sid of ['w1', 'w2', 'w3']) {
      waiting.push(slot(cli, ['acquire'], sid));
      for (let i = 0; i < 100; i++) {
        if ((await state(cli)).queue.some((w) => w.session === sid)) break;
        await Bun.sleep(100);
      }
    }
    expect((await state(cli)).queue.map((w) => w.session)).toEqual(['w1', 'w2', 'w3']);
    const order: string[] = [];
    let holder = 'holder';
    for (let round = 0; round < 3; round++) {
      expect((await slot(cli, ['release'], holder)).code).toBe(0);
      let next: string | undefined;
      for (let i = 0; i < 100 && !next; i++) {
        const s = await state(cli);
        if (s.holder && s.holder.session !== holder) next = s.holder.session;
        else await Bun.sleep(100);
      }
      expect(next).toBeDefined();
      holder = next ?? '';
      order.push(holder);
    }
    expect(order).toEqual(['w1', 'w2', 'w3']);
    expect((await Promise.all(waiting)).map((r) => r.code)).toEqual([0, 0, 0]);
  });

  test('many acquires at once: exactly one wins; waiting ones are all served, none lost', async () => {
    const cli = fresh();
    const tries = await Promise.all(
      Array.from({ length: 8 }, (_, i) => slot(cli, ['acquire', '--no-wait'], `c${i}`)),
    );
    expect(tries.filter((r) => r.code === 0)).toHaveLength(1);
    expect(tries.filter((r) => r.code === 3)).toHaveLength(7);
    const sids = Array.from({ length: 6 }, (_, i) => `q${i}`);
    const waiting = Promise.all(sids.map((sid) => slot(cli, ['acquire'], sid)));
    // Each holder in turn is seen, then released; every waiter must get it once.
    const served: string[] = [];
    for (let i = 0; i < 600 && served.length < sids.length; i++) {
      const now = (await state(cli)).holder?.session;
      if (now) {
        if (sids.includes(now) && !served.includes(now)) served.push(now);
        await slot(cli, ['release'], now);
      }
      await Bun.sleep(50);
    }
    expect([...served].sort()).toEqual(sids);
    expect((await waiting).map((r) => r.code)).toEqual(sids.map(() => 0));
  });

  test('with no server, a pass of the reaper runs when status is asked', async () => {
    const cli = fresh();
    await preTool(cli, 'sa', 'npm run build');
    const later = String(Date.now() + 6 * 60_000);
    const r = await slot(cli, ['status', '--json'], 'reader', { VITRINE_SLOT_NOW: later });
    const s = JSON.parse(r.out) as SlotResponse;
    expect(s.holder).toBeNull();
    expect(s.history[0]?.what).toBe('reaped');
    expect(s.history[0]?.detail).toMatch(/^nothing heavy was running for 6m/);
    // The next heavy command of another session gets it at once.
    const out = await preTool(cli, 'sb', 'npm run build');
    expect(out?.hookSpecificOutput.additionalContext).toContain('holds the heavy slot');
  });

  test('status, queue and the session-end hook', async () => {
    const cli = fresh();
    await preTool(cli, 'sa', 'npm run build');
    expect((await slot(cli, ['status'], 'x')).out).toMatch(
      /^heavy slot: on; 1 slot \(automatic: 16 GB of memory, 4 performance cores\)\n {2}held by \S+ \(session sa\) for \d+s, took it for a build\n$/,
    );
    expect((await slot(cli, ['queue'], 'x')).out).toBe('nobody waits for the heavy slot\n');
    const end = await cli.run(['hook', 'session-end'], {
      stdin: JSON.stringify({ session_id: 'sa', hook_event_name: 'SessionEnd', reason: 'other' }),
      env: QUIET,
    });
    expect(end.out).toBe('');
    expect((await state(cli)).history[0]).toMatchObject({
      what: 'released',
      detail: 'its session ended',
    });
  });

  test('a session-end named for a session that goes on frees nothing', async () => {
    const cli = fresh();
    const sessions = join(cli.claude, 'sessions');
    mkdirSync(sessions, { recursive: true });
    const runs = (pid: number, sessionId: string) =>
      writeFileSync(
        join(sessions, `${pid}.json`),
        JSON.stringify({ pid, sessionId, cwd: REPO, updatedAt: Date.now() }),
      );
    // This test process plays the `claude` above the hook, another process the holder's.
    const holder = Bun.spawn(['sleep', '60'], { stdio: ['ignore', 'ignore', 'ignore'] });
    runs(process.pid, 'caller');
    runs(holder.pid, 'holder');
    await preTool(cli, 'holder', 'npm run build');
    const end = () =>
      cli.run(['hook', 'session-end'], {
        stdin: JSON.stringify({
          session_id: 'holder',
          hook_event_name: 'SessionEnd',
          reason: 'other',
        }),
        env: QUIET,
      });
    try {
      await end();
      expect((await state(cli)).history.some((h) => h.what === 'released')).toBe(false);
    } finally {
      holder.kill();
      await holder.exited;
    }
    await end();
    expect((await state(cli)).history[0]).toMatchObject({ what: 'released' });
  });
});

describe('what a release stops', () => {
  // ps prints a command of several lines, or with a letter past ASCII, in other characters.
  test.each([
    ['one line', 'VITRINE_SLOT=heavy sleep 301 & sleep 302'],
    ['several lines', 'VITRINE_SLOT=heavy sleep 301 &\n\t# é — ž\nsleep 302'],
  ])('only the process group recorded for the hold, never another one: %s', async (_, command) => {
    const cli = fresh();
    // This test process plays the session's claude: its live file names it.
    mkdirSync(join(cli.claude, 'sessions'), { recursive: true });
    writeFileSync(
      join(cli.claude, 'sessions', `${process.pid}.json`),
      JSON.stringify({ pid: process.pid, sessionId: 'sr', cwd: REPO, name: 'release-test' }),
    );
    const granted = await preTool(cli, 'sr', command);
    expect(granted?.hookSpecificOutput.additionalContext).toContain('holds the heavy slot');
    // Claude Code's shell for that command, and another group of this same claude.
    const spawn = (text: string) => {
      const proc = Bun.spawn(['/bin/sh', '-c', `eval '${text}'`], {
        detached: true,
        stdio: ['ignore', 'ignore', 'ignore'],
      });
      spawned.push(proc.pid);
      return proc.pid;
    };
    const recorded = spawn(command);
    const other = spawn('sleep 303 & sleep 304');
    const groupAlive = (pgid: number) => {
      try {
        process.kill(-pgid, 0);
        return true;
      } catch {
        return false;
      }
    };
    await Bun.sleep(300);
    expect(groupAlive(recorded) && groupAlive(other)).toBe(true);
    const r = await slot(cli, ['release'], 'sr');
    expect(r.out).toBe('heavy slot: released (3 processes stopped)\n');
    for (let i = 0; i < 30 && groupAlive(recorded); i++) await Bun.sleep(100);
    expect(groupAlive(recorded)).toBe(false);
    expect(groupAlive(other)).toBe(true);
  });
});

describe('installing the hooks', () => {
  test('on: hooks install adds PreToolUse and SessionEnd; off: SessionEnd goes, and PreToolUse stays for the never-run list', async () => {
    const cli = fresh();
    const settings = join(cli.claude, 'settings.json');
    const hooks = (action: string) =>
      cli.run(['hooks', action, '--settings', settings, '--bin', '/opt/vitrine'], { env: QUIET });
    await hooks('install');
    const on = JSON.parse(readFileSync(settings, 'utf8')) as {
      hooks: Record<string, { matcher?: string; hooks: { command: string }[] }[]>;
    };
    // The question tool (on by default) shares the group: PreToolUse also sees AskUserQuestion.
    expect(on.hooks.PreToolUse?.[0]).toEqual({
      matcher: 'Bash|Monitor|AskUserQuestion',
      hooks: [{ type: 'command', command: '/opt/vitrine hook pre-tool || true', timeout: 10 }],
    } as never);
    expect(on.hooks.SessionEnd?.[0]?.hooks[0]?.command).toBe(
      '/opt/vitrine hook session-end || true',
    );
    await slot(cli, ['off'], '');
    await hooks('install');
    const off = JSON.parse(readFileSync(settings, 'utf8')) as { hooks: Record<string, unknown> };
    expect(Object.keys(off.hooks).sort()).toEqual([
      'MessageDisplay',
      'PermissionRequest',
      'PostToolUse',
      'PostToolUseFailure',
      'PermissionDenied',
      'PreCompact',
      'PreToolUse',
      'SessionStart',
      'Stop',
      'SubagentStart',
      'UserPromptSubmit',
    ]);
    expect((off.hooks.PreToolUse as { matcher: string }[])[0]?.matcher).toBe(
      'Bash|Monitor|AskUserQuestion',
    );
    await slot(cli, ['on'], '');
    await hooks('install');
    await hooks('remove');
    expect(readFileSync(settings, 'utf8').includes('vitrine')).toBe(false);
  });

  test('doctor: on and its hooks installed; a hook of the user’s own is left alone', async () => {
    const cli = fresh();
    const settings = join(cli.claude, 'settings.json');
    const own = '/home/me/bin/check-command';
    writeFileSync(
      settings,
      JSON.stringify({
        hooks: {
          PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: own }] }],
        },
      }),
    );
    await cli.run(['hooks', 'install', '--settings', settings, '--bin', '/opt/vitrine'], {
      env: QUIET,
    });
    const doctor = await cli.run(['doctor'], { env: QUIET });
    expect(doctor.out).toContain('heavy slot on; its hooks installed');
    expect(doctor.out).not.toContain(own);
    expect(readFileSync(settings, 'utf8')).toContain(own);
  });
});
