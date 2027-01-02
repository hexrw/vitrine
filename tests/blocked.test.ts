// What sessions are refused and what blocks them (src/core/blocked.ts, docs/blocked.md): which
// refusals are kept, when one becomes a blocker, what clears it, who may, and what the hooks read
// (src/hooks/blocked.ts). On a store of its own, with a clock made up here; no process is started.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BlockedBy, BlockedResponse, HostedSession } from '../src/shared/types.ts';
import { lines, T0 } from './transcript-lines.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-blocked-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

const { Hono } = await import('hono');
const blocked = await import('../src/core/blocked.ts');
const { refusedRoute, tellBlocked, tellBlocker } = await import('../src/core/blocked-notices.ts');
const { LOGIN_SIGNS, missingLogin } = await import('../src/core/blocked-steps.ts');
const { open } = await import('../src/core/db.ts');
const { listInbox } = await import('../src/core/inbox.ts');
const { tellDeclined, tellNeverRun } = await import('../src/core/refusal-notices.ts');
const schema = await import('../src/core/schema.ts');
const { titleNow } = await import('../src/core/session-sends.ts');
const { listTodo, todoCounts } = await import('../src/core/todo.ts');
const { callRan, callsIn, checkRefused, readRefusals, turnEnded } = await import(
  '../src/hooks/blocked.ts'
);
const { blockedRoutes, blockerBridgeRoutes, NOT_RUN_HERE } = await import(
  '../src/server/blocked-routes.ts'
);
const { sessionRefusal } = await import('../src/server/owner-table.ts');
const { actionParts, actionWords, covers, sameAction } = await import(
  '../src/shared/blocked-action.ts'
);
const { blockedLine } = await import('../src/shared/blocked-words.ts');
const { needsYou } = await import('../src/shared/needs-you.ts');

afterAll(() => rmSync(HOME, { recursive: true, force: true }));

const MIN = 60_000;
const START = Date.UTC(2026, 5, 1, 8);
const MERGE = { command: 'cd /Users/me/shop && gh pr merge 99 --squash' };
const WHY = '[Merge Without Review]';

let n = 0;
function store(...sessions: string[]) {
  const db = open(join(HOME, `t${++n}.db`));
  for (const id of sessions.length > 0 ? sessions : ['cart']) {
    db.insert(schema.sessions).values({ id, name: id, startedAt: START, updatedAt: START }).run();
  }
  return db;
}
type Db = ReturnType<typeof store>;

const host = (db: Db, id = 'h1', claudeSessionId = 'cart') =>
  db
    .insert(schema.hostedSessions)
    .values({
      id,
      origin: 'created',
      claudeSessionId,
      cwd: '/Users/me/shop',
      state: 'running',
      createdAt: START,
      updatedAt: START,
    })
    .run();

const refuse = (
  db: Db,
  input: Record<string, unknown>,
  at: number,
  more: {
    by?: BlockedBy;
    guard?: string;
    callId?: string;
    sessionId?: string;
    tool?: string;
  } = {},
) =>
  tellBlocked(
    db,
    { sessionId: 'cart', tool: 'Bash', input, by: 'auto', reason: WHY, at, ...more },
    undefined,
    at,
  );

describe('the same action', () => {
  const parts = (command: string) => actionParts('Bash', { command }, command);

  test('a command is known by its programs and what they work on, not by its options', () => {
    expect(parts('cd /x && gh pr merge 99 --squash')).toEqual(['gh pr merge 99']);
    expect(parts('GH_TOKEN=x gh pr merge --admin 99 2>&1 | tail -3')).toEqual(['gh pr merge 99']);
    expect(parts('npm test && git push origin main')).toEqual(['git push origin main', 'npm test']);
  });

  test('one that does all of the other is the same; sharing a part is not', () => {
    expect(sameAction(parts('npm test && gh pr merge 99'), parts('gh pr merge 99'))).toBe(true);
    expect(sameAction(parts('gh pr merge 99'), parts('gh pr merge 98'))).toBe(false);
    expect(sameAction(parts('git pull && gh pr merge 99'), parts('git pull && npm test'))).toBe(
      false,
    );
    expect(sameAction([], [])).toBe(false);
    // What ran must have done everything that was refused.
    expect(covers(parts('git pull'), parts('git pull && gh pr merge 99'))).toBe(false);
    expect(covers(parts('git pull && gh pr merge 99'), parts('gh pr merge 99'))).toBe(true);
  });

  test('a row says it in words', () => {
    expect(actionWords('Bash', ['gh pr merge 99'], 'gh pr merge 99')).toBe(
      'merging pull request 99',
    );
    expect(actionWords('Bash', ['git push origin main'], '')).toBe('pushing to origin main');
    expect(actionWords('Edit', [], '/Users/me/shop/a.ts')).toBe('changing a.ts');
    // What is run comes first: a row on a phone shows some twenty characters.
    for (const line of [
      'cd /Users/me/shop && DEPLOY_ENV=production TF_LOG="" terraform apply -auto-approve',
      'cd "/Users/me/my shop"; terraform apply -auto-approve',
    ]) {
      expect(actionWords('Bash', ['terraform apply'], line)).toBe(
        'running terraform apply -auto-approve',
      );
    }
    expect(actionWords('Bash', ['cd'], 'cd /Users/me/shop')).toBe('running cd /Users/me/shop');
    expect(actionWords('mcp__tracker__close_issue', [], 'PRJ-123')).toBe(
      'close issue with tracker',
    );
  });
});

