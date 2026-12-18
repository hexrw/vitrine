// The task-type classifier with the model call stubbed: what it sends, how it
// reads the answer, and what it sets.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  classifierModel,
  classifierOff,
  classifySession,
  forgetCallSession,
  isRealPrompt,
  parseVerdict,
  runClassifier,
  systemPrompt,
} from '../src/core/classify.ts';
import { type Db, open } from '../src/core/db.ts';
import { getSettings, setSettings } from '../src/core/settings.ts';
import * as store from '../src/core/store.ts';
import { settingOf } from '../src/shared/settings-registry.ts';
import { makeCli, stubClaude } from './run-cli.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-classify-'));
const STUB = join(HOME, 'stub');
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'no-claude');
delete process.env.VITRINE_CLASSIFIER_MODEL;

let db: Db;
beforeAll(() => {
  db = open();
});
afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

describe('reading prompts and answers', () => {
  test.each([
    ['Fix the cart total when a coupon is removed', true],
    ['why does checkout take five seconds?', true],
    ['/review 123', false],
    ['<task-notification>done</task-notification>', false],
    ['!ls -la', false],
    ['hi', false],
    ['yes do it', false],
  ])('%j is a real prompt: %p', (text, real) => {
    expect(isRealPrompt(text)).toBe(real);
  });

  test.each([
    ['bugfix', 'bugfix'],
    ['  Feature.\n', 'feature'],
    ['none', 'none'],
    ['ops: it restarts a server', 'ops'],
    ['I think this is a bug fix', null],
    ['', null],
  ])('the answer %j means %p', (answer, verdict) => {
    expect(parseVerdict(answer)).toBe(verdict);
  });

  test('the system prompt lists every type with its description, and none', () => {
    const prompt = systemPrompt();
    expect(prompt).toContain('bugfix: something does not work as it should');
    expect(prompt).toContain('reports something broken or wrong is bugfix');
    expect(prompt).toContain('ops: change running systems');
    expect(prompt).toContain('none: a quick question');
    expect(prompt.length).toBeLessThan(1500);
  });

  test('the model comes from the environment, then data/config.json, then haiku', () => {
    expect(classifierModel()).toBe('haiku');
    writeFileSync(join(HOME, 'config.json'), JSON.stringify({ classifierModel: 'sonnet' }));
    expect(classifierModel()).toBe('sonnet');
    process.env.VITRINE_CLASSIFIER_MODEL = 'opus';
    expect(classifierModel()).toBe('opus');
    delete process.env.VITRINE_CLASSIFIER_MODEL;
    rmSync(join(HOME, 'config.json'));
  });

  test('on by default; off by the classifier setting, or by the variable whatever the setting says', () => {
    const db = open();
    expect(settingOf('classifier')).toMatchObject({
      type: 'boolean',
      default: true,
      group: 'sessions',
    });
    expect(settingOf('classifier')?.description).toContain('your own claude login');
    expect(getSettings(db).classifier).toBe(true);
    expect(classifierOff(getSettings(db))).toBeNull();
    setSettings(db, { classifier: false });
    expect(classifierOff(getSettings(db))).toBe('off (the classifier setting: Settings, Sessions)');
    setSettings(db, { classifier: true });
    process.env.VITRINE_CLASSIFIER_MODEL = 'off';
    expect(classifierOff(getSettings(db))).toBe('off (VITRINE_CLASSIFIER_MODEL=off)');
    // A model named in the variable picks the model; the setting still turns it off.
    process.env.VITRINE_CLASSIFIER_MODEL = 'sonnet';
    expect(classifierOff({ classifier: true })).toBeNull();
    expect(classifierOff({ classifier: false })).not.toBeNull();
    delete process.env.VITRINE_CLASSIFIER_MODEL;
  });
});

