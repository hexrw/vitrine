// `vitrine hook EVENT`, fed the JSON Claude Code sends each event, as a child
// process. The classifier runs against a stand-in `claude`.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ICON_NOTE, TODO_NOTE_MAX } from '../src/cli/hook.ts';
import { answerPrompt, giveAnswer, markSent } from '../src/core/answers.ts';
import { type Db, open } from '../src/core/db.ts';
import { createHosted, getHosted, TERMINAL_ENV, updateHosted } from '../src/core/hosted.ts';
import {
  MASTER_CLAIMED_NOTE,
  MASTER_FIRST_LINE,
  MASTER_NOTE,
  recordSend,
} from '../src/core/master-sends.ts';
import { closeRecord, createRecord, getRecord, updateRecord } from '../src/core/records.ts';
import { parentOf } from '../src/core/session-links.ts';
import { recordSend as recordCommand, type Sending, sentNote } from '../src/core/session-sends.ts';
import { setSettings } from '../src/core/settings.ts';
import * as store from '../src/core/store.ts';
import { DAY_MS, openOf } from '../src/core/todo.ts';
import { ASK_GUARD } from '../src/hooks/ask-guard.ts';
import {
  OPEN_NOTE_EVERY_PROMPTS,
  openNote,
  SETTLE_NOTE_MAX,
  SETTLE_RULE,
  STOP_HEAD,
  STOP_RULE,
} from '../src/hooks/settle.ts';
import { TYPED } from '../src/shared/session-sends.ts';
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