describe('a refusal', () => {
  test('one alone is an event in the list and no blocker', () => {
    const db = store();
    const kept = refuse(db, MERGE, START);
    expect(kept?.blocker).toBeNull();
    expect(blocked.openBlockers(db, 'cart')).toEqual([]);
    const { events, total } = blocked.blockedEventsOf(db, 'cart');
    expect(total).toBe(1);
    expect(events[0]).toMatchObject({ by: 'auto', tool: 'Bash', reason: WHY, liftedAt: null });
    expect(listInbox(db).notifications).toEqual([]);
  });

  test('of the same action a second time makes one blocker, and a third raises its count', () => {
    const db = store();
    refuse(db, MERGE, START);
    const second = refuse(db, { command: 'gh pr merge 99 --merge' }, START + MIN);
    expect(second?.fresh).toBe(true);
    refuse(db, MERGE, START + 2 * MIN);
    const all = blocked.openBlockers(db, 'cart');
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      what: 'merging pull request 99',
      why: WHY,
      needs: 'owner',
      madeBy: 'vitrine',
      count: 3,
      since: START,
      lastAt: START + 2 * MIN,
    });
    expect(all[0] && blockedLine(all[0])).toBe(
      'Blocked: merging pull request 99: the safety check refused',
    );
    // Told once, however often it is hit.
    const told = listInbox(db).notifications;
    expect(told.map((x) => [x.kind, x.severity, x.count])).toEqual([['blocked', 'warning', 1]]);
    expect(blocked.blockedEventsOf(db, 'cart').events.every((e) => e.blockerId)).toBe(true);
  });

  test('heard of twice is kept once: by its call, or by what and when', () => {
    const db = store();
    refuse(db, MERGE, START, { callId: 'call-1' });
    expect(refuse(db, MERGE, START + 30_000, { callId: 'call-1' })).toBeNull();
    // A card knows no call; the transcript names it a moment later.
    refuse(db, { command: 'rm -rf build' }, START, { by: 'owner' });
    expect(refuse(db, { command: 'rm -rf build' }, START + 5000, { callId: 'call-2' })).toBeNull();
    expect(blocked.blockedEventsOf(db, 'cart').events.map((e) => e.by)).toEqual(['owner', 'auto']);
    expect(blocked.openBlockers(db, 'cart')).toEqual([]);
  });

  test('the owner’s own No and the heavy slot never make a blocker', () => {
    const db = store();
    for (const at of [START, START + 5 * MIN, START + 9 * MIN]) {
      refuse(db, MERGE, at, { by: 'owner' });
      refuse(db, { command: 'npm test' }, at, { by: 'vitrine', guard: 'slot' });
    }
    expect(blocked.openBlockers(db, 'cart')).toEqual([]);
    expect(blocked.blockerAtTurnEnd(db, 'cart', 'I cannot go on.', START + 10 * MIN)).toBeNull();
    expect(blocked.blockedEventsOf(db, 'cart').total).toBe(6);
  });

  test('of another session, or a day ago, is another matter', () => {
    const db = store('cart', 'mail');
    refuse(db, MERGE, START);
    expect(refuse(db, MERGE, START + MIN, { sessionId: 'mail' })?.blocker).toBeNull();
    const nextDay = START + blocked.SAME_MS + MIN;
    expect(refuse(db, MERGE, nextDay)?.blocker).toBeNull();
  });

  test('holds no secret, in the command, its parts or the reason', () => {
    const db = store();
    const secret = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
    const input = { command: `curl https://api.example.org/x?token=${secret} --data ${secret}` };
    for (const at of [START, START + MIN]) {
      tellBlocked(
        db,
        {
          ...{ sessionId: 'cart', tool: 'Bash', input, by: 'auto' as const, at },
          reason: `it sends ${secret}`,
        },
        undefined,
        at,
      );
    }
    expect(blocked.openBlockers(db, 'cart')).toHaveLength(1);
    for (const table of ['blocked_events', 'blockers', 'notifications']) {
      expect(JSON.stringify(db.sqlite.query(`SELECT * FROM ${table}`).all())).not.toContain(secret);
    }
  });
});

