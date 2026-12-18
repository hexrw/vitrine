// Self-compaction in `vitrine hook` (src/hooks/compact.ts), run as Claude Code runs it: a child
// process fed the event's JSON, against a temporary store, Claude folder and project.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  compactPlace,
  forgetPoints,
  handoffDir,
  handoffName,
  sessionWindow,
} from '../src/core/compact.ts';
import { createRequest, listReminders } from '../src/core/compact-store.ts';
import { type Db, open } from '../src/core/db.ts';
import { forgetWindows } from '../src/core/session-state.ts';
import { setSettings } from '../src/core/settings.ts';
import { makeCli } from './run-cli.ts';

setDefaultTimeout(30_000);

const cli = makeCli('vitrine-compact-hook-', 'unused');
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
const project = join(cli.home, 'project');
mkdirSync(project, { recursive: true });

// Claude Code's cached model list: one model with a native 1M window (auto-compact window 400k,
// so reminders from 240k, near from 327k).
const catalog = join(cli.claude, 'cache', 'model-catalog');
mkdirSync(catalog, { recursive: true });
writeFileSync(
  join(catalog, 'test.json'),
  JSON.stringify({
    catalog: { config: { models: [{ id: 'claude-big-1', runtime: { max_input_tokens: 1e6 } }] } },
  }),
);

let db: Db | null = null;
const store = () => {
  db ??= open();
  return db;
};
afterAll(() => {
  db?.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

const transcriptOf = (sid: string) => join(cli.claude, 'projects', '-p', `${sid}.jsonl`);

/** The session's transcript, ending with a reply that holds `tokens`. */
function context(sid: string, tokens: number, extra: string[] = []) {
  mkdirSync(join(cli.claude, 'projects', '-p'), { recursive: true });
  const reply = JSON.stringify({
    isSidechain: false,
    type: 'assistant',
    message: {
      model: 'claude-big-1',
      role: 'assistant',
      content: [{ type: 'text', text: 'ok' }],
      usage: {
        input_tokens: 5,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: tokens - 5,
      },
    },
  });
  writeFileSync(transcriptOf(sid), `${[...extra, reply].join('\n')}\n`);
}

const input = (sid: string, event: string, more: Record<string, unknown> = {}) => ({
  session_id: sid,
  transcript_path: transcriptOf(sid),
  cwd: project,
  hook_event_name: event,
  ...more,
});

/**
 * Where the session runs, as the hook reads it from the environment it inherits: a herdr pane
 * (Vitrine can type /compact into it), unless a test says otherwise; never the test's own.
 */
const PANE = { VITRINE_TERMINAL: '', HERDR_PANE_ID: 'pane-1', VITRINE_HERDR_BIN: '/bin/true' };
/** A terminal of the person's own: neither a Vitrine terminal nor a herdr pane. */
const PLAIN = { HERDR_PANE_ID: '' };

async function hook(
  event: string,
  data: Record<string, unknown>,
  env: Record<string, string> = {},
) {
  const r = await cli.run(['hook', event], {
    stdin: JSON.stringify(data),
    env: { CLAUDE_CODE_SESSION_ID: '', ...PANE, ...env },
    cwd: project,
  });
  expect(r.code).toBe(0);
  expect(r.err).toBe('');
  if (!r.out) return null;
  return (JSON.parse(r.out) as { hookSpecificOutput: { additionalContext: string } })
    .hookSpecificOutput.additionalContext;
}
const prompt = (sid: string) => hook('prompt', input(sid, 'UserPromptSubmit', { prompt: 'go on' }));
const tool = (sid: string, more: Record<string, unknown> = {}) =>
  hook(
    'post-tool',
    input(sid, 'PostToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' }, ...more }),
  );