describe('the call', () => {
  test('sends the prompt on stdin, cut to 2000 characters, and reads cost and tokens', async () => {
    const claude = stubClaude(STUB, 'feature');
    const run = await runClassifier(`Add a coupon field ${'x'.repeat(3000)}`, {
      model: 'haiku',
      claude,
    });
    expect(run).toMatchObject({
      verdict: 'feature',
      model: 'haiku',
      costUsd: 0.00042,
      inputTokens: 310,
      outputTokens: 2,
      error: null,
    });
    expect(readFileSync(join(STUB, 'claude.stdin'), 'utf8')).toHaveLength(2000);
    const args = readFileSync(join(STUB, 'claude.args'), 'utf8').split('\n');
    expect(args[args.indexOf('--session-id') + 1]).toBe(run.callSession);
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    const env = readFileSync(join(STUB, 'claude.env'), 'utf8');
    expect(env).toContain('CLAUDE_CODE_DISABLE_CLAUDE_MDS=1');
    expect(env).not.toContain('CLAUDE_CODE_SESSION_ID=');
  });

  test("Claude Code's folder reaches claude only when it is not the default one", async () => {
    const given = process.env.CLAUDE_CONFIG_DIR;
    // Only that line of claude's environment, so a failure prints nothing else of it.
    const folder = () =>
      readFileSync(join(STUB, 'claude.env'), 'utf8')
        .split('\n')
        .find((line) => line.startsWith('CLAUDE_CONFIG_DIR='));
    try {
      // Named, even as the default folder, claude looks for another login: it is left out. The
      // default folder is the one under the HOME claude gets (other files move HOME in a full run).
      process.env.CLAUDE_CONFIG_DIR = join(process.env.HOME || homedir(), '.claude');
      await runClassifier('Fix the cart total', { claude: stubClaude(STUB, 'bugfix') });
      expect(folder()).toBeUndefined();
      process.env.CLAUDE_CONFIG_DIR = given;
      await runClassifier('Fix the cart total', { claude: stubClaude(STUB, 'bugfix') });
      expect(folder()).toBe(`CLAUDE_CONFIG_DIR=${given}`);
    } finally {
      process.env.CLAUDE_CONFIG_DIR = given;
    }
  });

  test('a failed call, an unreadable answer, no claude: an error and no verdict, never a throw', async () => {
    const failed = await runClassifier('Fix the cart', {
      claude: stubClaude(STUB, 'Not logged in', 1),
    });
    expect(failed).toMatchObject({ verdict: null, error: 'Not logged in' });
    const odd = await runClassifier('Fix the cart', {
      claude: stubClaude(STUB, 'Sure! Here you go'),
    });
    expect(odd).toMatchObject({ verdict: null, error: null });
    const none = await runClassifier('Fix the cart', { claude: null });
    expect(none).toMatchObject({ verdict: null, error: 'no claude command on PATH' });
  });
});

describe('setting the type', () => {
  test('a type as the classifier; none leaves the session alone; a failure sets nothing', async () => {
    await classifySession(db, 'c-feature', 'Add a coupon field', {
      claude: stubClaude(STUB, 'feature'),
      cwd: '/srv/shop',
    });
    expect(store.getSession(db, 'c-feature')).toMatchObject({
      taskType: 'feature',
      taskTypeBy: 'classifier',
      cwd: '/srv/shop',
    });
    const none = await classifySession(db, 'c-none', 'what time is it in Tokyo?', {
      claude: stubClaude(STUB, 'none'),
    });
    expect(none.type).toBeNull();
    expect(store.getSession(db, 'c-none')).toMatchObject({
      taskType: null,
      taskTypeBy: 'classifier',
    });
    await classifySession(db, 'c-failed', 'Add a coupon field', {
      claude: stubClaude(STUB, 'x', 1),
    });
    expect(store.getSession(db, 'c-failed')).toBeNull();
  });

  test("never overrides the agent's or the owner's choice", async () => {
    store.ensureSession(db, 'c-agent');
    store.setTaskType(db, 'c-agent', 'docs', 'agent');
    const run = await classifySession(db, 'c-agent', 'Write the docs', {
      claude: stubClaude(STUB, 'feature'),
    });
    expect(run.type).toBeNull();
    expect(store.getSession(db, 'c-agent')).toMatchObject({
      taskType: 'docs',
      taskTypeBy: 'agent',
    });
  });

  test("a board row for the call's own session is removed", () => {
    store.ensureSession(db, 'call-session-id');
    forgetCallSession(db, 'call-session-id');
    expect(store.getSession(db, 'call-session-id')).toBeNull();
  });

  test('vitrine classify prints what it did and saves it for the prompt hook', async () => {
    const cli = makeCli('vitrine-classify-cli-', 'from-cli');
    const r = await cli.run(['classify', 'Fix the cart total please'], {
      env: {
        VITRINE_CLASSIFIER_MODEL: 'haiku',
        VITRINE_CLAUDE_BIN: stubClaude(join(cli.home, 'stub'), 'bugfix'),
      },
    });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(
      /^verdict: bugfix \(type bugfix, haiku, \d+ ms, \$0\.0004, 310 in \/ 2 out\)\n$/,
    );
    const saved = JSON.parse(
      readFileSync(join(cli.home, 'hooks', 'from-cli', 'classified.json'), 'utf8'),
    );
    expect(saved).toMatchObject({ type: 'bugfix', verdict: 'bugfix' });
    rmSync(cli.home, { recursive: true, force: true });
    // vitrine and the stub claude it runs, as child processes.
  }, 20_000);
});
