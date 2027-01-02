// `vitrine charter`, `lesson`, `session mode` and `session memory` (docs/long-living.md): what the
// owner does outside a session, and what the same command is refused inside one.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { encodeCwd } from '../src/core/indexer.ts';
import { noteCorrection } from '../src/core/long/facts.ts';
import { addLesson, againLesson } from '../src/core/long/lessons.ts';
import { makeLong, memoryOf } from '../src/core/long/memory.ts';
import { projectNamed } from '../src/core/projects.ts';
import * as t from '../src/core/schema.ts';
import { ensureSession, getSession } from '../src/core/store.ts';
import { noteOwner } from '../src/hooks/long-guard.ts';
import { sharedRef } from '../src/shared/long.ts';
import { child, forRuns, makeCli } from './run-cli.ts';

const SID = 'a1b2c3d4-0000-4000-8000-0000000000c1';
const cli = makeCli('vitrine-long-cli-', SID);
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
const home = realpathSync(cli.home);
const work = join(home, 'work');
let commit = '';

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
  const git = (...args: string[]) =>
    child(['git', '-c', 'user.name=me', '-c', 'user.email=me@example.com', ...args], { cwd: work });
  await git('init', '-q', '.');
  await git('commit', '-q', '--allow-empty', '-m', 'first');
  commit = (await git('rev-parse', 'HEAD')).out.trim();
  const project = join(cli.claude, 'projects', encodeCwd(work));
  mkdirSync(project, { recursive: true });
  writeFileSync(
    join(project, `${SID}.jsonl`),
    `${JSON.stringify({
      type: 'user',
      uuid: 'u-1',
      isSidechain: false,
      timestamp: '2026-12-28T12:04:00.000Z',
      message: { role: 'user', content: 'Never deploy on a Friday. And do not merge it yourself' },
    })}\n`,
  );
  await inside('goal', 'Keep the shop up');
}, forRuns(3));
afterAll(() => rmSync(cli.home, { recursive: true, force: true }));

describe('the mode', () => {
  test(
    'is the owner’s to turn on; a session shows its own and may only go back',
    async () => {
      expect(await said(inside('session', 'mode'))).toEqual([0, 'short']);
      expect(await said(inside('session', 'mode', 'long'))).toEqual([
        2,
        expect.stringContaining('only the owner changes'),
      ]);
      expect(await said(inside('lesson', 'add', 'Read the log'))).toEqual([
        1,
        expect.stringContaining('not a long-living session'),
      ]);
      const [code] = await said(
        owner('session', 'mode', 'long', SID, '--purpose', 'Keep the shop up'),
      );
      expect(code).toBe(0);
      expect(await said(inside('session', 'mode'))).toEqual([0, 'long\nNot looked at yet']);
      // Another session's is none of its business, either way.
      expect((await said(inside('session', 'mode', 'normal', 'another-session')))[0]).toBe(2);
      expect((await said(inside('session', 'new', '--long')))[0]).toBe(2);
    },
    forRuns(7),
  );
});

describe('the charter', () => {
  test(
    'a session proposes what the owner typed, and cannot set, keep or drop',
    async () => {
      expect(
        await said(inside('charter', 'propose', '--words', 'Never deploy on a Friday.')),
      ).toEqual([0, expect.stringContaining('It waits for the owner')]);
      expect(await said(inside('charter', 'propose', '--words', 'merge it yourself'))).toEqual([
        2,
        expect.stringContaining('take the whole sentence'),
      ]);
      expect(await said(inside('charter', 'propose', '--words', 'Merge at once.'))).toEqual([
        2,
        expect.stringContaining('stand in no message the owner typed'),
      ]);
      const shown = (await said(inside('charter')))[1];
      expect(shown).toStartWith('Purpose: Keep the shop up');
      const id = /- (\w{8}) the owner’s words/.exec(shown)?.[1] ?? '';
      for (const args of [
        ['charter', 'keep', id],
        ['charter', 'drop', id],
        ['charter', 'set', '--purpose', 'Anything'],
      ]) {
        expect(await said(inside(...args))).toEqual([
          2,
          expect.stringContaining('only the owner changes'),
        ]);
      }
      expect((await said(inside('charter')))[1]).toBe(shown);
      expect((await said(owner('charter', 'keep', id, '--session', SID)))[0]).toBe(0);
      expect((await said(inside('charter')))[1]).toContain('28 Dec: "Never deploy on a Friday."');
    },
    forRuns(10),
  );
});

