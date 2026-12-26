import { describe, expect, test } from 'bun:test';
import {
  type ChatDrafts,
  DRAFT_DAYS,
  type DraftFile,
  keepDraft,
  levelDraft,
  PREPARED_CHARS,
  PREPARED_MAX,
  type PreparedPrompt,
  parseDrafts,
  parsePrepared,
} from './chat-draft';

const NOW = Date.UTC(2026, 11, 16, 12);
const file: DraftFile = {
  path: '/Users/me/.vitrine/attachments/h1/20261216-120000-abcdefgh.png',
  name: '20261216-120000-abcdefgh.png',
  original: 'mill.png',
  bytes: 70,
};

describe('a chat box draft kept in this browser', () => {
  test('kept per session, read back with its caret and files', () => {
    let all: ChatDrafts = {};
    all = keepDraft(all, 'h1', { text: 'Half a thought', caret: 4, files: [file] }, NOW);
    all = keepDraft(all, 'h2', { text: 'Other', caret: 5, files: [] }, NOW + 1);
    const read = parseDrafts(JSON.stringify(all), NOW + 2);
    expect(read.h1).toEqual({ text: 'Half a thought', caret: 4, files: [file], at: NOW });
    expect(read.h2?.text).toBe('Other');
  });

  test('a file alone is a draft; an empty box (sent or cleared) leaves nothing', () => {
    let all = keepDraft({}, 'h1', { text: '', caret: 0, files: [file] }, NOW);
    expect(Object.keys(all)).toEqual(['h1']);
    all = keepDraft(all, 'h1', { text: '', caret: 0, files: [] }, NOW + 1);
    expect(all).toEqual({});
  });

  test('the caret stays within the text', () => {
    const all = keepDraft({}, 'h1', { text: 'abc', caret: 40, files: [] }, NOW);
    expect(all.h1?.caret).toBe(3);
    const raw = JSON.stringify({ h1: { text: 'abc', caret: -2, files: [], at: NOW } });
    expect(parseDrafts(raw, NOW).h1?.caret).toBe(0);
  });

  test('only the most recently changed are kept', () => {
    let all: ChatDrafts = {};
    for (let n = 0; n < 5; n++) {
      all = keepDraft(all, `h${n}`, { text: `t${n}`, caret: 0, files: [] }, NOW + n, 3);
    }
    expect(Object.keys(all).sort()).toEqual(['h2', 'h3', 'h4']);
  });

  test('an old draft, a malformed one or a malformed file reads as nothing', () => {
    const old = NOW - (DRAFT_DAYS + 1) * 86_400_000;
    const raw = JSON.stringify({
      old: { text: 'old', caret: 0, files: [], at: old },
      bad: 'text',
      files: { text: 'x', caret: 0, files: [{ path: 1 }, file], at: NOW },
    });
    const read = parseDrafts(raw, NOW);
    expect(Object.keys(read)).toEqual(['files']);
    expect(read.files?.files).toEqual([file]);
    expect(parseDrafts('{nope', NOW)).toEqual({});
    expect(parseDrafts('[]', NOW)).toEqual({});
    expect(parseDrafts(null, NOW)).toEqual({});
  });

  test("the Master page's draft keeps the sessions picked with @, and picks alone are a draft", () => {
    const kept = keepDraft(
      {},
      'master',
      { text: 'keep it awake', caret: 4, files: [], picks: ['h1', 'h2'] },
      NOW,
    );
    const back = parseDrafts(JSON.stringify(kept), NOW).master;
    expect(back?.text).toBe('keep it awake');
    expect(back?.caret).toBe(4);
    expect(back?.picks).toEqual(['h1', 'h2']);
    const alone = keepDraft({}, 'master', { text: '', caret: 0, files: [], picks: ['h1'] }, NOW);
    expect(parseDrafts(JSON.stringify(alone), NOW).master?.picks).toEqual(['h1']);
    expect(keepDraft(alone, 'master', { text: '', caret: 0, files: [], picks: [] }, NOW)).toEqual(
      {},
    );
  });

  test('picks that are not names read as none', () => {
    const raw = JSON.stringify({
      master: { text: 'hi', caret: 2, files: [], picks: ['h1', 3, ''], at: NOW },
    });
    expect(parseDrafts(raw, NOW).master?.picks).toEqual(['h1']);
  });
});

