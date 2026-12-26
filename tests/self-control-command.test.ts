// `vitrine session sleep` and `vitrine session archive` as a session runs them on itself
// (src/cli/self-control.ts): kept for the end of the turn, never done at once, also when it names
// its own id; each refusal and its words; --cancel and --status; the hooks: a prompt that comes
// first drops it, a subagent's is taken back.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { withArchivedFrom } from '../src/core/archived-from.ts';
import { type Db, open } from '../src/core/db.ts';
import { createHosted, getHosted, toHosted } from '../src/core/hosted.ts';
import { createRecord } from '../src/core/records.ts';
import { createWake } from '../src/core/schedule-store.ts';
import { latestSelf, openSelfOf } from '../src/core/self-control.ts';
import { getSettings, setSettings } from '../src/core/settings.ts';
import { ensureSession } from '../src/core/store.ts';
import { forRuns, makeCli } from './run-cli.ts';

const SID = 'self-session-0001';
const cli = makeCli('vitrine-self-', SID);
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
const work = join(cli.home, 'work', 'shop');
let db: Db;
let hostedId = '';
let otherId = '';

const run = (args: string[], env: Record<string, string> = {}) =>
  cli.run(args, { cwd: work, env: { VITRINE_TERMINAL: hostedId, ...env } });
