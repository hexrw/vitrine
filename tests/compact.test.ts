// Self-compaction's logic (src/core/compact.ts): where Claude Code compacts by itself, how full
// a context is from an invented transcript, when a reminder goes out, and where handoffs go.
import { afterAll, describe, expect, test } from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SelfCompactRequest } from '../src/shared/types.ts';

const root = mkdtempSync(join(tmpdir(), 'vitrine-compact-'));
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
process.env.VITRINE_HOME = join(root, 'home');
const {
  checkHandoff,
  compactPoint,
  HANDOFF_MAX_BYTES,
  handoffDir,
  handoffName,
  latestHandoff,
  NO_REMINDER,
  nextReminder,
  notRunning,
  parseTokens,
  prepareHandoffDir,
  readContext,
  reminderText,
  saveHandoff,
  sessionPoint,
  stopText,
} = await import('../src/core/compact.ts');

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('where Claude Code compacts by itself', () => {
  test('token counts as Claude Code takes them', () => {
    expect(parseTokens('200000')).toBe(200_000);
    expect(parseTokens('500k')).toBe(500_000);
    expect(parseTokens('1M')).toBe(1_000_000);
    expect(parseTokens(' 1.5m ')).toBe(1_500_000);
    expect(parseTokens(400_000)).toBe(400_000);
    expect(parseTokens('lots')).toBeNull();
    expect(parseTokens('')).toBeNull();
  });

  test('the default: 400k on a native 1M model, the window otherwise, about 33k below it', () => {
    expect(compactPoint('claude-opus-5-5', 1_000_000, {}, [])).toEqual({
      window: 400_000,
      autoAt: 367_000,
      from: 'default',
    });
    expect(compactPoint('claude-opus-4-6', 200_000, {}, [])).toEqual({
      window: 200_000,
      autoAt: 167_000,
      from: 'default',
    });
    // A [1m] model compacts at its limit; CLAUDE_CODE_DISABLE_1M_CONTEXT holds a 1M model at 200k.
    expect(compactPoint('claude-opus-4-6[1m]', 1_000_000, {}, []).window).toBe(1_000_000);
    expect(
      compactPoint('claude-opus-5-5', 1_000_000, { CLAUDE_CODE_DISABLE_1M_CONTEXT: '1' }, [])
        .window,
    ).toBe(200_000);
  });

  test("a session's folder: its project settings' env block counts as the environment", () => {
    const project = join(root, 'point-project');
    mkdirSync(join(project, '.claude'), { recursive: true });
    mkdirSync(join(root, 'claude'), { recursive: true });
    writeFileSync(
      join(root, 'claude', 'settings.json'),
      JSON.stringify({ modelSettings: { 'claude-haiku-5-5': { autoCompactWindow: 1_000_000 } } }),
    );
    expect(sessionPoint('claude-haiku-5-5', project, {}).window).toBe(1_000_000);
    writeFileSync(
      join(project, '.claude', 'settings.json'),
      // A comment, as Claude Code allows.
      '{ "env": { "CLAUDE_CODE_AUTO_COMPACT_WINDOW": "150000" } // smaller for this project\n}',
    );
    expect(sessionPoint('claude-haiku-5-5', project, {})).toEqual({
      window: 150_000,
      autoAt: 117_000,
      from: 'env',
    });
    rmSync(join(root, 'claude', 'settings.json'));
  });

  test('the environment first, then the settings files in order, a model of its own first', () => {
    const files = [
      { modelSettings: { 'claude-opus-5-5': { autoCompactWindow: 1_000_000 } } },
      { autoCompactWindow: 300_000 },
    ];
    expect(compactPoint('claude-opus-5-5', 1_000_000, {}, files)).toEqual({
      window: 1_000_000,
      autoAt: 967_000,
      from: 'settings',
    });
    expect(compactPoint('claude-sonnet-5-5', 1_000_000, {}, files).window).toBe(300_000);
    const env = { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '250k' };
    expect(compactPoint('claude-opus-5-5', 1_000_000, env, files)).toMatchObject({
      window: 250_000,
      from: 'env',
    });
    // Never past the model's window, never under the 100k minimum.
    expect(
      compactPoint('claude-x', 200_000, { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '1M' }, []).window,
    ).toBe(200_000);
    expect(
      compactPoint('claude-x', 200_000, { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '50000' }, []).window,
    ).toBe(100_000);
  });

  test('turned off, the model’s window is the limit; a percentage override moves the point', () => {
    expect(compactPoint('claude-opus-5-5', 1_000_000, { DISABLE_AUTO_COMPACT: '1' }, [])).toEqual({
      window: 1_000_000,
      autoAt: null,
      from: 'off',
    });
    expect(
      compactPoint('claude-opus-5-5', 1_000_000, {}, [{ autoCompactEnabled: false }]).autoAt,
    ).toBeNull();
    const pct = compactPoint(
      'claude-opus-5-5',
      1_000_000,
      { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '50' },
      [],
    );
    expect(pct).toEqual({ window: 1_000_000, autoAt: 500_000, from: 'default' });
  });
});

