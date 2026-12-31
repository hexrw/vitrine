// `vitrine next` and the pauses of `vitrine session mode` (docs/long-living.md; src/cli/next.ts): what
// a session does with its own list, and what only its owner does.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { forRuns, makeCli } from './run-cli.ts';

const SID = 'a1b2c3d4-0000-4000-8000-0000000000c2';
const cli = makeCli('vitrine-next-cli-', SID);
const home = realpathSync(cli.home);
const work = join(home, 'work');

/** As the session itself. */
const inside = (...args: string[]) => cli.run(args, { cwd: work });
/** As the owner, in a shell of their own. */
const owner = (...args: string[]) =>
  cli.run(args, { cwd: work, env: { CLAUDE_CODE_SESSION_ID: '' } });
const said = async (run: ReturnType<typeof inside>) => {
  const { code, out, err } = await run;
  return [code, `${out}${err}`.trim()] as const;
};

beforeAll(async () => {
  mkdirSync(work, { recursive: true });
  await inside('goal', 'Keep the shop up');
}, forRuns(1));
afterAll(() => rmSync(cli.home, { recursive: true, force: true }));

describe('what is left to do', () => {
  test(
    'is there for a long-living session alone',
    async () => {
      expect(await said(inside('next'))).toEqual([
        1,
        expect.stringContaining('not a long-living session'),
      ]);
      expect((await said(owner('session', 'mode', 'long', SID)))[0]).toBe(0);
      expect(await said(inside('next'))).toEqual([0, expect.stringContaining('Nothing is left.')]);
    },
    forRuns(3),
  );

  test(
    'is added to, held, started and closed by the session',
    async () => {
      expect(await said(inside('next', 'add', 'Fix the total'))).toEqual([
        0,
        'Added n1 Fix the total',
      ]);
      await inside('question', 'Which tax rule?', '--default', 'the second');
      expect((await said(inside('next', 'add', 'Ship the rates', '--waits', 'q1')))[1]).toContain(
        'n2 Ship the rates (waits for q1)',
      );
      expect((await said(inside('next', 'start', 'n1')))[1]).toContain('Started n1.');
      expect(await said(inside('next', 'done', 'n1', '--proof', 'v9'))).toEqual([
        2,
        expect.stringContaining('no record v9'),
      ]);
      expect((await said(inside('next', 'done', 'n1')))[1]).toContain('nothing that shows it');
      expect((await said(inside('next', 'drop', 'n2')))[0]).toBe(2);
      expect((await said(inside('next', 'wait', 'n2')))[1]).toContain('n2 waits for nothing');
      const { out } = await inside('next', '--json');
      expect(JSON.parse(out).next.map((i: { ref: string }) => i.ref)).toEqual(['n2']);
    },
    forRuns(10),
  );

  test(
    'the owner’s own step says whose it is',
    async () => {
      const added = await said(owner('next', 'add', 'Look at the logs', '--top', '--session', SID));
      expect(added).toEqual([0, 'Added n3 Look at the logs (from the owner)']);
      expect((await said(inside('next')))[1]).toStartWith('n3 Look at the logs (from the owner)');
    },
    forRuns(2),
  );
});

describe('pausing', () => {
  test(
    'one and all is the owner’s: refused inside a session, going on as well',
    async () => {
      for (const flag of ['--pause', '--go-on', '--pause-all', '--go-on-all']) {
        const [code, words] = await said(inside('session', 'mode', flag));
        expect([flag, code]).toEqual([flag, 2]);
        expect(words).toContain('only the owner changes');
      }
    },
    forRuns(4),
  );

  test(
    'holds one until it goes on again, and all of them',
    async () => {
      expect((await said(owner('session', 'mode', '--pause', SID)))[1]).toStartWith('Paused:');
      expect(await said(inside('session', 'mode'))).toEqual([0, 'long\nPaused']);
      expect((await said(owner('session', 'mode', '--go-on', SID)))[0]).toBe(0);
      expect((await said(owner('session', 'mode', '--pause-all')))[0]).toBe(0);
      expect((await said(inside('session', 'mode')))[1]).toContain(
        'All long-living sessions are paused.',
      );
      expect((await said(owner('session', 'mode', '--go-on-all')))[0]).toBe(0);
    },
    forRuns(6),
  );
});
