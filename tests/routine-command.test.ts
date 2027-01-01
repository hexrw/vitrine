// `vitrine routine` (src/cli/routine.ts): the owner adds a session routine (prompt on standard
// input) and a script routine, lists, shows, runs now (an entry the next tick takes), pauses,
// resumes, edits and reads the history; inside a session only list, show, history, propose and result
// work: a proposal runs nothing and can never run a command, and a result is of the session's own run.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { addRoutineRun, findRoutine, getRoutineRun, runData } from '../src/core/routines.ts';
import { forRuns, makeCli } from './run-cli.ts';

const SID = 'routine-session-0001';
const cli = makeCli('vitrine-routine-', SID);
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
const FOLDER = join(cli.home, 'shop');
mkdirSync(FOLDER, { recursive: true });
let db: Db;

const asOwner = (args: string[], stdin?: string) =>
  cli.run(['routine', ...args], { env: { CLAUDE_CODE_SESSION_ID: '' }, cwd: FOLDER, stdin });
const asSession = (args: string[], stdin?: string) =>
  cli.run(['routine', ...args], { env: { CLAUDE_CODE_SESSION_ID: SID }, cwd: FOLDER, stdin });

beforeAll(() => {
  db = open();
});
afterAll(() => {
  db.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

const rows = () =>
  db.sqlite
    .query(
      'SELECT name, action, state, created_by, created_by_ref, rule_kind, cwd, prompt, command FROM routines ORDER BY created_at',
    )
    .all();

describe('vitrine routine', () => {
  test('the owner adds a session routine from standard input and a script routine', async () => {
    const a = await asOwner(
      ['add', 'Daily review', '--at', 'every weekday 9'],
      'Review what changed on {date}.\n',
    );
    expect(a.err).toBe('');
    expect(a.code).toBe(0);
    expect(a.out).toContain('Made Daily review (r-');
    expect(a.out).toContain('Every weekday at 09:00');
    const file = join(cli.home, 'backup.sh');
    writeFileSync(file, 'echo ok\n');
    const b = await asOwner([
      'add',
      'Nightly backup',
      '--at',
      '2:00',
      '--repeat',
      'daily',
      '--command',
      `sh ${file}`,
      '--notify',
      'news',
    ]);
    expect(b.code).toBe(0);
    expect(findRoutine(db, 'Nightly backup')).toMatchObject({ notify: 'news' });
    expect((await asOwner(['edit', 'Nightly backup', '--notify', 'weekly'])).err).toContain(
      '--notify: always, news, failure or never',
    );
    expect(rows()).toEqual([
      expect.objectContaining({
        name: 'Daily review',
        action: 'start',
        state: 'active',
        created_by: 'owner',
        rule_kind: 'repeat',
        cwd: realpathSync(FOLDER),
        prompt: 'Review what changed on {date}.',
      }),
      expect.objectContaining({
        name: 'Nightly backup',
        action: 'run',
        command: `sh ${file}`,
        rule_kind: 'repeat',
      }),
    ]);
    const list = await asOwner(['list']);
    expect(list.out).toContain('Daily review  session  Every weekday at 09:00  active  next');
    expect(list.out).toContain('Nightly backup  script  Every day at 02:00  active');
    const show = await asOwner(['show', 'nightly backup']);
    expect(show.out).toContain('Runs: sh ');
    expect(show.out).toContain('Limits: 10 min a run, 24 runs a day (0 today).');
  });

  test('run now, pause, resume, edit and history', async () => {
    const run = await asOwner(['run', 'Nightly backup']);
    expect(run.code).toBe(0);
    expect(run.out).toContain('Run now queued for Nightly backup');
    expect(
      db.sqlite
        .query("SELECT count(*) AS n FROM schedules WHERE id LIKE '%:now:%' AND state = 'active'")
        .get(),
    ).toEqual({ n: 1 });
    expect((await asOwner(['pause', 'Daily review'])).out).toBe(
      'Paused Daily review: nothing runs until you resume it.\n',
    );
    // The clock would drop it: said, not queued.
    expect((await asOwner(['run', 'Daily review'])).err).toContain('It is paused');
    expect((await asOwner(['resume', 'Daily review'])).out).toContain('Resumed Daily review: next');
    expect((await asOwner(['skip', 'Daily review'])).out).toMatch(
      /^Skipped the next run of Daily review \(.*09:00\): next .*09:00\.\n$/,
    );
    const edit = await asOwner([
      'edit',
      'Daily review',
      '--rename',
      'Morning review',
      '--on-demand',
    ]);
    expect(edit.code).toBe(0);
    expect(edit.out).toBe('Changed Morning review: On demand.\n');
    // On demand now: the time skipped went with its rule, and there is none to skip.
    expect((await asOwner(['skip', 'Morning review'])).code).toBe(1);
    expect((await asOwner(['history', 'Morning review'])).out).toBe(
      'Morning review has not run yet.\n',
    );
    expect((await asOwner(['show', 'nothing'])).code).toBe(1);
    const ran = findRoutine(db, 'Morning review');
    if (typeof ran === 'string') throw new Error(ran);
    addRoutineRun(db, {
      routineId: ran.id,
      trigger: 'now',
      dueAt: Date.now(),
      startedAt: Date.now(),
      outcome: 'done',
      hostedId: 'h1',
      sessionId: 's1',
      output: 'Looked at both.\n\nResult: one is stale',
    });
    expect((await asOwner(['history', 'Morning review'])).out).toEndWith(
      '  done session s1  one is stale\n',
    );
    expect((await asOwner(['show', 'Morning review'])).err).toBe('');
    expect((await asOwner(['show', 'Morning review'])).out).toEndWith(', done: one is stale\n');
    // About a dozen runs of the command, one after the other: over the default five seconds on a slow machine.
  }, 20_000);

  test('permissions, model and effort: shown, kept over an edit; bypass refused', async () => {
    const add = (...options: string[]) =>
      asOwner(['add', 'Tidy', ...options, '--prompt-file', '-'], 'Tidy up.');
    const bypass = await add('--permissions', 'bypassPermissions');
    expect(bypass.code).toBe(1);
    expect(bypass.err).toContain('nobody watches its runs');
    expect((await add('--permissions', 'plan', '--effort', 'high')).code).toBe(0);
    expect((await asOwner(['edit', 'Tidy', '--model', 'opus'])).code).toBe(0);
    expect((await asOwner(['show', 'Tidy'])).out).toContain(
      '\n  Permissions: Plan only · Effort: High · Model: opus\n',
    );
    await asOwner(['edit', 'Tidy', '--permissions', 'default', '--effort', 'default']);
    expect(findRoutine(db, 'Tidy')).toMatchObject({
      permissionMode: 'default',
      options: null,
      model: 'opus',
    });
    db.sqlite.query("DELETE FROM routines WHERE name = 'Tidy'").run();
  });

  test('inside a session: list and show work; making, running, pausing and resuming are refused', async () => {
    expect((await asSession(['list'])).code).toBe(0);
    for (const args of [
      ['add', 'X', '--command', 'true'],
      ['run', 'Nightly backup'],
      ['pause', 'Nightly backup'],
      ['resume', 'Nightly backup'],
      ['skip', 'Nightly backup'],
      ['edit', 'Nightly backup', '--timeout', '1'],
      // Nor a check, on a routine that is there or a new one.
      ['add', 'X', '--check', 'true'],
      ['edit', 'Morning review', '--check', 'true'],
      ['edit', 'Morning review', '--no-check'],
    ]) {
      const r = await asSession(args, 'a prompt');
      expect(r.code).toBe(2);
      expect(r.err).toContain('Inside a Claude Code session a routine can only be proposed');
    }
    // The command runs ten times and more here: over the default five seconds on a slow machine.
  }, 20_000);

  test('a session proposes: nothing scheduled, the Inbox told; a command is never proposed', async () => {
    const p = await asSession(
      ['propose', 'Weekly dependency check', '--at', 'every mon 9'],
      'List outdated dependencies.',
    );
    expect(p.code).toBe(0);
    expect(p.out).toContain('Nothing runs until the owner accepts it on the Routines page.');
    expect(rows().at(-1)).toEqual(
      expect.objectContaining({
        name: 'Weekly dependency check',
        state: 'proposed',
        created_by: 'session',
        created_by_ref: SID,
      }),
    );
    expect(
      db.sqlite
        .query(
          "SELECT count(*) AS n FROM schedules s JOIN routines r ON r.id = s.target_id WHERE r.state = 'proposed'",
        )
        .get(),
    ).toEqual({ n: 0 });
    expect(
      db.sqlite
        .query(
          `SELECT n.about_type, r.name FROM notifications n JOIN routines r ON r.id = n.about_id
           WHERE n.kind = 'routine-proposed'`,
        )
        .all(),
    ).toEqual([{ about_type: 'routine', name: 'Weekly dependency check' }]);
    const script = await asSession(['propose', 'Cleanup', '--command', 'rm -rf build']);
    expect(script.code).toBe(2);
    expect(script.err).toContain('cannot propose a routine that runs a command');
    for (const own of [
      ['--permissions', 'auto'],
      ['--effort', 'high'],
    ]) {
      const refused = await asSession(['propose', 'Freer', ...own], 'Do it.');
      expect(refused.code).toBe(2);
      expect(refused.err).toContain(`cannot propose a routine’s ${own[0]}`);
    }
    expect(findRoutine(db, 'Freer')).toBe('none');
  });

  test(
    'a check and an end: added, shown, changed and taken away',
    async () => {
      const add = await asOwner(
        ['add', 'Triage', '--at', 'every day 8:00', '--check', 'ls new | grep .'].concat([
          '--check-nothing',
          '1',
          '--until',
          '15 jan',
          '--max-runs',
          '5',
        ]),
        'Sort the new ones.',
      );
      expect(add.err).toBe('');
      expect(add.code).toBe(0);
      const shown = (await asOwner(['show', 'Triage'])).out;
      expect(shown).toContain(
        '\n  Runs this check first, at most 30 s; exit 1 is nothing to do:\n    ls new | grep .\n',
      );
      expect(shown).toMatch(/\n {2}Ends: until .*15 Jan.*, at most 5 runs \(0 so far\)\.\n/);
      expect((await asOwner(['edit', 'Triage', '--check-seconds', '60'])).code).toBe(0);
      expect((await asOwner(['show', 'Triage'])).out).toContain('at most 60 s; exit 1 is');
      const refused = await asOwner(['edit', 'Triage', '--check', 'rm -rf new']);
      expect(refused.code).toBe(1);
      expect(refused.err).toContain('which Vitrine never runs by itself');
      const none = ['--no-check', '--until', 'none', '--max-runs', 'none'];
      expect((await asOwner(['edit', 'Triage', ...none])).code).toBe(0);
      const r = findRoutine(db, 'Triage');
      expect(typeof r === 'string' ? r : r.options).toBeNull();
      db.sqlite.query("DELETE FROM routines WHERE name = 'Triage'").run();
    },
    forRuns(7),
  );

  test(
    'a memory between its runs: added, shown, left by an edit that does not name it, taken away',
    async () => {
      expect((await asOwner(['add', 'Digest', '--memory'], 'Sum it up.')).code).toBe(0);
      const shows = async () =>
        (await asOwner(['show', 'Digest'])).out.includes('  Keeps a memory: each run gets');
      expect(await shows()).toBe(true);
      await asOwner(['edit', 'Digest', '--notify', 'news']);
      expect(await shows()).toBe(true);
      expect((await asOwner(['edit', 'Digest', '--memory', '--no-memory'])).code).toBe(1);
      expect((await asOwner(['edit', 'Digest', '--no-memory'])).code).toBe(0);
      expect(await shows()).toBe(false);
      db.sqlite.query("DELETE FROM routines WHERE name = 'Digest'").run();
    },
    forRuns(7),
  );

  test(
    'a session proposes a check: the owner reads all of it before anything runs',
    async () => {
      const check = `gh pr list --search "${'label:x '.repeat(40)}" | grep .`;
      const p = await asSession(['propose', 'Checked', '--check', check], 'Review them.');
      expect(p.err).toBe('');
      const r = findRoutine(db, 'Checked');
      expect(r).toMatchObject({ state: 'proposed', createdBy: 'session' });
      const told = db.sqlite
        .query("SELECT body FROM notifications WHERE key = 'routine-proposed:' || ?")
        .get(typeof r === 'string' ? r : r.id) as { body: string };
      expect(told.body).toContain(`with your rights:\n${check}\n`);
      const long = `echo ${'x'.repeat(500)}`;
      expect((await asSession(['propose', 'Long', '--check', long], 'Go.')).code).toBe(0);
      const notices = db.sqlite
        .query("SELECT body FROM notifications WHERE kind = 'routine-proposed'")
        .all() as { body: string }[];
      expect(notices.some((n) => n.body.includes('read it before you accept'))).toBe(true);
      expect(notices.some((n) => n.body.includes('echo xxx'))).toBe(false);
      const never = await asSession(['propose', 'Bad', '--check', 'sudo true'], 'Do it.');
      expect(never.code).toBe(1);
      expect(findRoutine(db, 'Bad')).toBe('none');
    },
    forRuns(3),
  );

  test(
    'result: the session of a run says what came of it, about that run alone',
    async () => {
      const r = findRoutine(db, 'Morning review');
      if (typeof r === 'string') throw new Error(r);
      const start = (sessionId: string) =>
        addRoutineRun(db, {
          routineId: r.id,
          trigger: 'now',
          dueAt: Date.now(),
          startedAt: Date.now(),
          outcome: 'running',
          sessionId,
        });
      const other = start('another-session');
      const nobody = await asSession(['result', 'failed', 'x']);
      expect(nobody.code).toBe(2);
      expect(nobody.err).toContain('No routine’s run is under way in this session');
      const own = start(SID);
      expect((await asSession(['result', 'failed'])).err).toContain('say why it failed');
      const said = await asSession(['result', 'failed', 'the login\n expired']);
      expect(said.err).toBe('');
      expect(said.out).toContain('Noted for this run: failed, the login expired.');
      expect(runData(getRoutineRun(db, own.id) ?? own).said).toMatchObject({
        result: 'failed',
        why: 'the login expired',
      });
      expect(runData(getRoutineRun(db, other.id) ?? other)).toEqual({});
      expect((await asSession(['result', 'perfect'])).code).toBe(1);
      const owner = await asOwner(['result', 'done']);
      expect(owner.code).toBe(2);
      db.sqlite.query("DELETE FROM routine_runs WHERE outcome = 'running'").run();
    },
    forRuns(5),
  );

  test(
    'a session proposes from a file of its working folder alone; the owner adds from any',
    async () => {
      const outside = join(cli.home, 'private.txt');
      writeFileSync(outside, 'a line nobody asked to share\n');
      symlinkSync(outside, join(FOLDER, 'linked.md'));
      writeFileSync(join(FOLDER, 'weekly.md'), 'List the outdated dependencies.\n');
      const before = rows().length;
      for (const file of [outside, '../private.txt', 'linked.md']) {
        const r = await asSession(['propose', 'From a file', '--prompt-file', file]);
        expect([file, r.code]).toEqual([file, 2]);
        expect(r.err).toContain(
          `--prompt-file ${file}: inside a Claude Code session the prompt is a file in the working folder`,
        );
        expect(r.err).not.toContain('nobody asked');
      }
      const missing = await asSession(['propose', 'From a file', '--prompt-file', 'none.md']);
      expect(missing.code).toBe(1);
      expect(missing.err).toContain('cannot read none.md');
      expect(rows()).toHaveLength(before);

      const own = await asSession(['propose', 'Weekly list', '--prompt-file', 'weekly.md']);
      expect(own.err).toBe('');
      expect(own.code).toBe(0);
      const owner = await asOwner(['add', 'From outside', '--prompt-file', outside]);
      expect(owner.err).toBe('');
      expect(owner.code).toBe(0);
      expect(rows().slice(before)).toEqual([
        expect.objectContaining({
          name: 'Weekly list',
          state: 'proposed',
          prompt: 'List the outdated dependencies.',
        }),
        expect.objectContaining({
          name: 'From outside',
          state: 'active',
          prompt: 'a line nobody asked to share',
        }),
      ]);
    },
    forRuns(4),
  );
});