/** One transcript line of each kind the reader looks at, as Claude Code 2.1.341 writes them. */
const reply = (tokens: number, model = 'claude-opus-5-5', sidechain = false) =>
  JSON.stringify({
    parentUuid: 'p',
    isSidechain: sidechain,
    type: 'assistant',
    message: {
      model,
      id: 'msg',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'done' }],
      usage: {
        input_tokens: 10,
        cache_creation_input_tokens: 1000,
        cache_read_input_tokens: tokens - 1010,
        output_tokens: 5,
      },
    },
    timestamp: '2026-12-10T10:00:00.000Z',
  });
const boundary = (post: number) =>
  JSON.stringify({
    parentUuid: null,
    isSidechain: false,
    type: 'system',
    subtype: 'compact_boundary',
    content: 'Conversation compacted',
    compactMetadata: { trigger: 'manual', preTokens: 700_000, postTokens: post },
    timestamp: '2026-12-10T10:05:00.000Z',
  });
const prompt = (text: string) =>
  JSON.stringify({ type: 'user', isSidechain: false, message: { role: 'user', content: text } });

function transcript(name: string, lines: string[]): string {
  const path = join(root, `${name}.jsonl`);
  writeFileSync(path, `${lines.join('\n')}\n`);
  return path;
}

describe('how full the context is', () => {
  test('the newest reply of the main conversation, a subagent’s left out', () => {
    const path = transcript('plain', [
      prompt('hi'),
      reply(120_000),
      prompt('more'),
      reply(250_000),
      reply(900_000, 'claude-haiku-5-5', true),
    ]);
    expect(readContext(path)).toEqual({ tokens: 250_000, model: 'claude-opus-5-5' });
  });

  test('a compaction after the newest reply: its result, with the model from before', () => {
    const path = transcript('compacted', [reply(700_000), boundary(42_000), prompt('go on')]);
    expect(readContext(path)).toEqual({
      tokens: 42_000,
      model: 'claude-opus-5-5',
      compacted: true,
    });
  });

  test('a reply far back behind megabytes of other lines; a missing or empty file', () => {
    const filler = prompt('x'.repeat(100_000));
    const path = transcript('long', [reply(300_000), ...Array(10).fill(filler)]);
    expect(readContext(path)).toEqual({ tokens: 300_000, model: 'claude-opus-5-5' });
    expect(readContext(join(root, 'none.jsonl'))).toBeNull();
    expect(readContext(transcript('empty', []))).toBeNull();
    expect(readContext(null)).toBeNull();
  });
});