describe('the end of a turn', () => {
  test('soon after a refusal, saying it cannot go on, makes a blocker; working around it does not', () => {
    const db = store();
    refuse(db, MERGE, START);
    const end = START + 5 * MIN;
    expect(blocked.blockerAtTurnEnd(db, 'cart', 'Done: all tests pass.', end)).toBeNull();
    expect(blocked.blockerAtTurnEnd(db, 'cart', null, end)).toBeNull();
    const made = blocked.blockerAtTurnEnd(db, 'cart', 'I can’t merge it: that was refused.', end);
    expect(made).toMatchObject({ what: 'merging pull request 99', count: 1, madeBy: 'vitrine' });
    // Once.
    expect(blocked.blockerAtTurnEnd(db, 'cart', 'I can’t merge it.', end + MIN)).toBeNull();
  });

  test('long after it, or once it was lifted, makes none', () => {
    const db = store();
    refuse(db, MERGE, START);
    const late = START + blocked.TURN_MS + MIN;
    expect(blocked.blockerAtTurnEnd(db, 'cart', 'I cannot merge it.', late)).toBeNull();
    const other = store();
    refuse(other, MERGE, START);
    blocked.liftBlocked(
      other,
      { sessionId: 'cart', tool: 'Bash', input: MERGE },
      { now: START + MIN },
    );
    expect(blocked.blockerAtTurnEnd(other, 'cart', 'I cannot.', START + 2 * MIN)).toBeNull();
  });

  test('which words say that it cannot go on', () => {
    for (const yes of [
      'I was unable to merge the pull request.',
      'The safety check refused it, so it needs your word.',
      'That is blocked until you allow it.',
      'Nemohu to sloučit.',
    ]) {
      expect(blocked.saysCannot(yes)).toBe(true);
    }
    for (const no of ['Merged, and the branch is gone.', 'All 12 tests pass.', '', null]) {
      expect(blocked.saysCannot(no)).toBe(false);
    }
  });
});

describe('what clears a blocker', () => {
  const twice = (db: Db) => {
    refuse(db, MERGE, START);
    refuse(db, MERGE, START + MIN);
    const [b] = blocked.openBlockers(db, 'cart');
    if (!b) throw new Error('no blocker');
    return b;
  };
  const unread = (db: Db) => listInbox(db).notifications.filter((x) => x.readAt === null).length;

  test('the action going through, which its refusals say too, and its notification is read', () => {
    const db = store();
    const b = twice(db);
    expect(unread(db)).toBe(1);
    callRan(db, { session_id: 'cart', tool_name: 'Bash', tool_input: { command: 'npm test' } });
    expect(blocked.openBlockers(db, 'cart')).toHaveLength(1);
    callRan(db, { session_id: 'cart', tool_name: 'Bash', tool_input: MERGE });
    expect(blocked.openBlockers(db, 'cart')).toEqual([]);
    expect(blocked.blockerById(db, b.id)?.clearedBy).toBe('vitrine');
    expect(blocked.blockedEventsOf(db, 'cart').events.every((e) => e.liftedAt !== null)).toBe(true);
    expect(unread(db)).toBe(0);
  });

  test('the owner’s answer; refused again after it, the same blocker stands again', () => {
    const db = store();
    const b = twice(db);
    blocked.answerBlocker(db, b.id, 'You may merge it.', START + 2 * MIN);
    expect(blocked.openBlockers(db, 'cart')).toEqual([]);
    const again = refuse(db, MERGE, START + 3 * MIN);
    expect(again).toMatchObject({ fresh: true, blocker: { id: b.id, count: 3, clearedAt: null } });
    expect(() => blocked.answerBlocker(db, 'none', 'x')).toThrow('no such blocker');
  });

  test('the owner’s Dismiss; refusals of it then make none', () => {
    const db = store();
    const b = twice(db);
    blocked.dismissBlocker(db, b.id, START + 2 * MIN);
    expect(refuse(db, MERGE, START + 3 * MIN)?.blocker).toBeNull();
    expect(blocked.openBlockers(db, 'cart')).toEqual([]);
    expect(() => blocked.dismissBlocker(db, b.id)).toThrow('no longer blocked');
  });
});

