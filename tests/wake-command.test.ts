// `vitrine wake` as a session runs it (src/cli/wake.ts): set with --in and --at, what it says about
// the context and the cache (the context rule as the session hears it), --as compacted, fresh and
// branch, each cap's refusal and its words, a session Vitrine does not run, --list, --cancel; and the
// Scheduling settings refused from inside a session.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { createHosted, updateHosted } from '../src/core/hosted.ts';
import { DAY, MINUTE } from '../src/core/schedule.ts';
import {
  addRun,
  createWake,
  getSchedule,
  openWakes,
  wakePayload,
} from '../src/core/schedule-store.ts';
import { branchesOf, dropLink, recordLink } from '../src/core/session-links.ts';
import { ensureSession } from '../src/core/store.ts';
import { makeCli } from './run-cli.ts';

// Up to eight runs of the command per test, 0.6 s or more each on CI: more than the default 5 s.
setDefaultTimeout(30_000);

const SID = 'wake-session-0001';
const cli = makeCli('vitrine-wake-', SID);
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
let db: Db;
let hostedId = '';
let otherId = '';
const work = join(cli.home, 'work', 'shop');

/** As the session's Bash tool runs it: in its folder, in its Vitrine terminal, quick to give up. */
const asSession = (args: string[], stdin?: string, env: Record<string, string> = {}) =>
  cli.run(['wake', ...args], {
    cwd: work,
    env: { VITRINE_TERMINAL: hostedId, VITRINE_COMPACT_IDLE_MS: '1500', ...env },
    ...(stdin === undefined ? {} : { stdin }),
  });

/**
 * The session's transcript says its context holds `tokens`, on `model`, its cache just written for
 * an hour (or five minutes): the command reads that from the transcript's end itself.
 */
function context(tokens: number, model = 'claude-opus-5-5', lifetime: '1h' | '5m' = '1h') {
  const dir = join(cli.claude, 'projects', '-work-shop');
  mkdirSync(dir, { recursive: true });
  const reply = {
    parentUuid: 'p',
    isSidechain: false,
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
        cache_creation:
          lifetime === '1h'
            ? { ephemeral_1h_input_tokens: 1000, ephemeral_5m_input_tokens: 0 }
            : { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 1000 },
      },
    },
    promptCacheRequested: lifetime,
    timestamp: new Date().toISOString(),
  };
  writeFileSync(join(dir, `${SID}.jsonl`), `${JSON.stringify(reply)}\n`);
}

/** Its prompt cache, as the indexer keeps it: written now, living an hour. */
function cache(lifetimeMs = 60 * MINUTE) {
  db.sqlite
    .query(
      `INSERT INTO activity (session_id, version, cache_at, cache_lifetime, cache_from, cache_tokens)
       VALUES (?, 1, ?, ?, 'written', 1000)
       ON CONFLICT(session_id) DO UPDATE SET cache_at = excluded.cache_at, cache_lifetime = excluded.cache_lifetime`,
    )
    .run(SID, Date.now(), lifetimeMs);
}

const idOf = (out: string) => /Wake-up (w-[0-9a-f]{8}) set/.exec(out)?.[1] ?? '';
const clear = () =>
  db.sqlite.exec('DELETE FROM schedule_runs; DELETE FROM schedules; DELETE FROM compact_requests');

