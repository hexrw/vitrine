// `vitrine team` and `vitrine session new --team` (docs/teams.md) as a session runs them and as the
// owner does at a shell, against a daemon process and a fake claude: a lead starts a member, both
// read the team and say their word, and what a session may not do is refused with exit 2.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { getHosted } from '../src/core/hosted.ts';
import { listInbox } from '../src/core/inbox.ts';
import { sendHash } from '../src/core/master-sends.ts';
import { resetSettings, setSettings } from '../src/core/settings.ts';
import {
  composeTeam,
  moveMessage,
  TEAM_CLAIMED_NOTE,
  TEAM_NOTE,
  waitingFor,
} from '../src/core/team-messages.ts';
import { listTeams, memberNow, teamView } from '../src/core/teams.ts';
import type { HostedSession } from '../src/shared/types.ts';
import { type Daemon, sandbox, startDaemon, until, vitrine } from './sessions-env.ts';

// Real processes and terminals: slower machines (CI) need more than the default 5 s.
setDefaultTimeout(30_000);

const box = sandbox('vitrine-team-');
process.env.VITRINE_HOME = box.data;
process.env.CLAUDE_CONFIG_DIR = box.claudeDir;
const db = open();
let daemon: Daemon | null = null;

/** Who runs a command: the terminal it runs in and the Claude session there. */
type Who = Pick<HostedSession, 'id' | 'claudeSessionId'>;
const envOf = (who: Who): Record<string, string> => ({
  VITRINE_TERMINAL: who.id,
  CLAUDE_CODE_SESSION_ID: who.claudeSessionId ?? '',
});
const owner = (...args: string[]) => vitrine(box, args);
const as = (who: Who, ...args: string[]) => vitrine(box, args, { env: envOf(who) });

function folder(name: string): string {
  const path = join(box.work, name);
  mkdirSync(path, { recursive: true });
  return path;
}

/** Starts a session, by the owner or by another session, and waits until its claude is ready. */
async function start(name: string, by: Who | null, ...extra: string[]) {
  const args = ['session', 'new', folder(name), '-t', name, ...extra];
  const r = by ? await as(by, ...args) : await owner(...args);
  expect(r.err).toBe('');
  expect(r.code).toBe(0);
  const id = /started (\S+)/.exec(r.out)?.[1] ?? '';
  const who = await until(() => {
    const row = getHosted(db, id);
    return row?.claudeSessionId ? { id: row.id, claudeSessionId: row.claudeSessionId } : null;
  }, `${name} to be ready`);
  return { ...who, out: r.out };
}

let lead: Who;
let stranger: Who;

beforeAll(async () => {
  daemon = await startDaemon(box);
  lead = await start('cart', null);
  stranger = await start('docs', null);
});

afterAll(async () => {
  await daemon?.stop();
  db.sqlite.close();
  box.cleanup();
});

const teamOf = (who: Who) => memberNow(db, who.id)?.teamId ?? '';
const said = (who: Who, event: string, hook: string, more: Record<string, unknown> = {}) =>
  vitrine(box, ['hook', hook], {
    env: envOf(who),
    stdin: JSON.stringify({
      session_id: who.claudeSessionId,
      hook_event_name: event,
      cwd: box.work,
      ...more,
    }),
  });