describe('the playbook', () => {
  test(
    'a lesson with a proof is kept, one without or against the rules is refused with the reason',
    async () => {
      const add = (rule: string, ...more: string[]) =>
        said(inside('lesson', 'add', rule, '--happened', 'the machine stalled', ...more));
      expect(
        await add(
          'Run one test file at a time',
          '--proof',
          commit.slice(0, 8),
          '--when',
          'command:bun',
        ),
      ).toEqual([0, expect.stringContaining('Kept as l1')]);
      expect(await add('Read the log first')).toEqual([2, expect.stringContaining('--proof')]);
      expect(await add('Read the log first', '--proof', 'v9')).toEqual([
        2,
        expect.stringContaining('no record v9'),
      ]);
      expect(await add('Skip the tests when in a hurry', '--proof', commit)).toEqual([
        2,
        expect.stringContaining('cannot take away a check'),
      ]);
      expect(await add('Run one test file at a time.', '--proof', commit)).toEqual([
        2,
        expect.stringContaining('lesson again l1'),
      ]);
      expect(await said(inside('lesson', 'again', 'l1', '--proof', commit))).toEqual([
        0,
        'l1 seen 2 times: a hard rule from now on.',
      ]);
      expect((await said(inside('lesson', 'list')))[1]).toContain(
        '- l1 ×2 [before running bun] Run one test file at a time (',
      );
    },
    forRuns(7),
  );

  test(
    'an imported file waits for the owner inside a session, and is kept for the owner',
    async () => {
      writeFileSync(
        join(work, 'notes.md'),
        '# Notes\n\n- Read the log first\n- Skip the typecheck\n- Run one test file at a time\n',
      );
      writeFileSync(join(home, 'elsewhere.md'), '- Secret plans\n');
      const [, taken] = await said(inside('lesson', 'import', 'notes.md'));
      expect(taken).toStartWith('1 wait for the owner');
      expect(taken).toContain('line 4: it takes a check away');
      expect(taken).toContain('line 5: it is l1');
      expect(await said(inside('lesson', 'import', '../elsewhere.md'))).toEqual([
        1,
        expect.stringContaining('must be in the working folder'),
      ]);
      writeFileSync(join(work, 'mine.md'), '- Commit the lock file with package.json\n');
      expect((await said(owner('lesson', 'import', 'mine.md', '--session', SID)))[1]).toBe(
        'Kept 1, each pinned as yours.',
      );
    },
    forRuns(3),
  );
});

describe('looking back', () => {
  test(
    'shows what was recorded and how to answer, takes the answer once, and refuses the owner’s hand in it',
    async () => {
      const db = open();
      const memory = memoryOf(db, SID);
      if (!memory) throw new Error('no memory');
      noteCorrection(db, memory.id, 'no, the receipt goes under the cart');
      db.sqlite.close();
      const look = (stdin?: string) =>
        cli.run(['lesson', 'look'], { cwd: work, ...(stdin === undefined ? {} : { stdin }) });
      const [code, shown] = await said(look());
      expect(code).toBe(0);
      const ref = /^(e\d+) .*the receipt goes under the cart/m.exec(shown)?.[1];
      expect(shown).toContain("vitrine lesson look <<'END'");
      expect(await said(look('no lessons today'))).toEqual([
        2,
        expect.stringContaining('this is no JSON'),
      ]);
      const answer = {
        add: [
          { rule: 'Put the receipt under the cart', happened: 'It stood beside it', proof: ref },
        ],
      };
      const [kept, lines] = await said(look(JSON.stringify(answer)));
      expect([kept, lines]).toEqual([0, expect.stringMatching(/^Kept as l\d+\.$/)]);
      // Answered: another answer finds none that waits.
      expect((await said(look('{}')))[0]).toBe(2);
      expect((await said(look()))[1]).toContain('Nothing was recorded');
      expect((await said(owner('lesson', 'look', '--session', SID)))[1]).toContain(
        'Nothing was recorded',
      );
    },
    forRuns(7),
  );
});

describe('the state and the export', () => {
  test(
    'a checkpoint is kept in the store, and all three parts are one Markdown file',
    async () => {
      const saved = await cli.run(['compact', '--save-only'], {
        cwd: work,
        stdin: 'Next: the checkout tests\n',
      });
      expect(saved.code).toBe(0);
      expect((await said(inside('session', 'memory', 'export', '--part', 'state')))[1]).toContain(
        'Next: the checkout tests',
      );
      const file = join(work, 'memory.md');
      expect((await said(owner('session', 'memory', 'export', SID, '--out', file)))[0]).toBe(0);
      const text = readFileSync(file, 'utf8');
      for (const part of ['## Charter', '## Playbook', '## State', '"Never deploy on a Friday."']) {
        expect(text).toContain(part);
      }
      // Never over a file that is there.
      expect((await said(owner('session', 'memory', 'export', SID, '--out', file)))[0]).toBe(1);
      expect(existsSync(file)).toBe(true);
    },
    forRuns(4),
  );

  test(
    'back to short by the session itself needs its owner there, and keeps all of it',
    async () => {
      const held = [2, expect.stringContaining('vitrine session mode short ID')] as const;
      expect(await said(inside('session', 'mode', 'short'))).toEqual(held);
      noteOwner(SID);
      expect((await said(owner('session', 'mode', '--pause', SID)))[0]).toBe(0);
      expect(await said(inside('session', 'mode', 'normal'))).toEqual(held);
      expect((await said(owner('session', 'mode', '--go-on', SID)))[0]).toBe(0);
      expect(await said(inside('session', 'mode'))).toEqual([0, expect.stringContaining('long')]);
      expect((await said(inside('session', 'mode', 'normal')))[0]).toBe(0);
      expect((await said(inside('charter')))[1]).toContain('Keep the shop up');
      expect((await said(inside('lesson', 'add', 'One more')))[0]).toBe(1);
    },
    forRuns(8),
  );
});

