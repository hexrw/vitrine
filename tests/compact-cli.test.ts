// `vitrine compact` in each place a session can run: a terminal of the session daemon (a daemon
// process and the fake claude, which compacts as Claude Code does), a session without one (the
// fake daemon of the Agent SDK's sessions), a herdr pane (a fake herdr), and anywhere else; and the handoff the command takes and saves itself (a here-document, a file).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { eq } from 'drizzle-orm';
import { type CompactRequest, listRequests } from '../src/core/compact-store.ts';
import { open } from '../src/core/db.ts';
import { createHosted, type HostedRow, updateHosted } from '../src/core/hosted.ts';
import * as t from '../src/core/schema.ts';
import type { HostedSession } from '../src/shared/types.ts';
import { child } from './run-cli.ts';
import { heldRequest, SdkDaemonFake } from './sdk-daemon-fake.ts';
import { type Daemon, MAIN, sandbox, startDaemon, until, vitrine } from './sessions-env.ts';

setDefaultTimeout(60_000);

const box = sandbox('vitrine-compact-');
process.env.VITRINE_HOME = box.data;
process.env.CLAUDE_CONFIG_DIR = box.claudeDir;
const db = open();
let daemon: Daemon | null = null;

beforeAll(async () => {
  daemon = await startDaemon(box);
});
afterAll(async () => {
  await daemon?.stop();
  db.sqlite.close();
  box.cleanup();
});

/** Quick turns for the tests: idle 0.3 s before typing. */
const FAST = { VITRINE_COMPACT_SETTLE_MS: '300' };

/**
 * `vitrine <args>` as the session's own Bash tool runs it: in its folder, with its environment
 * (standard input empty, as Claude Code gives it); `stdin`, a handoff passed to it.
 */
async function asSession(args: string[], cwd: string, env: Record<string, string>, stdin?: string) {
  const r = await child([process.execPath, MAIN, ...args], {
    cwd,
    env: { ...box.env, ...FAST, ...env },
    ...(stdin === undefined ? {} : { stdin: Buffer.from(stdin) }),
  });
  return { code: r.code ?? -1, out: r.out, err: r.err };
}

/** The handoff's path, as the command prints it. */
const savedAt = (out: string) => /Handoff saved: (\S+)/.exec(out)?.[1] ?? '';

function folder(name: string): string {
  const path = join(box.work, name);
  mkdirSync(path, { recursive: true });
  return path;
}

async function started(name: string): Promise<HostedSession> {
  const r = await vitrine(box, ['session', 'new', folder(name), '-t', name]);
  expect(r.code).toBe(0);
  const id = /started (\S+)/.exec(r.out)?.[1] ?? '';
  return until(async () => {
    const list = JSON.parse((await vitrine(box, ['session', 'list', '--json'])).out) as {
      sessions: HostedSession[];
    };
    return list.sessions.find((s) => s.id === id && s.status === 'idle' && s.claudeSessionId);
  }, `${name} to be ready`);
}

const requestOf = (sid: string): CompactRequest | undefined => listRequests(db, sid).at(-1);
const settled = (sid: string, ...states: string[]) =>
  until(
    () => {
      const r = requestOf(sid);
      return r && states.includes(r.state) ? r : null;
    },
    `the request of ${sid} to be ${states.join(' or ')}`,
    40_000,
    () => JSON.stringify(requestOf(sid)),
  );
const screen = async (id: string) =>
  (await vitrine(box, ['session', 'read', id, '--lines', '200'])).out;

