// `vitrine worktrees` as a person and as a session runs it (src/cli/worktrees.ts). It starts the
// command; what it prints is tested without it in tests/worktree-lines.test.ts.
import { expect, test } from 'bun:test';
import { forRuns, makeCli } from './run-cli.ts';

const cli = makeCli('vitrine-worktrees-', 'worktrees-session');

test(
  'with no project it says so, in words and in JSON, and refuses a project it does not know',
  async () => {
    const list = await cli.run(['worktrees']);
    expect([list.code, list.out.trim()]).toEqual([
      0,
      'no project has a worktree beside its main checkout',
    ]);
    expect(JSON.parse((await cli.run(['worktrees', '--json'])).out)).toEqual({ checkouts: [] });
    const shared = await cli.run(['worktrees', '--conflicts', '--json']);
    expect(JSON.parse(shared.out).sessions).toEqual({});
    const unknown = await cli.run(['worktrees', '--project', 'nope']);
    expect(unknown.code).toBe(2);
    expect(unknown.err).toContain('no such project: nope');
  },
  forRuns(4),
);

test(
  'nothing of it removes anything: its options are those three',
  async () => {
    for (const option of ['--remove', '--force', '--delete-branch']) {
      expect((await cli.run(['worktrees', option])).code).toBe(2);
    }
  },
  forRuns(3),
);