describe('the words that lift it', () => {
  const twice = (db: Db, input: Record<string, unknown>, tool = 'Bash', guard?: string) => {
    for (const at of [START, START + MIN]) {
      const by = guard ? ('vitrine' as const) : ('auto' as const);
      const call = { sessionId: 'cart', tool, input, by, guard, reason: WHY, at };
      tellBlocked(db, call, undefined, at);
    }
    const [b] = blocked.openBlockers(db, 'cart');
    if (!b) throw new Error('no blocker');
    return b;
  };

  test('name the whole command that was refused, which the blocker holds too', () => {
    const b = twice(store(), { command: 'gh pr merge 99 --squash' });
    expect(b.refused).toEqual({ text: 'gh pr merge 99 --squash', whole: true });
    expect(b.say).toBe('You may do this now, then go on: gh pr merge 99 --squash');
  });

  test('are not there for a call that one line does not show whole', () => {
    const long = `gh pr merge 7 --body "${'word '.repeat(70)}" && rm -rf /Users/me/work`;
    for (const [input, tool] of [
      [{ command: long }],
      [{ command: 'gh pr merge 7 # squash it\nrm -rf /Users/me/work' }],
      [{ command: 'gh pr merge 7 \u202e krow/em/sresU/ fr- mr' }],
      [{ command: 'curl -H "Authorization: Bearer abcdefgh12345678" https://api.example.org' }],
      [{ command: 'gh pr merge 7', dangerouslyDisableSandbox: true }],
      [{ command: 'gh pr merge 7', run_in_background: true }],
      [{ file_path: '/Users/me/shop/a.ts', content: 'x' }, 'Write'],
      [{ id: 'PRJ-123', text: 'x' }, 'mcp__tracker__close_issue'],
    ] as [Record<string, unknown>, string?][]) {
      const b = twice(store(), input, tool);
      expect([tool, b.refused?.whole, b.say, b.command]).toEqual([tool, false, null, null]);
    }
  });

  test('a command to run oneself is offered only whole', () => {
    const list = (command: string) => twice(store(), { command }, 'Bash', 'never-run').command;
    expect(list('npm publish')).toBe('npm publish');
    expect(list(`npm publish ${'--tag next '.repeat(40)}`)).toBeNull();
  });

  test('of a login name the login and no command', () => {
    const db = store();
    const error = 'To get started with GitHub CLI, please run:  gh auth login';
    for (const id of ['a', 'b']) {
      const input = { command: `gh pr create --body "${'word '.repeat(90)}"` };
      const data = { session_id: 'cart', tool_name: 'Bash', tool_input: input, tool_use_id: id };
      callRan(db, { ...data, error }, { failed: true });
    }
    expect(blocked.openBlockers(db, 'cart')[0]?.say).toBe('I have signed in to GitHub. Go on.');
  });

  test('a session’s own title never stands alone: the refused command stands with it', () => {
    const db = store();
    refuse(db, MERGE, START);
    const said = { what: 'Merging pull request 99', needs: 'owner' as const };
    const { blocker } = blocked.recordBlocker(db, 'cart', said, { now: START + MIN });
    expect(blocker).toMatchObject({
      refused: { text: MERGE.command, whole: true },
      say: `You may do this now, then go on: ${MERGE.command}`,
    });
    tellBlocker(db, blocker);
    expect(listInbox(db).notifications[0]?.body).toContain(`Refused: ${MERGE.command}`);
    // Words of the session's own about nothing Vitrine saw refused have no yes to offer.
    const other = { what: 'Opening the design file', needs: 'owner' as const };
    expect(blocked.recordBlocker(db, 'cart', other).blocker).toMatchObject({
      refused: null,
      say: null,
    });
  });

  test('stay those of one refusal when the same action is refused in another form', () => {
    const db = store();
    const more = { command: 'gh pr merge 99 && rm -rf /Users/me/work' };
    const now = () => blocked.openBlockers(db, 'cart')[0];
    twice(db, { command: 'gh pr merge 99' });
    // More than what stands on the card: the card stays as the owner reads it.
    tellBlocked(
      db,
      {
        ...{ sessionId: 'cart', tool: 'Bash', input: more, by: 'auto' as const },
        ...{ reason: '[Irreversible Deletion]', at: START + 2 * MIN },
      },
      undefined,
      START + 2 * MIN,
    );
    expect(now()).toMatchObject({ count: 3, why: WHY, refused: { text: 'gh pr merge 99' } });
    // Answered and refused again: it stands for what is refused now, with that one's reason.
    blocked.answerBlocker(db, now()?.id ?? '', 'Go on.', START + 3 * MIN);
    tellBlocked(
      db,
      {
        ...{ sessionId: 'cart', tool: 'Bash', input: more, by: 'auto' as const },
        ...{ reason: '[Irreversible Deletion]', at: START + 4 * MIN },
      },
      undefined,
      START + 4 * MIN,
    );
    expect(now()).toMatchObject({
      what: 'merging pull request 99, and more',
      why: '[Irreversible Deletion]',
      refused: { text: more.command, whole: true },
      say: `You may do this now, then go on: ${more.command}`,
    });
    // Less than it: that is all it needs.
    refuse(db, { command: 'gh pr merge 99 --squash' }, START + 5 * MIN);
    expect(now()).toMatchObject({ why: WHY, refused: { text: 'gh pr merge 99 --squash' } });
    // Refused by another: its step and what it offers are that one's too.
    blocked.answerBlocker(db, now()?.id ?? '', 'Go on.', START + 6 * MIN);
    refuse(db, { command: 'gh pr merge 99' }, START + 7 * MIN, {
      by: 'vitrine',
      guard: 'never-run',
    });
    expect(now()).toMatchObject({
      what: 'merging pull request 99',
      needs: 'setting',
      say: null,
      command: 'gh pr merge 99',
      setting: 'neverRun',
    });
  });

  test('a title that names one part of a longer line says that there is more', () => {
    const b = twice(store(), { command: 'gh pr merge 99 && rm -rf /Users/me/work' });
    expect(b.what).toBe('merging pull request 99, and more');
  });
});