describe('in a terminal of the session daemon', () => {
  test('waits for the turn to end, types /compact once, waits for it, then continues', async () => {
    const s = await started('alpha');
    const sid = s.claudeSessionId ?? '';
    const env = { VITRINE_TERMINAL: s.id, CLAUDE_CODE_SESSION_ID: sid };
    const cwd = realpathSync(join(box.work, 'alpha'));
    // The turn that asks is still working.
    const busyAt = Date.now();
    expect((await vitrine(box, ['session', 'prompt', s.id, 'busy 2'])).code).toBe(0);
    const asked = await asSession(
      ['compact', 'alpha: tests next', '--continue'],
      cwd,
      env,
      '# Handoff: alpha\n\n## Next steps\n1. Write the tests\n',
    );
    expect(asked.code).toBe(0);
    const path = savedAt(asked.out);
    expect(path).toStartWith(join(cwd, '.claude', 'handoffs'));
    expect(readFileSync(path, 'utf8')).toBe(
      '# Handoff: alpha\n\n## Next steps\n1. Write the tests\n',
    );
    expect(existsSync(join(cwd, '.claude', 'handoffs', '.gitignore'))).toBe(true);
    expect(asked.out).toContain('Compaction scheduled');
    expect(asked.out).toContain('/compact alpha: tests next');
    // A second request while one is open: refused, nothing typed twice.
    const twice = await asSession(['compact', 'again'], cwd, env, '# Handoff: again\n');
    expect(twice.code).toBe(1);
    expect(twice.err).toContain('already scheduled');
    const done = await settled(sid, 'continued', 'failed');
    expect(done).toMatchObject({
      state: 'continued',
      host: 'vitrine',
      target: s.id,
      handoff: path,
    });
    // Typed only once the working turn had ended.
    expect(done.sentAt ?? 0).toBeGreaterThan(busyAt + 2000);
    const text = await until(async () => {
      const shown = await screen(s.id);
      return shown.includes('reply: Continue') ? shown : null;
    }, 'the session to continue');
    const at = (word: string) => text.indexOf(word);
    // The working turn finished before the /compact, and the session went on after it.
    expect(at('done')).toBeGreaterThan(-1);
    expect(at('Compacted')).toBeGreaterThan(at('done'));
    expect(at('reply: Continue from the handoff.')).toBeGreaterThan(at('Compacted'));
    expect(text.split('Compacted').length).toBe(2);
    // The handoff is on the session's page; the compacted session got it back.
    expect(
      db
        .select()
        .from(t.items)
        .where(eq(t.items.id, done.itemId ?? 0))
        .get(),
    ).toMatchObject({
      kind: 'text',
      title: 'Handoff before compaction',
      caption: 'alpha: tests next',
    });
    expect(readFileSync(join(box.data, 'hooks', sid, 'handoff-restored'), 'utf8')).toStartWith(
      path,
    );
  });

  test('cancel takes a scheduled one back; nothing is typed', async () => {
    const s = await started('beta');
    const sid = s.claudeSessionId ?? '';
    const env = { VITRINE_TERMINAL: s.id, CLAUDE_CODE_SESSION_ID: sid };
    const cwd = join(box.work, 'beta');
    await vitrine(box, ['session', 'prompt', s.id, 'busy 2']);
    expect((await asSession(['compact', 'beta'], cwd, env, '# Handoff: beta\n')).code).toBe(0);
    const cancelled = await asSession(['compact', '--cancel'], cwd, env);
    expect(cancelled.out).toContain('cancelled the compaction');
    await Bun.sleep(3500);
    expect(requestOf(sid)?.state).toBe('cancelled');
    expect(await screen(s.id)).not.toContain('Compacted');
    expect((await asSession(['compact', '--cancel'], cwd, env)).out).toContain('nothing scheduled');
    // --no-handoff goes without one, even with the session's own handoff in its folder. The turn is
    // long enough for three commands to run before it ends on a slow machine: a /compact already
    // typed cannot be taken back.
    await vitrine(box, ['session', 'prompt', s.id, 'busy 6']);
    expect((await asSession(['compact', 'beta again', '--no-handoff'], cwd, env)).code).toBe(0);
    expect(requestOf(sid)).toMatchObject({ focus: 'beta again', handoff: null, itemId: null });
    expect((await asSession(['compact', '--cancel'], cwd, env)).out).toContain('cancelled');
  });

  test('gives up cleanly, saying why: never idle, or the /compact not taken up', async () => {
    const s = await started('gamma');
    const sid = s.claudeSessionId ?? '';
    const env = { VITRINE_TERMINAL: s.id, CLAUDE_CODE_SESSION_ID: sid };
    const cwd = join(box.work, 'gamma');
    await vitrine(box, ['session', 'prompt', s.id, 'busy 4']);
    const quick = { ...env, VITRINE_COMPACT_IDLE_MS: '1000' };
    expect((await asSession(['compact', 'gamma', '--no-handoff'], cwd, quick)).code).toBe(0);
    expect((await settled(sid, 'failed')).reason).toContain('was not idle within');
    // A Claude that takes nothing up.
    await until(async () => (await screen(s.id)).includes('done'), 'the busy turn to end');
    writeFileSync(join(cwd, '.deaf'), '');
    const deaf = { ...env, VITRINE_COMPACT_TAKEN_UP_MS: '1500' };
    expect((await asSession(['compact', 'gamma again', '--no-handoff'], cwd, deaf)).code).toBe(0);
    expect((await settled(sid, 'failed')).reason).toBe('the /compact was not taken up');
  });

  test('a session stopped before its turn ends is given up on, not woken', async () => {
    const s = await started('epsilon');
    const sid = s.claudeSessionId ?? '';
    const env = { VITRINE_TERMINAL: s.id, CLAUDE_CODE_SESSION_ID: sid };
    const cwd = join(box.work, 'epsilon');
    await vitrine(box, ['session', 'prompt', s.id, 'busy 3']);
    expect((await asSession(['compact', 'epsilon', '--no-handoff'], cwd, env)).code).toBe(0);
    expect((await vitrine(box, ['session', 'stop', s.id])).code).toBe(0);
    expect((await settled(sid, 'failed')).reason).toBe(
      'the session was stopped before the /compact',
    );
    await Bun.sleep(1000);
    const list = JSON.parse((await vitrine(box, ['session', 'list', '--json'])).out) as {
      sessions: HostedSession[];
    };
    expect(list.sessions.find((x) => x.id === s.id)?.state).not.toBe('running');
  });

  test('without a handoff it refuses in one line saying how to pass one; nothing is kept', async () => {
    const cwd = folder('delta');
    const env = { CLAUDE_CODE_SESSION_ID: 'delta-1' };
    const r = await asSession(['compact', 'delta'], cwd, env);
    expect(r.code).toBe(1);
    expect(r.err.trim().split('\n')).toHaveLength(1);
    expect(r.err).toContain('no handoff given');
    expect(r.err).toContain(`vitrine compact "<focus>" <<'END_HANDOFF'`);
    expect(r.err).toContain('--handoff-file FILE');
    expect(r.err).toContain('--no-handoff');
    // Empty, or past the limit: refused as well.
    const empty = await asSession(['compact', 'delta'], cwd, env, '  \n\n');
    expect(empty.code).toBe(1);
    expect(empty.err).toContain('the handoff is empty');
    const big = await asSession(
      ['compact', 'delta'],
      cwd,
      env,
      `# Handoff\n${'x'.repeat(60_000)}\n`,
    );
    expect(big.code).toBe(1);
    expect(big.err).toContain('at most');
    expect(requestOf('delta-1')).toBeUndefined();
    expect(existsSync(join(cwd, '.claude', 'handoffs'))).toBe(false);
  });
});

