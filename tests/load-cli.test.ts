// The machine's load as a session meets it, the commands and the hook as child processes on a
// temporary data folder with the file the server writes (docs/machine.md, "Its load"): a heavy
// command, `vitrine slot acquire`, `vitrine session new`, `vitrine slot status` and `vitrine
// presence`. The rules are in machine-load.test.ts and start-gate.test.ts.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { writeLoad } from '../src/core/load-file.ts';
import type { MachineLoad } from '../src/shared/types.ts';
import { type Cli, makeCli } from './run-cli.ts';

setDefaultTimeout(60_000);

const made: Cli[] = [];
afterAll(() => {
  for (const cli of made) rmSync(cli.home, { recursive: true, force: true });
});

// No test reaches a real server.
const QUIET = {
  VITRINE_SLOT_POLL_MS: '100',
  VITRINE_START_POLL_MS: '100',
  VITRINE_PORT: '9',
  VITRINE_URL: 'http://127.0.0.1:9',
};

const says = (cli: Cli, level: 'fine' | 'strained' | 'critical') => {
  const load: MachineLoad = {
    level,
    since: Date.now(),
    reasons: level === 'fine' ? [] : ['cpu'],
    load1: level === 'fine' ? 2 : level === 'strained' ? 14 : 31,
    load5: 9,
    cores: 4,
    strainedAt: 8,
    criticalAt: 16,
    memory: level === 'critical' ? 'critical' : 'ok',
    swapUsedMb: 0,
    swapGrewMb: 0,
    heldSince: level === 'critical' ? Date.now() - 1000 : null,
    at: Date.now(),
  };
  writeLoad(load, join(cli.home, 'machine-load.json'));
};

function fresh(level: 'fine' | 'strained' | 'critical'): Cli {
  const cli = makeCli('vitrine-load-cli-', 'unused');
  made.push(cli);
  mkdirSync(join(cli.home, 'slot'), { recursive: true });
  writeFileSync(join(cli.home, 'slot', 'config.json'), JSON.stringify({ enabled: true }));
  says(cli, level);
  return cli;
}

const as = (session: string) => ({ env: { ...QUIET, CLAUDE_CODE_SESSION_ID: session } });

const heavy = async (cli: Cli, session: string) => {
  const r = await cli.run(['hook', 'pre-tool'], {
    shell: true,
    stdin: JSON.stringify({
      session_id: session,
      cwd: cli.home,
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'npm run build' },
    }),
    env: { ...QUIET, CLAUDE_CODE_SESSION_ID: '' },
  });
  expect(r.err).toBe('');
  return JSON.parse(r.out).hookSpecificOutput as Record<string, string | undefined>;
};

const notices = (cli: Cli) => {
  const db = open(join(cli.home, 'vitrine.db'));
  try {
    return db.sqlite.query("SELECT title FROM notifications WHERE kind = 'start-held'").all();
  } finally {
    db.sqlite.close();
  }
};

describe('a heavy command', () => {
  test('critical: refused with the load though the slot is free', async () => {
    const out = await heavy(fresh('critical'), 'sa');
    expect(out.permissionDecision).toBe('deny');
    expect(out.permissionDecisionReason).toContain(
      'given to nobody new for now: this machine is under load (load 31, memory critical)',
    );
  });

  test('strained: granted, with the state and what to do', async () => {
    const out = await heavy(fresh('strained'), 'sa');
    expect(out.permissionDecision).toBeUndefined();
    expect(out.additionalContext).toContain('The machine is strained (load 14): run one test file');
  });

  test('acquire waits while critical, tells the owner once, and has it once that is over', async () => {
    const cli = fresh('critical');
    const none = await cli.run(['slot', 'acquire', '--no-wait'], as('sa'));
    expect([none.code, none.out]).toEqual([
      3,
      expect.stringContaining('this machine is under load'),
    ]);
    const waiting = cli.run(['slot', 'acquire'], as('sa'));
    await Bun.sleep(1500);
    expect(notices(cli)).toHaveLength(1);
    says(cli, 'fine');
    const got = await waiting;
    expect([got.code, got.out]).toEqual([0, expect.stringContaining('acquired for')]);
  });
});

describe('vitrine session new from a session', () => {
  test('critical: exit 2, nothing started or queued, and how to wait for it', async () => {
    const cli = fresh('critical');
    const r = await cli.run(['session', 'new', cli.home], as('sa'));
    expect(r.code).toBe(2);
    expect(r.err).toContain('held: this machine is under load (load 31, memory critical)');
    expect(r.err).toContain('--wait');
    expect(notices(cli)).toHaveLength(1);
  });
});

describe('what the commands say', () => {
  test('slot status ends with the machine’s state', async () => {
    const r = await fresh('critical').run(['slot', 'status'], as('sa'));
    expect(r.out.trim().split('\n').at(-1)).toContain(
      'the machine is critical: load 31 over 1 min',
    );
  });

  test('presence says it from the file while no server answers; --word is the word alone', async () => {
    const cli = fresh('strained');
    const r = await cli.run(['presence'], as('sa'));
    expect(r.out).toContain('Its load: strained, load 14 over 1 min, 9 over 5 min');
    const word = await cli.run(['presence', '--word'], as('sa'));
    expect(word.out.trim().split('\n')).toHaveLength(1);
  });
});
