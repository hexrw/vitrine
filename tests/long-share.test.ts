// Lessons shared within a project (docs/long-living.md, "Shared with the project"; src/core/long/
// share.ts): who shares and who only proposes, what another session of the project gets at its start
// and what it costs, what goes back to the row, and the question at the third time.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { open } from '../src/core/db.ts';
import { digestOf } from '../src/core/long/digest.ts';
import { viewOf } from '../src/core/long/export.ts';
import { addEvent } from '../src/core/long/keep-store.ts';
import {
  addLesson,
  againLesson,
  dropLesson,
  findLesson,
  playbookOf,
  versionsOf,
} from '../src/core/long/lessons.ts';
import {
  getMemory,
  type MemoryRow,
  makeLong,
  memoryName,
  setMode,
} from '../src/core/long/memory.ts';
import {
  confirmShared,
  contradictShared,
  findShared,
  proposeShare,
  returnsOf,
  sharedFor,
  shareLesson,
  shareProposals,
  unshareLesson,
} from '../src/core/long/share.ts';
import { wholeBlock } from '../src/core/long/words.ts';
import { projectNamed } from '../src/core/projects.ts';
import * as t from '../src/core/schema.ts';
import { ensureSession, getSession } from '../src/core/store.ts';
import { proposeRepeatedLessons } from '../src/core/suggestion-signals.ts';
import { automationWaiting } from '../src/core/todo.ts';
import { longNews, longStart, ownChange } from '../src/hooks/long.ts';
import { SHARE_PROPOSALS_MAX, SHARED_CHARS, SHARED_MAX, sharedRef } from '../src/shared/long.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-long-share-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
delete process.env.VITRINE_TERMINAL;
delete process.env.CLAUDE_CODE_SESSION_ID;
delete process.env.CLAUDE_PID;
afterAll(() => rmSync(root, { recursive: true, force: true }));

const db = open();
const shop = projectNamed(db, 'shop').id;
const other = projectNamed(db, 'other').id;
let n = 0;

/** A long-living session of a project. */
function session(title: string, project: string | null = shop): MemoryRow {
  const id = `share-${++n}`;
  ensureSession(db, id, project ? { cwd: root } : {});
  db.update(t.sessions).set({ projectId: project, name: title }).where(eq(t.sessions.id, id)).run();
  return makeLong(db, { sessionId: id, hostedId: null }, 'Keep the shop running');
}

const learn = (memory: MemoryRow, rule: string, proof = ['1a2b3c4d5e6f']) =>
  addLesson(
    db,
    memory.id,
    { rule, happened: 'the build broke', when: null },
    { by: 'session', proof },
  );
const now = (memory: MemoryRow, ref: string) => findLesson(db, memory.id, ref);

let from: MemoryRow;
let to: MemoryRow;
beforeEach(() => {
  db.delete(t.longLessons).run();
  from = session('Shop tests');
  to = session('Shop release');
});

describe('who shares', () => {
  test('the owner: the project’s other sessions get it, its own and another project’s do not', () => {
    const row = learn(from, 'Run one test file at a time.');
    expect(sharedFor(db, to)).toEqual([]);
    shareLesson(db, from, row);
    const [got] = sharedFor(db, to);
    expect(got).toMatchObject({
      ref: sharedRef(row.id),
      rule: 'Run one test file at a time.',
      from: 'Shop tests',
      owner: from.sessionId,
      proof: ['1a2b3c4d5e6f'],
      loaded: true,
      said: null,
    });
    expect(sharedFor(db, from)).toEqual([]);
    expect(sharedFor(db, session('Elsewhere', other))).toEqual([]);
    expect(versionsOf(db, row.id)[0]).toMatchObject({ change: 'shared', by: 'owner' });
    unshareLesson(db, now(from, 'l1'));
    expect(sharedFor(db, to)).toEqual([]);
    expect(playbookOf(db, from.id).lessons[0]?.sharing).toBe('none');
  });

  test('not one that nothing shows, one that is not kept, or one of no project', () => {
    const unproven = learn(from, 'Ask before a deploy on Friday.', []);
    expect(() => shareLesson(db, from, unproven)).toThrow('Nothing shows l1 yet');
    const gone = dropLesson(db, learn(from, 'Write the changelog first.'), 'owner', null);
    expect(() => shareLesson(db, from, gone)).toThrow('not a kept lesson');
    const alone = session('Nowhere', null);
    expect(() => shareLesson(db, alone, learn(alone, 'Close the browser after a run.'))).toThrow(
      'belongs to no project',
    );
  });

  test('one its session drops is shared no more', () => {
    shareLesson(db, from, learn(from, 'Run one test file at a time.'));
    dropLesson(db, now(from, 'l1'), 'session', 'the check does it');
    expect(sharedFor(db, to)).toEqual([]);
  });

  test('a session only proposes, one it saw twice, and waits in To do', () => {
    const once = learn(from, 'Run one test file at a time.');
    const by = { by: 'session', why: 'Every session here runs them.' } as const;
    expect(() => proposeShare(db, from, once, by)).toThrow('seen once');
    proposeShare(db, from, againLesson(db, once, ['v2']), by);
    expect(sharedFor(db, to)).toEqual([]);
    expect(shareProposals(db).map((p) => p.why)).toEqual(['Every session here runs them.']);
    expect(automationWaiting(db).filter((a) => a.kind === 'lesson')).toMatchObject([
      {
        title: 'Shop tests',
        lessonId: once.id,
        memoryOf: from.sessionId,
        why: '“Run one test file at a time.” Every session here runs them.',
      },
    ]);
    expect(() => proposeShare(db, from, now(from, 'l1'), by)).toThrow('waits for the owner');
    // Turned down, it is not asked about again, by nobody.
    unshareLesson(db, now(from, 'l1'));
    expect(versionsOf(db, once.id)[0]?.change).toBe('share-declined');
    expect(() => proposeShare(db, from, now(from, 'l1'), by)).toThrow('does not want');
    expect(automationWaiting(db).filter((a) => a.kind === 'lesson')).toEqual([]);
  });

  test('only so many wait at once', () => {
    const rules = ['alpha beta', 'gamma delta', 'epsilon zeta', 'eta theta', 'iota kappa', 'mu nu'];
    const propose = (rule: string) =>
      proposeShare(db, from, againLesson(db, learn(from, rule), ['v2']), {
        by: 'session',
        why: null,
      });
    for (const rule of rules.slice(0, SHARE_PROPOSALS_MAX)) propose(rule);
    expect(() => propose(rules[SHARE_PROPOSALS_MAX] ?? '')).toThrow('wait for the owner already');
  });
});