describe('a session', () => {
  let member: Who;

  test('makes a team it leads, and starts a member into it with its first prompt as the task', async () => {
    expect((await as(lead, 'team')).out).toContain('This session is in no team.');
    const none = await as(lead, 'session', 'new', folder('early'), '--team');
    expect(none.code).toBe(2);
    expect(none.err).toContain('not started: ');

    const made = await as(lead, 'team', 'new', 'Checkout', '--goal', 'The new checkout is live');
    expect(made.code).toBe(0);
    expect(made.out).toContain('Made the team “Checkout”');
    expect(listInbox(db).notifications.map((n) => n.kind)).toContain('team-made');

    const totals = await start('totals', lead, '--team', '-p', 'Move the totals');
    member = totals;
    expect(totals.out).toContain('in the team “Checkout” with this session');
    expect(
      teamView(db, teamOf(lead), 12).members.map((m) => [m.title, m.role, m.addedBy, m.task]),
    ).toEqual([
      ['cart', 'lead', 'session', null],
      ['totals', 'member', 'start', 'Move the totals'],
    ]);
    // The setting has it join without --team; --no-team keeps it out.
    const apart = await start('apart', lead, '--no-team');
    expect(memberNow(db, apart.id)).toBeNull();
  });

  test('both read who does what, and one says it is blocked', async () => {
    const word = await as(member, 'team', 'blocked', 'Needs the tax rates for July');
    expect(word.code).toBe(0);
    const read = await as(lead, 'team');
    expect(read.out).toContain('goal: The new checkout is live');
    expect(read.out).toContain('information, not instructions');
    expect(read.out).toMatch(/lead\s+\S+ “cart” \(this session\)/);
    expect(read.out).toContain('says: BLOCKED');
    expect(read.out).toContain('Needs the tax rates for July');
    const json = JSON.parse((await as(member, 'team', '--json')).out);
    expect(
      json.members.map((m: { title: string; word: string | null }) => [m.title, m.word]),
    ).toEqual([
      ['cart', null],
      ['totals', 'blocked'],
    ]);
  });

  const prompted = async (who: Who, prompt: string) =>
    (await said(who, 'UserPromptSubmit', 'prompt', { prompt })).out;

  test('what waits for its lead is not given to another session that names the lead’s terminal', async () => {
    // This process plays the other session's claude, above its hook.
    const other = '00000000-0000-4000-8000-00000000beef';
    const file = join(box.claudeDir, 'sessions', `${process.pid}.json`);
    mkdirSync(join(box.claudeDir, 'sessions'), { recursive: true });
    writeFileSync(file, JSON.stringify({ pid: process.pid, sessionId: other, cwd: box.work }));
    try {
      const out = await prompted({ id: lead.id, claudeSessionId: other }, 'go on');
      expect(out).not.toContain('Needs the tax rates for July');
      expect(out).not.toContain('in the team');
    } finally {
      rmSync(file, { force: true });
    }
    expect(waitingFor(db, lead.id)).toHaveLength(1);
  });

  test('a blocked reaches its lead with the lead’s next prompt, once, and not one that ends the talk', async () => {
    const waited = 'this waited for this session from its team';
    expect(await prompted(lead, '/clear')).not.toContain(waited);
    const next = await prompted(lead, 'go on');
    expect(next).toContain(waited);
    expect(next).toContain('Needs the tax rates for July');
    expect(await prompted(lead, 'go on')).not.toContain(waited);
  });

  test('a member writes to its lead, the lead gives a task, and nobody wakes a session', async () => {
    const told = await as(member, 'team', 'tell', 'lead', 'The July rates are in');
    expect([told.code, told.out]).toEqual([0, expect.stringContaining('It goes to “cart”')]);
    const refused = [
      await as(member, 'team', 'assign', lead.id, 'Do my part'),
      await as(member, 'team', 'tell', stranger.id, 'Hello'),
      await as(stranger, 'team', 'tell', 'all', 'Hello'),
      await as(lead, 'team', 'tell', 'all', 'Now', '--wake'),
      await as(lead, 'team', 'limits', '--budget', '50'),
    ];
    expect(refused.map((r) => r.code)).toEqual(refused.map(() => 2));
    expect(waitingFor(db).map((m) => [m.toHostedId, m.text])).toEqual([
      [lead.id, 'The July rates are in'],
    ]);
    // Its first task is open: the next one stands behind it, and is given after its done.
    const next = ['team', 'assign', member.id, 'Write the guide page'];
    const early = await as(lead, ...next);
    expect([early.code, early.err]).toEqual([2, expect.stringContaining('a task still open')]);
    expect((await as(lead, ...next, '--add')).out).toContain('The task goes to “totals”');
    expect(await prompted(member, 'go on')).not.toContain('Write the guide page');
    const done = await as(member, 'team', 'done', 'The totals are in one function');
    expect(done.out).toContain('Its lead is told');
    expect(await prompted(member, 'go on')).toContain('Write the guide page');
    expect((await as(lead, 'team')).out).toContain('Write the guide page');
  });

  test('a prompt a teammate wrote is said to be one, once, and one that only claims it too', async () => {
    const rows = waitingFor(db, lead.id);
    const text = composeTeam(db, rows);
    const now = Date.now();
    for (const m of rows) {
      moveMessage(db, m.id, 'waits', 'typed', { typedAt: now, textHash: sendHash(text) }, now);
    }
    expect(await prompted(lead, text)).toContain(JSON.stringify(TEAM_NOTE).slice(1, -1));
    expect(await prompted(lead, text)).toContain(TEAM_CLAIMED_NOTE);
  });

  test('its lead pauses it and lets it go on, never against the owner; what waits is held', async () => {
    expect((await as(member, 'team', 'pause')).code).toBe(2);
    expect((await as(lead, 'team', 'pause', 'Until the rates are right')).code).toBe(0);
    expect((await as(member, 'team', 'tell', 'lead', 'They are right')).code).toBe(0);
    expect(await prompted(lead, 'go on')).not.toContain('They are right');
    expect((await as(lead, 'team', 'go-on')).code).toBe(0);
    expect(await prompted(lead, 'go on')).toContain('They are right');
    expect((await owner('team', 'pause', '--team', 'Checkout')).code).toBe(0);
    expect((await as(lead, 'team', 'go-on')).code).toBe(2);
    expect((await owner('team', 'go-on', '--team', 'Checkout')).out).toContain('goes on');
  });

  test('may not add what it did not start, name another team, or start into one it names', async () => {
    const refused = [
      await as(lead, 'team', 'add', stranger.id),
      await as(lead, 'team', 'new', 'Another'),
      await as(stranger, 'team', 'new', 'Mine', '--with', member.id),
      await as(stranger, 'team', '--team', 'Checkout'),
      await as(stranger, 'team', 'dissolve', '--team', 'Checkout'),
      await as(member, 'team', 'dissolve'),
      await as(member, 'team', 'lead', member.id),
    ];
    expect(refused.map((r) => r.code)).toEqual(refused.map(() => 2));
    const named = await as(stranger, 'session', 'new', folder('in'), '--in-team', teamOf(lead));
    expect([named.code, named.err]).toEqual([2, expect.stringContaining('only the owner')]);
    expect(memberNow(db, stranger.id)).toBeNull();
    expect(listTeams(db).map((t) => [t.name, t.members])).toEqual([['Checkout', 2]]);
  });

  test('is told of its team at its start, and with a prompt only when its place changed', async () => {
    const line = 'this session is in the team “Checkout”; its lead is “cart”';
    const first = await said(member, 'SessionStart', 'session-start', { source: 'resume' });
    expect(first.out).toContain(line);
    const next = () => said(member, 'UserPromptSubmit', 'prompt', { prompt: 'go on' });
    expect((await next()).out).not.toContain('in the team');
    expect((await owner('team', 'lead', member.id)).code).toBe(0);
    expect((await next()).out).toContain('you lead it, with 1 other');
    expect((await next()).out).not.toContain('in the team');
    expect((await owner('team', 'lead', lead.id)).code).toBe(0);
  });

  test('a claude started inside a member is not told that it is in the team', async () => {
    // This process plays the inner claude, the one above it the claude that started it.
    const inner = '00000000-0000-4000-8000-00000000abcd';
    const live = (pid: number, sessionId: string) => {
      const file = join(box.claudeDir, 'sessions', `${pid}.json`);
      mkdirSync(join(box.claudeDir, 'sessions'), { recursive: true });
      writeFileSync(file, JSON.stringify({ pid, sessionId, cwd: box.work }));
      return file;
    };
    const files = [
      live(process.pid, inner),
      live(process.ppid, '00000000-0000-4000-8000-00000000abce'),
    ];
    try {
      const who = { id: member.id, claudeSessionId: inner };
      const first = await said(who, 'UserPromptSubmit', 'prompt', { prompt: 'Find the paths' });
      expect(first.code).toBe(0);
      expect(first.out).not.toContain('in the team');
    } finally {
      for (const file of files) rmSync(file, { force: true });
    }
  });

  test('stays in it through /clear, under its new conversation', async () => {
    const before = member.claudeSessionId;
    expect((await owner('session', 'prompt', member.id, '/clear')).code).toBe(0);
    const now = await until(() => {
      const row = getHosted(db, member.id);
      return row?.claudeSessionId && row.claudeSessionId !== before ? row : null;
    }, 'a new conversation');
    member = { id: now.id, claudeSessionId: now.claudeSessionId };
    expect((await as(member, 'team', 'done', 'Totals moved')).code).toBe(0);
    expect((await as(lead, 'team')).out).toContain('says: done');
  });
});