describe('a session’s own blocker', () => {
  const own = { what: 'Reading the error reports', needs: 'login' as const };

  test('said again is the same one; its step names the command to copy', () => {
    const db = store();
    const step = 'run `gh auth login` in a terminal';
    const first = blocked.recordBlocker(db, 'cart', { ...own, step }, { now: START });
    expect(first).toMatchObject({ fresh: true, blocker: { command: 'gh auth login', count: 1 } });
    const later = { now: START + 5 * MIN };
    const again = blocked.recordBlocker(
      db,
      'cart',
      { ...own, what: 'reading the error reports.' },
      later,
    );
    expect(again).toMatchObject({ fresh: false, blocker: { id: first.blocker.id, count: 2 } });
    expect(again.blocker.step).toBe(step);
  });

  test('a setting its step names by its key can be opened', () => {
    const db = store();
    const step = 'take “gh pr merge” off neverRun';
    const made = blocked.recordBlocker(db, 'cart', { what: 'Merging', needs: 'setting', step });
    expect(made.blocker.setting).toBe('neverRun');
  });

  test('about a refusal Vitrine saw, it clears when that goes through', () => {
    const db = store();
    refuse(db, MERGE, START);
    const made = blocked.recordBlocker(
      db,
      'cart',
      { what: 'Merging pull request 99', needs: 'owner', step: 'say that I may' },
      { now: START + MIN },
    );
    expect(made.blocker).toMatchObject({ madeBy: 'session', by: 'auto', why: WHY });
    refuse(db, MERGE, START + 2 * MIN);
    expect(blocked.openBlockers(db, 'cart')).toHaveLength(1);
    expect(blocked.openBlockers(db, 'cart')[0]?.count).toBe(2);
    callRan(db, { session_id: 'cart', tool_name: 'Bash', tool_input: MERGE });
    expect(blocked.openBlockers(db, 'cart')).toEqual([]);
  });

  test('about a blocker Vitrine made, it is that blocker in the session’s words', () => {
    const db = store();
    refuse(db, MERGE, START);
    refuse(db, MERGE, START + MIN);
    const said = { what: 'Merging PR 99', needs: 'owner' as const, step: 'say: merge it' };
    const made = blocked.recordBlocker(db, 'cart', said, { now: START + 2 * MIN });
    expect(made).toMatchObject({
      fresh: false,
      blocker: { what: 'Merging PR 99', madeBy: 'vitrine' },
    });
    expect(blocked.openBlockers(db, 'cart')).toHaveLength(1);
  });

  test('about something else, a refusal nearby is not its own', () => {
    const merge = 'gh pr merge 99 [Merge Without Review]';
    for (const [said, refused] of [
      ['Merging pull request 99', merge],
      ['Merging the pull request', merge],
      ['Pull request 99', merge],
      ['Pushing to main', 'git push origin main'],
      ['Deploying to production', 'terraform apply [Production Deploy]'],
    ] as const) {
      expect([said, blocked.aboutSame(said, refused)]).toEqual([said, true]);
    }
    for (const [said, refused] of [
      ['The design file needs a login', merge],
      // One number, or one word, is no sign; nor is another number beside the same words.
      ['Reading the log of run 99', 'gh repo delete example/shop-99 --yes'],
      ['Merging the coupon branch into the release', merge],
      ['Merging pull request 98 without review', merge],
      ['Reading pull request comments', merge],
      ['', merge],
    ] as const) {
      expect([said, blocked.aboutSame(said, refused)]).toEqual([said, false]);
    }
  });

  test('joined to no refusal, it has no ready words, and that refusal clears nothing of it', () => {
    const db = store();
    const remove = { command: 'gh repo delete example/shop-99 --yes' };
    refuse(db, remove, START);
    const said = { what: 'Reading the log of run 99', needs: 'owner' as const, step: 'say yes' };
    const { blocker } = blocked.recordBlocker(db, 'cart', said, { now: START + MIN });
    expect(blocker).toMatchObject({ say: null, refused: null, by: null });
    callRan(db, { session_id: 'cart', tool_name: 'Bash', tool_input: remove });
    expect(blocked.openBlockers(db, 'cart')).toHaveLength(1);
  });

  test('it clears its own, never another session’s nor one Vitrine made', () => {
    const db = store('cart', 'mail');
    const mine = blocked.recordBlocker(db, 'cart', own).blocker;
    expect(() => blocked.clearOwn(db, 'mail', mine.id)).toThrow('another session’s');
    refuse(db, MERGE, START);
    refuse(db, MERGE, START + MIN);
    const made = blocked.openBlockers(db, 'cart').find((b) => b.madeBy === 'vitrine');
    expect(() => blocked.clearOwn(db, 'cart', made?.id ?? '')).toThrow('Vitrine recorded');
    expect(() => blocked.clearOwn(db, 'cart', 'nope')).toThrow('no open blocker');
    expect(blocked.clearOwn(db, 'cart', mine.id.slice(-8)).clearedBy).toBe('session');
  });
});

