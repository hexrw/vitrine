// `vitrine compact` in each place a session can run: a terminal of the session daemon (a daemon
// process and the fake claude, which compacts as Claude Code does), a herdr pane (a fake herdr),
// and anywhere else.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { type CompactRequest, listRequests } from '../src/core/compact-store.ts';
import { open } from '../src/core/db.ts';
import * as t from '../src/core/schema.ts';
import type { HostedSession } from '../src/shared/types.ts';
import { child } from './run-cli.ts';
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

/** `vitrine <args>` as the session's own Bash tool runs it: in its folder, with its environment. */
async function asSession(args: string[], cwd: string, env: Record<string, string>) {
  const r = await child([process.execPath, MAIN, ...args], {
    cwd,
    env: { ...box.env, ...FAST, ...env },
  });
  return { code: r.code ?? -1, out: r.out, err: r.err };
}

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

/** Writes the session's handoff where `vitrine compact path` says. */
async function handoff(cwd: string, env: Record<string, string>, text: string): Promise<string> {
  const r = await asSession(['compact', 'path'], cwd, env);
  expect(r.code).toBe(0);
  const path = r.out.trim();
  writeFileSync(path, text);
  return path;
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
    const path = await handoff(cwd, env, '# Handoff: alpha\n\n## Next steps\n1. Write the tests');
    expect(path).toStartWith(join(cwd, '.claude', 'handoffs'));
    expect(existsSync(join(cwd, '.claude', 'handoffs', '.gitignore'))).toBe(true);
    // The turn that asks is still working.
    const busyAt = Date.now();
    expect((await vitrine(box, ['session', 'prompt', s.id, 'busy 2'])).code).toBe(0);
    const asked = await asSession(['compact', 'alpha: tests next', '--continue'], cwd, env);
    expect(asked.code).toBe(0);
    expect(asked.out).toContain('Compaction scheduled');
    expect(asked.out).toContain('/compact alpha: tests next');
    // A second request while one is open: refused, nothing typed twice.
    const twice = await asSession(['compact', 'again'], cwd, env);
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
    await handoff(cwd, env, '# Handoff: beta');
    await vitrine(box, ['session', 'prompt', s.id, 'busy 2']);
    expect((await asSession(['compact', 'beta'], cwd, env)).code).toBe(0);
    const cancelled = await asSession(['compact', '--cancel'], cwd, env);
    expect(cancelled.out).toContain('cancelled the compaction');
    await Bun.sleep(3500);
    expect(requestOf(sid)?.state).toBe('cancelled');
    expect(await screen(s.id)).not.toContain('Compacted');
    expect((await asSession(['compact', '--cancel'], cwd, env)).out).toContain('nothing scheduled');
    // --no-handoff goes without one, even with the session's own handoff there.
    await vitrine(box, ['session', 'prompt', s.id, 'busy 2']);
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

  test('without a handoff it asks for one first', async () => {
    const cwd = folder('delta');
    const r = await asSession(['compact', 'delta'], cwd, { CLAUDE_CODE_SESSION_ID: 'delta-1' });
    expect(r.code).toBe(1);
    expect(r.err).toContain('write one first (vitrine compact path gives its file)');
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
    await handoff(cwd, env, '# Handoff: herdr');
    const r = await asSession(['compact', 'herdr work', '--continue'], cwd, env);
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
    await handoff(cwd, env, '# Handoff: plain');
    const r = await asSession(['compact', 'plain work'], cwd, env);
    expect(r.code).toBe(0);
    expect(r.out).toContain('Vitrine cannot type into this session');
    expect(r.out).toContain('Ask the person to run');
    expect(r.out).toContain('/compact plain work');
    expect(requestOf('plain-1')).toMatchObject({ state: 'asked', host: 'none' });
    // Asking is not an open request: the next one may be asked for.
    expect((await asSession(['compact', 'plain again'], cwd, env)).code).toBe(0);
  });
});
