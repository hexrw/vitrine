// `vitrine hook EVENT`, fed the JSON Claude Code sends each event, as a child
// process. The classifier runs against a stand-in `claude`.
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { createRecord } from '../src/core/records.ts';
import * as store from '../src/core/store.ts';
import { makeCli, stubClaude } from './run-cli.ts';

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
function hook(event: string, input: Record<string, unknown>, env: Record<string, string> = {}) {
  const r = cli.run(['hook', event], {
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
  test('says nothing for a session without a type', () => {
    store.ensureSession(store$(), 'plain');
    const r = hook('session-start', { ...base('plain', 'SessionStart'), source: 'startup' });
    expect(r).toMatchObject({ code: 0, out: '', err: '' });
    expect(
      hook('session-start', { ...base('brand-new', 'SessionStart'), source: 'startup' }).out,
    ).toBe('');
  });

  test("injects a typed session's short card, at start and after compaction", () => {
    store.ensureSession(store$(), 'typed');
    store.setTaskType(store$(), 'typed', 'feature', 'agent');
    createRecord(store$(), 'typed', { kind: 'goal', text: 'Coupons can be removed' }, 'agent');
    for (const source of ['startup', 'resume', 'compact']) {
      const r = hook('session-start', {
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

describe('post-tool', () => {
  test('reminds once per target about a change outside version control', () => {
    const first = hook('post-tool', bash('ops-1', "ssh web-1 'sudo systemctl restart nginx'"));
    expect(first.context).toEqual({
      hookEventName: 'PostToolUse',
      additionalContext:
        'Vitrine: ssh web-1: systemctl restart: a change outside git or Ansible? If it changed ' +
        'something, record it: vitrine untracked "<what changed>" --where "web-1" --undo "<how to undo it>"',
    });
    expect(hook('post-tool', bash('ops-1', "ssh web-1 'sudo systemctl reload nginx'")).out).toBe(
      '',
    );
    expect(
      hook('post-tool', bash('ops-1', "ssh web-2 'sudo reboot'")).context?.additionalContext,
    ).toContain('--where "web-2"');
    // another session is reminded on its own
    expect(hook('post-tool', bash('ops-2', "ssh web-1 'sudo reboot'")).context).not.toBeNull();
  });

  test('an edit outside any repository, not one inside it', () => {
    const edit = (file_path: string) => ({
      ...base('edits', 'PostToolUse'),
      tool_name: 'Edit',
      tool_input: { file_path, old_string: 'a', new_string: 'b' },
      tool_response: { filePath: file_path },
    });
    expect(
      hook('post-tool', edit('/opt/vitrine-test-nowhere/app.conf')).context?.additionalContext,
    ).toContain('edited /opt/vitrine-test-nowhere/app.conf');
    expect(hook('post-tool', edit(join(REPO, 'src', 'cli', 'main.ts'))).out).toBe('');
    expect(hook('post-tool', edit(join(cli.home, 'scratch.txt'))).out).toBe('');
  });

  test('MCP writes, not reads; failed calls never', () => {
    const mcp = (tool_name: string, tool_response: unknown = { ok: true }) => ({
      ...base('mcp', 'PostToolUse'),
      tool_name,
      tool_input: { issueIdOrKey: 'SHOP-1' },
      tool_response,
    });
    expect(
      hook('post-tool', mcp('mcp__plugin_atlassian_atlassian__transitionJiraIssue')).context,
    ).not.toBeNull();
    expect(hook('post-tool', mcp('mcp__plugin_atlassian_atlassian__getJiraIssue')).out).toBe('');
    expect(hook('post-tool', mcp('mcp__claude_ai_Gmail__send_message', 'Error: denied')).out).toBe(
      '',
    );
  });

  test("the classifier's own run, and bad input, get nothing and fail nothing", () => {
    const write = bash('guarded', "ssh web-9 'sudo reboot'");
    expect(hook('post-tool', write, { VITRINE_CLASSIFIER: '1' })).toMatchObject({
      code: 0,
      out: '',
    });
    const broken = cli.run(['hook', 'post-tool'], { stdin: '{not json' });
    expect(broken).toMatchObject({ code: 0, out: '', err: '' });
    expect(readFileSync(join(cli.home, 'hooks', 'errors.log'), 'utf8')).toContain('post-tool:');
    expect(cli.run(['hook', 'nonsense'], { stdin: '{}' })).toMatchObject({ code: 0, out: '' });
  });
});

describe('prompt and the classifier', () => {
  const env = () => ({
    VITRINE_CLASSIFIER_MODEL: 'haiku',
    VITRINE_CLAUDE_BIN: stubClaude(STUB, 'bugfix'),
  });
  const prompt = (sid: string, text: string, extra: Record<string, string> = env()) =>
    hook('prompt', { ...base(sid, 'UserPromptSubmit'), prompt: text }, extra);

  async function classified(sid: string): Promise<Record<string, unknown>> {
    const file = join(cli.home, 'hooks', sid, 'classified.json');
    for (let i = 0; i < 100 && !existsSync(file); i++) await Bun.sleep(100);
    return JSON.parse(readFileSync(file, 'utf8'));
  }

  test('the first real prompt starts it detached; the next prompt hears the type once', async () => {
    const started = Date.now();
    const r = prompt(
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
    const next = prompt('fixing', 'go on');
    expect(next.context?.additionalContext).toBe(
      'Vitrine: this session looks like bugfix work: something does not work as it should ' +
        '(an error, a crash, a wrong or missing result); find why and fix it. Keep its card: ' +
        'goal, a failing check ' +
        'that reproduces the bug, then the passing check after the fix. vitrine card shows ' +
        'what is missing; vitrine type changes the type.',
    );
    expect(prompt('fixing', 'and the checkout page too please').out).toBe('');
  });

  test('slash commands, short prompts, typed sessions and "off" start nothing', () => {
    expect(prompt('slash', '/review the cart service please').out).toBe('');
    expect(prompt('short', 'hi there').out).toBe('');
    store.ensureSession(store$(), 'chosen');
    store.setTaskType(store$(), 'chosen', 'docs', 'agent');
    prompt('chosen', 'Write the README section about coupons');
    prompt('off', 'Write the README section about coupons', {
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
    prompt('working', 'Investigate why checkout takes five seconds on staging', {
      VITRINE_CLASSIFIER_MODEL: 'haiku',
      VITRINE_CLAUDE_BIN: stubClaude(join(STUB, 'investigation'), 'investigation'),
    });
    expect((await classified('working')).type).toBe('investigation');
    const read = bash('working', 'ls -la');
    expect(hook('post-tool', { ...read, agent_id: 'a1' }).out).toBe('');
    expect(hook('post-tool', read).context?.additionalContext).toStartWith(
      'Vitrine: this session looks like investigation work',
    );
    expect(hook('post-tool', read).out).toBe('');
    expect(prompt('working', 'what did you find so far then').out).toBe('');
  });

  test('a subagent prompt is left alone', () => {
    const r = hook(
      'prompt',
      { ...base('sub', 'UserPromptSubmit'), agent_id: 'a1', prompt: 'Find the coupon code paths' },
      env(),
    );
    expect(r.out).toBe('');
    expect(existsSync(join(cli.home, 'hooks', 'sub', 'classify'))).toBe(false);
  });
});