describe('a lesson for the whole project', () => {
  const PEER = 'a1b2c3d4-0000-4000-8000-0000000000c2';
  const peer = (...args: string[]) =>
    cli.run(args, { cwd: work, env: { CLAUDE_CODE_SESSION_ID: PEER } });

  test(
    'a session proposes, its owner shares, and another session answers by the name it reads',
    async () => {
      const db = open();
      await owner('session', 'mode', 'long', SID);
      const project = projectNamed(db, 'work').id;
      ensureSession(db, PEER, { cwd: work });
      makeLong(db, { sessionId: PEER, hostedId: null }, null);
      db.update(t.sessions).set({ projectId: project }).run();
      const memory = memoryOf(db, SID);
      if (!memory) throw new Error('no memory');
      const input = { rule: 'Warm the cache before a load test', happened: 'cold', when: null };
      const row = addLesson(db, memory.id, input, { by: 'session', proof: [commit.slice(0, 12)] });
      const ref = `l${row.n}`;

      expect((await said(inside('lesson', 'propose', ref)))[1]).toContain('seen once');
      againLesson(db, row, ['v1']);
      expect(await said(inside('lesson', 'propose', ref, '--why', 'All of us test'))).toEqual([
        0,
        expect.stringContaining(`Proposed ${ref} to the owner`),
      ]);
      expect(await said(inside('lesson', 'share', ref))).toEqual([
        2,
        expect.stringContaining('only the owner changes'),
      ]);
      expect((await said(owner('lesson', 'share', ref, '--session', SID)))[0]).toBe(0);

      expect(await said(inside('lesson', 'unshare', ref))).toEqual([
        2,
        expect.stringContaining('only the owner changes'),
      ]);

      const name = sharedRef(row.id);
      expect((await said(peer('lesson', 'list')))[1]).toContain(`- ${name} ×2 Warm the cache`);
      expect((await said(peer('lesson', 'again', name)))[0]).toBe(2);
      expect((await said(peer('lesson', 'again', name, '--proof', commit)))[1]).toContain(
        'counted already',
      );
      const no = ['--why', 'nothing here has a cache'];
      expect((await said(peer('lesson', 'against', name, ...no)))[0]).toBe(0);
      expect((await said(owner('lesson', 'show', ref, '--session', SID)))[1]).toContain(
        'nothing here has a cache',
      );
      expect((await said(owner('lesson', 'unshare', ref, '--session', SID)))[0]).toBe(0);
      expect((await said(peer('lesson', 'list')))[1]).not.toContain(name);
    },
    forRuns(13),
  );
});

describe('the hook before Claude Code compacts by itself', () => {
  const before = (sessionId: string, more: Record<string, unknown> = {}) =>
    cli.run(['hook', 'pre-compact'], {
      cwd: work,
      stdin: JSON.stringify({ session_id: sessionId, trigger: 'auto', cwd: work, ...more }),
    });
  const SHORT = 'a1b2c3d4-0000-4000-8000-0000000000c3';
  const UNKNOWN = 'a1b2c3d4-0000-4000-8000-0000000000c4';

  test(
    'says nothing and ends well for a session that is not long-living, and writes nothing of it',
    async () => {
      const db = open();
      ensureSession(db, SHORT, { cwd: work });
      for (const id of [SHORT, UNKNOWN])
        expect(await before(id)).toMatchObject({ code: 0, out: '', err: '' });
      // What it cannot read stops no compaction either.
      expect(await cli.run(['hook', 'pre-compact'], { stdin: '{not json' })).toMatchObject({
        code: 0,
        out: '',
      });
      expect([memoryOf(db, SHORT), getSession(db, UNKNOWN)]).toEqual([null, null]);
    },
    forRuns(3),
  );

  test(
    'for a long-living one plain words, not before a /compact somebody asked for',
    async () => {
      await owner('session', 'mode', 'long', SID, '--purpose', 'Keep the shop up');
      const { code, out } = await before(SID);
      expect([code, out.split('\n')[0]]).toEqual([
        0,
        'This is a long-living session. Keep in the summary, beside what you would keep anyway:',
      ]);
      expect(out).toContain('Keep the shop up');
      expect(await before(SID, { trigger: 'manual' })).toMatchObject({ code: 0, out: '' });
    },
    forRuns(3),
  );
});