beforeAll(() => {
  mkdirSync(work, { recursive: true });
  db = open();
  ensureSession(db, SID, { cwd: work });
  hostedId = createHosted(db, {
    cwd: work,
    title: 'Shop',
    origin: 'new',
    state: 'running',
    claudeSessionId: SID,
  }).id;
  otherId = createHosted(db, { cwd: work, title: 'Other', origin: 'new', state: 'sleeping' }).id;
  cache();
});
afterAll(() => {
  db.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

describe('setting one', () => {
  test('from a session through the Agent SDK: for that session, as from one in a terminal', async () => {
    clear();
    context(412_000);
    updateHosted(db, hostedId, { backing: 'chat' });
    try {
      const r = await asSession(['--in', '2h', 'Check whether the deploy finished']);
      expect(r.code).toBe(0);
      expect(r.out).toContain('This session sleeps when your turn ends.');
      expect(getSchedule(db, idOf(r.out))).toMatchObject({ action: 'wake', targetId: hostedId });
    } finally {
      updateHosted(db, hostedId, { backing: 'terminal' });
    }
  });

  test('under the threshold with the cache gone by then: as it is, sleeps, and says what it re-reads', async () => {
    clear();
    context(412_000);
    const r = await asSession(['--in', '2h', 'Check whether the deploy of PR 412 finished']);
    expect(r.code).toBe(0);
    const id = idOf(r.out);
    expect(id).toMatch(/^w-[0-9a-f]{8}$/);
    expect(r.out).toContain(`Wake-up ${id} set for `);
    expect(r.out).toContain(
      '(in 2 h), as it is. You get your note then, marked as your own wake-up.',
    );
    expect(r.out).toContain('End your turn now');
    expect(r.out).toContain(
      'Context: 412k tokens and the cache (1 h) will be gone by then: reading it all again would cost about $3.30 at list price (Opus 5.5).',
    );
    expect(r.out).toContain(
      'Woken as it is (412k is under the 500k threshold). This session sleeps when your turn ends.',
    );
    expect(r.out).toContain('Cheaper: --as compacted');
    expect(r.out).toContain(
      `Pending for this session: 1 of 3. Chain: 1 of 5. vitrine wake --cancel ${id} takes it back.`,
    );
    const row = getSchedule(db, id);
    expect(row).toMatchObject({
      kind: 'wake',
      action: 'wake',
      targetKind: 'hosted',
      targetId: hostedId,
      sessionId: SID,
      state: 'active',
      missed: 'late-once',
      note: 'Check whether the deploy of PR 412 finished',
      chain: 1,
      createdBy: 'session',
      createdVia: 'command',
    });
    expect(row && wakePayload(row)).toMatchObject({
      as: 'same',
      by: 'rule',
      sleeps: true,
      tokens: 412_000,
    });
    expect((row?.nextAt ?? 0) - (row?.createdAt ?? 0)).toBe(2 * 60 * MINUTE);
  });

  test('inside the cache’s life: stays up, nothing to do', async () => {
    clear();
    context(412_000);
    const r = await asSession(['--in', '30m', 'Look at the review']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('is still alive at');
    expect(r.out).toContain('this session stays up and the wake reads it cheaply. Nothing to do.');
    expect(wakePayload(getSchedule(db, idOf(r.out)) ?? { payload: null }).sleeps).toBe(false);
  });

  test('the cache’s lifetime from the transcript’s own end, before the indexer has read it', async () => {
    clear();
    db.sqlite.exec('DELETE FROM activity');
    context(100_000, 'claude-opus-5-5', '1h');
    const hour = await asSession(['--in', '30m', 'x']);
    expect(hour.out).toContain('the cache (1 h) is still alive at');
    clear();
    context(100_000, 'claude-opus-5-5', '5m');
    const five = await asSession(['--in', '30m', 'x']);
    expect(five.out).toContain('the cache (5 min) will be gone by then');
    expect(wakePayload(getSchedule(db, idOf(five.out)) ?? { payload: null }).sleeps).toBe(true);
    cache();
  });

  test('over the threshold with the cache gone: compacted first, the note kept in the handoff', async () => {
    clear();
    context(612_000);
    const r = await asSession(['--in', '3h', 'Review comments on PR 412']);
    expect(r.code).toBe(0);
    expect(r.out).toContain(', compacted first.');
    expect(r.out).toContain(
      '612k tokens, over the 500k threshold, and the cache (1 h) will be gone by then',
    );
    expect(r.out).toContain('So Vitrine compacts this session once your turn ends');
    const path = /Handoff saved: (\S+)/.exec(r.out)?.[1] ?? '';
    expect(readFileSync(path, 'utf8')).toContain('> Review comments on PR 412');
    const p = wakePayload(getSchedule(db, idOf(r.out)) ?? { payload: null });
    expect(p).toMatchObject({
      as: 'compacted',
      by: 'rule',
      sleeps: true,
      focus: 'Review comments on PR 412',
    });
    const request = db.sqlite.query('SELECT id, focus, host, target FROM compact_requests').get();
    expect(request).toEqual({
      id: p.compactRequest,
      focus: 'Review comments on PR 412',
      host: 'vitrine',
      target: hostedId,
    });
  });

  test('--as compacted with a handoff on standard input: the handoff, then the note', async () => {
    clear();
    context(100_000);
    const r = await asSession(
      ['--in', '2h', '--as', 'compacted', '--focus', 'PR 412 review', 'Answer the review'],
      '# Handoff: PR 412\n\n## Next\n1. Answer\n',
    );
    expect(r.code).toBe(0);
    const saved = readFileSync(/Handoff saved: (\S+)/.exec(r.out)?.[1] ?? '', 'utf8');
    expect(saved).toStartWith('# Handoff: PR 412\n\n## Next\n1. Answer\n\n## Wake-up ');
    expect(saved).toContain('> Answer the review');
    expect(wakePayload(getSchedule(db, idOf(r.out)) ?? { payload: null })).toMatchObject({
      as: 'compacted',
      by: 'session',
      focus: 'PR 412 review',
    });
  });

  test('--as fresh: the handoff kept for the new session; this one sleeps', async () => {
    clear();
    context(100_000);
    const r = await asSession(
      ['--in', '20m', '--as', 'fresh', 'Start the migration'],
      '# Handoff: migration\n',
    );
    expect(r.code).toBe(0);
    expect(r.out).toContain('as a fresh session');
    expect(r.out).toContain('a fresh session starts in this folder with your note');
    const p = wakePayload(getSchedule(db, idOf(r.out)) ?? { payload: null });
    expect(p).toMatchObject({ as: 'fresh', sleeps: true });
    expect(readFileSync(p.handoff ?? '', 'utf8')).toBe('# Handoff: migration\n');
  });

  test('--as branch: what the branch reads, its place in the thread, this session left as it is', async () => {
    clear();
    context(412_000);
    const cold = await asSession(['--in', '2h', '--as', 'branch', 'Check the nightly import']);
    expect(cold.code).toBe(0);
    expect(cold.out).toContain(
      '(in 2 h), as a branch. The branch gets your note then, marked as your own wake-up.',
    );
    expect(cold.out).toContain(
      'Context: 412k tokens and the cache (1 h) will be gone by then: reading it all again would cost about $3.30 at list price',
    );
    expect(cold.out).toContain('up to its last finished reply, into a branch');
    expect(cold.out).toContain('it joins this session’s thread, as branch 1.');
    expect(cold.out).toContain(
      'This session is not woken and stays as it is; it sleeps when your turn ends',
    );
    expect(wakePayload(getSchedule(db, idOf(cold.out)) ?? { payload: null })).toMatchObject({
      as: 'branch',
      by: 'session',
      sleeps: true,
    });
    expect(getSchedule(db, idOf(cold.out))).toMatchObject({ action: 'wake', targetId: hostedId });

    // Nothing is copied when it is set, and a branch the session has already counts.
    expect(branchesOf(db, SID)).toEqual([]);
    recordLink(db, { sessionId: 'wake-session-0002', parentId: SID, learned: 'vitrine' });
    const warm = await asSession(['--in', '20m', '--as', 'branch', 'Check the nightly import']);
    expect(warm.code).toBe(0);
    expect(warm.out).toContain('is still alive at');
    expect(warm.out).toContain(
      'so the branch reads it cheaply, as this session would. This session stays up.',
    );
    expect(warm.out).toContain('as branch 2.');
    expect(warm.out).not.toContain('sleeps when your turn ends');
    expect(warm.out).toContain('Pending for this session: 2 of 3.');
    dropLink(db, 'wake-session-0002');
  });

  test('--as branch refused: nothing to copy, or more to read again than a wake-up may spend', async () => {
    clear();
    context(1_200_000, 'claude-fable-5-2');
    const dear = await asSession(['--in', '2h', '--as', 'branch', 'x']);
    expect(dear.code).toBe(2);
    expect(dear.err).toContain('a branch of this session would read 1.2M tokens again');
    rmSync(join(cli.claude, 'projects', '-work-shop', `${SID}.jsonl`));
    const gone = await asSession(['--in', '2h', '--as', 'branch', 'x']);
    expect(gone.code).toBe(1);
    expect(gone.err).toContain('its transcript is gone from this machine');
    expect(openWakes(db, [hostedId])).toEqual([]);
  });

  test('--at takes a time', async () => {
    clear();
    context(10_000);
    // The command runs in UTC and the time is read back in UTC: another test file in the same run
    // may set the runner's own zone.
    const r = await asSession(
      ['--at', 'tomorrow 9:00', 'The limit has reset: rerun the import'],
      undefined,
      { TZ: 'UTC' },
    );
    expect(r.code).toBe(0);
    const at = new Date(getSchedule(db, idOf(r.out))?.nextAt ?? 0);
    expect([at.getUTCHours(), at.getUTCMinutes()]).toEqual([9, 0]);
  });
});

describe('refusals, each naming its cap', () => {
  test('too soon, too far, malformed', async () => {
    clear();
    const soon = await asSession(['--in', '4m', 'x']);
    expect(soon.code).toBe(2);
    expect(soon.err).toContain('refused: the shortest delay is 5 minutes');
    expect(soon.err).toContain(
      '(setting wakeMinMinutes, now 5; vitrine settings get wakeMinMinutes)',
    );
    expect(soon.err).toContain('vitrine wake --list shows this session’s wake-ups');
    const far = await asSession(['--in', '31d', 'x']);
    expect(far.code).toBe(2);
    expect(far.err).toContain('the furthest a wake-up may be is 30 days ahead');
    expect((await asSession(['--in', '2h', '--at', '14:00', 'x'])).code).toBe(1);
    expect((await asSession(['--in', 'soon', 'x'])).err).toContain('not a duration');
    expect((await asSession(['--in', '2h'])).err).toContain('give the note');
    expect((await asSession(['--at', 'whenever', 'x'])).err).toContain('not understood');
  });

  test('pending per session, then the chain', async () => {
    clear();
    context(10_000);
    for (let i = 0; i < 3; i++)
      expect((await asSession(['--in', `${2 + i}h`, `note ${i}`])).code).toBe(0);
    const fourth = await asSession(['--in', '6h', 'one more']);
    expect(fourth.code).toBe(2);
    expect(fourth.err).toContain('this session has 3 wake-ups pending');
    expect(fourth.err).toContain('wakePendingPerSession');
    clear();
    // The fifth wake-up in a row was delivered and the owner has not touched the session since.
    const fifth = createWake(db, {
      id: 'w-0000aaaa',
      action: 'wake',
      hostedId,
      sessionId: SID,
      at: Date.now() - MINUTE,
      note: 'n',
      chain: 5,
      payload: null,
    });
    addRun(db, {
      scheduleId: fifth.id,
      dueAt: Date.now() - MINUTE,
      outcome: 'fired',
      chain: 5,
      hostedId,
      startedAt: Date.now() - MINUTE,
    });
    db.sqlite.query("UPDATE schedules SET state = 'done' WHERE id = ?").run(fifth.id);
    const sixth = await asSession(['--in', '2h', 'again']);
    expect(sixth.code).toBe(2);
    expect(sixth.err).toContain(
      'this would be wake-up 6 in a row with no word from the owner; the most is 5',
    );
    // Once the owner touched it (the run ended), the count starts again.
    db.sqlite.query('UPDATE schedule_runs SET ended_at = ?').run(Date.now());
    const fresh = await asSession(['--in', '2h', 'again']);
    expect(fresh.code).toBe(0);
    expect(fresh.out).toContain('Chain: 1 of 5.');
  });

  test('re-reading as it is would cost more than a wake-up may spend', async () => {
    clear();
    context(1_200_000, 'claude-fable-5-2');
    const r = await asSession(['--in', '2h', '--as', 'same', 'x']);
    expect(r.code).toBe(2);
    expect(r.err).toContain(
      'woken as it is, this session would read 1.2M tokens again, about $19.20 at list price, more than the $5.00 a wake-up may spend: use --as compacted or --as fresh',
    );
    expect(r.err).toContain('wakeSpendUsd');
  });

  test('the switch off refuses; the Scheduling settings are the owner’s, refused inside a session', async () => {
    clear();
    const inside = await cli.run(['settings', 'set', 'schedulerRuns', 'false'], {
      env: { VITRINE_TERMINAL: hostedId },
    });
    expect(inside.code).toBe(2);
    expect(inside.err).toContain(
      'schedulerRuns is one of the Scheduling settings, which only the owner changes',
    );
    const owner = await cli.run(['settings', 'set', 'schedulerRuns', 'false'], {
      env: { CLAUDE_CODE_SESSION_ID: '' },
    });
    expect(owner.code).toBe(0);
    const r = await asSession(['--in', '2h', 'x']);
    expect(r.code).toBe(2);
    expect(r.err).toContain(
      'Vitrine does not wake sessions by itself now: the owner turned it off (setting schedulerRuns, now false',
    );
    const reset = await cli.run(['settings', 'reset'], { env: { VITRINE_TERMINAL: hostedId } });
    expect(reset.out).toContain(
      'every setting a session may change is back to its default; those only the owner changes stay as they are',
    );
    expect((await cli.run(['settings', 'get', 'schedulerRuns'])).out.trim()).toBe('false');
    await cli.run(['settings', 'reset', 'schedulerRuns'], { env: { CLAUDE_CODE_SESSION_ID: '' } });
  });
});

describe('a session Vitrine does not run', () => {
  test('cannot be woken: exit 3, saying what it gets instead; --remind-owner passes the note on', async () => {
    clear();
    const r = await cli.run(['wake', '--in', '2h', 'Check the deploy'], { cwd: work });
    expect(r.code).toBe(3);
    expect(r.err).toContain(
      'this session cannot be woken: it does not run in a terminal of Vitrine’s',
    );
    expect(r.err).toContain(
      'Add --remind-owner and at that time the owner gets your note in their Inbox',
    );
    const passed = await cli.run(['wake', '--in', '2h', '--remind-owner', 'Check the deploy'], {
      cwd: work,
    });
    expect(passed.code).toBe(0);
    expect(passed.out).toContain(
      'the owner gets your note in their Inbox, from this session; this session is not woken',
    );
    const [row] = openWakes(db, null);
    expect(row).toMatchObject({
      action: 'notify',
      targetKind: 'owner',
      targetId: null,
      createdByRef: SID,
    });
  });
});

describe('list and cancel', () => {
  test('its own wake-ups only; cancel by the start of an id or all', async () => {
    clear();
    context(10_000);
    const a = idOf((await asSession(['--in', '2h', 'first'])).out);
    const b = idOf((await asSession(['--in', '1d', 'second'])).out);
    createWake(db, {
      id: 'w-0000bbbb',
      action: 'wake',
      hostedId: otherId,
      sessionId: 'another',
      at: Date.now() + DAY,
      note: 'not yours',
      chain: 1,
      payload: null,
    });
    const listed = await asSession(['--list']);
    expect(listed.out).toContain(a);
    expect(listed.out).toContain(b);
    expect(listed.out).toContain('"first"');
    expect(listed.out).not.toContain('not yours');
    const json = JSON.parse((await asSession(['--list', '--json'])).out) as {
      id: string;
      note: string;
      as: string;
    }[];
    expect(json.map((w) => w.note)).toEqual(['first', 'second']);
    const all = await asSession(['--list', '--all']);
    expect(all.out).toContain('not yours');
    expect((await asSession(['--cancel', 'w-0000bbbb'])).err).toContain(
      'no wake-up w-0000bbbb pending for this session',
    );
    const one = await asSession(['--cancel', a.slice(2, 8)]);
    expect(one.out).toContain(`cancelled ${a}`);
    expect(getSchedule(db, a)).toMatchObject({
      state: 'cancelled',
      why: 'session',
      cancelledBy: 'session',
    });
    const rest = await asSession(['--cancel', 'all']);
    expect(rest.out).toContain(`cancelled ${b}`);
    expect(getSchedule(db, 'w-0000bbbb')?.state).toBe('active');
  });
});
