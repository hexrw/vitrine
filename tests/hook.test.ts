// `vitrine hook EVENT`, fed the JSON Claude Code sends each event, as a child
// process. The classifier runs against a stand-in `claude`.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ICON_NOTE, TODO_NOTE_MAX } from '../src/cli/hook.ts';
import { type Db, open } from '../src/core/db.ts';
import {
  MASTER_CLAIMED_NOTE,
  MASTER_FIRST_LINE,
  MASTER_NOTE,
  recordSend,
} from '../src/core/master-sends.ts';
import { closeRecord, createRecord, updateRecord } from '../src/core/records.ts';
import * as store from '../src/core/store.ts';
import { DAY_MS } from '../src/core/todo.ts';
import { makeCli, stubClaude } from './run-cli.ts';

// Every test runs the CLI as child processes (each run has its own deadline, see hook below),
// some also a detached classifier: more than the default 5 s on a slow machine, with the
// deadlines inside firing first and saying what did not finish.
setDefaultTimeout(30_000);

const cli = makeCli('vitrine-hook-', 'unused');
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
const REPO = resolve(import.meta.dir, '..');
const STUB = join(cli.home, 'stub');

let db: Db | null = null;
const store$ = () => {
  db ??= open();
  return db;
};
afterAll(() => {
  db?.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

/** Runs a hook with the input Claude Code would send. */
async function hook(
  event: string,
  input: Record<string, unknown>,
  env: Record<string, string> = {},
) {
  const r = await cli.run(['hook', event], {
    stdin: JSON.stringify(input),
    env: { CLAUDE_CODE_SESSION_ID: '', ...env },
  });
  const context = r.out
    ? (
        JSON.parse(r.out) as {
          hookSpecificOutput: { hookEventName: string; additionalContext: string };
        }
      ).hookSpecificOutput
    : null;
  return { ...r, context };
}

const base = (sid: string, event: string) => ({
  session_id: sid,
  transcript_path: join(cli.claude, 'projects', '-x', `${sid}.jsonl`),
  cwd: REPO,
  permission_mode: 'default',
  hook_event_name: event,
});
const bash = (sid: string, command: string) => ({
  ...base(sid, 'PostToolUse'),
  tool_name: 'Bash',
  tool_input: { command, description: 'x' },
  tool_response: { stdout: '', stderr: '', interrupted: false, isImage: false },
  tool_use_id: 'toolu_01',
});

describe('session-start', () => {
  test('says nothing for a session without a type', async () => {
    store.ensureSession(store$(), 'plain');
    const r = await hook('session-start', { ...base('plain', 'SessionStart'), source: 'startup' });
    expect(r).toMatchObject({ code: 0, out: '', err: '' });
    expect(
      (await hook('session-start', { ...base('brand-new', 'SessionStart'), source: 'startup' }))
        .out,
    ).toBe('');
  });

  test("injects a typed session's short card, at start and after compaction", async () => {
    store.ensureSession(store$(), 'typed');
    store.setTaskType(store$(), 'typed', 'feature', 'agent');
    createRecord(store$(), 'typed', { kind: 'goal', text: 'Coupons can be removed' }, 'agent');
    for (const source of ['startup', 'resume', 'compact']) {
      const r = await hook('session-start', {
        ...base('typed', 'SessionStart'),
        source,
        model: 'claude-x',
      });
      expect(r.code).toBe(0);
      expect(r.context?.hookEventName).toBe('SessionStart');
      expect(r.context?.additionalContext).toStartWith(
        'Vitrine card: feature, set by this session. Goal g1: Coupons can be removed.',
      );
      expect(r.context?.additionalContext.length).toBeLessThan(400);
    }
  });
});

describe('action items', () => {
  test('a prompt hears once what the owner changed, what expires soon and what waits, within budget', async () => {
    const sid = 'todo-prompt';
    store.ensureSession(store$(), sid);
    const posted = createRecord(
      store$(),
      sid,
      { kind: 'action', text: 'Post the review reply' },
      'agent',
    )!;
    createRecord(store$(), sid, { kind: 'action', text: 'Renew the certificate' }, 'agent', {
      now: Date.now() - 28 * DAY_MS,
    });
    closeRecord(store$(), posted.id, { state: 'done' }, 'owner');
    const prompt = () =>
      hook('prompt', { ...base(sid, 'UserPromptSubmit'), prompt: 'carry on with the fix please' });
    const first = await prompt();
    expect(first.code).toBe(0);
    const [owner, expiry, old] = first.context?.additionalContext.split('\n') ?? [];
    expect(owner).toBe(
      'Vitrine, from the owner: a1 done by the owner: "Post the review reply". Do not ask for these again.',
    );
    expect(expiry).toBe(
      'Vitrine: a2 expires in 2 d unless changed: "Renew the certificate". Still needed: vitrine ' +
        'action REF open; not: vitrine action REF dropped.',
    );
    // Once a day: the session's open items unchanged for 3 days (todoRemindAfterDays).
    expect(old).toBe(
      'Vitrine: 1 of your open items for the owner is unchanged for 3 days or more. List them ' +
        'with vitrine action list, then close what is done or no longer needed (vitrine action ' +
        'REF done or dropped) and update the rest.',
    );
    for (const line of [owner, expiry, old])
      expect(line?.length).toBeLessThanOrEqual(TODO_NOTE_MAX);
    expect((await prompt()).out).toBe('');
    // The owner's next change is told once more; this third real prompt, after a turn with no
    // tool call, also carries the icon note (the session has no icon).
    updateRecord(store$(), posted.id, { state: 'open' }, 'owner');
    expect((await prompt()).context?.additionalContext).toBe(
      'Vitrine, from the owner: a1 reopened by the owner: "Post the review reply". Do not ask for these again.\n' +
        ICON_NOTE,
    );
    expect((await prompt()).out).toBe('');
  });

  test('session start lists open items unchanged for a week, after the card', async () => {
    const sid = 'todo-start';
    store.ensureSession(store$(), sid);
    createRecord(store$(), sid, { kind: 'question', text: 'Keep the old endpoint?' }, 'agent', {
      now: Date.now() - 9 * DAY_MS,
    });
    createRecord(store$(), sid, { kind: 'action', text: 'Fresh one' }, 'agent');
    const stale =
      'Vitrine: open for the owner and unchanged for a week: q1 "Keep the old endpoint?" (9 d). ' +
      'Confirm each with the owner: keep (vitrine action REF open), update, or close (done, dropped).';
    const start = async () =>
      (await hook('session-start', { ...base(sid, 'SessionStart'), source: 'resume' })).context
        ?.additionalContext;
    expect(await start()).toBe(stale);
    store.setTaskType(store$(), sid, 'feature', 'agent');
    expect(await start()).toBe(
      'Vitrine card: feature, set by this session. Waiting on the owner: q1. Open actions for ' +
        'the owner: a1. Still expected: goal; acceptance criteria; passing check. `vitrine card` ' +
        `shows it all.\n${stale}`,
    );
  });
});

describe('post-tool', () => {
  test('reminds once per target about a change outside version control', async () => {
    const first = await hook(
      'post-tool',
      bash('ops-1', "ssh web-1 'sudo systemctl restart nginx'"),
    );
    expect(first.context).toEqual({
      hookEventName: 'PostToolUse',
      additionalContext:
        'Vitrine: ssh web-1: systemctl restart: a change outside git or Ansible? If it changed ' +
        'something, record it: vitrine untracked "<what changed>" --where "web-1" --undo "<how to undo it>"',
    });
    expect(
      (await hook('post-tool', bash('ops-1', "ssh web-1 'sudo systemctl reload nginx'"))).out,
    ).toBe('');
    expect(
      (await hook('post-tool', bash('ops-1', "ssh web-2 'sudo reboot'"))).context
        ?.additionalContext,
    ).toContain('--where "web-2"');
    // another session is reminded on its own
    expect(
      (await hook('post-tool', bash('ops-2', "ssh web-1 'sudo reboot'"))).context,
    ).not.toBeNull();
  });

  test('an edit outside any repository, not one inside it', async () => {
    const edit = (file_path: string) => ({
      ...base('edits', 'PostToolUse'),
      tool_name: 'Edit',
      tool_input: { file_path, old_string: 'a', new_string: 'b' },
      tool_response: { filePath: file_path },
    });
    expect(
      (await hook('post-tool', edit('/opt/vitrine-test-nowhere/app.conf'))).context
        ?.additionalContext,
    ).toContain('edited /opt/vitrine-test-nowhere/app.conf');
    expect((await hook('post-tool', edit(join(REPO, 'src', 'cli', 'main.ts')))).out).toBe('');
    expect((await hook('post-tool', edit(join(cli.home, 'scratch.txt')))).out).toBe('');
  });

  test('MCP writes, not reads; failed calls never', async () => {
    const mcp = (tool_name: string, tool_response: unknown = { ok: true }) => ({
      ...base('mcp', 'PostToolUse'),
      tool_name,
      tool_input: { issueIdOrKey: 'SHOP-1' },
      tool_response,
    });
    expect(
      (await hook('post-tool', mcp('mcp__plugin_atlassian_atlassian__transitionJiraIssue')))
        .context,
    ).not.toBeNull();
    expect(
      (await hook('post-tool', mcp('mcp__plugin_atlassian_atlassian__getJiraIssue'))).out,
    ).toBe('');
    expect(
      (await hook('post-tool', mcp('mcp__claude_ai_Gmail__send_message', 'Error: denied'))).out,
    ).toBe('');
  });

  test("the classifier's and the helper's own runs, and bad input, get nothing and fail nothing", async () => {
    const write = bash('guarded', "ssh web-9 'sudo reboot'");
    expect(await hook('post-tool', write, { VITRINE_CLASSIFIER: '1' })).toMatchObject({
      code: 0,
      out: '',
    });
    expect(await hook('post-tool', write, { VITRINE_HELPER: '1' })).toMatchObject({
      code: 0,
      out: '',
    });
    const broken = await cli.run(['hook', 'post-tool'], { stdin: '{not json' });
    expect(broken).toMatchObject({ code: 0, out: '', err: '' });
    expect(readFileSync(join(cli.home, 'hooks', 'errors.log'), 'utf8')).toContain('post-tool:');
    expect(await cli.run(['hook', 'nonsense'], { stdin: '{}' })).toMatchObject({
      code: 0,
      out: '',
    });
  });
});

describe('prompt and the classifier', () => {
  const env = () => ({
    VITRINE_CLASSIFIER_MODEL: 'haiku',
    VITRINE_CLAUDE_BIN: stubClaude(STUB, 'bugfix'),
  });
  const prompt = async (sid: string, text: string, extra: Record<string, string> = env()) =>
    hook('prompt', { ...base(sid, 'UserPromptSubmit'), prompt: text }, extra);

  async function classified(sid: string, attempt = 1): Promise<Record<string, unknown>> {
    const file = join(cli.home, 'hooks', sid, 'classified.json');
    const end = Date.now() + 15_000;
    while (Date.now() < end) {
      let answer: Record<string, unknown> | null = null;
      try {
        answer = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      } catch {
        // not written yet, or caught halfway through being written
      }
      if (answer && answer.attempt === attempt) return answer;
      await Bun.sleep(50);
    }
    throw new Error(`run ${attempt} of ${sid} had not answered after 15 s`);
  }
  const started = (sid: string, file: string) => existsSync(join(cli.home, 'hooks', sid, file));

  test('the first real prompt starts it detached; the next prompt hears the type once', async () => {
    const started = Date.now();
    const r = await prompt(
      'fixing',
      'The cart total does not drop when I remove a coupon, please fix it',
    );
    expect(r).toMatchObject({ code: 0, out: '' });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(await classified('fixing')).toMatchObject({
      type: 'bugfix',
      verdict: 'bugfix',
      model: 'haiku',
      costUsd: 0.00042,
      inputTokens: 310,
      error: null,
    });
    expect(store.getSession(store$(), 'fixing')).toMatchObject({
      taskType: 'bugfix',
      taskTypeBy: 'classifier',
      cwd: REPO,
    });
    const args = readFileSync(join(STUB, 'claude.args'), 'utf8').split('\n');
    for (const flag of [
      '-p',
      '--no-session-persistence',
      '--strict-mcp-config',
      '--disable-slash-commands',
    ]) {
      expect(args).toContain(flag);
    }
    expect(args[args.indexOf('--model') + 1]).toBe('haiku');
    expect(args[args.indexOf('--settings') + 1]).toBe('{"disableAllHooks":true}');
    expect(readFileSync(join(STUB, 'claude.env'), 'utf8')).toContain('VITRINE_CLASSIFIER=1');
    expect(readFileSync(join(STUB, 'claude.stdin'), 'utf8')).toBe(
      'The cart total does not drop when I remove a coupon, please fix it',
    );
    const next = await prompt('fixing', 'go on');
    expect(next.context?.additionalContext).toBe(
      'Vitrine: this session looks like bugfix work: something does not work as it should ' +
        '(an error, a crash, a wrong or missing result); find why and fix it. Keep its card: ' +
        'goal, a failing check ' +
        'that reproduces the bug, then the passing check after the fix. vitrine card shows ' +
        'what is missing; vitrine type changes the type.',
    );
    expect((await prompt('fixing', 'and the checkout page too please')).out).toBe('');
  });

  test('slash commands, short prompts, typed sessions and "off" start nothing', async () => {
    expect((await prompt('slash', '/review the cart service please')).out).toBe('');
    expect((await prompt('short', 'hi there')).out).toBe('');
    store.ensureSession(store$(), 'chosen');
    store.setTaskType(store$(), 'chosen', 'docs', 'agent');
    await prompt('chosen', 'Write the README section about coupons');
    await prompt('off', 'Write the README section about coupons', {
      VITRINE_CLASSIFIER_MODEL: 'off',
      VITRINE_CLAUDE_BIN: join(STUB, 'claude'),
    });
    for (const sid of ['slash', 'short', 'off']) {
      expect(existsSync(join(cli.home, 'hooks', sid, 'classify'))).toBe(false);
    }
    expect(readFileSync(join(cli.home, 'hooks', 'chosen', 'classify'), 'utf8')).toBe(
      'typed already',
    );
    expect(store.getSession(store$(), 'chosen')?.taskType).toBe('docs');
  });

  test('a tool call after the classifier finished hears the type, not a subagent’s', async () => {
    await prompt('working', 'Investigate why checkout takes five seconds on staging', {
      VITRINE_CLASSIFIER_MODEL: 'haiku',
      VITRINE_CLAUDE_BIN: stubClaude(join(STUB, 'investigation'), 'investigation'),
    });
    expect((await classified('working')).type).toBe('investigation');
    const read = bash('working', 'ls -la');
    expect((await hook('post-tool', { ...read, agent_id: 'a1' })).out).toBe('');
    expect((await hook('post-tool', read)).context?.additionalContext).toStartWith(
      'Vitrine: this session looks like investigation work',
    );
    expect((await hook('post-tool', read)).out).toBe('');
    expect((await prompt('working', 'what did you find so far then')).out).toBe('');
  });

  test('a session no type fits is tried again on later real prompts, three runs at most', async () => {
    const none = {
      VITRINE_CLASSIFIER_MODEL: 'haiku',
      VITRINE_CLAUDE_BIN: stubClaude(join(STUB, 'none'), 'none'),
    };
    const ask = (text: string) => prompt('vague', text, none);
    await ask('Can we look at the thing from yesterday again');
    expect(await classified('vague', 1)).toMatchObject({ type: null, verdict: 'none' });
    expect(store.getSession(store$(), 'vague')).toMatchObject({
      taskType: null,
      taskTypeBy: 'classifier',
    });
    await ask('ok then');
    expect(started('vague', 'classify-2')).toBe(false);
    await ask('Now please add a coupon field to the checkout form');
    await classified('vague', 2);
    await ask('And make the coupon field optional for guests');
    await classified('vague', 3);
    expect((await ask('One more real prompt that would want a type')).out).toBe('');
    expect(started('vague', 'classify-4')).toBe(false);
  });

  test('a later run that finds a type is announced once', async () => {
    const dir = join(STUB, 'later');
    const env = { VITRINE_CLASSIFIER_MODEL: 'haiku', VITRINE_CLAUDE_BIN: stubClaude(dir, 'none') };
    await prompt('later', 'Something about the shop we talked about', env);
    await classified('later', 1);
    stubClaude(dir, 'feature');
    expect((await prompt('later', 'Add a wishlist page to the shop please', env)).out).toBe('');
    await classified('later', 2);
    expect((await prompt('later', 'go on', env)).context?.additionalContext).toStartWith(
      'Vitrine: this session looks like feature work',
    );
    // Not announced again; the third real prompt, after a turn with no tool call, carries only the
    // icon note (the session has no icon).
    expect(
      (await prompt('later', 'and the cart page as well please', env)).context?.additionalContext,
    ).toBe(ICON_NOTE);
    expect(readFileSync(join(cli.home, 'hooks', 'later', 'classify-3'), 'utf8')).toBe(
      'typed already',
    );
  });

  test('never once the agent set a type, nor while a run is still going', async () => {
    const none = {
      VITRINE_CLASSIFIER_MODEL: 'haiku',
      VITRINE_CLAUDE_BIN: stubClaude(join(STUB, 'none-2'), 'none'),
    };
    await prompt('agent-set', 'Can we look at the thing from yesterday again', none);
    await classified('agent-set', 1);
    store.setTaskType(store$(), 'agent-set', null, 'agent');
    await prompt('agent-set', 'Now please add a coupon field to the checkout form', none);
    expect(readFileSync(join(cli.home, 'hooks', 'agent-set', 'classify-2'), 'utf8')).toBe(
      'typed already',
    );
    // A run that has not answered yet: the next real prompt waits for it.
    store.ensureSession(store$(), 'busy');
    mkdirSync(join(cli.home, 'hooks', 'busy'), { recursive: true });
    writeFileSync(
      join(cli.home, 'hooks', 'busy', 'classify'),
      JSON.stringify({ at: Date.now(), attempt: 1 }),
    );
    await prompt('busy', 'Please add a coupon field to the checkout form', none);
    expect(started('busy', 'classify-2')).toBe(false);
  });

  test('a claude -p started inside another session gets no classifier, card or reminder', async () => {
    // The outer session: a live Claude Code session file for a process above the hook's claude
    // (this test runner; the shell the hook runs through stands for the inner claude).
    const live = join(cli.claude, 'sessions');
    mkdirSync(live, { recursive: true });
    const file = join(live, `${process.pid}.json`);
    writeFileSync(file, JSON.stringify({ pid: process.pid, sessionId: 'outer', status: 'busy' }));
    try {
      const inner = (event: string, input: Record<string, unknown>) =>
        cli.run(['hook', event], {
          stdin: JSON.stringify(input),
          env: { ...env(), CLAUDE_CODE_SESSION_ID: '' },
          shell: true,
        });
      const asked = await inner('prompt', {
        ...base('inner', 'UserPromptSubmit'),
        prompt: 'Review the coupon code paths and list every risk you find',
      });
      expect(asked).toMatchObject({ code: 0, out: '' });
      expect(started('inner', 'classify')).toBe(false);
      store.ensureSession(store$(), 'inner');
      store.setTaskType(store$(), 'inner', 'review', 'agent');
      expect(
        (await inner('session-start', { ...base('inner', 'SessionStart'), source: 'startup' })).out,
      ).toBe('');
      expect((await inner('post-tool', bash('inner', "ssh web-9 'sudo reboot'"))).out).toBe('');
      // The outer session's own hook, through the same shell, still speaks.
      expect(
        (
          await cli.run(['hook', 'post-tool'], {
            stdin: JSON.stringify(bash('outer', "ssh web-9 'sudo reboot'")),
            env: { CLAUDE_CODE_SESSION_ID: '' },
          })
        ).out,
      ).toContain('outside git or Ansible');
    } finally {
      rmSync(file, { force: true });
    }
  });

  test('a subagent prompt is left alone', async () => {
    const r = await hook(
      'prompt',
      { ...base('sub', 'UserPromptSubmit'), agent_id: 'a1', prompt: 'Find the coupon code paths' },
      env(),
    );
    expect(r.out).toBe('');
    expect(existsSync(join(cli.home, 'hooks', 'sub', 'classify'))).toBe(false);
  });
});

describe('the master’s messages', () => {
  const said = (r: { context: { additionalContext: string } | null }) =>
    r.context?.additionalContext ?? '';
  const sid = '0193c000-0000-7000-8000-00000000aa01';
  const send = (prompt: string) =>
    hook(
      'prompt',
      { ...base(sid, 'UserPromptSubmit'), prompt },
      { VITRINE_CLASSIFIER_MODEL: 'off' },
    );

  test('a prompt the master typed gets the note once; one that claims it with no record gets the other', async () => {
    const text = `${MASTER_FIRST_LINE}\nPlease rebase on main.`;
    recordSend(store$(), {
      actionId: 'hk1',
      sessionId: null,
      hostedId: 'h1',
      text,
      now: Date.now(),
    });
    const first = said(await send(text));
    expect(first).toContain(MASTER_NOTE);
    expect(first).not.toContain(MASTER_CLAIMED_NOTE);
    // Matched once: the same text again has no record left.
    const replay = said(await send(text));
    expect(replay).toContain(MASTER_CLAIMED_NOTE);
    expect(replay).not.toContain(MASTER_NOTE);
    // A row older than ten minutes matches nothing.
    const old = `${MASTER_FIRST_LINE}\nAn older one.`;
    recordSend(store$(), {
      actionId: 'hk2',
      sessionId: null,
      hostedId: 'h1',
      text: old,
      now: Date.now() - 11 * 60_000,
    });
    expect(said(await send(old))).toContain(MASTER_CLAIMED_NOTE);
    expect(said(await send('just the owner typing here'))).not.toContain('master agent');
  });
});