describe('in a session through the Agent SDK', () => {
  let sdk: SdkDaemonFake;
  beforeAll(() => {
    sdk = new SdkDaemonFake(join(box.root, 'sdk.sock'));
  });
  afterAll(() => sdk.stop());

  /** One in the middle of a turn, with what its own Bash tool has in the environment. */
  function working(name: string) {
    const cwd = folder(name);
    const sid = crypto.randomUUID();
    const made = createHosted(db, {
      cwd,
      title: name,
      state: 'running',
      origin: 'new',
      claudeSessionId: sid,
    });
    const row = updateHosted(db, made.id, { backing: 'chat', pid: process.pid }) as HostedRow;
    sdk.add(row, { turn: true });
    const env = {
      VITRINE_TERMINAL: row.id,
      CLAUDE_CODE_SESSION_ID: sid,
      VITRINE_SESSIONS_SOCKET: sdk.socket,
    };
    return { row, sid, cwd, env };
  }

  test('waits for the turn by the daemon’s word, never while a request is held, then continues', async () => {
    const { row, sid, cwd, env } = working('theta');
    const asked = await asSession(
      ['compact', 'theta: tests next', '--continue'],
      cwd,
      env,
      '# Handoff: theta\n',
    );
    expect(asked.code).toBe(0);
    expect(asked.out).toContain(`Compaction scheduled (Vitrine session ${row.id})`);
    await Bun.sleep(1500);
    expect(sdk.prompts(row.id)).toEqual([]);
    sdk.hold(row.id, heldRequest({ requestId: 'req-1' }));
    sdk.say(row.id, { turn: false });
    await Bun.sleep(1500);
    expect(sdk.prompts(row.id)).toEqual([]);
    sdk.settle(row.id, 'req-1', 'answered');
    await until(() => sdk.prompts(row.id).length === 1, 'the /compact');
    expect(sdk.prompts(row.id)).toEqual(['/compact theta: tests next']);
    // The compaction ends its turn, with its boundary in the transcript.
    const dir = join(box.claudeDir, 'projects', 'theta');
    mkdirSync(dir, { recursive: true });
    const boundary = {
      type: 'system',
      subtype: 'compact_boundary',
      isSidechain: false,
      compactMetadata: { trigger: 'manual', preTokens: 250_000, postTokens: 30_000 },
      timestamp: new Date().toISOString(),
      sessionId: sid,
    };
    writeFileSync(join(dir, `${sid}.jsonl`), `${JSON.stringify(boundary)}\n`);
    sdk.say(row.id, { turn: false });
    expect(await settled(sid, 'continued', 'failed')).toMatchObject({
      state: 'continued',
      host: 'vitrine',
      target: row.id,
    });
    expect(sdk.prompts(row.id)[1]).toBe('Continue from the handoff.');
    expect(sdk.screenCalls()).toEqual([]);
  });

  test('a /compact that ends its turn with no compaction: given up on, nothing more sent', async () => {
    const { row, sid, cwd, env } = working('iota');
    sdk.say(row.id, { turn: false });
    const quick = { ...env, VITRINE_COMPACT_TAKEN_UP_MS: '1000' };
    const args = ['compact', 'iota', '--continue', '--no-handoff'];
    expect((await asSession(args, cwd, quick)).code).toBe(0);
    await until(() => sdk.prompts(row.id).length === 1, 'the /compact');
    // It still works on it: waited for past that time.
    await Bun.sleep(2000);
    expect(requestOf(sid)?.state).toBe('compacting');
    sdk.say(row.id, { turn: false });
    expect((await settled(sid, 'failed')).reason).toBe('the /compact was not taken up');
    expect(sdk.prompts(row.id)).toHaveLength(1);
    expect(sdk.screenCalls()).toEqual([]);
  });
});

