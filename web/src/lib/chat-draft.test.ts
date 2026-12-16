import { describe, expect, test } from 'bun:test';
import { type ChatDrafts, DRAFT_DAYS, type DraftFile, keepDraft, parseDrafts } from './chat-draft';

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