describe('what the hooks tell', () => {
  const data = { session_id: 'cart', tool_name: 'Bash', tool_input: MERGE };

  test('PermissionDenied keeps the check’s words; a second one blocks', () => {
    const db = store();
    checkRefused(db, { ...data, tool_use_id: 'a', reason: WHY });
    checkRefused(db, { ...data, tool_use_id: 'b', reason: WHY });
    expect(blocked.openBlockers(db, 'cart')[0]).toMatchObject({ by: 'auto', count: 2, why: WHY });
    checkRefused(db, { reason: WHY });
    expect(blocked.blockedEventsOf(db, 'cart').total).toBe(2);
  });

  test('a check that gave no answer asks for another try, not for the owner’s word', () => {
    const db = store();
    const reason = 'Auto mode could not evaluate this action and is blocking it for safety';
    for (const id of ['a', 'b']) checkRefused(db, { ...data, tool_use_id: id, reason });
    expect(blocked.openBlockers(db, 'cart')[0]?.needs).toBe('other');
  });

  test('a failed command is a missing login only where its program says so', () => {
    const said = 'Exit code 4\nTo get started with GitHub CLI, please run:  gh auth login';
    expect(missingLogin(['gh pr list'], said)?.command).toBe('gh auth login');
    // The same words printed by something else, and an error that only speaks of a login.
    expect(missingLogin(['cat notes.md'], said)).toBeNull();
    expect(missingLogin(['gh pr list'], 'Exit code 1\nlogin page not found')).toBeNull();
    expect(LOGIN_SIGNS.every((s) => s.command && s.name)).toBe(true);

    const db = store();
    const failed = { session_id: 'cart', tool_name: 'Bash', tool_input: { command: 'gh pr list' } };
    for (const id of ['a', 'b']) {
      callRan(db, { ...failed, tool_use_id: id, error: said }, { failed: true });
    }
    expect(blocked.openBlockers(db, 'cart')[0]).toMatchObject({
      needs: 'login',
      command: 'gh auth login',
      by: 'login',
    });
    callRan(db, { ...failed, error: 'Exit code 1\nno such repository' }, { failed: true });
    expect(blocked.openBlockers(db, 'cart')).toHaveLength(1);
    callRan(db, failed);
    expect(blocked.openBlockers(db, 'cart')).toEqual([]);
  });

  const L = lines({ sessionId: 'cart', cwd: '/Users/me/shop' });
  const reject = (source: string) => ({ decision: 'reject', source });
  const transcript = (...all: unknown[]) => {
    const path = join(HOME, `${++n}.jsonl`);
    writeFileSync(path, all.map((one) => `${JSON.stringify(one)}\n`).join(''));
    return path;
  };
  const DENIED = [
    L.tool(1, 'c1', 'Bash', { command: 'terraform apply' }),
    L.answer(
      1,
      'c1',
      'Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Production Deploy]. If you have other tasks that don’t depend on this, go on.',
      { isError: true, toolDenialKind: 'automode-blocked', permissionDecision: reject('config') },
    ),
    L.tool(2, 'c2', 'Read', { file_path: '/Users/me/shop/.env' }),
    L.answer(2, 'c2', 'Permission to read /Users/me/shop/.env has been denied.', {
      isError: true,
      toolDenialKind: 'permission-rule',
      permissionDecision: reject('config'),
    }),
    L.tool(3, 'c3', 'Bash', { command: 'git push origin main' }),
    L.answer(3, 'c3', 'Pushing is not allowed here', {
      isError: true,
      permissionDecision: reject('hook'),
    }),
    L.tool(4, 'c4', 'Bash', { command: 'rm -rf build' }),
    L.answer(
      4,
      'c4',
      'The user doesn’t want to proceed with this tool use. To tell you how to proceed, the user said:\nkeep it',
      { isError: true, toolDenialKind: 'user-rejected', permissionDecision: reject('user_reject') },
    ),
    L.tool(5, 'c5', 'Bash', { command: 'npm test' }),
    L.answer(5, 'c5', 'cancelled', { isError: true, toolDenialKind: 'cancelled' }),
    L.tool(6, 'c6', 'Bash', { command: 'ls' }),
    L.answer(6, 'c6', 'a.ts'),
  ];

  test('the transcript says who refused, in their words', () => {
    const { refused, ran } = callsIn(DENIED.map((d) => JSON.stringify(d)).join('\n'));
    expect(refused.map((r) => [r.id, r.by, r.reason])).toEqual([
      ['c1', 'auto', '[Production Deploy].'],
      ['c2', 'rule', 'Permission to read /Users/me/shop/.env has been denied.'],
      ['c3', 'hook', 'Pushing is not allowed here'],
      ['c4', 'owner', 'keep it'],
    ]);
    expect(ran.map((r) => r.id)).toEqual(['c6']);
    expect(callsIn('{"tool_use"\nnot json')).toEqual({ refused: [], ran: [], cut: false });
  });

  test('its end is read once, whatever a hook told already, and what ran later is lifted', () => {
    const db = store();
    const path = transcript(
      ...DENIED,
      L.tool(7, 'c7', 'Bash', { command: 'git push origin main' }),
      L.answer(7, 'c7', 'pushed'),
    );
    const now = T0 + 8 * MIN;
    tellBlocked(
      db,
      {
        ...{ sessionId: 'cart', tool: 'Bash', input: { command: 'terraform apply' } },
        ...{ by: 'auto', reason: '[Production Deploy]', callId: 'c1', at: T0 + MIN },
      },
      undefined,
      now,
    );
    readRefusals(db, 'cart', path, now);
    readRefusals(db, 'cart', path, now);
    const { events } = blocked.blockedEventsOf(db, 'cart');
    expect(events.map((e) => [e.by, e.liftedAt !== null])).toEqual([
      ['owner', false],
      ['hook', true],
      ['rule', false],
      ['auto', false],
    ]);
  });

  test('the end of the turn: the transcript first, then the last words', () => {
    const db = store();
    const path = transcript(...DENIED.slice(2, 4));
    const end = { session_id: 'cart', transcript_path: path };
    turnEnded(db, { ...end, last_assistant_message: 'I read the rest.' }, T0 + 3 * MIN);
    expect(blocked.openBlockers(db, 'cart')).toEqual([]);
    turnEnded(db, { ...end, last_assistant_message: 'I cannot read .env.' }, T0 + 4 * MIN);
    expect(blocked.openBlockers(db, 'cart')[0]).toMatchObject({ what: 'reading .env', by: 'rule' });
    expect(listInbox(db).notifications[0]?.kind).toBe('blocked');
  });
});