const hook = async (event: 'prompt' | 'post-tool', data: Record<string, unknown>) => {
  const r = await cli.run(['hook', event], {
    stdin: JSON.stringify({ session_id: SID, ...data }),
    env: { CLAUDE_CODE_SESSION_ID: '', VITRINE_TERMINAL: hostedId },
  });
  return r.out ? (JSON.parse(r.out).hookSpecificOutput.additionalContext as string) : '';
};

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
});
beforeEach(() => {
  db.sqlite.exec('DELETE FROM schedules; DELETE FROM work_records');
  setSettings(db, { sessionSelfControl: true });
});
afterAll(() => {
  db.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

describe('asked for', () => {
  test('sleep: kept for the end of the turn, one line; --status, then --cancel', async () => {
    const r = await run(['session', 'sleep']);
    expect(r.code).toBe(0);
    expect(r.out.trim().split('\n')).toHaveLength(1);
    expect(r.out).toContain(
      'This session goes to sleep once this turn has ended: end your turn now.',
    );
    expect(getHosted(db, hostedId)?.state).toBe('running');
    expect(openSelfOf(db, SID)).toMatchObject({ action: 'sleep', targetId: hostedId, note: null });
    expect((await run(['session', 'sleep', '--status'])).out).toContain('sleep: scheduled');
    expect((await run(['session', 'sleep', '--cancel'])).out).toContain('taken back');
    expect(openSelfOf(db, SID)).toBeNull();
    expect((await run(['session', 'sleep', '--cancel'])).out).toContain('nothing scheduled');
    expect((await run(['session', 'sleep', '--status'])).out).toContain('taken back');
  });

  test('archive: with why; its open action items said; in place of the sleep asked before', async () => {
    createRecord(db, SID, { kind: 'action', text: 'Post the comment' }, 'agent');
    await run(['session', 'sleep']);
    const r = await run(['session', 'archive', '--why', 'Coupon form shipped']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('This session is archived once this turn has ended');
    expect(r.out).toContain('Its open action item closes with it.');
    expect(openSelfOf(db, SID)).toMatchObject({ action: 'archive', note: 'Coupon form shipped' });
    expect(getHosted(db, hostedId)?.archivedAt).toBeNull();
  });

  test('its own id, hosted or Claude’s: the same, never at once; another’s id: at once', async () => {
    const stopped = await run(['session', 'stop', hostedId]);
    expect(stopped.out).toContain('goes to sleep once this turn has ended');
    expect(openSelfOf(db, SID)?.action).toBe('sleep');
    const r = await run(['session', 'archive', SID, '--why', 'Done']);
    expect(r.out).toContain('is archived once this turn has ended');
    expect(getHosted(db, hostedId)).toMatchObject({ archivedAt: null, state: 'running' });
    expect((await run(['session', 'archive', otherId])).out).toContain(
      `archived ${otherId.slice(0, 8)}`,
    );
    // The row's reason is the owner's; every answer that says why names the session that did it.
    expect(getHosted(db, otherId)?.archivedWhy).toBe('owner');
    const other = getHosted(db, otherId);
    if (!other) throw new Error('the other session has no record');
    const [shown] = withArchivedFrom(db, [toHosted(other)]);
    expect(shown?.archivedFrom).toMatchObject({ by: 'session' });
    expect((await run(['session', 'list', '--archived'])).out).toContain('archived by ');
    await run(['session', 'unarchive', otherId]);
  });

  test('what the allow rules let through ends no other session: --why with an id, sleep with one', async () => {
    const why = '--why is for a session archiving itself; leave the ids out';
    for (const ids of [[otherId], [SID, otherId]]) {
      const r = await run(['session', 'archive', '--why', 'Not mine', ...ids]);
      expect(r.code).toBe(2);
      expect(r.err).toContain(why);
    }
    const anyway = await run(['session', 'archive', otherId, '--anyway']);
    expect(anyway.err).toContain('--anyway is for a session archiving itself');
    const both = await run(['session', 'archive', SID, otherId]);
    expect(both.code).toBe(2);
    expect(both.err).toContain('it archives itself on its own');
    expect((await run(['session', 'sleep', otherId])).code).toBe(2);
    expect(openSelfOf(db, SID)).toBeNull();
    expect(getHosted(db, otherId)?.archivedAt).toBeNull();
  });
});

describe('the owner, at a shell outside any session', () => {
  const shell = (args: string[]) =>
    cli.run(args, { cwd: work, env: { CLAUDE_CODE_SESSION_ID: '', VITRINE_TERMINAL: '' } });

  test(
    'sees and takes back what a session scheduled, by its id or its first characters',
    async () => {
      await run(['session', 'archive', '--why', 'Coupon form shipped']);
      const status = await shell(['session', 'sleep', '--status', hostedId.slice(0, 8)]);
      expect(status.out).toContain('archive: scheduled: done once its turn has ended');
      expect(status.out).toContain('("Coupon form shipped")');
      const cancel = await shell(['session', 'sleep', '--cancel', hostedId]);
      expect(cancel.out).toContain('taken back: Shop stays (archive, asked at ');
      expect(openSelfOf(db, SID)).toBeNull();
      expect((await run(['session', 'sleep', '--status'])).out).toContain('cancelled by the owner');
      expect((await shell(['session', 'sleep', '--cancel', hostedId])).out).toContain(
        'nothing scheduled',
      );
      // Never ran a Claude session, so it asked for nothing.
      expect((await shell(['session', 'sleep', '--status', otherId])).out).toContain(
        'Other has not asked to sleep or to be archived',
      );
    },
    forRuns(6),
  );

  test('names one; an id alone puts nothing to sleep', async () => {
    const none = await shell(['session', 'sleep', '--status']);
    expect(none.code).toBe(2);
    expect(none.err).toContain('name the one it is about: vitrine session sleep --status ID');
    const alone = await shell(['session', 'sleep', hostedId]);
    expect(alone.code).toBe(2);
    expect(alone.err).toContain(`vitrine session stop ${hostedId}`);
  });

  test('a session has its own only, its id given or not', async () => {
    await run(['session', 'sleep']);
    expect((await run(['session', 'sleep', '--status', hostedId])).out).toContain(
      'sleep: scheduled',
    );
    for (const flag of ['--status', '--cancel']) {
      const other = await run(['session', 'sleep', flag, otherId]);
      expect(other.code).toBe(2);
      expect(other.err).toContain('leave the id out');
    }
    expect(openSelfOf(db, SID)).not.toBeNull();
  });
});

describe('refused, naming what clears it', () => {
  test('archive with no why', async () => {
    const r = await run(['session', 'archive']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('--why');
  });

  test('a question open: --anyway passes it; a wake-up pending: it does not', async () => {
    createRecord(db, SID, { kind: 'question', text: 'Keep the old endpoint?' }, 'agent');
    const why = ['--why', 'Done'];
    const asked = await run(['session', 'archive', ...why]);
    expect(asked.code).toBe(1);
    expect(asked.err).toContain('Keep the old endpoint?');
    expect(asked.err).toContain('vitrine mark q1');
    createWake(db, {
      id: 'w-0000cccc',
      action: 'wake',
      hostedId,
      sessionId: SID,
      at: Date.now() + 3_600_000,
      note: 'Look again',
      chain: 1,
      payload: null,
    });
    const waits = await run(['session', 'archive', ...why, '--anyway']);
    expect(waits.code).toBe(1);
    expect(waits.err).toContain('vitrine wake --cancel all');
    expect(openSelfOf(db, SID)).toBeNull();
    // Asleep it keeps both.
    expect((await run(['session', 'sleep'])).code).toBe(0);
    db.sqlite.exec('DELETE FROM schedules');
    expect((await run(['session', 'archive', ...why, '--anyway'])).code).toBe(0);
  });

  test('the setting off, which a session does not turn on', async () => {
    setSettings(db, { sessionSelfControl: false });
    for (const args of [['sleep'], ['archive', '--why', 'Done'], ['stop', hostedId]]) {
      const r = await run(['session', ...args]);
      expect(r.code).toBe(2);
      expect(r.err).toContain('Sessions may put themselves to sleep and archive themselves');
    }
    expect((await run(['settings', 'set', 'sessionSelfControl', 'true'])).code).toBe(2);
    expect(getSettings(db).sessionSelfControl).toBe(false);
  });

  test('a session Vitrine does not run, and a claude inside its terminal', async () => {
    const none = await run(['session', 'sleep'], { VITRINE_TERMINAL: '' });
    expect(none.code).toBe(3);
    expect(none.err).toContain('close its terminal yourself');
    const inner = await run(['session', 'stop', hostedId], { CLAUDE_CODE_SESSION_ID: 'inner-1' });
    expect(inner.code).toBe(3);
    expect(latestSelf(db, SID)).toEqual([]);
  });
});

describe('the hooks', () => {
  test('a prompt before it is done drops it and says so; a /compact does not', async () => {
    await run(['session', 'archive', '--why', 'Done']);
    await hook('prompt', { prompt: '/compact the coupon form' });
    expect(openSelfOf(db, SID)).not.toBeNull();
    const said = await hook('prompt', { prompt: 'wait' });
    expect(said).toContain('had asked to archive itself');
    expect(openSelfOf(db, SID)).toBeNull();
    expect((await run(['session', 'archive', '--status'])).out).toContain(
      'a new prompt came first',
    );
    expect(await hook('prompt', { prompt: 'wait' })).not.toContain('had asked to');
  });

  test('a subagent’s is taken back; the main conversation’s stays', async () => {
    const bash = {
      tool_name: 'Bash',
      tool_input: { command: 'vitrine session archive --why "Done"' },
    };
    await run(['session', 'archive', '--why', 'Done']);
    await hook('post-tool', bash);
    expect(openSelfOf(db, SID)).not.toBeNull();
    expect(await hook('post-tool', { ...bash, agent_id: 'a1' })).toContain('A subagent does not');
    expect(openSelfOf(db, SID)).toBeNull();
  });
});
