// One title per session (src/shared/session-title.ts, docs/web.md "One title"): a session Vitrine
// runs under a title given to it is named by that title wherever the server names it, as the
// Sessions list does: the board and its session page, the Inbox's "about" and sender, To do, the
// search; Claude Code's title when none was given, the folder when neither is there.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import { givenTitles } from '../src/core/given-titles.ts';
import { createHosted } from '../src/core/hosted.ts';
import { listInbox, raiseNotification } from '../src/core/inbox.ts';
import * as store from '../src/core/store.ts';
import { sessionsOf } from '../src/core/todo.ts';
import { givenTitle, sessionTitle } from '../src/shared/session-title.ts';

const root = mkdtempSync(join(tmpdir(), 'vitrine-titles-'));
process.env.VITRINE_HOME = join(root, 'data');
const db = open();

afterAll(() => {
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

const GIVEN = 'c0ffee00-0000-4000-8000-00000000a001';
const CLAUDE_ONLY = 'c0ffee00-0000-4000-8000-00000000a002';
const FOLDER_ONLY = 'c0ffee00-0000-4000-8000-00000000a003';

describe('the rule', () => {
  test('given, else Claude’s, else the folder; a title that is only the folder is none', () => {
    const hosted = { title: 'Ship the parser', cwd: '/srv/parser', origin: 'new' };
    expect(givenTitle(hosted, 'Fix tokenizer bugs')).toBe('Ship the parser');
    expect(givenTitle({ ...hosted, title: 'parser' }, 'Fix tokenizer bugs')).toBeNull();
    expect(givenTitle({ ...hosted, title: '  ' }, null)).toBeNull();
    // A herdr pane title, cut, that Claude's title carries on gives way to it.
    expect(
      givenTitle({ ...hosted, title: 'Fix tok', origin: 'herdr' }, 'Fix tokenizer bugs'),
    ).toBeNull();
    const s = { id: 'abcdef123456', name: 'Fix tokenizer bugs', cwd: '/srv/parser' };
    expect(sessionTitle({ ...s, givenTitle: 'Ship the parser' })).toBe('Ship the parser');
    expect(sessionTitle(s)).toBe('Fix tokenizer bugs');
    expect(sessionTitle({ ...s, name: null })).toBe('parser');
    expect(sessionTitle({ ...s, name: null, cwd: null })).toBe('abcdef12');
  });
});

describe('every place the server names a session', () => {
  test('names it by the title given to it, as the Sessions list does', () => {
    for (const id of [GIVEN, CLAUDE_ONLY, FOLDER_ONLY]) {
      store.ensureSession(db, id, { cwd: '/srv/parser', name: 'Fix tokenizer bugs' });
    }
    store.setSession(db, FOLDER_ONLY, { name: null });
    createHosted(db, {
      cwd: '/srv/parser',
      title: 'Ship the parser',
      state: 'running',
      origin: 'new',
      claudeSessionId: GIVEN,
    });
    // Started without a title: the record holds the folder's name, which is no title.
    createHosted(db, {
      cwd: '/srv/parser',
      title: 'parser',
      state: 'running',
      origin: 'new',
      claudeSessionId: CLAUDE_ONLY,
    });

    expect(givenTitles(db)).toEqual(new Map([[GIVEN, 'Ship the parser']]));
    // The board and the session page.
    const cards = new Map(store.listSessions(db).map((c) => [c.id, c]));
    expect(cards.get(GIVEN)?.givenTitle).toBe('Ship the parser');
    expect(cards.get(CLAUDE_ONLY)?.givenTitle).toBeNull();
    expect(store.getSession(db, GIVEN)?.givenTitle).toBe('Ship the parser');
    const named = (id: string) => {
      const s = store.getSession(db, id);
      return s ? sessionTitle(s) : null;
    };
    expect([named(GIVEN), named(CLAUDE_ONLY), named(FOLDER_ONLY)]).toEqual([
      'Ship the parser',
      'Fix tokenizer bugs',
      'parser',
    ]);

    // The Inbox: what a notification is about, and the session that sent one.
    raiseNotification(
      db,
      { kind: 'note', title: 'Tests pass', about: { type: 'session', id: GIVEN } },
      { from: { by: 'session', sessionId: GIVEN } },
    );
    const [note] = listInbox(db).notifications;
    expect(note?.about?.label).toBe('Ship the parser');
    expect(note?.fromSession?.label).toBe('Ship the parser');

    // To do.
    expect(sessionsOf(db, [GIVEN, CLAUDE_ONLY]).get(GIVEN)?.givenTitle).toBe('Ship the parser');
    expect(sessionsOf(db, [GIVEN, CLAUDE_ONLY]).get(CLAUDE_ONLY)?.givenTitle).toBeNull();
  });
});