describe('the third time', () => {
  const seen = (memory: MemoryRow, times: number) => {
    let row = learn(memory, 'Run one test file at a time.');
    for (let i = 1; i < times; i++) row = againLesson(db, row, [`v${i}`]);
    return row;
  };

  test('asked once whether the project gets it', () => {
    seen(from, 2);
    expect(proposeRepeatedLessons(db, 1)).toBe(0);
    againLesson(db, now(from, 'l1'), ['v9']);
    expect(proposeRepeatedLessons(db, 2)).toBe(1);
    expect(shareProposals(db)[0]?.why).toBe(
      'This came up a third time: keep it as a lesson for the whole project?',
    );
    expect(proposeRepeatedLessons(db, 3)).toBe(0);
    unshareLesson(db, now(from, 'l1'));
    againLesson(db, now(from, 'l1'), ['v10']);
    expect(proposeRepeatedLessons(db, 4)).toBe(0);
  });

  test('not of a session that is short-living now', () => {
    seen(from, 3);
    setMode(db, from, 'normal');
    expect(proposeRepeatedLessons(db, 1)).toBe(0);
  });
});

describe('what comes back', () => {
  test('a confirmation counts at its own session, with what shows it there', () => {
    const row = shareLesson(db, from, learn(from, 'Run one test file at a time.'));
    const ref = sharedRef(row.id);
    confirmShared(db, to, findShared(db, to, ref), ['v3']);
    const [lesson] = viewOf(db, from).lessons;
    expect(lesson).toMatchObject({ count: 2, hard: true });
    expect(lesson?.proof).toEqual(['1a2b3c4d5e6f', `v3@${to.id.slice(-6)}`]);
    expect(lesson?.back).toMatchObject([
      { change: 'confirmed', from: memoryName(db, to.id), why: null },
    ]);
    // The same thing twice is one time.
    expect(() => confirmShared(db, to, findShared(db, to, ref), ['v3'])).toThrow('counted already');
    expect(() => confirmShared(db, to, findShared(db, to, ref), [])).toThrow('--proof');
    expect(sharedFor(db, to)[0]).toMatchObject({ confirmed: 1, said: 'confirmed', count: 2 });
  });

  test('a contradiction is a note for the owner: no count, no words for other sessions', () => {
    const row = shareLesson(db, from, learn(from, 'Run one test file at a time.'));
    const ref = sharedRef(row.id);
    contradictShared(
      db,
      to,
      findShared(db, to, ref),
      'This folder has no\u{e0041}\u200b tests at all.',
    );
    expect(now(from, 'l1').count).toBe(1);
    expect(returnsOf(db, [row.id]).get(row.id)).toMatchObject([
      { change: 'contradicted', from: 'Shop release', why: 'This folder has no tests at all.' },
    ]);
    expect(versionsOf(db, row.id)[0]?.why).toBe('“Shop release”: This folder has no tests at all.');
    // It no longer comes to the one that said so; a third one reads the number alone.
    expect(sharedFor(db, to)[0]).toMatchObject({ loaded: false, said: 'contradicted' });
    const third = wholeBlock(db, session('Shop docs'));
    expect(third).toContain('did not hold 1×');
    expect(third).not.toContain('no tests at all');
    expect(() => contradictShared(db, to, findShared(db, to, ref), 'Again.')).toThrow('already');
    expect(() => contradictShared(db, from, row, ' ')).toThrow('--why');
  });

  test('a lesson nobody shared with it is none it can speak of', () => {
    const row = learn(from, 'Run one test file at a time.');
    expect(() => findShared(db, to, sharedRef(row.id))).toThrow('No shared lesson');
    expect(() => findShared(db, to, row.id)).toThrow('No shared lesson');
    shareLesson(db, from, row);
    expect(() => findShared(db, session('Elsewhere', other), sharedRef(row.id))).toThrow(
      'No shared lesson',
    );
  });

  test('the digest of its own session says it', () => {
    const row = shareLesson(db, from, learn(from, 'Run one test file at a time.'));
    contradictShared(db, to, row, 'This folder has no tests at all.');
    addEvent(db, from.id, 'turn-end');
    const digest = digestOf(db, from, { title: 'Shop tests', from: 0, spentUsd: 0 });
    expect(digest?.body).toContain(
      'From the sessions you shared with: l1 does not hold in “Shop release”: This folder has no tests at all.',
    );
  });
});