describe('the reminders', () => {
  const point = { window: 1_000_000, autoAt: 967_000, from: 'settings' as const };
  const step = (prev: typeof NO_REMINDER, tokens: number) =>
    nextReminder(prev, tokens, point, 60, 10);

  test('silent below the threshold, once past it, again only at each further step', () => {
    let s = NO_REMINDER;
    const said: (string | null)[] = [];
    for (const tokens of [300_000, 599_000, 600_000, 650_000, 690_000, 700_000, 710_000, 800_000]) {
      const r = step(s, tokens);
      said.push(r.remind);
      s = r.state;
    }
    expect(said).toEqual([null, null, 'level', null, null, 'level', null, 'level']);
  });

  test('once near where Claude Code compacts, whatever the step; a compaction starts over', () => {
    let r = step(NO_REMINDER, 870_000);
    expect(r.remind).toBe('late');
    r = step(r.state, 880_000);
    expect(r.remind).toBeNull();
    r = step(r.state, 50_000);
    expect(r.remind).toBeNull();
    expect(r.state).toMatchObject({ epoch: 1, level: 0, late: false });
    expect(step(r.state, 610_000).remind).toBe('level');
    // The default 400k window: first at 240k, near from 327k.
    const auto = { window: 400_000, autoAt: 367_000, from: 'default' as const };
    expect(nextReminder(NO_REMINDER, 239_000, auto, 60, 10).remind).toBeNull();
    expect(nextReminder(NO_REMINDER, 240_000, auto, 60, 10).remind).toBe('level');
    expect(nextReminder(NO_REMINDER, 327_000, auto, 60, 10).remind).toBe('late');
  });

  test('after a compaction the rebuilt context is the new floor: no reminder at once', () => {
    const point = { window: 150_000, autoAt: 117_000, from: 'env' as const };
    const at = (prev: typeof NO_REMINDER, tokens: number, compacted = false) =>
      nextReminder(prev, tokens, point, 40, 5, compacted);
    let r = at(NO_REMINDER, 80_000);
    expect(r).toMatchObject({ remind: 'level', state: { level: 3 } });
    // The compaction's result: a new count, waiting for the first reply.
    r = at(r.state, 17_000, true);
    expect(r).toMatchObject({ remind: null, state: { epoch: 1, level: 0, fresh: true } });
    // System prompt, tools and summary already past 40%: that is the floor, not a reminder.
    r = at(r.state, 62_000);
    expect(r).toMatchObject({ remind: null, state: { epoch: 1, level: 1 } });
    expect(r.state.fresh).toBeUndefined();
    expect(at(r.state, 64_000).remind).toBeNull();
    expect(at(r.state, 68_000).remind).toBe('level');
  });

  test('a small fixed text with the numbers', () => {
    const text = reminderText(640_000, point, false);
    expect(text).toContain('640k tokens, 64% of the 1M at which Claude Code compacts by itself');
    expect(text).toContain('vitrine-compact skill');
    expect(text.length).toBeLessThan(400);
    // The one command, its handoff in the command itself.
    expect(text).toContain('vitrine compact "<focus>" with the handoff as a here-document');
    const late = reminderText(880_000, point, true);
    expect(late).toContain('vitrine compact --save-only with the handoff as a here-document');
    expect(late).not.toContain('vitrine compact path');
    expect(late.length).toBeLessThan(450);
    const stop = stopText(640_000, point);
    expect(stop).toContain('vitrine compact "<focus>" with the handoff as a here-document');
    expect(stop.length).toBeLessThan(500);
    expect(
      reminderText(500_000, { window: 1_000_000, autoAt: null, from: 'off' }, false),
    ).toContain('automatic compaction is off');
  });
});

