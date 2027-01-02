// `vitrine blocked` and the hooks that hear a refusal, as processes (src/cli/blocked.ts,
// src/hooks/blocked.ts; docs/blocked.md): what a session may record, clear and read, what it is
// refused, and that a hook says nothing to the session and never fails.
import { afterAll, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { forRuns, makeCli } from './run-cli.ts';

const SID = 'cart';
const cli = makeCli('vitrine-blocked-cli-', SID);
afterAll(() => rmSync(cli.home, { recursive: true, force: true }));

const as = (sid: string) => ({ env: { CLAUDE_CODE_SESSION_ID: sid } });
const STEP = ['--step', 'say that I may'];
const denied = (id: string, command = 'gh pr merge 99 --squash') =>
  JSON.stringify({
    session_id: SID,
    hook_event_name: 'PermissionDenied',
    tool_name: 'Bash',
    tool_input: { command },
    tool_use_id: id,
    reason: '[Merge Without Review]',
  });
const listed = async (sid = SID) =>
  JSON.parse((await cli.run(['blocked', '--list', '--json'], as(sid))).out) as {
    blockers: { id: string; what: string; madeBy: string; count: number }[];
    events: { by: string; guard: string | null; target: string }[];
  };

describe('vitrine blocked', () => {
  test(
    'records one, the same again is the same, and its session clears it',
    async () => {
      const first = await cli.run(['blocked', 'Reading the error reports', ...STEP], as(SID));
      expect(first.code).toBe(0);
      const id = first.out.split(' ')[0] ?? '';
      const again = await cli.run(['blocked', 'reading the error reports', ...STEP], as(SID));
      expect(again.out).toStartWith(id);
      expect((await listed()).blockers).toHaveLength(1);
      const other = await cli.run(['blocked', '--clear', id], as('mail'));
      expect([other.code, other.err]).toEqual([2, expect.stringContaining('another session’s')]);
      expect((await cli.run(['blocked', '--clear', id], as(SID))).code).toBe(0);
      expect((await listed()).blockers).toEqual([]);
    },
    forRuns(7),
  );

  test(
    'is refused without its step, with another session’s id, and for a word it does not know',
    async () => {
      expect((await cli.run(['blocked', 'Merging'], as(SID))).err).toContain('--step');
      const named = await cli.run(['blocked', 'Merging', ...STEP, '--session', 'mail'], as(SID));
      expect([named.code, named.err]).toEqual([2, expect.stringContaining('that session alone')]);
      const needs = await cli.run(['blocked', 'Merging', ...STEP, '--needs', 'luck'], as(SID));
      expect(needs.err).toContain('owner, setting, login, other');
    },
    forRuns(3),
  );
});

describe('the hooks', () => {
  test(
    'two refusals of one action make a blocker the session cannot clear; the action clears it',
    async () => {
      for (const id of ['a', 'b']) {
        const ran = await cli.run(['hook', 'permission-denied'], { stdin: denied(id), ...as(SID) });
        expect(ran).toEqual({ code: 0, out: '', err: '' });
      }
      const [blocker] = (await listed()).blockers;
      expect(blocker).toMatchObject({
        what: 'merging pull request 99',
        madeBy: 'vitrine',
        count: 2,
      });
      const own = await cli.run(['blocked', '--clear', blocker?.id ?? ''], as(SID));
      expect([own.code, own.err]).toEqual([2, expect.stringContaining('Vitrine recorded')]);
      const ran = { ...JSON.parse(denied('c')), hook_event_name: 'PostToolUse' };
      await cli.run(['hook', 'post-tool'], { stdin: JSON.stringify(ran), ...as(SID) });
      expect((await listed()).blockers).toEqual([]);
    },
    forRuns(7),
  );

  test(
    'what they cannot read fails nothing',
    async () => {
      for (const stdin of ['', 'not json', '{"session_id":"../x"}', '[]']) {
        const ran = await cli.run(['hook', 'permission-denied'], { stdin, ...as(SID) });
        expect(ran).toEqual({ code: 0, out: '', err: '' });
      }
    },
    forRuns(4),
  );
});

test(
  'a command that is the owner’s alone is kept as refused, by its guard',
  async () => {
    const ran = await cli.run(['settings', 'set', 'neverRun', 'x'], as(SID));
    expect(ran.code).toBe(2);
    expect((await listed()).events[0]).toMatchObject({
      by: 'vitrine',
      guard: 'owner-only',
      target: 'vitrine settings set neverRun x',
    });
  },
  forRuns(2),
);
