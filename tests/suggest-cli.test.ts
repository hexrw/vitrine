// `vitrine suggest` (src/cli/suggest.ts): a session files an improvement with what is recorded
// without asking, lists, edits and withdraws its own; the per-session cap refuses with exit 2; the
// owner (outside a session) is not capped; a `vitrine batch` manifest's "suggest" files too, or
// nothing when one is wrong; the owner's `improvements` setting off stops filing.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { makeCli } from './run-cli.ts';

const SID = 'suggest-session-0001';
const OTHER = 'suggest-session-0002';
const cli = makeCli('vitrine-suggest-', SID);
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
let db: Db;

const asSession = (args: string[], sid = SID) =>
  cli.run(['suggest', ...args], { env: { CLAUDE_CODE_SESSION_ID: sid } });
const asOwner = (args: string[]) =>
  cli.run(['suggest', ...args], { env: { CLAUDE_CODE_SESSION_ID: '' } });

interface Row {
  id: string;
  source: string;
  session_id: string | null;
  target: string;
  scope: string | null;
  text: string;
  origins: string | null;
  model: string | null;
  branch: string | null;
  prompt_uuid: string | null;
  failure_uuid: string | null;
  state: string;
}
const rows = () => db.sqlite.query('SELECT * FROM suggestions ORDER BY created_at').all() as Row[];