describe('in a herdr pane', () => {
  test("waits and types through herdr's own commands", async () => {
    const sid = 'herdr-sess-1';
    const transcript = join(box.claudeDir, 'projects', '-herdr', `${sid}.jsonl`);
    mkdirSync(join(box.claudeDir, 'projects', '-herdr'), { recursive: true });
    writeFileSync(transcript, '');
    const log = join(box.root, 'herdr.log');
    const fake = join(box.root, 'fake-herdr');
    writeFileSync(
      fake,
      [
        '#!/bin/sh',
        `printf '%s|' "$@" >> '${log}'; echo >> '${log}'`,
        'case "$4" in',
        `  /compact*) printf '{"type":"system","isSidechain":false,"subtype":"compact_boundary","compactMetadata":{"trigger":"manual"},"timestamp":"%s"}\\n' "$(date -u +%Y-%m-%dT%H:%M:%S.999Z)" >> '${transcript}' ;;`,
        'esac',
        'sleep 0.2',
        '',
      ].join('\n'),
    );
    chmodSync(fake, 0o755);
    const cwd = folder('herdr');
    const env = { HERDR_PANE_ID: 'w1:p2', VITRINE_HERDR_BIN: fake, CLAUDE_CODE_SESSION_ID: sid };
    const r = await asSession(
      ['compact', 'herdr work', '--continue'],
      cwd,
      env,
      '# Handoff: herdr\n',
    );
    expect(r.out).toContain('herdr pane w1:p2');
    expect(await settled(sid, 'continued', 'failed')).toMatchObject({ state: 'continued' });
    const calls = readFileSync(log, 'utf8').trim().split('\n');
    expect(calls[0]).toStartWith('agent|wait|w1:p2|--until|idle|--until|done|--timeout|');
    expect(calls[1]).toStartWith('agent|prompt|w1:p2|/compact herdr work|--wait|--until|idle|');
    expect(calls[2]).toBe('agent|prompt|w1:p2|Continue from the handoff.|');
    expect(calls).toHaveLength(3);
  });
});

describe('anywhere else', () => {
  test('says it cannot type there and what to ask the person', async () => {
    const cwd = folder('plain');
    const env = { CLAUDE_CODE_SESSION_ID: 'plain-1' };
    const r = await asSession(['compact', 'plain work'], cwd, env, '# Handoff: plain\n');
    expect(r.code).toBe(0);
    expect(r.out).toContain('Vitrine cannot type into this session');
    expect(r.out).toContain('Ask the person to run');
    expect(r.out).toContain('/compact plain work');
    expect(requestOf('plain-1')).toMatchObject({ state: 'asked', host: 'none' });
    // Asking is not an open request: the next one may be asked for.
    expect((await asSession(['compact', 'plain again'], cwd, env, '# Handoff: again\n')).code).toBe(
      0,
    );
  });
});