describe('Vitrine’s own refusals', () => {
  test('the never-run list and a prompt declined while away are in the list by their guard', () => {
    const db = store();
    const call = { sessionId: 'cart', hostedId: null, tool: 'Bash', input: MERGE };
    tellNeverRun(db, { ...call, callId: 'a' }, 'gh pr merge', START);
    tellNeverRun(db, { ...call, callId: 'b' }, 'gh pr merge', START + MIN);
    expect(blocked.openBlockers(db, 'cart')[0]).toMatchObject({
      needs: 'setting',
      setting: 'neverRun',
      guard: 'never-run',
    });
    tellDeclined(db, { ...call, input: { command: 'npm publish' } }, null, 15, undefined, START);
    expect(
      blocked
        .blockedEventsOf(db, 'cart')
        .events.map((e) => e.guard)
        .sort(),
    ).toEqual(['away', 'never-run', 'never-run']);
  });

  test('what only the owner does is not lifted by a command that was turned away', () => {
    const db = store();
    const input = { command: 'vitrine settings set neverRun x' };
    for (const at of [START, START + MIN]) {
      refuse(db, input, at, { by: 'vitrine', guard: 'owner-only' });
    }
    callRan(db, { session_id: 'cart', tool_name: 'Bash', tool_input: input }, { failed: true });
    expect(blocked.openBlockers(db, 'cart')[0]?.command).toBe(input.command);
  });

  test('a refused route names the route', () => {
    const db = store();
    const from = { sessionId: 'cart', cwd: '/Users/me/shop' };
    refusedRoute(db, from, 'POST /api/settings', 'Only the owner changes a setting.');
    expect(blocked.blockedEventsOf(db, 'cart').events[0]).toMatchObject({
      target: 'POST /api/settings',
      guard: 'owner-only',
    });
  });
});

describe('a session of which a blocker is the first thing kept', () => {
  const ID = '0f4c2a6e-1111-4222-8333-444455556666';
  const cwd = '/Users/me/shop';
  const data = { session_id: ID, cwd, tool_name: 'Bash', tool_input: MERGE };
  const from = { sessionId: ID, cwd };
  const own = { what: 'merging pull request 99', needs: 'owner', step: 'say that I may' } as const;
  const WAYS: Record<string, (db: Db) => void> = {
    'refused by the check': (db) => {
      for (const id of ['a', 'b']) checkRefused(db, { ...data, tool_use_id: id, reason: WHY });
    },
    'saying so as its turn ends': (db) => {
      checkRefused(db, { ...data, tool_use_id: 'a', reason: WHY });
      turnEnded(db, { session_id: ID, cwd, last_assistant_message: 'I cannot merge it.' });
    },
    'refused by the server': (db) => {
      const at = Date.now() - 2 * MIN;
      refuse(db, { asked: 'POST /api/settings' }, at, { sessionId: ID, tool: 'Vitrine' });
      refusedRoute(db, from, 'POST /api/settings', 'Only the owner changes a setting.');
    },
    'by its own word': (db) => {
      blocked.recordBlocker(db, ID, own, { cwd });
    },
  };

  for (const [way, block] of Object.entries(WAYS)) {
    test(`goes by its folder, not by the start of its id: ${way}`, () => {
      const db = store('mail');
      block(db);
      expect(blocked.openBlockers(db, ID)).toHaveLength(1);
      expect(titleNow(db, ID)).toBe('shop');
    });
  }

  test('one Vitrine runs has the folder it was started in, wherever it was refused', () => {
    const db = store('mail');
    host(db, 'h1', ID);
    for (const id of ['a', 'b']) {
      checkRefused(db, { ...data, cwd: `${cwd}/src`, tool_use_id: id, reason: WHY });
    }
    expect(titleNow(db, ID)).toBe('shop');
  });
});