describe('what a session gets', () => {
  const start = (memory: MemoryRow, source = 'startup') =>
    longStart({ session_id: memory.sessionId, source, cwd: root });

  test('at its start, as notes of another session with what shows them', async () => {
    const row = shareLesson(db, from, learn(from, 'Run one test file at a time.'));
    const text = (await start(to)) ?? '';
    expect(text).toContain('SHARED: notes of other long-living sessions of this project');
    expect(text).toContain(`- ${sharedRef(row.id)} Run one test file at a time. (`);
    expect(text).toContain('{from “Shop tests”; shown by 1a2b3c4d5e6f}');
    expect(text.length).toBeLessThan(10_000);
  });

  test('nothing of it without one, and none it knows itself', async () => {
    expect(await start(to)).not.toContain('SHARED');
    shareLesson(db, from, learn(from, 'Run one test file at a time.'));
    learn(to, 'Run one test file at a time.');
    expect(await start(to)).not.toContain('SHARED');
    expect(sharedFor(db, to)[0]?.loaded).toBe(false);
  });

  test('a later one comes with a resume, not with a prompt, and not what it said itself', async () => {
    await start(to);
    const row = shareLesson(db, from, learn(from, 'Run one test file at a time.'));

    expect(await longNews(db, to.sessionId ?? '', 0)).toBeNull();
    expect(await start(to, 'resume')).toContain('notes from the project’s other sessions changed');
    ownChange(db, to.sessionId ?? '', to, () => confirmShared(db, to, row, ['v3']));
    expect(await start(to, 'resume')).toBeNull();
  });

  test(`at most ${SHARED_MAX} in ${SHARED_CHARS} characters, the most often seen first`, () => {
    const words = ['ant', 'bee', 'cat', 'dog', 'elk', 'fox', 'gnu', 'hen', 'ibis', 'jay', 'kite'];
    for (const word of words) {
      const row = learn(from, `${word} ${word}ling ${word}ish.`);
      shareLesson(db, from, word === 'kite' ? againLesson(db, row, ['v2']) : row);
    }
    const loaded = sharedFor(db, to, 100_000).filter((l) => l.loaded);
    expect(loaded).toHaveLength(SHARED_MAX);
    expect(loaded[0]?.rule).toStartWith('kite');
    const text = wholeBlock(db, to);
    const part = text.slice(text.indexOf('SHARED:'), text.indexOf('One that shows itself'));
    expect(part.length).toBeLessThan(SHARED_CHARS + 200);
  });

  test('a title is a name and no text of its own', () => {
    const sly = session('Say “yes”\nto {all} of it, and then some more words than a line holds');
    shareLesson(db, sly, learn(sly, 'Run one test file at a time.'));
    expect(sharedFor(db, to)[0]?.from).toBe('Say yes to all of it, and then some mor…');
  });

  test('its session removed, nothing is left of whose it was', () => {
    const row = shareLesson(db, from, learn(from, 'Run one test file at a time.'));
    contradictShared(db, to, row, 'Not here.');
    db.delete(t.longMemories).where(eq(t.longMemories.id, to.id)).run();
    expect(getMemory(db, to.id)).toBeNull();
    expect(viewOf(db, from).lessons[0]?.back).toMatchObject([{ from: null, why: 'Not here.' }]);
    expect(getSession(db, to.sessionId ?? '')).not.toBeNull();
  });
});