describe('reminders', () => {
  test('silent below the threshold; once past it; again at the next step, by a tool call too', async () => {
    context('s1', 200_000);
    expect(await prompt('s1')).toBeNull();
    context('s1', 250_000);
    const first = await prompt('s1');
    expect(first).toContain('250k tokens, 63% of the 400k at which Claude Code compacts by itself');
    expect(first).toContain('vitrine-compact skill');
    expect(first).toContain('vitrine compact "<focus>" with the handoff as a here-document');
    expect(await prompt('s1')).toBeNull();
    expect(await tool('s1')).toBeNull();
    context('s1', 285_000);
    expect(await tool('s1')).toContain('285k tokens, 71%');
    // A subagent's tool call never hears it: its context is not the session's.
    context('s1', 330_000);
    expect(await tool('s1', { agent_id: 'a1' })).toBeNull();
    const near = await tool('s1');
    expect(near).toContain('which is near');
    expect(near).toContain('vitrine compact --save-only with the handoff as a here-document');
    expect(listReminders(store(), 's1').map((r) => [r.tokens, r.autoWindow, r.late])).toEqual([
      [250_000, 400_000, false],
      [285_000, 400_000, false],
      [330_000, 400_000, true],
    ]);
  });

  test('after a compaction the levels start again', async () => {
    context('s2', 260_000);
    expect(await prompt('s2')).toContain('260k tokens');
    context('s2', 40_000);
    expect(await prompt('s2')).toBeNull();
    context('s2', 250_000);
    expect(await prompt('s2')).toContain('250k tokens');
  });

  test('the threshold and the step follow the settings; off, nothing', async () => {
    setSettings(store(), { compactRemindAt: 80, compactRemindEvery: 5 });
    context('s3', 300_000);
    expect(await prompt('s3')).toBeNull();
    context('s3', 320_000);
    expect(await prompt('s3')).toContain('80%');
    setSettings(store(), { compactReminders: false, compactRemindAt: 60, compactRemindEvery: 10 });
    context('s4', 300_000);
    expect(await prompt('s4')).toBeNull();
    setSettings(store(), { compactReminders: true });
  });

  test('the window found in the session’s own environment is the one the server counts in', async () => {
    // A session run with CLAUDE_CODE_DISABLE_1M_CONTEXT, which this process lacks: 200k.
    context('s5', 132_000);
    const said = await hook('prompt', input('s5', 'UserPromptSubmit', { prompt: 'go on' }), {
      CLAUDE_CODE_DISABLE_1M_CONTEXT: '1',
    });
    expect(said).toContain('132k tokens, 66% of the 200k at which Claude Code compacts by itself');
    // `bun test tests` runs every file in one process: another file's Claude folder may have filled
    // the model list's and the points' caches (as tests/session-state.test.ts does) just before.
    const elsewhere = join(cli.home, 'other-claude');
    mkdirSync(elsewhere, { recursive: true });
    process.env.CLAUDE_CONFIG_DIR = elsewhere;
    sessionWindow('primed', 'claude-big-1', project);
    process.env.CLAUDE_CONFIG_DIR = cli.claude;
    forgetWindows();
    forgetPoints();
    expect(sessionWindow('s5', 'claude-big-1', project)).toMatchObject({
      window: 200_000,
      autoAt: 167_000,
    });
    // Another model, or no reading yet: the server's own (200k for a model it does not know,
    // 400k for this one).
    expect(sessionWindow('s5', 'claude-other', project).window).toBe(200_000);
    expect(sessionWindow('s6', 'claude-big-1', project)).toMatchObject({
      window: 400_000,
      autoAt: 367_000,
    });
  });

  test('a missing, unreadable or huge transcript never fails the hook', async () => {
    expect(await prompt('nofile')).toBeNull();
    mkdirSync(join(cli.claude, 'projects', '-p'), { recursive: true });
    writeFileSync(transcriptOf('junk'), '{not json\n\u0000\u0001 garbage\n');
    expect(await prompt('junk')).toBeNull();
    writeFileSync(transcriptOf('huge'), `${'x'.repeat(6 << 20)}\n`);
    expect(await tool('huge')).toBeNull();
    expect(await hook('prompt', { session_id: '../etc', transcript_path: 42 })).toBeNull();
  });
});

