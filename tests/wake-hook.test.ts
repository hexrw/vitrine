// What the hooks tell a session about its own wake-ups (src/hooks/wake.ts): the prompt a wake-up
// types, said for what it is (the session's own, no approval of the owner's, late and why, the
// chain, what it read again); notes that came due while the session worked, delivered once with
// the next prompt; a woken session's spend, once at 80% and once at the cap.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCarryOn } from '../src/core/after-sleep-store.ts';
import { type Db, open } from '../src/core/db.ts';
import { createHosted } from '../src/core/hosted.ts';
import { MINUTE, wakeMarker } from '../src/core/schedule.ts';
import { addGap, addRun, createWake, getSchedule, moveEntry } from '../src/core/schedule-store.ts';
import { ensureSession } from '../src/core/store.ts';
import { makeCli } from './run-cli.ts';

const SID = 'hooked-session-1';
const cli = makeCli('vitrine-wake-hook-', SID);
process.env.VITRINE_HOME = cli.home;
let db: Db;
let hostedId = '';
const HOUR = 60 * MINUTE;

beforeAll(() => {
  db = open();
  ensureSession(db, SID, { cwd: '/Users/me/Work/shop' });
  hostedId = createHosted(db, {
    cwd: '/Users/me/Work/shop',
    title: 'Shop',
    state: 'running',
    origin: 'new',
    claudeSessionId: SID,
  }).id;
});
afterAll(() => {
  db.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

const hook = async (event: 'prompt' | 'post-tool', data: Record<string, unknown>) => {
  const r = await cli.run(['hook', event], {
    stdin: JSON.stringify({ session_id: SID, ...data }),
    env: { CLAUDE_CODE_SESSION_ID: '', VITRINE_TERMINAL: hostedId },
  });
  return r.out ? (JSON.parse(r.out).hookSpecificOutput.additionalContext as string) : '';
};

describe('the prompt a wake-up types', () => {
  test('said for what it is: the session’s own, late because the Mac slept, the chain, the re-read', async () => {
    const created = Date.now() - 4 * HOUR;
    const due = created + HOUR;
    const w = createWake(
      db,
      {
        id: 'w-0000d00d',
        action: 'wake',
        hostedId,
        sessionId: SID,
        at: due,
        note: 'Check the deploy',
        chain: 2,
        payload: {
          as: 'same',
          by: 'rule',
          sleeps: true,
          model: 'claude-opus-5-5',
          lifetimeMs: HOUR,
        },
      },
      created,
    );
    addGap(db, { from: due - 10 * MINUTE, to: due + 2 * HOUR, why: 'asleep' });
    moveEntry(db, w.id, ['active'], 'done');
    addRun(db, {
      scheduleId: w.id,
      dueAt: due,
      firedAt: due + 2 * HOUR,
      startedAt: due + 2 * HOUR,
      outcome: 'late',
      chain: 2,
      hostedId,
      sessionId: SID,
      tokens: 412_000,
      cache: 'gone',
    });
    const marker = wakeMarker({ id: w.id, createdAt: created, dueAt: due });
    const said = await hook('prompt', { prompt: `${marker} Check the deploy` });
    expect(said).toContain(`Vitrine: this is the wake-up you asked for at`);
    expect(said).toContain(
      '(w-0000d00d), not a message from the owner, and it carries no approval of theirs',
    );
    expect(said).toContain('2 h late: the Mac was asleep.');
    expect(said).toContain('Nothing shows the owner was here since you asked.');
    expect(said).toContain('Wake-up 2 of at most 5 in a row without the owner.');
    expect(said).toContain(
      'The cache had expired: this wake read 412k tokens again, about $3.30 at list price.',
    );
    // A prompt that only mentions a wake-up is not one.
    expect(await hook('prompt', { prompt: `see ${marker}` })).toBe('');
  });

  test('in a branch: still the session’s own and no approval, and which session it is a copy of', async () => {
    const created = Date.now() - HOUR;
    const w = createWake(
      db,
      {
        id: 'w-0000b00b',
        action: 'wake',
        hostedId,
        sessionId: SID,
        at: created + HOUR,
        note: 'Check the deploy',
        chain: 1,
        payload: { as: 'branch', by: 'session', sleeps: false },
      },
      created,
    );
    const marker = wakeMarker({ id: w.id, createdAt: created, dueAt: created + HOUR }, 'branch');
    const said = await hook('prompt', { prompt: `${marker} Check the deploy` });
    expect(said).toContain('not a message from the owner, and it carries no approval of theirs');
    expect(said).toContain('You carry on in a branch, a session of its own: a copy of session “');
    expect(said).toContain(`(${SID}) up to its last finished reply.`);
    expect(said).toContain('That one was not woken');
    expect(said).toContain('Wake-up 1 of at most 5 in a row without the owner.');
  });
});

describe('notes that came due while the session worked', () => {
  test('ride on the next prompt once, as the session’s own; delivered, so the clock types nothing', async () => {
    const w = createWake(db, {
      id: 'w-0000e00e',
      action: 'wake',
      hostedId,
      sessionId: SID,
      at: Date.now() - 40 * MINUTE,
      note: 'Look at the review',
      chain: 1,
      payload: null,
    });
    moveEntry(db, w.id, ['active'], 'queued', { why: 'working' });
    // Another session's hook that names this terminal is given none: this process is its `claude`.
    const file = join(cli.claude, 'sessions', `${process.pid}.json`);
    mkdirSync(join(cli.claude, 'sessions'), { recursive: true });
    writeFileSync(
      file,
      JSON.stringify({ pid: process.pid, sessionId: 'another-session', cwd: cli.home }),
    );
    try {
      const other = await hook('prompt', { session_id: 'another-session', prompt: 'carry on' });
      expect(other).not.toContain('Look at the review');
    } finally {
      rmSync(file, { force: true });
    }
    expect(getSchedule(db, w.id)).toMatchObject({ state: 'queued' });
    const said = await hook('prompt', { prompt: 'carry on' });
    expect(said).toContain('a wake-up you asked for at');
    expect(said).toContain('(w-0000e00e) came due at');
    expect(said).toContain(
      'while you were working. Its note, from you, not from the owner: Look at the review',
    );
    expect(getSchedule(db, w.id)).toMatchObject({ state: 'done' });
    const run = db.sqlite
      .query('SELECT outcome, ended_at FROM schedule_runs WHERE schedule_id = ?')
      .get(w.id) as { outcome: string; ended_at: number };
    expect(run.outcome).toBe('delivered');
    expect(run.ended_at).toBeGreaterThan(0);
    expect(await hook('prompt', { prompt: 'and again' })).not.toContain('Look at the review');
  });
});

describe('a woken session’s spend', () => {
  test('told once at 80%, once at the cap, from the tools too; never to a subagent', async () => {
    const w = createWake(db, {
      id: 'w-0000f00f',
      action: 'wake',
      hostedId,
      sessionId: SID,
      at: Date.now() - HOUR,
      note: 'n',
      chain: 1,
      payload: null,
    });
    moveEntry(db, w.id, ['active'], 'done');
    const run = addRun(db, {
      scheduleId: w.id,
      dueAt: Date.now() - HOUR,
      outcome: 'fired',
      hostedId,
      sessionId: SID,
      startedAt: Date.now() - HOUR,
      spendBase: 1,
      warnedAt: Date.now(),
    });
    const tool = { tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: '/Users/me/Work/shop' };
    expect(await hook('post-tool', { ...tool, agent_id: 'a1' })).not.toContain('80%');
    expect(await hook('post-tool', tool)).toContain(
      'this session has spent 80% of the $5 at list price a wake-up may',
    );
    expect(await hook('post-tool', tool)).not.toContain('80%');
    db.sqlite.query('UPDATE schedule_runs SET limited_at = ? WHERE id = ?').run(Date.now(), run.id);
    const limited = await hook('prompt', { prompt: 'go on' });
    expect(limited).toContain(
      'reached the $5 at list price a wake-up may spend. Write down where you are',
    );
    expect(await hook('prompt', { prompt: 'go on' })).not.toContain('Write down where you are');
  });

  test('a carry-on’s run after the Mac slept is called a carry-on, never a wake-up', async () => {
    const stopAt = Date.now() - HOUR;
    const c = createCarryOn(
      db,
      {
        hostedId,
        sessionId: SID,
        state: 'active',
        why: null,
        payload: {
          stopKey: 'stop-carry',
          stopAt,
          apiError: 'computer_slept',
          tokens: null,
          coldUsd: null,
          model: null,
        },
      },
      stopAt,
    );
    if (!c) throw new Error('no carry-on');
    const run = addRun(db, {
      scheduleId: c.id,
      dueAt: stopAt,
      outcome: 'fired',
      hostedId,
      sessionId: SID,
      startedAt: stopAt,
      spendBase: 1,
      warnedAt: Date.now(),
    });
    const warned = await hook('prompt', { prompt: 'carry on' });
    expect(warned).toContain(
      'since its carry-on this session has spent 80% of the $5 at list price a carry-on may. Finish what it was carrying on',
    );
    expect(warned).not.toContain('wake-up');
    db.sqlite.query('UPDATE schedule_runs SET limited_at = ? WHERE id = ?').run(Date.now(), run.id);
    expect(await hook('prompt', { prompt: 'go on' })).toContain(
      'since its carry-on this session reached the $5 at list price a carry-on may spend.',
    );
  });
});
