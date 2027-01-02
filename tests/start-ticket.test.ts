// The ticket a session was started for (docs/tickets-board.md; src/core/tickets/start-ticket.ts):
// shown on its row at once, its own as soon as its Claude session is known, over a key its name or
// folder only looks like, never over one somebody set, and only once.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getWorkItem } from '../src/core/browse.ts';
import { open } from '../src/core/db.ts';
import { createHosted, toHosted, updateHosted } from '../src/core/hosted.ts';
import { withBoardFacts } from '../src/core/hosted-rows.ts';
import { HOST } from '../src/core/paths.ts';
import { workItemRemoved } from '../src/core/removed.ts';
import type { WakePayload } from '../src/core/schedule.ts';
import { wakePayload } from '../src/core/schedule-store.ts';
import * as t from '../src/core/schema.ts';
import { forgetLive, syncLive } from '../src/core/sessions.ts';
import { ensureSession, listSessions, setSession } from '../src/core/store.ts';
import { newSessionPrompt, ticketOf, ticketPromptOf } from '../src/core/ticket-start.ts';
import { giveStartTickets, keepStartTicket } from '../src/core/tickets/start-ticket.ts';
import { worktreeNameOf } from '../src/shared/start-where.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-start-ticket-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const db = open();
afterAll(() => {
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

const SHOP = '0190a000-0000-7000-8000-000000000001';
const CLAUDE = 'c0ffee00-0000-4000-8000-000000000001';
const FOLDER = '/srv/work/shop';
const ISSUE = {
  key: '#12',
  title: 'Invoices as CSV',
  url: 'https://github.com/example/shop/issues/12',
};

beforeEach(() => {
  db.sqlite.exec(
    `DELETE FROM start_tickets; DELETE FROM hosted_sessions; DELETE FROM sessions;
     DELETE FROM work_items; DELETE FROM removed_work_items; DELETE FROM projects;`,
  );
  rmSync(join(root, 'claude'), { recursive: true, force: true });
  forgetLive();
  db.insert(t.projects)
    .values({
      id: SHOP,
      name: 'shop',
      forge: 'github',
      forgeHost: 'github.com',
      repoPath: 'example/shop',
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
  db.insert(t.projectRoots)
    .values({
      host: HOST,
      path: FOLDER,
      projectId: SHOP,
      worktree: false,
      createdAt: 1,
    })
    .onConflictDoNothing()
    .run();
});

/** A session just started, in the folder; its Claude session is not known yet. */
const started = (cwd = FOLDER, title: string | null = null) =>
  createHosted(db, { cwd, title, origin: 'new', state: 'running' });

/** Claude Code is up: the daemon learnt its id, and its live file names it. */
function claudeIsUp(hostedId: string, cwd = FOLDER, name: string | null = null, id = CLAUDE): void {
  updateHosted(db, hostedId, { claudeSessionId: id });
  const dir = join(root, 'claude', 'sessions');
  mkdirSync(dir, { recursive: true });
  const live = { sessionId: id, pid: process.pid, name, cwd, status: 'idle', updatedAt: 5 };
  writeFileSync(join(dir, `${process.pid}.json`), JSON.stringify(live));
  forgetLive();
}

const ticketsOn = (hostedId: string) => {
  const row = db
    .select()
    .from(t.hostedSessions)
    .all()
    .find((r) => r.id === hostedId);
  return row ? withBoardFacts(db, [toHosted(row)], Date.now(), () => new Map())[0]?.tickets : null;
};
/** Its own ticket as its card has it: the key and where it links to. */
const own = (id = CLAUDE) =>
  listSessions(db, { ids: [id] })[0]
    ?.workItems?.filter((w) => w.link.main)
    .map((w) => [w.key, w.url, w.title]);
const items = () =>
  db
    .select({ ref: t.workItems.ref })
    .from(t.workItems)
    .all()
    .map((w) => w.ref);

describe('a session started from #12', () => {
  test('has it on its row before its Claude session is known', () => {
    const made = started();
    keepStartTicket(db, made.id, ISSUE);
    expect(ticketsOn(made.id)).toEqual(['#12']);
    expect(items()).toEqual([]);
  });

  test('has it as its own on its card and on the ticket’s page once Claude is up', () => {
    const made = started();
    keepStartTicket(db, made.id, ISSUE);
    claudeIsUp(made.id);
    expect(syncLive(db)).toBe(true);
    expect(own()).toEqual([['#12', ISSUE.url, ISSUE.title]]);
    expect(ticketsOn(made.id)).toEqual(['#12']);
    const item = db.select().from(t.workItems).get();
    expect(getWorkItem(db, item?.id ?? '')?.workedBy.map((s) => s.id)).toEqual([CLAUDE]);
    expect(syncLive(db)).toBe(false);
  });

  test('gets it when its row was there before its record knew it', () => {
    const made = started();
    keepStartTicket(db, made.id, ISSUE);
    ensureSession(db, CLAUDE, { cwd: FOLDER });
    expect(own()).toEqual([]);
    claudeIsUp(made.id);
    expect(syncLive(db)).toBe(true);
    expect(own()).toEqual([['#12', ISSUE.url, ISSUE.title]]);
  });

  test('gets it from a command of its own that comes before the mirror', () => {
    const made = started();
    keepStartTicket(db, made.id, ISSUE);
    updateHosted(db, made.id, { claudeSessionId: CLAUDE });
    ensureSession(db, CLAUDE, { cwd: FOLDER });
    expect(own()).toEqual([['#12', ISSUE.url, ISSUE.title]]);
  });

  test('a resumed one, known from the start, has it at once', () => {
    ensureSession(db, CLAUDE, { cwd: FOLDER });
    const made = started();
    updateHosted(db, made.id, { claudeSessionId: CLAUDE });
    keepStartTicket(db, made.id, ISSUE);
    expect(own()).toEqual([['#12', ISSUE.url, ISSUE.title]]);
  });

  test('wins over the key its folder looks like, and that key leaves nothing behind', () => {
    const cwd = `${FOLDER}/.claude/worktrees/${worktreeNameOf('Issue #12')}`;
    expect(cwd).toEndWith('/issue-12');
    const made = started(cwd);
    expect(ticketsOn(made.id)).toEqual(['ISSUE-12']);
    keepStartTicket(db, made.id, ISSUE);
    expect(ticketsOn(made.id)).toEqual(['#12']);
    // Its row comes first and reads the folder; then its record knows it.
    ensureSession(db, CLAUDE, { cwd });
    expect(own()).toEqual([['ISSUE-12', null, null]]);
    claudeIsUp(made.id, cwd);
    syncLive(db);
    expect(own()).toEqual([['#12', ISSUE.url, ISSUE.title]]);
    expect(ticketsOn(made.id)).toEqual(['#12']);
    expect(items()).toEqual(['github.com/example/shop#12']);
  });

  test('started outside the repository, the issue is still that repository’s', () => {
    const made = started('/srv/work/notes');
    keepStartTicket(db, made.id, ISSUE);
    claudeIsUp(made.id, '/srv/work/notes');
    syncLive(db);
    expect(own()).toEqual([['#12', ISSUE.url, ISSUE.title]]);
    expect(ticketsOn(made.id)).toEqual(['#12']);
  });
});

describe('a session started from PRJ-12', () => {
  const PRJ = {
    key: 'PRJ-12',
    title: 'Refunds',
    url: 'https://example.atlassian.net/browse/PRJ-12',
  };

  test('has it, and its site, which nothing knew before', () => {
    const made = started();
    keepStartTicket(db, made.id, PRJ);
    claudeIsUp(made.id);
    syncLive(db);
    expect(own()).toEqual([['PRJ-12', PRJ.url, 'Refunds']]);
    expect(db.select().from(t.workItems).get()).toMatchObject({
      tracker: 'jira',
      host: 'example.atlassian.net',
    });
  });

  test('an address of another ticket is not taken for its own', () => {
    const made = started();
    keepStartTicket(db, made.id, { ...PRJ, url: 'https://example.atlassian.net/browse/PRJ-9' });
    claudeIsUp(made.id);
    syncLive(db);
    expect(own()).toEqual([['PRJ-12', null, null]]);
  });

  test('a key typed small, or an address in its place, is the same ticket', () => {
    for (const [key, id] of [
      ['prj-12', CLAUDE],
      [PRJ.url, CLAUDE.replace(/1$/, '2')],
    ] as const) {
      const made = started();
      keepStartTicket(db, made.id, { key });
      updateHosted(db, made.id, { claudeSessionId: id });
      ensureSession(db, id, { cwd: FOLDER });
      expect(own(id)?.map(([name]) => name)).toEqual(['PRJ-12']);
    }
  });
});

describe('what the owner sets stays', () => {
  test('one set before the start’s ticket could be given', () => {
    const made = started();
    keepStartTicket(db, made.id, ISSUE);
    ensureSession(db, CLAUDE, { cwd: FOLDER });
    setSession(db, CLAUDE, { ticket: 'PRJ-7' });
    claudeIsUp(made.id);
    syncLive(db);
    expect(own()?.map(([key]) => key)).toEqual(['PRJ-7']);
    expect(ticketsOn(made.id)).toEqual(['PRJ-7']);
    // Done with: it does not come back when that one is taken away.
    setSession(db, CLAUDE, { ticket: null });
    syncLive(db);
    expect(own()).toEqual([]);
  });

  test('one set after, or none at all', () => {
    const made = started();
    keepStartTicket(db, made.id, ISSUE);
    claudeIsUp(made.id);
    syncLive(db);
    setSession(db, CLAUDE, { ticket: null });
    expect(giveStartTickets(db)).toEqual([]);
    syncLive(db);
    expect(own()).toEqual([]);
  });
});

test('a number named alone is the issue of the folder’s repository, whichever was updated last', () => {
  const issue = (repo: string, title: string, updatedAt: number) =>
    db
      .insert(t.workItems)
      .values({
        id: repo,
        ref: `github.com/${repo}#12`,
        tracker: 'github',
        host: 'github.com',
        scope: repo,
        key: '#12',
        number: 12,
        title,
        url: `https://github.com/${repo}/issues/12`,
        createdAt: 1,
        updatedAt,
      })
      .run();
  issue('example/shop', ISSUE.title, 1);
  issue('example/other', 'Another one', 2);
  expect(ticketOf(db, '#12', FOLDER)).toEqual(ISSUE);
  // In a folder of no known repository, and with no folder, it stays a number.
  for (const cwd of ['/srv/work/loose', null, undefined]) {
    expect(ticketOf(db, '#12', cwd)).toEqual({ key: '#12', title: null, url: null });
  }
  // What the caller gave stays as given.
  expect(ticketOf(db, { ...ISSUE, title: null }, FOLDER)).toEqual({ ...ISSUE, title: null });
  const asked = { typed: null, resume: null, ticket: '#12' };
  expect(newSessionPrompt(db, { ...asked, cwd: FOLDER })).toContain(
    `#12: “${ISSUE.title}”. Read the ticket first (${ISSUE.url})`,
  );
  expect(newSessionPrompt(db, asked)).toStartWith('Start work on #12. Read the ticket first. ');
  expect(ticketPromptOf(db, '#12', FOLDER)?.title).toBe(ISSUE.title);
  expect(ticketPromptOf(db, '#12')?.title).toBeNull();
  // The session's own ticket is that one.
  const made = started();
  keepStartTicket(db, made.id, ticketOf(db, '#12', FOLDER));
  claudeIsUp(made.id);
  syncLive(db);
  expect(own()).toEqual([['#12', ISSUE.url, ISSUE.title]]);
});

test('a ticket removed for good comes back when a session is started for it', () => {
  db.insert(t.removedWorkItems)
    .values({ ref: 'github.com/example/shop#12', key: '#12', tracker: 'github', removedAt: 1 })
    .run();
  const made = started();
  keepStartTicket(db, made.id, ISSUE);
  claudeIsUp(made.id);
  syncLive(db);
  expect(own()?.map(([key]) => key)).toEqual(['#12']);
  expect(workItemRemoved(db, 'github.com/example/shop#12')).toBe(false);
});

test('a start without a ticket keeps nothing', () => {
  const made = started();
  for (const none of [null, undefined, { key: ' ' }]) keepStartTicket(db, made.id, none);
  keepStartTicket(db, made.id, ticketOf(db, null));
  expect(db.select().from(t.startTickets).all()).toEqual([]);
});

test('a start held for the plan’s limits carries its ticket, and one held before reads as it was', () => {
  const start = {
    cwd: FOLDER,
    title: null,
    prompt: 'Start work on #12',
    resume: null,
    model: null,
    backing: 'terminal',
    team: null,
  } as const;
  const read = (held: WakePayload['start']) =>
    wakePayload({
      payload: JSON.stringify({ as: 'start', by: 'session', sleeps: false, start: held }),
    }).start;
  expect(read({ ...start, ticket: ISSUE })).toEqual({ ...start, ticket: ISSUE });
  expect(read(start)).toEqual(start);
});