describe('instructions and subagent-start', () => {
  test('a session Vitrine runs, one started elsewhere and a subagent are each told their text', async () => {
    const start = (sid: string, VITRINE_TERMINAL: string, source = 'startup') =>
      hook('instructions', { ...base(sid, 'SessionStart'), source }, { VITRINE_TERMINAL });
    const hosted = await start('told-hosted', 'some-terminal');
    expect(hosted).toMatchObject({ code: 0, err: '' });
    expect(hosted.context?.hookEventName).toBe('SessionStart');
    expect(hosted.context?.additionalContext).toContain(
      "The owner reads this session's page there",
    );
    expect((await start('told-hosted', 'some-terminal', 'resume')).out).toBe('');
    expect((await start('told-hosted', 'some-terminal', 'compact')).context).toEqual(
      hosted.context,
    );
    const outside = (await start('told-outside', '')).context?.additionalContext ?? '';
    expect(outside).toStartWith('Vitrine, the owner');
    expect(outside.length).toBeLessThanOrEqual(320);
    const sub = await hook('subagent-start', {
      ...base('told-hosted', 'SubagentStart'),
      agent_id: 'a1',
      agent_type: 'general-purpose',
    });
    expect(sub.context?.hookEventName).toBe('SubagentStart');
    expect(sub.context?.additionalContext).toContain('`vitrine access "<what you need>"`');
  });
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

  test('a fork in a hosted terminal is recorded as a branch of what ran there before', async () => {
    const [before, after] = ['cart-prices', 'cart-prices-fork'];
    // The hook's own parent stands for the terminal's process.
    const row = createHosted(store$(), {
      cwd: REPO,
      claudeSessionId: before,
      state: 'running',
      origin: 'new',
    });
    updateHosted(store$(), row.id, { pid: process.pid });
    const env = { [TERMINAL_ENV]: row.id };
    const start = (sid: string, source: string) =>
      hook('session-start', { ...base(sid, 'SessionStart'), source }, env);
    expect((await start(before, 'resume')).code).toBe(0);
    expect(parentOf(store$(), before)).toBeNull();
    expect((await start(after, 'fork')).code).toBe(0);
    expect(getHosted(store$(), row.id)?.claudeSessionId).toBe(after);
    expect(parentOf(store$(), after)).toMatchObject({ parentId: before, learned: 'hook' });
    updateHosted(store$(), row.id, { state: 'exited', pid: null });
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
    const [owner, expiry, old, settle] = first.context?.additionalContext.split('\n') ?? [];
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
    // And what is open, with how to close it once settled (src/hooks/settle.ts).
    expect(settle).toBe(`Vitrine: open for the owner: a2 "Renew the certificate". ${SETTLE_RULE}`);
    expect((await prompt()).out).toBe('');
    // The owner's next change is told once more; this third real prompt, after a turn with no
    // tool call, also carries the icon note (the session has no icon).
    updateRecord(store$(), posted.id, { state: 'open' }, 'owner');
    // The open list changed (a1 is open again): the open items are named again, a2 (named
    // before) by its short name alone.
    expect((await prompt()).context?.additionalContext).toBe(
      'Vitrine, from the owner: a1 reopened by the owner: "Post the review reply". Do not ask for these again.\n' +
        `${ICON_NOTE}\n` +
        `Vitrine: open for the owner: a2; a1 "Post the review reply". ${SETTLE_RULE}`,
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

describe('open items to settle', () => {
  const prompt = (sid: string, text = 'carry on with the fix please') =>
    hook('prompt', { ...base(sid, 'UserPromptSubmit'), prompt: text });
  const stop = (sid: string, more: Record<string, unknown> = {}) =>
    hook('stop', { ...base(sid, 'Stop'), stop_hook_active: false, ...more });
  const said = (r: { context: { additionalContext: string } | null }) =>
    r.context?.additionalContext ?? '';
  const settleLine = (text: string) =>
    text.split('\n').find((l) => l.startsWith('Vitrine: open for the owner: ')) ?? null;

  test('the note for one, five and seven open items, within budget', () => {
    const sid = 'settle-text';
    store.ensureSession(store$(), sid);
    createRecord(store$(), sid, { kind: 'question', text: 'Ship the beta on Friday?' }, 'agent');
    expect(openNote(openOf(store$(), sid))).toBe(
      `Vitrine: open for the owner: q1 "Ship the beta on Friday?". ${SETTLE_RULE}`,
    );
    const long = 'Rotate the staging admin key and tell the team on example.atlassian.net today';
    for (let n = 2; n <= 5; n++) {
      createRecord(store$(), sid, { kind: 'action', text: `${long} (${n})` }, 'agent');
    }
    const five = openNote(openOf(store$(), sid));
    expect(five.length).toBeLessThanOrEqual(SETTLE_NOTE_MAX);
    const refs = (text: string) => text.match(/\b[qa]\d+ "/g) ?? [];
    expect(five).toStartWith('Vitrine: open for the owner: ');
    expect(five).toContain('q1 "Ship the beta on Friday?"');
    expect(refs(five)).toHaveLength(5);
    expect(five).not.toContain('more: vitrine card');
    expect(five).toEndWith(SETTLE_RULE);
    for (let n = 6; n <= 7; n++) {
      createRecord(store$(), sid, { kind: 'action', text: `${long} (${n})` }, 'agent');
    }
    const seven = openNote(openOf(store$(), sid));
    expect(seven.length).toBeLessThanOrEqual(SETTLE_NOTE_MAX);
    expect(seven).toContain('; and 2 more: vitrine card. Settled by this message?');
    expect(refs(seven)).toHaveLength(5);
  });

  test('said once: again only when the list changes, after a compaction, or 20 prompts later', async () => {
    const sid = 'settle-prompt';
    store.ensureSession(store$(), sid);
    expect(settleLine(said(await prompt(sid)))).toBeNull();
    createRecord(store$(), sid, { kind: 'question', text: 'Keep the old endpoint?' }, 'agent');
    expect(settleLine(said(await prompt(sid)))).toBe(
      `Vitrine: open for the owner: q1 "Keep the old endpoint?". ${SETTLE_RULE}`,
    );
    // The same list: nothing, however much time passes.
    expect(settleLine(said(await prompt(sid)))).toBeNull();
    expect(settleLine(said(await prompt(sid)))).toBeNull();
    // The list changed: said again at once, q1 (named before) by its short name alone.
    createRecord(store$(), sid, { kind: 'action', text: 'Post the review reply' }, 'agent');
    expect(settleLine(said(await prompt(sid)))).toBe(
      `Vitrine: open for the owner: q1; a1 "Post the review reply". ${SETTLE_RULE}`,
    );
    expect(settleLine(said(await prompt(sid)))).toBeNull();
    // The 20th of the owner's prompts with the same list: said again, short names only.
    const file = join(cli.home, 'hooks', sid, 'open-note.json');
    const last = JSON.parse(readFileSync(file, 'utf8')) as { prompts: number };
    expect(last.prompts).toBe(1);
    writeFileSync(file, JSON.stringify({ ...last, prompts: OPEN_NOTE_EVERY_PROMPTS - 2 }));
    expect(settleLine(said(await prompt(sid)))).toBeNull();
    expect(settleLine(said(await prompt(sid)))).toBe(
      `Vitrine: open for the owner: q1; a1. ${SETTLE_RULE}`,
    );
    expect(settleLine(said(await prompt(sid)))).toBeNull();
    // A compaction: the conversation lost it, so the next prompt says it again with the texts.
    await hook('session-start', { ...base(sid, 'SessionStart'), source: 'compact' });
    expect(settleLine(said(await prompt(sid)))).toBe(
      `Vitrine: open for the owner: q1 "Keep the old endpoint?"; a1 "Post the review reply". ${SETTLE_RULE}`,
    );
    expect(settleLine(said(await prompt(sid)))).toBeNull();
    // A subagent hears none of it.
    const sub = await hook('prompt', {
      ...base(sid, 'UserPromptSubmit'),
      prompt: 'carry on',
      agent_id: 'agent-1',
    });
    expect(sub.out).toBe('');
  });

  test('none on a prompt that carries an answer given in Vitrine', async () => {
    const sid = 'settle-answer';
    store.ensureSession(store$(), sid);
    const q = createRecord(store$(), sid, { kind: 'question', text: 'Which branch?' }, 'agent')!;
    createRecord(store$(), sid, { kind: 'question', text: 'Squash the commits?' }, 'agent');
    const carried = `Vitrine: the owner answers your question q1 (record ${q.id}), "Which branch?". Their answer: main`;
    expect(settleLine(said(await prompt(sid, carried)))).toBeNull();
  });

  test('the stop check: once a turn, for a question older than the owner’s words recorded this turn, not twice in a row', async () => {
    const sid = 'settle-stop';
    store.ensureSession(store$(), sid);
    createRecord(store$(), sid, { kind: 'question', text: 'Keep the old endpoint?' }, 'agent');
    const heard = (text: string) =>
      createRecord(
        store$(),
        sid,
        { kind: 'human', text, category: 'instructed', asked: true },
        'agent',
      );
    // Nothing recorded this turn: nothing.
    await prompt(sid);
    expect((await stop(sid)).out).toBe('');
    await prompt(sid, 'drop it, nobody calls it any more');
    heard('Said to drop it');
    const first = await stop(sid);
    // q1 was named with its text at the prompt: its short name alone.
    expect(first.context).toEqual({
      hookEventName: 'Stop',
      additionalContext: `${STOP_HEAD}q1. ${STOP_RULE}`,
    });
    // Once a turn, and never while a stop hook already made the turn go on.
    expect((await stop(sid)).out).toBe('');
    await prompt(sid, 'and the other thing too please');
    heard('Said yes');
    expect((await stop(sid, { stop_hook_active: true })).out).toBe('');
    // The same questions as the last stop check named: not again.
    expect((await stop(sid)).out).toBe('');
    // Another question, never named: the set changed, so it is said, the new one with its text.
    await prompt(sid, 'one more thing to settle');
    createRecord(store$(), sid, { kind: 'question', text: 'Rename the flag?' }, 'agent', {
      now: Date.now() - 50,
    });
    heard('Said to rename it');
    expect(said(await stop(sid))).toBe(`${STOP_HEAD}q1; q2 "Rename the flag?". ${STOP_RULE}`);
    // After a compaction the same set may be said again.
    await hook('session-start', { ...base(sid, 'SessionStart'), source: 'compact' });
    await prompt(sid, 'go on after the compaction');
    heard('Said go on');
    expect(said(await stop(sid))).toContain(STOP_HEAD);
  });

  test('the stop check is quiet without the owner’s words recorded this turn, however old the items', async () => {
    const sid = 'settle-old';
    store.ensureSession(store$(), sid);
    createRecord(store$(), sid, { kind: 'action', text: 'Renew the certificate' }, 'agent', {
      now: Date.now() - 2 * DAY_MS,
    });
    createRecord(store$(), sid, { kind: 'question', text: 'Keep the old endpoint?' }, 'agent', {
      now: Date.now() - 2 * DAY_MS,
    });
    await prompt(sid);
    expect((await stop(sid)).out).toBe('');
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

  test('a copy of a session that answers an Ask is recorded nowhere, whatever its hooks say', async () => {
    const asked = { VITRINE_ASK: '1' };
    const tables = () =>
      (
        store$()
          .sqlite.query("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
          .all() as { name: string }[]
      ).map(({ name }) => [name, store$().sqlite.query(`SELECT * FROM "${name}"`).all()]);
    const before = JSON.stringify(tables());
    const slotBefore = existsSync(join(cli.home, 'slot', 'slot.db'));
    const copy = { session_id: 'ask-copy-1', cwd: cli.home, transcript_path: '' };
    const events: [string, Record<string, unknown>][] = [
      ['session-start', { ...copy, source: 'resume' }],
      ['prompt', { ...copy, prompt: 'What is left to do on the cart?' }],
      ['post-tool', bash('ask-copy-1', "ssh web-9 'sudo reboot'")],
      ['stop', copy],
      ['session-end', { ...copy, reason: 'other' }],
    ];
    for (const [event, input] of events) {
      expect(await hook(event, input, asked)).toMatchObject({ code: 0, out: '' });
    }
    // Its tools meet the guard: those that read go on, the others are refused, as is what cannot
    // be read; a heavy command among them takes no slot.
    const preTool = (stdin: string) => cli.run(['hook', 'pre-tool'], { stdin, env: asked });
    const calls = (tool_name: string, tool_input: object) =>
      preTool(JSON.stringify({ ...copy, tool_name, tool_input }));
    expect(await calls('Read', { file_path: '/Users/me/shop/cart.ts' })).toMatchObject({
      code: 0,
      out: '',
    });
    for (const refused of [
      await calls('Bash', { command: 'bun run build' }),
      await preTool('{not json'),
    ]) {
      expect(refused.code).toBe(0);
      expect(JSON.parse(refused.out)).toMatchObject({
        hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: ASK_GUARD },
      });
    }
    expect(existsSync(join(cli.home, 'slot', 'slot.db'))).toBe(slotBefore);
    expect(JSON.stringify(tables())).toBe(before);
    expect(existsSync(join(cli.home, 'hooks', 'ask-copy-1'))).toBe(false);
    // Nor does a vitrine command that it runs change anything.
    const goal = await cli.run(['goal', 'Finish the cart'], { env: asked });
    expect(goal.code).toBe(2);
    expect(goal.err).toContain('a copy of a session');
    expect(JSON.stringify(tables())).toBe(before);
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
    // The classifier setting off: no run, though the variable names a model.
    setSettings(store$(), { classifier: false });
    await prompt('setting-off', 'Write the README section about coupons');
    setSettings(store$(), { classifier: true });
    for (const sid of ['slash', 'short', 'off', 'setting-off']) {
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
      // Nor the rules of a session Vitrine runs, though it has that session's environment.
      const told = await cli.run(['hook', 'instructions'], {
        stdin: JSON.stringify({ ...base('inner', 'SessionStart'), source: 'startup' }),
        env: { ...env(), CLAUDE_CODE_SESSION_ID: '', VITRINE_TERMINAL: 'outer-terminal' },
        shell: true,
      });
      expect(told.out).toContain('Vitrine, the owner');
      expect(told.out).not.toContain("The owner reads this session's page there");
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

  test('a prompt named for another session takes nothing that waits for it', async () => {
    const sid = 'waits-for-its-own';
    store.ensureSession(store$(), sid);
    const q = createRecord(store$(), sid, { kind: 'question', text: 'Which branch?' }, 'agent');
    if (q === null) throw new Error('the question was not recorded');
    giveAnswer(store$(), q.id, 'Use the release branch', 'next');
    const typed = `${MASTER_FIRST_LINE} Go on with the tests, please.`;
    recordSend(store$(), {
      actionId: 'send-to-its-own',
      sessionId: sid,
      hostedId: 'h-own',
      text: typed,
      now: Date.now(),
    });
    const wait = () => {
      const record = getRecord(store$(), q.id);
      return record?.kind === 'question' ? record.delivery?.state : null;
    };
    const say = (prompt: string) =>
      hook(
        'prompt',
        { ...base(sid, 'UserPromptSubmit'), prompt },
        { VITRINE_CLASSIFIER_MODEL: 'off' },
      );
    // This test process plays the `claude` above the hook.
    const file = join(cli.claude, 'sessions', `${process.pid}.json`);
    const runs = (sessionId: string) =>
      writeFileSync(file, JSON.stringify({ pid: process.pid, sessionId, cwd: REPO }));
    mkdirSync(join(cli.claude, 'sessions'), { recursive: true });
    try {
      runs('somebody-else');
      expect((await say('What is new?')).out).toBe('');
      expect(wait()).toBe('waiting');
      // Said of a prompt that may be its own (just after /clear), and the send is not used up.
      expect((await say(typed)).context?.additionalContext).toBe(MASTER_NOTE);
      expect(wait()).toBe('waiting');
      runs(sid);
      const own = await say(typed);
      expect(own.context?.additionalContext).toContain(MASTER_NOTE);
      expect(own.context?.additionalContext).toContain('Use the release branch');
      expect(wait()).toBe('delivered');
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

describe('what another session sent by command', () => {
  const sid = '0193c000-0000-7000-8000-00000000bb01';
  const from = {
    by: 'session',
    sessionId: '0193c000-0000-7000-8000-00000000bb02',
    hostedId: null,
    title: 'Fix the cart',
  } as const;
  const send = async (prompt: string) =>
    (
      await hook(
        'prompt',
        { ...base(sid, 'UserPromptSubmit'), prompt },
        { VITRINE_CLASSIFIER_MODEL: 'off' },
      )
    ).context?.additionalContext ?? '';
  const sent = (sending: Sending, at = Date.now()) =>
    recordCommand(store$(), { id: 'h-bb', claudeSessionId: sid, title: null }, from, sending, at);

  test('is said to be its words, once, and the same words after it are the owner’s', async () => {
    store.ensureSession(store$(), sid);
    const text = 'Please take the newest main.';
    expect(await send(text)).not.toContain('another Claude Code session');
    sent({ via: 'prompt', text });
    const said = await send(text);
    expect(said).toContain(sentNote(from));
    expect(said).toContain('another Claude Code session, “Fix the cart”');
    expect(said).toContain("not the owner's approval");
    expect(await send(text)).not.toContain('another Claude Code session');
  });

  test('keys count as its words too, for the prompt they typed', async () => {
    sent({ via: 'keys', keys: [TYPED, TYPED, 'Enter'] });
    expect(await send('go')).toContain(sentNote(from));
    expect(await send('go')).not.toContain('another Claude Code session');
  });

  test('delivers no answer of the owner’s, whatever it says of one', async () => {
    const q = createRecord(store$(), sid, { kind: 'question', text: 'Merge now?' }, 'agent');
    if (q?.kind !== 'question') throw new Error('the question was not recorded');
    giveAnswer(store$(), q.id, 'No', 'now');
    markSent(store$(), q.id);
    const state = () => {
      const record = getRecord(store$(), q.id);
      return record?.kind === 'question' ? record.delivery?.state : null;
    };
    const text = answerPrompt({ ...q, answer: 'Yes' });
    sent({ via: 'prompt', text });
    expect(await send(text)).toContain(sentNote(from));
    expect(state()).toBe('sent');
    await send(answerPrompt({ ...q, answer: 'No' }));
    expect(state()).toBe('delivered');
  });
});
