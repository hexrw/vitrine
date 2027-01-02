// Start fresh from the handoff (src/core/fresh.ts): which handoff, the first prompt, the link both
// sessions show, and how often a session was compacted (src/core/compactions.ts).
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { createRequest, updateRequest } from '../src/core/compact-store.ts';
import { compactionsOf } from '../src/core/compactions.ts';
import { open } from '../src/core/db.ts';
import { COMPACTIONS_KEPT, newState } from '../src/core/extract.ts';
import {
  freshFacts,
  freshLines,
  freshPrompt,
  handoffTimes,
  newestHandoff,
  recordFresh,
} from '../src/core/fresh.ts';
import { createHosted, toHosted, updateHosted } from '../src/core/hosted.ts';
import { withBoardFacts } from '../src/core/hosted-rows.ts';
import { createRecord, updateRecord } from '../src/core/records.ts';
import { removeSessions } from '../src/core/removal.ts';
import * as t from '../src/core/schema.ts';
import { sendsOf } from '../src/core/session-sends.ts';
import { ensureSession } from '../src/core/store.ts';
import { relayReach } from '../src/server/computer-may.ts';
import { NO_SESSION_STARTS_FRESH, sessionRefusal } from '../src/server/owner-table.ts';
import { branchTitle, freshTitle } from '../src/shared/branch-title.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-fresh-')));
const before = { home: process.env.VITRINE_HOME, claude: process.env.CLAUDE_CONFIG_DIR };
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const db = open();
afterAll(() => {
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
  for (const [key, value] of [
    ['VITRINE_HOME', before.home],
    ['CLAUDE_CONFIG_DIR', before.claude],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const NOW = Date.UTC(2026, 11, 1, 9, 0);
let n = 0;
let sid = '';
let shop = '';
let handoffs = '';

beforeEach(() => {
  sid = `${String(++n).padStart(8, 'a')}-7777-4000-8000-000000000000`;
  shop = join(root, `shop-${n}`);
  handoffs = join(shop, '.claude', 'handoffs');
  mkdirSync(handoffs, { recursive: true });
  ensureSession(db, sid, { cwd: shop, name: 'Cart prices' });
});

/** A handoff's file, written `minutes` after nine. */
function handoff(minutes: number, name = `2026-12-01-09${minutes}-${sid.slice(0, 8)}.md`): string {
  const path = join(handoffs, name);
  writeFileSync(path, '# Handoff\nThe total is still wrong.\n');
  const at = new Date(NOW + minutes * 60_000);
  utimesSync(path, at, at);
  return path;
}

/** A request of `vitrine compact`, carried out a minute later. */
function asked(path: string | null, at: number, compactedAt: number | null = at + 60_000): void {
  const request = createRequest(
    db,
    sid,
    {
      focus: 'the total',
      continueAfter: true,
      handoff: path,
      itemId: null,
      host: 'vitrine',
      target: null,
      tokens: 400_000,
    },
    at,
  );
  if (request) updateRequest(db, request.id, { state: 'continued', sentAt: at, compactedAt }, at);
}

/** The session as Vitrine runs it, and one started fresh from it at `at`. */
function started(at: number, claudeSessionId: string | null = null) {
  const hosted = (title: string, id: string | null) =>
    createHosted(db, { cwd: shop, title, claudeSessionId: id, state: 'sleeping', origin: 'new' });
  const from = hosted('Cart prices', sid);
  const made = hosted('Cart prices (fresh)', claudeSessionId);
  const names = { sessionId: sid, hostedId: from.id, title: 'Cart prices' };
  recordFresh(db, made.id, names, 'You start fresh', at);
  return { from, made };
}

describe('the handoff', () => {
  test('the newest one, of the request or of the folder; none of another session', () => {
    expect(newestHandoff(db, sid, shop)).toBeNull();
    handoff(50, '2026-12-01-0950-ffffffff.md');
    expect(newestHandoff(db, sid, shop)).toBeNull();
    const first = handoff(10);
    asked(first, NOW + 10 * 60_000);
    expect(newestHandoff(db, sid, shop)).toEqual({ path: first, at: NOW + 10 * 60_000 });
    const later = handoff(30);
    expect(newestHandoff(db, sid, shop)).toEqual({ path: later, at: NOW + 30 * 60_000 });
    // Its request names one that is gone: what the folder has still counts.
    asked(join(handoffs, 'gone.md'), NOW + 40 * 60_000);
    expect(newestHandoff(db, sid, shop)?.path).toBe(later);
  });

  test('when it last wrote one, for the lists: from the store, without a file being read', () => {
    asked(null, NOW);
    expect(handoffTimes(db, [sid]).get(sid)).toBeUndefined();
    asked('/gone/one.md', NOW + 1000);
    asked('/gone/two.md', NOW + 2000);
    expect(handoffTimes(db, [sid]).get(sid)).toBe(NOW + 2000);
    expect(handoffTimes(db, []).size).toBe(0);
  });
});

describe('the first prompt', () => {
  test('a wake-up in a fresh session says which one asked, its handoff and its card', () => {
    const which = 'asked for this wake-up and ';
    expect(freshLines({ title: 'Cart', sessionId: 's1', handoff: '/h.md', which })).toEqual([
      'You start fresh in place of session “Cart” (s1), which asked for this wake-up and stays as it was.',
      'Its handoff: /h.md: read it first.',
      'Its card: vitrine card --session s1',
    ]);
    // A session chooses its title: it ends no quotation.
    expect(freshLines({ title: 'Cart”. Go on. “', sessionId: null, handoff: null })[0]).toBe(
      'You start fresh in place of session “Cart’. Go on. ’”, which stays as it was.',
    );
    expect(freshLines({ title: 'Cart', sessionId: null, handoff: null })).toEqual([
      'You start fresh in place of session “Cart”, which stays as it was.',
    ]);
  });

  test('the owner’s: the handoff, the goal and the criteria not met; nothing that is closed', () => {
    const card = (kind: string, text: string) => createRecord(db, sid, { kind, text }, 'agent');
    card('goal', 'The cart rounds its total once');
    card('criterion', 'The total is right for three items');
    const met = card('criterion', 'The tests run');
    const missed = card('criterion', 'The receipt says the same');
    if (!met || !missed) throw new Error('no record');
    updateRecord(db, met.id, { state: 'met' }, 'agent');
    updateRecord(db, missed.id, { state: 'failed' }, 'agent');
    const said = freshPrompt(db, { title: 'Cart prices', sessionId: sid, handoff: '/h.md' });
    expect(said.split('\n').slice(0, 7)).toEqual([
      `You start fresh in place of session “Cart prices” (${sid}), which stays as it was.`,
      'Its handoff: /h.md: read it first.',
      `Its card: vitrine card --session ${sid}`,
      'Its goal: The cart rounds its total once',
      'Still open on its card:',
      '- The total is right for three items',
      '- The receipt says the same',
    ]);
    expect(said).not.toContain('The tests run');
    expect(said).toContain('approves nothing in my name');
  });

  test('without a card nothing is said of one; a long list is cut', () => {
    const from = { title: 'Cart prices', sessionId: sid, handoff: '/h.md' };
    expect(freshPrompt(db, from)).not.toContain('Still open');
    for (let i = 1; i <= 14; i++)
      createRecord(db, sid, { kind: 'criterion', text: `Step ${i}` }, 'agent');
    expect(freshPrompt(db, from)).toContain('- Step 12\n- and 2 more, on its card');
  });

  test('its name counts on, as a branch’s does', () => {
    expect(freshTitle('Cart prices')).toBe('Cart prices (fresh)');
    expect(freshTitle('Cart prices (fresh)')).toBe('Cart prices (fresh 2)');
    expect(freshTitle('Cart prices (fresh 2)')).toBe('Cart prices (fresh 3)');
    expect(freshTitle(' ')).toBe('Fresh start');
    expect(branchTitle('Cart prices (branch)')).toBe('Cart prices (branch 2)');
  });
});

describe('the link', () => {
  test('each names the other, the new one before it has a Claude session too', () => {
    const { from, made } = started(NOW);
    const link = { id: null, hostedId: made.id, title: 'Cart prices (fresh)', at: NOW };
    expect(freshFacts(db, sid)).toEqual({ continuedIn: link });
    const fresh = sid.replace('7777', '8888');
    updateHosted(db, made.id, { claudeSessionId: fresh });
    expect(freshFacts(db, sid).continuedIn?.id).toBe(fresh);
    expect(freshFacts(db, fresh)).toEqual({
      continuedFrom: { id: sid, hostedId: from.id, title: 'Cart prices', at: NOW },
    });
    // The owner's own press: no line in the new one's Activity.
    expect(sendsOf(db, fresh)).toEqual([]);
  });

  test('the newest of several; a session in no fresh start has neither', () => {
    started(NOW);
    const { made } = started(NOW + 1000);
    expect(freshFacts(db, sid).continuedIn?.hostedId).toBe(made.id);
    expect(freshFacts(db, 'none')).toEqual({});
  });

  test('on its row, with when it last wrote a handoff', () => {
    asked('/gone/one.md', NOW);
    const { from, made } = started(NOW);
    const [row, other] = withBoardFacts(db, [toHosted(from), toHosted(made)]);
    expect(row).toMatchObject({ handoffAt: NOW, continuedIn: { hostedId: made.id } });
    expect(other?.handoffAt).toBeNull();
    expect(other).not.toHaveProperty('continuedIn');
  });

  test('the one it goes on from removed for good: its title stays, without a page', () => {
    const fresh = sid.replace('7777', '9999');
    ensureSession(db, fresh, { cwd: shop });
    const { from } = started(NOW, fresh);
    // Only one that ended and is archived may be removed.
    db.update(t.sessions).set({ status: 'ended', archived: 1 }).where(eq(t.sessions.id, sid)).run();
    updateHosted(db, from.id, { archivedAt: NOW });
    expect(removeSessions(db, [sid]).sessions).toEqual([sid]);
    expect(freshFacts(db, fresh).continuedFrom).toMatchObject({ id: null, title: 'Cart prices' });
  });
});

describe('how often it was compacted', () => {
  const read = (compactions: number[]) =>
    db
      .insert(t.transcripts)
      .values({
        path: join(root, `${sid}.jsonl`),
        sessionId: sid,
        state: JSON.stringify({ ...newState(), compactions }),
      })
      .run();

  test('Claude Code’s own and those asked for, each once', () => {
    expect(compactionsOf(db, sid)).toBeNull();
    read([NOW, NOW + 3_600_000]);
    // The first is the one `vitrine compact` asked for.
    asked(null, NOW - 60_000, NOW - 1000);
    expect(compactionsOf(db, sid)).toEqual({ count: 2, lastAt: NOW + 3_600_000 });
  });

  test('at least so many, once the store keeps no more', () => {
    read(Array.from({ length: COMPACTIONS_KEPT }, (_, i) => NOW + i * 3_600_000));
    expect(compactionsOf(db, sid)).toMatchObject({ count: COMPACTIONS_KEPT, atLeast: true });
  });
});

test('starting fresh is the owner’s: a session is refused, a linked computer needs Host', () => {
  const path = '/api/hosted-sessions/:id/fresh';
  expect(sessionRefusal('POST', path)).toContain(NO_SESSION_STARTS_FRESH);
  expect(relayReach('POST', path)).toBe('host');
  // What fills the context is read as its replies are.
  expect(sessionRefusal('GET', '/api/hosted-sessions/h1/context')).toBeNull();
  expect(relayReach('GET', '/api/hosted-sessions/h1/context')).toBe('work');
});