describe('the handoff, passed in the command', () => {
  test('a here-document is kept byte for byte at the rule’s path, which is printed', async () => {
    const cwd = folder('heredoc');
    const sid = 'heredoc-1';
    const body = [
      '# Handoff: prices in $USD',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: shell text the here-document keeps
      'Run `bun test` with "$HOME" and \'single\' quotes; a \\ backslash; ${braces}; $(not run)',
      '',
      '## Next',
      '1. go',
    ].join('\n');
    // As Claude's Bash tool runs it: a shell, the delimiter quoted.
    const script = `"$TEST_BUN" "$TEST_MAIN" compact 'heredoc: stdin' <<'END_HANDOFF'\n${body}\nEND_HANDOFF\n`;
    const r = await child(['/bin/sh', '-c', script], {
      cwd,
      env: {
        ...box.env,
        CLAUDE_CODE_SESSION_ID: sid,
        TEST_BUN: process.execPath,
        TEST_MAIN: MAIN,
      },
    });
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    const path = savedAt(r.out);
    expect(readFileSync(path, 'utf8')).toBe(`${body}\n`);
    // Where `vitrine compact path` says, named by the minute and the session.
    const rule = (await asSession(['compact', 'path'], cwd, { CLAUDE_CODE_SESSION_ID: sid })).out;
    expect(dirname(path)).toBe(dirname(rule.trim()));
    expect(basename(path)).toMatch(/^\d{4}-\d\d-\d\d-\d{4}-heredoc-\.md$/);
    expect(requestOf(sid)).toMatchObject({
      state: 'asked',
      handoff: path,
      focus: 'heredoc: stdin',
    });
  });

  test('--handoff-file takes a file in the working folder; one elsewhere is refused', async () => {
    const cwd = folder('fromfile');
    const sid = 'fromfile-1';
    const env = { CLAUDE_CODE_SESSION_ID: sid };
    writeFileSync(join(cwd, 'notes.md'), '# Handoff: from a file\n');
    const r = await asSession(['compact', 'from a file', '--handoff-file', 'notes.md'], cwd, env);
    expect(r.code).toBe(0);
    const path = savedAt(r.out);
    expect(basename(path)).toEndWith('-fromfile.md');
    expect(readFileSync(path, 'utf8')).toBe('# Handoff: from a file\n');
    const outside = join(box.root, 'elsewhere.md');
    writeFileSync(outside, 'not a handoff\n');
    const refused = await asSession(['compact', 'x', '--handoff-file', outside], cwd, env);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('in the working folder');
    const missing = await asSession(['compact', 'x', '--handoff-file', 'missing.md'], cwd, env);
    expect(missing.err).toContain('no such file');
    expect(listRequests(db, sid)).toHaveLength(1);
  });

  test('--save-only keeps the handoff as a checkpoint and schedules nothing', async () => {
    const cwd = folder('checkpoint');
    const sid = 'checkpoint-1';
    const env = { CLAUDE_CODE_SESSION_ID: sid };
    const r = await asSession(['compact', '--save-only'], cwd, env, '# Handoff: so far\n');
    expect(r.code).toBe(0);
    expect(readFileSync(savedAt(r.out), 'utf8')).toBe('# Handoff: so far\n');
    expect(r.out).toContain('no compaction scheduled');
    expect(requestOf(sid)).toBeUndefined();
    expect((await asSession(['compact', '--save-only'], cwd, env)).err).toContain(
      'no handoff given',
    );
  });

  test('standard input left open with nothing on it counts as no handoff', async () => {
    const cwd = folder('openpipe');
    const script =
      'sleep 8 | { s=$(date +%s); "$TEST_BUN" "$TEST_MAIN" compact \'open pipe\'; ' +
      'echo "code $? after $(( $(date +%s) - s ))"; } 2>&1';
    const r = await child(['/bin/sh', '-c', script], {
      cwd,
      env: {
        ...box.env,
        CLAUDE_CODE_SESSION_ID: 'openpipe-1',
        VITRINE_COMPACT_STDIN_MS: '500',
        TEST_BUN: process.execPath,
        TEST_MAIN: MAIN,
      },
    });
    expect(r.out).toContain('no handoff given');
    // It gave up after half a second, not when the pipe closed 8 s later.
    const took = Number(/code 1 after (\d+)/.exec(r.out)?.[1] ?? 99);
    expect(took).toBeLessThan(5);
    expect(requestOf('openpipe-1')).toBeUndefined();
  });
});