beforeAll(() => {
  db = open();
  const dir = join(cli.claude, 'projects', '-Users-me-shop');
  mkdirSync(dir, { recursive: true });
  const lines = [
    { type: 'user', uuid: 'u-typed', gitBranch: 'fix-cart', message: { content: 'Never do that' } },
    { type: 'assistant', uuid: 'a-1', message: { model: 'claude-opus-5-5', content: [] } },
    {
      type: 'user',
      uuid: 'u-failed',
      message: { content: [{ type: 'tool_result', is_error: true, content: 'exit 1' }] },
    },
  ];
  writeFileSync(join(dir, `${SID}.jsonl`), `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
});
afterAll(() => {
  db.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

describe('vitrine suggest', () => {
  test('a session files one, with the session, model, branch and the owner prompt it answers', async () => {
    const run = await asSession([
      'Run one test file per command; CI runs the rest.',
      '--what',
      'Ran the whole test folder',
      '--target',
      'project',
      '--from',
      'owner',
      '--why',
      'Every session on this machine runs tests',
    ]);
    expect(run.err).toBe('');
    expect(run.code).toBe(0);
    expect(run.out).toMatch(/^Suggestion sg-[0-9a-f]{8} filed for project: "Run one test file/);
    expect(rows()).toMatchObject([
      {
        source: 'session',
        session_id: SID,
        target: 'project',
        scope: null,
        origins: '["owner"]',
        model: 'claude-opus-5-5',
        branch: 'fix-cart',
        prompt_uuid: 'u-typed',
        failure_uuid: null,
        state: 'new',
      },
    ]);
  });

  test('wrong words are refused with exit 1 and nothing stored', async () => {
    const before = rows().length;
    const noWhat = await asSession(['Lint the changed files only', '--target', 'global']);
    expect(noWhat.code).toBe(1);
    expect(noWhat.err).toContain('--what');
    const badTarget = await asSession(['Lint', '--what', 'Linted all', '--target', 'wiki']);
    expect(badTarget.code).toBe(1);
    expect(badTarget.err).toContain('one of global');
    const badFrom = await asSession([
      'Lint',
      '--what',
      'x',
      '--target',
      'global',
      '--from',
      'mood',
    ]);
    expect(badFrom.code).toBe(1);
    expect(rows()).toHaveLength(before);
  });

  test('the third from one session is refused with exit 2; another session and the owner are not held', async () => {
    const second = await asSession([
      'Release notes name the migration.',
      '--what',
      'The notes left out the schema change',
      '--target',
      'skill:release-notes',
      '--from',
      'failure,repeat',
    ]);
    expect(second.code).toBe(0);
    expect(rows().at(-1)).toMatchObject({
      target: 'skill',
      scope: 'release-notes',
      origins: '["failure","repeat"]',
      failure_uuid: 'u-failed',
      prompt_uuid: null,
    });
    const third = await asSession(['A third rule', '--what', 'x', '--target', 'global']);
    expect(third.code).toBe(2);
    expect(third.err).toContain('edit one instead');
    expect(
      (await asSession(['A third rule', '--what', 'x', '--target', 'global'], OTHER)).code,
    ).toBe(0);
    const owner = await asOwner(['From the owner', '--what', 'x', '--target', 'global']);
    expect(owner.code).toBe(0);
    expect(rows().at(-1)).toMatchObject({ source: 'owner', session_id: null });
  });

  test('list shows this session’s; --all every one', async () => {
    const mine = await asSession(['list']);
    expect(mine.code).toBe(0);
    expect(mine.out.trim().split('\n')).toHaveLength(2);
    expect(mine.out).toContain('skill:release-notes');
    expect((await asSession(['--list'])).out).toBe(mine.out);
    expect((await asSession(['list', '--all'])).out.trim().split('\n')).toHaveLength(4);
    const json = JSON.parse((await asSession(['list', '--json'])).out) as { sessionId: string }[];
    expect(json.every((s) => s.sessionId === SID)).toBe(true);
  });

  test('vitrine card shows the session’s suggestions with their states; none, no line', async () => {
    const card = (await cli.run(['card'], { env: { CLAUDE_CODE_SESSION_ID: SID } })).out
      .trimEnd()
      .split('\n');
    const lines = card.filter((l) => /^(suggested |\s{10})sg-/.test(l));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toStartWith('suggested sg-');
    expect(lines.join('\n')).toContain(
      '  new  skill:release-notes  "Release notes name the migration."',
    );
    expect(card.at(-2)).toStartWith('view: ');
    const none = await cli.run(['card'], {
      env: { CLAUDE_CODE_SESSION_ID: 'suggest-session-none' },
    });
    expect(none.out).not.toContain('suggested');
  });

  test('edit and withdraw act on this session’s own only', async () => {
    const [first] = rows();
    const theirs = rows().find((r) => r.session_id === OTHER);
    if (!first || !theirs) throw new Error('missing rows');
    const edited = await asSession(['edit', first.id, 'Run one test file per command.']);
    expect(edited.code).toBe(0);
    expect(rows()[0]?.text).toBe('Run one test file per command.');
    const notMine = await asSession(['withdraw', theirs.id]);
    expect(notMine.code).toBe(1);
    expect(notMine.err).toContain('no suggestion');
    const withdrawn = await asSession(['withdraw', first.id.slice(0, 7)]);
    expect(withdrawn.code).toBe(0);
    expect(withdrawn.out).toContain(`withdrew ${first.id}`);
    expect(rows()[0]?.state).toBe('withdrawn');
    expect((await asSession(['--edit', first.id, 'Too late'])).code).toBe(1);
  });

  test('delete: the owner’s only, outside a session, and a withdrawn or rejected one only', async () => {
    const [first] = rows();
    const waiting = rows().find((r) => r.state === 'new');
    if (first?.state !== 'withdrawn' || !waiting) throw new Error('missing rows');
    // Inside a Claude Code session, or a terminal Vitrine hosts: refused, exit 2, nothing deleted.
    const inside = await asSession(['delete', first.id]);
    expect(inside.code).toBe(2);
    expect(inside.err).toContain('for the owner');
    const hosted = await cli.run(['suggest', 'delete', first.id], {
      env: { CLAUDE_CODE_SESSION_ID: '', VITRINE_TERMINAL: 'h-1' },
    });
    expect(hosted.code).toBe(2);
    expect(rows().some((r) => r.id === first.id)).toBe(true);
    const notYet = await asOwner(['delete', waiting.id]);
    expect(notYet.code).toBe(1);
    expect(notYet.err).toContain('only a withdrawn or rejected suggestion');
    const done = await asOwner(['--delete', first.id.slice(0, 7)]);
    expect(done.code).toBe(0);
    expect(done.out).toContain(`deleted ${first.id}`);
    expect(rows().some((r) => r.id === first.id)).toBe(false);
  });

  test('--help gives the targets and the limits', async () => {
    const help = await asSession(['--help']);
    expect(help.code).toBe(0);
    expect(help.out).toMatch(/2\s+per\s+session/);
    expect(help.out).toContain('skill:<name>');
  });
});

describe('vitrine batch with "suggest"', () => {
  test('a manifest with only a suggestion files it; one with a wrong suggestion publishes nothing', async () => {
    const path = join(cli.home, 'manifest.json');
    const sid = 'suggest-session-0003';
    writeFileSync(
      path,
      JSON.stringify({
        suggest: {
          change: 'Name the file and the exact words.',
          what: 'A vague rule',
          target: 'global',
        },
      }),
    );
    const ok = await cli.run(['batch', path], { env: { CLAUDE_CODE_SESSION_ID: sid } });
    expect(ok.err).toBe('');
    expect(ok.code).toBe(0);
    expect(ok.out).toContain('filed for global');
    writeFileSync(
      path,
      JSON.stringify({
        items: [{ note: 'A note', title: 'Note' }],
        suggest: [{ change: 'Anything', what: 'x', target: 'wiki' }],
      }),
    );
    const bad = await cli.run(['batch', path], { env: { CLAUDE_CODE_SESSION_ID: sid } });
    expect(bad.code).toBe(2);
    expect(bad.err).toContain('suggest[0]');
    expect(
      db.sqlite.query('SELECT count(*) AS n FROM items WHERE session_id = ?').get(sid),
    ).toEqual({
      n: 0,
    });
    writeFileSync(
      path,
      JSON.stringify({
        suggest: [
          { change: 'Second rule', what: 'x', target: 'global' },
          { change: 'Third rule', what: 'x', target: 'global' },
        ],
      }),
    );
    const capped = await cli.run(['batch', path], { env: { CLAUDE_CODE_SESSION_ID: sid } });
    expect(capped.code).toBe(2);
    expect(rows().filter((r) => r.session_id === sid)).toHaveLength(1);
  });
});

describe('the improvements setting', () => {
  test('only the owner turns it off; off, filing, editing and a batch’s "suggest" file nothing, list and withdraw still work', async () => {
    const sid = 'suggest-session-0004';
    const inside = await cli.run(['settings', 'set', 'improvements', 'false'], {
      env: { CLAUDE_CODE_SESSION_ID: sid },
    });
    expect(inside.code).toBe(2);
    expect(inside.err).toContain('one of the Improvements settings, which only the owner changes');
    const filed = await asSession(['Kept before', '--what', 'x', '--target', 'global'], sid);
    expect(filed.code).toBe(0);
    const id = rows().at(-1)?.id ?? '';
    const owner = await cli.run(['settings', 'set', 'improvements', 'false'], {
      env: { CLAUDE_CODE_SESSION_ID: '' },
    });
    expect(owner.code).toBe(0);
    try {
      const before = rows().length;
      const off = await asSession(['A rule', '--what', 'x', '--target', 'global'], sid);
      expect(off.code).toBe(2);
      expect(off.err).toContain('improvements are off');
      expect((await asSession(['edit', id, 'Changed'], sid)).code).toBe(2);
      const path = join(cli.home, 'manifest-off.json');
      writeFileSync(
        path,
        JSON.stringify({
          items: [{ note: 'A note', title: 'Note' }],
          suggest: { change: 'Another rule', what: 'x', target: 'global' },
        }),
      );
      const batch = await cli.run(['batch', path], { env: { CLAUDE_CODE_SESSION_ID: sid } });
      expect(batch.code).toBe(0);
      expect(batch.err).toContain('improvements are off');
      expect(
        db.sqlite.query('SELECT count(*) AS n FROM items WHERE session_id = ?').get(sid),
      ).toEqual({ n: 1 });
      expect(rows()).toHaveLength(before);
      expect((await asSession(['list'], sid)).out).toContain('Kept before');
      expect((await asSession(['withdraw', id], sid)).code).toBe(0);
    } finally {
      await cli.run(['settings', 'reset', 'improvements'], { env: { CLAUDE_CODE_SESSION_ID: '' } });
    }
  }, 20_000);
});