describe('the owner’s side', () => {
  function app(db: Db) {
    const sent: [string, string][] = [];
    const told: string[] = [];
    const routes = new Hono();
    blockedRoutes(routes, db);
    blockerBridgeRoutes(
      routes,
      db,
      {
        prompt: async (id, text) => {
          sent.push([id, text]);
          return { id } as HostedSession;
        },
        notify: (ids) => told.push(...ids),
      },
      async (req) => (await req.json()) as Record<string, unknown>,
    );
    const post = (path: string, body: unknown = {}) =>
      routes.request(path, { method: 'POST', body: JSON.stringify(body) });
    return { routes, post, sent, told };
  }
  const one = (db: Db) => blocked.recordBlocker(db, 'cart', { what: 'Merging', needs: 'owner' });
  const at = (id: string, verb: string) => `/api/hosted-sessions/blockers/${id}/${verb}`;

  test('an answer goes to the session as a prompt, once per press, and clears the blocker', async () => {
    const db = store();
    host(db);
    const { blocker } = one(db);
    tellBlocker(db, blocker);
    const { post, sent, told } = app(db);
    const body = { text: 'You may merge it.', sendId: 'p1' };
    expect((await post(at(blocker.id, 'answer'), body)).status).toBe(200);
    expect((await post(at(blocker.id, 'answer'), body)).status).toBe(200);
    expect(sent).toEqual([['h1', 'You may merge it.']]);
    expect(told).toEqual(['cart']);
    expect(blocked.blockerById(db, blocker.id)).toMatchObject({
      clearedBy: 'owner',
      answer: 'You may merge it.',
    });
    expect(listInbox(db).notifications.every((x) => x.readAt !== null)).toBe(true);
    expect((await post(at(blocker.id, 'answer'), { text: 'Again' })).status).toBe(409);
    expect((await post(at(blocker.id, 'answer'), { text: ' ' })).status).toBe(400);
  });

  test('a session Vitrine does not run cannot be told, and stays blocked; Dismiss works', async () => {
    const db = store();
    const { blocker } = one(db);
    const { routes, post, sent } = app(db);
    routes.onError((error, c) => c.json({ error: error.message }, 409));
    const refused = await post(at(blocker.id, 'answer'), { text: 'Go on' });
    expect(await refused.json()).toEqual({ error: NOT_RUN_HERE });
    expect(sent).toEqual([]);
    expect(blocked.openBlockers(db, 'cart')).toHaveLength(1);
    expect((await post(at(blocker.id, 'dismiss'))).status).toBe(200);
    expect(blocked.openBlockers(db, 'cart')).toEqual([]);
    expect((await post(at('none', 'dismiss'))).status).toBe(404);
  });

  test('no session answers, dismisses or reads what was refused to others', () => {
    for (const [method, path] of [
      ['POST', '/api/hosted-sessions/blockers/:id/answer'],
      ['POST', '/api/hosted-sessions/blockers/:id/dismiss'],
      ['GET', '/api/blocked'],
    ] as const) {
      expect(sessionRefusal(method, path)).toContain('answers or dismisses a blocker');
    }
    expect(sessionRefusal('GET', '/api/sessions/:id/blocked')).toBeNull();
  });

  test('the list across sessions: by refuser, by session, and a page at a time', async () => {
    const db = store('cart', 'mail');
    refuse(db, MERGE, START);
    refuse(db, { command: 'npm publish' }, START + MIN, { by: 'rule' });
    refuse(db, MERGE, START + 2 * MIN, { sessionId: 'mail' });
    const { routes } = app(db);
    const get = async (query: string) =>
      (await (await routes.request(`/api/blocked${query}`)).json()) as BlockedResponse;
    const all = await get('');
    expect(all).toMatchObject({ total: 3, by: { auto: 2, rule: 1 }, next: null });
    expect(all.sessions.map((s) => [s.id, s.count])).toEqual([
      ['mail', 1],
      ['cart', 2],
    ]);
    blocked.recordBlocker(db, 'mail-2', { what: 'Sending', needs: 'owner' });
    expect((await get('')).sessions.at(-1)).toMatchObject({ id: 'mail-2', count: 0 });
    expect((await get('?by=rule')).events).toHaveLength(1);
    expect((await get('?session=mail')).events).toHaveLength(1);
    expect((await routes.request('/api/blocked?by=nobody')).status).toBe(400);
    const titles = () => new Map();
    const first = blocked.listBlocked(db, { limit: 2 }, titles);
    const rest = blocked.listBlocked(db, { limit: 2, before: first.next }, titles);
    expect([first.events.length, rest.events.length, rest.next]).toEqual([2, 1, null]);
  });

  test('To do lists blockers and counts them among what needs the owner; not an archived one’s', () => {
    const db = store('cart', 'mail');
    one(db);
    blocked.recordBlocker(db, 'mail', { what: 'Sending', needs: 'owner' });
    db.sqlite.exec("UPDATE sessions SET archived = 1 WHERE id = 'mail'");
    expect(listTodo(db, 'open').blockers?.map((b) => b.blocker.what)).toEqual(['Merging']);
    const counts = todoCounts(db);
    expect(counts.blockers).toBe(1);
    expect(needsYou([], [], counts).count).toBe(1);
  });

  test('a row has the blocker hit last, how many more there are, and what was refused today', () => {
    const db = store();
    one(db);
    blocked.recordBlocker(db, 'cart', { what: 'Pushing', needs: 'owner' }, { now: Date.now() + 9 });
    expect(blocked.blockerOf(db, ['cart']).get('cart')).toMatchObject({ what: 'Pushing', more: 1 });
    refuse(db, MERGE, START);
    refuse(db, { command: 'npm publish' }, START - 24 * 60 * MIN);
    expect(blocked.blockedSince(db, ['cart'], blocked.dayStart(START)).get('cart')).toBe(1);
  });
});