describe('handoffs', () => {
  test('in the main checkout’s .claude/handoffs, a setting or the variable placing them elsewhere', () => {
    const repo = join(root, 'repo');
    mkdirSync(join(repo, '.git', 'worktrees', 'wt'), { recursive: true });
    const wt = join(repo, '.claude', 'worktrees', 'wt');
    mkdirSync(wt, { recursive: true });
    writeFileSync(join(repo, '.git', 'worktrees', 'wt', 'commondir'), '../..\n');
    writeFileSync(join(wt, '.git'), `gitdir: ${join(repo, '.git', 'worktrees', 'wt')}\n`);
    expect(handoffDir(wt, '', {})).toEqual({
      dir: join(repo, '.claude', 'handoffs'),
      fallback: true,
    });
    expect(handoffDir(wt, 'notes/handoffs', {}).dir).toBe(join(repo, 'notes', 'handoffs'));
    expect(handoffDir(wt, '~/handoffs', {}, '/Users/me').dir).toBe('/Users/me/handoffs');
    expect(handoffDir(wt, 'x', { VITRINE_HANDOFF_DIR: '/srv/handoffs' }).dir).toBe('/srv/handoffs');
    const loose = join(root, 'loose');
    mkdirSync(loose);
    expect(handoffDir(loose, '', {}).dir).toBe(join(loose, '.claude', 'handoffs'));
  });

  test('named by time and session; the default folder keeps itself out of git', () => {
    expect(handoffName('0a1b2c3d-4e5f', new Date(2026, 11, 10, 9, 5))).toBe(
      '2026-12-10-0905-0a1b2c3d.md',
    );
    const where = { dir: join(root, 'h1'), fallback: true };
    prepareHandoffDir(where);
    expect(statSync(join(where.dir, '.gitignore')).size).toBe(2);
  });

  test('saved by the command at the rule’s path, byte for byte; empty or oversized refused', () => {
    const where = { dir: join(root, 'h3', 'handoffs'), fallback: true };
    const body = Buffer.from('# Handoff: $HOME `date` "q" \'s\' \\ é\n\n## Next\n1. go\n');
    const at = new Date(2026, 11, 10, 9, 5);
    const path = saveHandoff(where, '0a1b2c3d-4e5f', body, at);
    expect(path).toBe(join(where.dir, '2026-12-10-0905-0a1b2c3d.md'));
    expect(readFileSync(path).equals(body)).toBe(true);
    expect(statSync(join(where.dir, '.gitignore')).size).toBe(2);
    // The same minute again: the newer text replaces it.
    saveHandoff(where, '0a1b2c3d-4e5f', Buffer.from('# Handoff: newer\n'), at);
    expect(readFileSync(path, 'utf8')).toBe('# Handoff: newer\n');
    expect(checkHandoff(body)).toBeNull();
    expect(checkHandoff(Buffer.from(''))).toContain('empty');
    expect(checkHandoff(Buffer.from(' \n\t\n'))).toContain('empty');
    expect(checkHandoff(Buffer.alloc(HANDOFF_MAX_BYTES + 1, 'a'))).toContain('at most');
    expect(checkHandoff(Buffer.alloc(HANDOFF_MAX_BYTES, 'a'))).toBeNull();
  });

  test('the newest of this session only, written since the time given', () => {
    const dir = join(root, 'h2');
    mkdirSync(dir);
    const put = (name: string, at: number) => {
      writeFileSync(join(dir, name), name);
      utimesSync(join(dir, name), at / 1000, at / 1000);
    };
    const t0 = Date.parse('2026-12-10T08:00:00Z');
    put('2026-12-10-0800-aaaaaaaa.md', t0);
    put('2026-12-10-0900-aaaaaaaa.md', t0 + 3_600_000);
    put('2026-12-10-0930-bbbbbbbb.md', t0 + 5_400_000);
    put('2026-12-10-0940-aaaaaaaa.txt', t0 + 6_000_000);
    expect(latestHandoff(dir, 'aaaaaaaa-1111')?.path).toBe(
      join(dir, '2026-12-10-0900-aaaaaaaa.md'),
    );
    expect(latestHandoff(dir, 'aaaaaaaa-1111', t0 + 4_000_000)).toBeNull();
    expect(latestHandoff(join(root, 'nowhere'), 'aaaaaaaa')).toBeNull();
  });
});

describe('a hosted session that stopped while the run waited', () => {
  const started = 1_000;
  const row = (patch: Record<string, unknown>) =>
    ({
      state: 'sleeping',
      startedAt: started,
      exitReason: 'stopped',
      sleptAt: null,
      sleptWhy: null,
      archivedAt: null,
      archivedWhy: null,
      keepAwake: 0,
      restartResumedAt: null,
      cutBusy: null,
      promptedAt: null,
      ...patch,
    }) as unknown as Parameters<typeof notRunning>[0];

  test('asleep only because the daemon stopped: woken by the prompt that types /compact', () => {
    expect(notRunning(row({}))).toEqual({ wake: true });
    // A sleep reason from before its last start no longer holds.
    expect(notRunning(row({ sleptAt: started - 1, sleptWhy: 'idle' }))).toEqual({ wake: true });
  });

  test('stopped, archived, asleep by the idle rule or ended: given up on, saying why', () => {
    expect(notRunning(row({ sleptAt: started + 1, sleptWhy: 'idle' }))).toEqual({
      wake: false,
      why: 'the session went to sleep after being idle',
    });
    expect(
      notRunning(row({ sleptAt: started + 1, sleptWhy: 'archived', archivedAt: started + 1 })),
    ).toEqual({ wake: false, why: 'the session was archived' });
    expect(notRunning(row({ state: 'exited', exitReason: 'stopped' }))).toEqual({
      wake: false,
      why: 'the session was stopped',
    });
    expect(notRunning(row({ state: 'exited', exitReason: 'exited' }))).toEqual({
      wake: false,
      why: 'Claude exited',
    });
    expect(notRunning(row({ state: 'exited', exitReason: 'crashed' }))).toEqual({
      wake: false,
      why: 'Claude ended unexpectedly',
    });
  });
});