describe('at the end of a turn', () => {
  const stop = (sid: string, more: Record<string, unknown> = {}) =>
    hook('stop', input(sid, 'Stop', { stop_hook_active: false, ...more }));

  test('after an unanswered reminder, once per level; not while continued, nor with background work', async () => {
    context('t1', 200_000);
    expect(await prompt('t1')).toBeNull();
    expect(await stop('t1')).toBeNull();
    context('t1', 250_000);
    expect(await prompt('t1')).toContain('250k tokens');
    expect(await stop('t1', { stop_hook_active: true })).toBeNull();
    const working = [{ id: 'b1', type: 'subagent', status: 'running', description: 'tests' }];
    expect(await stop('t1', { background_tasks: working })).toBeNull();
    const said = await stop('t1');
    expect(said).toContain('before this turn ends');
    expect(said).toContain('250k tokens, 63% of the 400k at which Claude Code compacts by itself');
    expect(said).toContain('load the vitrine-compact skill');
    expect(said).toContain('vitrine compact "<focus>" with the handoff as a here-document');
    expect(await stop('t1')).toBeNull();
    // The next level's reminder, answered with vitrine compact: nothing at the turn's end.
    context('t1', 290_000);
    expect(await tool('t1')).toContain('290k tokens');
    createRequest(store(), 't1', {
      focus: 'coupon form',
      continueAfter: false,
      handoff: null,
      itemId: null,
      host: 'none',
      target: null,
      tokens: 290_000,
    });
    expect(await stop('t1')).toBeNull();
    // Counted with the reminders, for the Activity panel.
    expect(listReminders(store(), 't1').map((r) => r.tokens)).toEqual([250_000, 250_000, 290_000]);
  });

  test('nothing more while a compaction is scheduled or under way: no reminder, no nudge', async () => {
    context('t2', 250_000);
    expect(await tool('t2')).toContain('250k tokens');
    const asked = createRequest(store(), 't2', {
      focus: 'coupon form',
      continueAfter: false,
      handoff: null,
      itemId: null,
      host: 'vitrine',
      target: 'h1',
      tokens: 250_000,
    });
    expect(asked?.state).toBe('waiting');
    // The next step comes with the call that scheduled it, and the turn then ends.
    context('t2', 290_000);
    expect(await tool('t2')).toBeNull();
    expect(await stop('t2')).toBeNull();
    context('t2', 330_000);
    expect(await prompt('t2')).toBeNull();
    expect(listReminders(store(), 't2').map((r) => r.tokens)).toEqual([250_000]);
  });
});