describe("a session's prepared prompts, kept with its draft", () => {
  const item = (id: string, text: string, files: DraftFile[] = []): PreparedPrompt => ({
    id,
    text,
    files,
    at: NOW,
  });

  test('kept and read back in their order, with their files, by a reload', () => {
    const prepared = [item('p1', 'First'), item('p2', 'Second', [file])];
    const all = keepDraft({}, 'h1', { text: '', caret: 0, files: [], prepared }, NOW);
    const read = parseDrafts(JSON.stringify(all), NOW + 1);
    expect(read.h1?.prepared).toEqual(prepared);
  });

  test('prepared prompts alone keep the draft; none and an empty box leave nothing', () => {
    let all = keepDraft(
      {},
      'h1',
      { text: '', caret: 0, files: [], prepared: [item('p1', 'A')] },
      NOW,
    );
    expect(Object.keys(all)).toEqual(['h1']);
    expect(all.h1?.text).toBe('');
    all = keepDraft(all, 'h1', { text: '', caret: 0, files: [], prepared: [] }, NOW + 1);
    expect(all).toEqual({});
  });

  test('a draft with no prepared prompts stores no list', () => {
    const all = keepDraft({}, 'h1', { text: 'x', caret: 1, files: [] }, NOW);
    expect('prepared' in (all.h1 ?? {})).toBe(false);
  });

  test('the same lifetime as the draft: untouched for 30 days, gone with it', () => {
    const raw = JSON.stringify({
      h1: { text: '', caret: 0, files: [], prepared: [item('p1', 'A')], at: NOW - 31 * 86_400_000 },
    });
    expect(parseDrafts(raw, NOW)).toEqual({});
  });

  test('at most 20, each at most 20,000 characters; malformed or repeated ones left out', () => {
    const many = Array.from({ length: PREPARED_MAX + 5 }, (_, n) => item(`p${n}`, `t${n}`));
    expect(parsePrepared(many)).toHaveLength(PREPARED_MAX);
    expect(
      parsePrepared([
        item('ok', 'Fine'),
        item('long', 'x'.repeat(PREPARED_CHARS + 1)),
        item('ok', 'The same id again'),
        { id: '', text: 'no id' },
        { id: 'blank', text: '   ', files: [] },
        { id: 'n', text: 5 },
        null,
        'text',
      ]).map((p) => p.id),
    ).toEqual(['ok']);
    expect(parsePrepared({ p1: item('p1', 'A') })).toEqual([]);
    expect(parsePrepared([item('f', '', [file])])).toEqual([item('f', '', [file])]);
  });

  test("another tab's prepared prompts are kept: only those this tab had and took out are dropped", () => {
    // Tab B set aside p2 after tab A last read the store; tab A then writes its draft.
    const stored: ChatDrafts = {
      h1: { text: '', caret: 0, files: [], prepared: [item('p1', 'A'), item('p2', 'B')], at: NOW },
    };
    const fromA = keepDraft(
      stored,
      'h1',
      { text: 'typing', caret: 6, files: [], prepared: [item('p1', 'A')], known: new Set(['p1']) },
      NOW + 1,
    );
    expect(fromA.h1?.prepared?.map((p) => p.id)).toEqual(['p1', 'p2']);
    // Tab A sent p1 (it had it): gone; p2, never seen by tab A, stays.
    const sent = keepDraft(
      stored,
      'h1',
      { text: '', caret: 0, files: [], prepared: [], known: new Set(['p1']) },
      NOW + 2,
    );
    expect(sent.h1?.prepared?.map((p) => p.id)).toEqual(['p2']);
    // Without `known` (the Master page's box), the list is as given.
    expect(
      keepDraft(stored, 'h1', { text: 'x', caret: 1, files: [] }, NOW + 3).h1?.prepared,
    ).toBeUndefined();
  });
});

describe('how a copy stands to the server’s draft', () => {
  const box = (text: string) => ({ text, caret: 0, files: [] });

  test('kept with it and read back; a copy from before has none', () => {
    const all = keepDraft({}, 'h1', { ...box('x'), level: { from: 7, unsent: true } }, NOW);
    expect(parseDrafts(JSON.stringify(all), NOW).h1).toMatchObject({ from: 7, unsent: true });
    const old = parseDrafts(JSON.stringify(keepDraft({}, 'h1', box('x'), NOW)), NOW).h1;
    expect([old?.from, old?.unsent]).toEqual([undefined, undefined]);
  });

  test('an emptied box stays until the server has emptied its own, then leaves nothing', () => {
    const all = keepDraft({}, 'h1', { ...box(''), level: { from: 7, unsent: true } }, NOW);
    expect(parseDrafts(JSON.stringify(all), NOW).h1).toMatchObject({ text: '', unsent: true });
    expect(levelDraft(all, 'h1', '', { from: 0, unsent: false })).toEqual({});
    // The server never had anything of it.
    expect(keepDraft({}, 'h1', { ...box(''), level: { from: 0, unsent: true } }, NOW)).toEqual({});
  });

  test('an answer levels only the text that went', () => {
    const all = keepDraft({}, 'h1', { ...box('new'), level: { from: 7, unsent: true } }, NOW);
    expect(levelDraft(all, 'h1', 'old', { from: 9, unsent: false })).toBe(all);
    expect(levelDraft(all, 'gone', 'new', { from: 9 })).toBe(all);
    const level = levelDraft(all, 'h1', 'new', { from: 9, unsent: false }).h1;
    expect([level?.from, level?.unsent, level?.text]).toEqual([9, undefined, 'new']);
  });
});