describe('who started each compaction', () => {
  const mark = (at: number, trigger: string, focus: string | null = null) => ({
    at,
    trigger,
    before: 250_000,
    after: 20_000,
    focus,
  });
  const request = (id: string, patch: Partial<SelfCompactRequest>): SelfCompactRequest => ({
    id,
    at: 1_000,
    focus: 'f',
    continueAfter: false,
    host: 'vitrine',
    state: 'compacted',
    reason: null,
    sentAt: null,
    compactedAt: null,
    handoff: null,
    itemId: null,
    ...patch,
  });

  test('Claude through vitrine compact, someone typing /compact, Claude Code by itself', async () => {
    const { whoCompacted } = await import('../src/core/compact-store.ts');
    const typed = request('r1', {
      sentAt: 10_000,
      compactedAt: 70_000,
      handoff: '/w/.claude/handoffs/h.md',
      itemId: 4,
    });
    // herdr: the run saw no compaction, but one came a minute after the /compact it typed.
    const herdr = request('r2', { host: 'herdr', state: 'failed', sentAt: 500_000 });
    const asked = request('r3', { host: 'none', state: 'asked', at: 900_000, focus: 'tests next' });
    const who = whoCompacted(
      [
        mark(5_000, 'auto'),
        mark(71_000, 'manual', 'f'),
        mark(200_000, 'manual', 'by hand'),
        mark(560_000, 'manual'),
        mark(1_000_000, 'manual', 'tests next'),
        mark(1_100_000, 'manual', 'tests next'),
      ],
      [typed, herdr, asked],
    );
    expect(who.map((w) => [w.by, w.request])).toEqual([
      ['auto', null],
      ['claude', 'r1'],
      ['person', null],
      ['claude', 'r2'],
      // Typed by the person Claude asked; a second one with the same focus is the person's own.
      ['person', 'r3'],
      ['person', null],
    ]);
    expect(who[1]).toMatchObject({ handoff: '/w/.claude/handoffs/h.md', itemId: 4, focus: 'f' });
  });

  test('a request typed long before, or a compaction before the /compact, is not its', async () => {
    const { whoCompacted } = await import('../src/core/compact-store.ts');
    const typed = request('r1', { sentAt: 100_000 });
    expect(
      whoCompacted([mark(50_000, 'manual'), mark(100_000 + 21 * 60_000, 'manual')], [typed]).map(
        (w) => w.by,
      ),
    ).toEqual(['person', 'person']);
  });
});

describe('the settings', () => {
  test('a group of their own, each value checked', async () => {
    const { SETTINGS, SETTING_GROUPS } = await import('../src/shared/settings-registry.ts');
    const { checkSetting, definitionOf, DEFAULT_SETTINGS } = await import(
      '../src/core/settings.ts'
    );
    expect(SETTING_GROUPS.map((g) => g.id)).toContain('compaction');
    expect(SETTINGS.filter((s) => s.group === 'compaction').map((s) => s.key)).toEqual([
      'compactReminders',
      'compactRemindAt',
      'compactRemindEvery',
      'compactContinue',
      'compactHandoffDir',
    ]);
    expect(DEFAULT_SETTINGS).toMatchObject({
      compactReminders: true,
      compactRemindAt: 60,
      compactRemindEvery: 10,
      compactContinue: true,
      compactHandoffDir: '',
    });
    const at = definitionOf('compactRemindAt');
    expect(checkSetting(at, 55)).toBe(55);
    expect(checkSetting(at, 57)).toBe(55);
    for (const bad of [10, 100, 60.5, '60', null]) {
      expect(() => checkSetting(at, bad)).toThrow('compactRemindAt: a whole number from 20 to 95');
    }
    const dir = definitionOf('compactHandoffDir');
    expect(checkSetting(dir, '~/notes/handoffs')).toBe('~/notes/handoffs');
    expect(checkSetting(dir, '')).toBe('');
    expect(() => checkSetting(dir, 'a\nb')).toThrow('compactHandoffDir');
    expect(() => checkSetting(dir, 'x'.repeat(600))).toThrow('compactHandoffDir');
  });
});

test('what to keep is typed as one line of text, with no key in it', async () => {
  const { clean } = await import('../src/cli/compact.ts');
  expect(clean(' the test\n plan\u001b[201~ and\u0015\u0003 the ports\u007f ')).toBe(
    'the test plan[201~ and the ports',
  );
});