describe('a session Vitrine cannot type /compact into', () => {
  const plainPrompt = (sid: string, env: Record<string, string> = PLAIN) =>
    hook('prompt', input(sid, 'UserPromptSubmit', { prompt: 'go on' }), env);
  const plainStop = (sid: string) =>
    hook('stop', input(sid, 'Stop', { stop_hook_active: false }), PLAIN);

  test('where a session runs, from its environment alone', () => {
    expect(compactPlace(store(), 'x1', {})).toEqual({
      host: 'none',
      target: null,
      why: 'this session runs in neither a Vitrine terminal nor a herdr pane',
    });
    expect(
      compactPlace(store(), 'x1', { HERDR_PANE_ID: 'p2', VITRINE_HERDR_BIN: '/bin/true' }),
    ).toEqual({ host: 'herdr', target: 'p2', why: null });
    expect(compactPlace(store(), 'x1', { VITRINE_TERMINAL: 'h-gone' })).toEqual({
      host: 'none',
      target: null,
      why: 'no Vitrine terminal h-gone',
    });
  });

  test('the same thresholds; the note says to save the handoff and ask the person to compact', async () => {
    context('p1', 200_000);
    expect(await plainPrompt('p1')).toBeNull();
    context('p1', 250_000);
    const first = await plainPrompt('p1');
    expect(first).toStartWith(
      "Vitrine note: this session's context is getting full: 250k tokens, 63% of the 400k at which Claude Code compacts by itself.",
    );
    expect(first).toContain('neither a Vitrine terminal nor a herdr pane');
    expect(first).toContain('vitrine compact --save-only and the handoff as a here-document');
    expect(first).toContain('ask them to run /compact <focus> themselves');
    expect(first).not.toContain('vitrine compact "<focus>"');
    expect(await plainPrompt('p1')).toBeNull();
    context('p1', 330_000);
    const near = await plainPrompt('p1');
    expect(near).toContain('which is near');
    expect(near).toContain('--save-only');
    expect(near).not.toContain('vitrine compact "<focus>"');
    // The same session in a herdr pane hears today's reminder at its next step.
    context('p2', 250_000);
    expect(await prompt('p2')).toContain(
      'vitrine compact "<focus>" with the handoff as a here-document',
    );
    // A Vitrine terminal the store does not know is no place to type into either.
    context('p3', 250_000);
    expect(await plainPrompt('p3', { VITRINE_TERMINAL: 'h-gone', HERDR_PANE_ID: '' })).toContain(
      'no Vitrine terminal h-gone',
    );
  });

  test('at the end of a turn: the same form, and nothing once a handoff was saved since', async () => {
    context('p4', 250_000);
    expect(await plainPrompt('p4')).toContain('--save-only');
    const said = await plainStop('p4');
    expect(said).toContain('before this turn ends');
    expect(said).toContain('--save-only');
    expect(said).toContain('ask them to run /compact <focus> themselves');
    expect(said).not.toContain('vitrine compact "<focus>"');
    // The next level, answered with a checkpoint: nothing at the turn's end.
    context('p4', 290_000);
    expect(await plainPrompt('p4')).toContain('290k tokens');
    const dir = handoffDir(project, '').dir;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, handoffName('p4', new Date())), '# Handoff\n\nWhere it stands.\n');
    expect(await plainStop('p4')).toBeNull();
  });
});

describe('after a compaction', () => {
  const dir = join(project, '.claude', 'handoffs');
  const put = (name: string, text: string, ageMinutes: number) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), text);
    const at = (Date.now() - ageMinutes * 60_000) / 1000;
    utimesSync(join(dir, name), at, at);
  };

  test("the session's newest handoff comes back once, never another session's", async () => {
    const sid = 'aaaa1111-2222';
    put('2026-12-10-0900-aaaa1111.md', '# Handoff: old', 120);
    put('2026-12-10-1000-aaaa1111.md', '# Handoff: the coupon form\n\n## Next steps\n1. Tests', 5);
    put('2026-12-10-1001-bbbb2222.md', '# Handoff: someone else', 1);
    const start = (source: string) => hook('session-start', input(sid, 'SessionStart', { source }));
    expect(await start('startup')).toBeNull();
    const said = await start('compact');
    expect(said).toContain('this session was just compacted');
    expect(said).toContain(join(dir, '2026-12-10-1000-aaaa1111.md'));
    expect(said).toContain('# Handoff: the coupon form');
    expect(said).not.toContain('someone else');
    expect(await start('compact')).toBeNull();
    // A newer version of it comes back after the next compaction.
    put('2026-12-10-1000-aaaa1111.md', '# Handoff: the coupon form, again', 0);
    expect(await start('compact')).toContain('again');
  });

  test('a long handoff: its start within the limit, and where the rest is', async () => {
    const sid = 'cccc3333-4444';
    put('2026-12-10-1100-cccc3333.md', `# Handoff: long\n\n${'detail '.repeat(3000)}`, 1);
    const said = await hook('session-start', input(sid, 'SessionStart', { source: 'compact' }));
    expect(said?.length).toBeLessThan(10_000);
    expect(said).toContain('read the whole file before doing anything else');
    expect(said).toContain('[cut here; the rest is in');
  });

  test('older than 12 hours, nothing', async () => {
    put('2026-12-09-1000-dddd5555.md', '# Handoff: yesterday', 13 * 60);
    expect(
      await hook('session-start', input('dddd5555-6666', 'SessionStart', { source: 'compact' })),
    ).toBeNull();
  });
});
