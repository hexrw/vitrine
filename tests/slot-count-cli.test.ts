// The heavy slot with several slots, as child processes the way Claude Code and agents run them:
// what the hook prints with a count of 2, many acquires at once (never more holders than slots,
// each waiter served once), `vitrine slot count`, status, and release and keep among several
// holds. Each test has a data folder of its own. The rules on a test clock: slot-count.test.ts.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { SlotCount, SlotResponse } from '../src/shared/types.ts';
import { type Cli, makeCli } from './run-cli.ts';

setDefaultTimeout(120_000);

const made: Cli[] = [];
afterAll(() => {
  for (const cli of made) rmSync(cli.home, { recursive: true, force: true });
});

const REPO = resolve(import.meta.dir, '..');
const QUIET = { VITRINE_SLOT_POLL_MS: '100', VITRINE_PORT: '9', VITRINE_URL: 'http://127.0.0.1:9' };

/** A data folder of its own, the slot on with this count. */
function fresh(count: 'auto' | number): Cli {
  const cli = makeCli('vitrine-slot-count-cli-', 'unused');
  if (!cli.home.startsWith(tmpdir()) && !cli.home.startsWith('/private/var')) {
    throw new Error(`refusing a data folder outside the temporary folder: ${cli.home}`);
  }
  made.push(cli);
  mkdirSync(join(cli.home, 'slot'), { recursive: true });
  writeFileSync(join(cli.home, 'slot', 'config.json'), JSON.stringify({ enabled: true, count }));
  return cli;
}

const slot = (cli: Cli, args: string[], session: string, env: Record<string, string> = {}) =>
  cli.run(['slot', ...args], { env: { ...QUIET, CLAUDE_CODE_SESSION_ID: session, ...env } });

async function state(cli: Cli): Promise<SlotResponse> {
  const r = await slot(cli, ['status', '--json'], 'reader');
  expect(r.code).toBe(0);
  return JSON.parse(r.out) as SlotResponse;
}

interface HookOut {
  hookSpecificOutput: {
    permissionDecision?: string;
    permissionDecisionReason?: string;
    additionalContext?: string;
  };
}

async function preTool(cli: Cli, session: string, command: string, env = {}) {
  const r = await cli.run(['hook', 'pre-tool'], {
    shell: true,
    stdin: JSON.stringify({
      session_id: session,
      cwd: REPO,
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command },
    }),
    env: { ...QUIET, CLAUDE_CODE_SESSION_ID: '', ...env },
  });
  expect(r.code).toBe(0);
  expect(r.err).toBe('');
  return r.out.trim() ? (JSON.parse(r.out) as HookOut) : null;
}

describe('the hook with two slots', () => {
  test('two sessions granted at once, the third refused with the count, who holds, the wait', async () => {
    const cli = fresh(2);
    const first = await preTool(cli, 'sa', 'npm run build');
    expect(first?.hookSpecificOutput.additionalContext).toContain(
      'holds one of the heavy slots (2 heavy processes at a time on this machine)',
    );
    const second = await preTool(cli, 'sb', 'npm run dev');
    expect(second?.hookSpecificOutput.permissionDecision).toBeUndefined();
    const third = await preTool(cli, 'sc', 'npm ci');
    expect(third?.hookSpecificOutput.permissionDecision).toBe('deny');
    const reason = third?.hookSpecificOutput.permissionDecisionReason ?? '';
    expect(reason).toMatch(
      /^This starts an install, which needs one of this machine's 2 heavy slots, and Vitrine says all 2 are held: by \S+ \(session sa\) for \d+s; by \S+ \(session sb\) for \d+s\. Nobody is waiting; this session would be 1st in the queue\. Wait for one: run `vitrine slot acquire` with run_in_background: true/,
    );
    const status = (await slot(cli, ['status'], 'x')).out;
    expect(status).toMatch(
      /^heavy slot: on; 2 of 2 slots held \(set by hand\)\n {2}slot 1: held by \S+ \(session sa\) for \d+s, took it for a build\n {2}slot 2: held by \S+ \(session sb\) for \d+s, took it for a dev server\n$/,
    );
  });

  test('auto on a larger machine: three slots, said with how they were worked out', async () => {
    const cli = fresh('auto');
    const big = { VITRINE_SLOT_MACHINE: '64,12,4' };
    for (const s of ['sa', 'sb', 'sc']) {
      expect(
        (await preTool(cli, s, 'npm run build', big))?.hookSpecificOutput.additionalContext,
      ).toContain('3 heavy processes at a time');
    }
    const refused = await preTool(cli, 'sd', 'npm run build', big);
    expect(refused?.hookSpecificOutput.permissionDecisionReason).toContain(
      "one of this machine's 3 heavy slots",
    );
    expect((await slot(cli, ['status'], 'x', big)).out.split('\n')[0]).toBe(
      'heavy slot: on; 3 of 3 slots held (automatic: 64 GB of memory, 12 performance cores)',
    );
  });
});

