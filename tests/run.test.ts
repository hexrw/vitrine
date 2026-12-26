// runCommand, the one way Vitrine runs a command and waits for it: the deadline always stops the
// command and everything it started, the promise always settles, and full pipes never deadlock.
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCommand } from '../src/core/run.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-run-'));
afterAll(() => rmSync(HOME, { recursive: true, force: true }));

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Whether every process is gone within a moment (an orphan is reaped by the system). */
async function gone(pids: number[]): Promise<boolean> {
  for (let i = 0; i < 40 && pids.some(alive); i++) await Bun.sleep(50);
  return !pids.some(alive);
}

const pidsIn = (file: string) => readFileSync(file, 'utf8').trim().split('\n').map(Number);

describe('runCommand', () => {
  test('a command that never exits is stopped at the deadline, with what it started', async () => {
    const pids = join(HOME, 'never.pids');
    const started = Date.now();
    const ran = await runCommand(
      [
        '/bin/sh',
        '-c',
        `echo $$ > "${pids}"; sleep 600 & echo $! >> "${pids}"; echo waiting; wait`,
      ],
      { timeoutMs: 300 },
    );
    expect(Date.now() - started).toBeLessThan(5000);
    expect(ran).toMatchObject({ code: null, timedOut: true, failed: null, out: 'waiting\n' });
    expect(pidsIn(pids)).toHaveLength(2);
    expect(await gone(pidsIn(pids))).toBe(true);
  });

  test('a signal stops it before the deadline, with what it started; one aborted already too', async () => {
    const pids = join(HOME, 'aborted.pids');
    const stop = new AbortController();
    const running = runCommand(
      ['/bin/sh', '-c', `echo $$ > "${pids}"; sleep 600 & echo $! >> "${pids}"; wait`],
      { timeoutMs: 15_000, signal: stop.signal },
    );
    for (let i = 0; i < 100 && !existsSync(pids); i++) await Bun.sleep(20);
    await Bun.sleep(100);
    stop.abort();
    expect(await running).toMatchObject({ code: null, timedOut: false, aborted: true });
    expect(await gone(pidsIn(pids))).toBe(true);
    const late = await runCommand(['/bin/sh', '-c', 'sleep 600'], {
      timeoutMs: 15_000,
      signal: stop.signal,
    });
    expect(late).toMatchObject({ timedOut: false, aborted: true });
  });

  test('a command that ignores SIGTERM is killed after the grace time', async () => {
    const pids = join(HOME, 'stubborn.pids');
    const started = Date.now();
    const ran = await runCommand(
      ['/bin/sh', '-c', `trap '' TERM; echo $$ > "${pids}"; while :; do sleep 0.05; done`],
      { timeoutMs: 200, graceMs: 200 },
    );
    expect(Date.now() - started).toBeLessThan(5000);
    expect(ran).toMatchObject({ code: null, timedOut: true, signal: 'SIGKILL' });
    expect(await gone(pidsIn(pids))).toBe(true);
  });

  test('a command that ends normally gives all of both streams, each larger than a pipe', async () => {
    const size = 1024 * 1024;
    const ran = await runCommand(
      [
        '/bin/sh',
        '-c',
        `head -c ${size} /dev/zero | tr '\\000' a >&2 & head -c ${size} /dev/zero | tr '\\000' b; wait`,
      ],
      { timeoutMs: 20_000 },
    );
    expect(ran).toMatchObject({ code: 0, signal: null, timedOut: false, failed: null });
    expect(ran.out.length).toBe(size);
    expect(ran.err.length).toBe(size);
    expect(/^b+$/.test(ran.out)).toBe(true);
    expect(/^a+$/.test(ran.err)).toBe(true);
    expect(ran.stdout.byteLength).toBe(size);
  });

  test('text in and the exit code out; at most maxBytes of each stream are kept', async () => {
    const ran = await runCommand(['/bin/sh', '-c', 'cat; echo oops >&2; exit 3'], {
      timeoutMs: 20_000,
      stdin: Buffer.from('hello there'),
      maxBytes: 5,
    });
    expect(ran).toMatchObject({ code: 3, out: 'hello', err: 'oops\n', timedOut: false });
  });

  test('a command that cannot start is a failure, not an exception', async () => {
    const ran = await runCommand([join(HOME, 'no-such-tool')], { timeoutMs: 1000 });
    expect(ran.code).toBeNull();
    expect(ran.timedOut).toBe(false);
    expect(ran.failed).toBeTruthy();
  });

  test.skipIf(!Bun.which('perl'))(
    'the promise settles even when a process outside the group keeps the output open',
    async () => {
      const pids = join(HOME, 'escaped.pids');
      // perl leaves the command's process group (the deadline cannot reach it) and keeps stdout.
      const leave = `perl -e 'setpgrp(0, 0); open(my $f, ">", "${pids}"); print $f "$$\\n"; close($f); sleep 600' &`;
      const started = Date.now();
      const ran = await runCommand(['/bin/sh', '-c', `${leave} echo started`], {
        timeoutMs: 300,
        graceMs: 100,
      });
      expect(Date.now() - started).toBeLessThan(5000);
      expect(ran).toMatchObject({ timedOut: true, out: 'started\n' });
      for (const pid of pidsIn(pids)) process.kill(pid, 'SIGKILL');
      expect(await gone(pidsIn(pids))).toBe(true);
    },
  );
});