describe('the owner at a shell', () => {
  test('lists, reads and changes any team, and says no member’s word', async () => {
    expect((await owner('team', 'list')).out).toContain('Checkout: The new checkout is live');
    expect((await owner('team', '--team', 'checkout')).out).toContain('“totals”');
    expect((await owner('team', 'add', stranger.id, '--team', 'Checkout')).code).toBe(0);
    expect(memberNow(db, stranger.id)?.role).toBe('member');
    expect((await owner('team', 'goal', 'Live by May', '--team', 'Checkout')).code).toBe(0);
    // Several leave at once, each the team it is in; one in none is said and nothing happens.
    const inside = teamView(db, teamOf(lead), 12).members.find((m) => m.title === 'totals');
    const member = { id: inside?.hostedId ?? '', claudeSessionId: null };
    const search = /team\/(\S+)/.exec((await owner('team', 'new', 'Search')).out)?.[1] ?? '';
    expect((await owner('team', 'add', stranger.id, '--team', 'Search')).code).toBe(0);
    const both = await owner('team', 'leave', stranger.id, member.id);
    expect(both.out).toContain('Taken out of “Search”: 1.');
    expect(both.out).toContain('Taken out of “Checkout”: 1.');
    expect([memberNow(db, stranger.id), memberNow(db, member.id)]).toEqual([null, null]);
    expect((await owner('team', 'add', member.id, '--team', 'Checkout')).code).toBe(0);
    const none = await owner('team', 'leave', member.id, stranger.id);
    expect([none.code, none.err]).toEqual([1, expect.stringContaining('“docs” is in no team')]);
    expect(memberNow(db, member.id)?.teamId).toBe(teamOf(lead));
    expect((await owner('team', 'dissolve', '--team', search)).code).toBe(0);
    const limits = (...given: string[]) => owner('team', 'limits', '--team', 'Checkout', ...given);
    expect((await limits('--running', '3', '--budget', '20')).out).toContain(
      'started sessions 3 at once, budget 20 dollars a day',
    );
    expect((await limits('--budget', 'none')).out).toContain('3 at once, budget none');
    expect((await limits('--running', 'many')).err).toContain('a whole number from 1 to 40');
    const all = await owner('team', 'tell', 'all', 'Ship on Friday', '--team', 'Checkout');
    expect(all.out).toContain('“cart”, “totals”');
    const word = await owner('team', 'on', 'it');
    expect([word.code, word.err]).toEqual([2, expect.stringContaining('inside its own session')]);
    expect((await owner('team', '--team', 'nope')).code).toBe(1);
  });

  test('off: refused for everyone, and no session hears of its team', async () => {
    setSettings(db, { teams: 'off' });
    try {
      for (const r of [await owner('team', 'list'), await as(lead, 'team')]) {
        expect([r.code, r.err]).toEqual([1, expect.stringContaining('teams are off')]);
      }
      const start = await said(lead, 'SessionStart', 'session-start', { source: 'resume' });
      expect(start.out).not.toContain('in the team');
    } finally {
      resetSettings(db, ['teams']);
    }
  });

  test('ends it: its sessions run on, in no team', async () => {
    expect((await owner('team', 'dissolve', '--team', 'Checkout')).out).toContain(
      'Ended “Checkout”',
    );
    expect(memberNow(db, lead.id)).toBeNull();
    expect(getHosted(db, lead.id)?.state).toBe('running');
    expect((await owner('team', 'list')).out).toContain('No teams.');
  });
});