describe('acquire with two slots', () => {
  test('many at once: exactly two win; waiting ones are served one per freed slot', async () => {
    const cli = fresh(2);
    const tries = await Promise.all(
      Array.from({ length: 8 }, (_, i) => slot(cli, ['acquire', '--no-wait'], `c${i}`)),
    );
    expect(tries.filter((r) => r.code === 0)).toHaveLength(2);
    expect(tries.filter((r) => r.code === 3)).toHaveLength(6);
    const sids = Array.from({ length: 5 }, (_, i) => `q${i}`);
    const waiting = Promise.all(sids.map((sid) => slot(cli, ['acquire'], sid)));
    const served: string[] = [];
    let most = 0;
    for (let i = 0; i < 600 && served.length < sids.length; i++) {
      const holders = (await state(cli)).holders ?? [];
      most = Math.max(most, holders.length);
      for (const h of holders) {
        if (sids.includes(h.session) && !served.includes(h.session)) served.push(h.session);
      }
      // One holder at a time lets go; the others keep theirs.
      const [first] = holders;
      if (first) await slot(cli, ['release'], first.session);
      await Bun.sleep(50);
    }
    expect([...served].sort()).toEqual(sids);
    expect(most).toBeLessThanOrEqual(2);
    expect((await waiting).map((r) => r.code)).toEqual(sids.map(() => 0));
  });
});

describe('vitrine slot count', () => {
  test('shows auto and its rule, sets a number, refuses a bad one, goes back to auto', async () => {
    const cli = fresh('auto');
    const shown = await slot(cli, ['count'], 'x');
    expect(shown.out).toBe(
      'heavy slot: 1 at a time (automatic: 16 GB of memory, 4 performance cores)\n' +
        '  the rule: one slot per 16 GB of memory and per 4 performance cores, whichever gives ' +
        'fewer, at least 1 and at most 4\n',
    );
    const inside = await slot(cli, ['count', '3'], 'x');
    expect(inside.code).toBe(2);
    expect(inside.err).toContain('the number of heavy slots is a setting only the owner changes');
    expect((await slot(cli, ['off'], 'x')).code).toBe(2);
    const set = await slot(cli, ['count', '3'], '');
    expect(set.out).toBe(
      'heavy slot: 3 at a time (set by hand)\n  automatic would give 1 on this machine\n',
    );
    const bad = await slot(cli, ['count', '9'], '');
    expect(bad.code).toBe(2);
    expect(bad.err).toContain('slot count: auto, or a whole number from 1 to 8');
    const json = JSON.parse((await slot(cli, ['count', '--json'], 'x')).out) as SlotCount;
    expect(json).toMatchObject({ value: 3, setting: 3, max: 8, auto: { value: 1, memoryGb: 16 } });
    expect((await slot(cli, ['count', 'auto'], '')).out).toStartWith('heavy slot: 1 at a time');
  });

  test('lowered below the holds: nobody stopped, said so', async () => {
    const cli = fresh(3);
    for (const s of ['sa', 'sb', 'sc']) await preTool(cli, s, 'npm run build');
    const lowered = await slot(cli, ['count', '1'], '');
    expect(lowered.out).toContain(
      '3 hold one now: nobody is stopped, and no new hold is granted until fewer than 1 hold',
    );
    expect((await state(cli)).holders).toHaveLength(3);
    expect((await slot(cli, ['status'], 'x')).out.split('\n')[0]).toBe(
      'heavy slot: on; 3 of 1 slots held (set by hand); no new hold until fewer than 1 hold',
    );
  });
});

describe('release and keep among several holds', () => {
  test('a session releases its own; --force every hold; keep needs a hold of its own', async () => {
    const cli = fresh(2);
    await preTool(cli, 'sa', 'npm run build');
    await preTool(cli, 'sb', 'npm run build');
    const notMine = await slot(cli, ['release'], 'sz');
    expect(notMine.code).toBe(1);
    expect(notMine.out).toContain('2 of 2 held: by');
    expect(notMine.out).toContain('None is held by this session; nothing released');
    const keep = await slot(cli, ['keep', '60'], 'sz');
    expect(keep.code).toBe(1);
    expect(keep.out).toContain('this session holds none of the slots');
    expect((await slot(cli, ['keep', '60'], 'sb')).out).toContain('(session sb)');
    expect((await slot(cli, ['keep', '60', '--session', 'sa'], 'sz')).out).toContain(
      '(session sa)',
    );
    expect((await slot(cli, ['release'], 'sb')).out).toBe('heavy slot: released\n');
    expect((await state(cli)).holders?.map((h) => h.session)).toEqual(['sa']);
    await preTool(cli, 'sc', 'npm run build');
    expect((await slot(cli, ['release', '--force'], 'sz')).out).toBe(
      'heavy slot: released 2 holds\n',
    );
    expect((await state(cli)).holders).toEqual([]);
  });
});
