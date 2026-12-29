// The one line that sums a reply up (resultLine in src/core/replies.ts), for a routine's run and for
// a session's finished work.
import { describe, expect, test } from 'bun:test';
import { RESULT_CHARS, resultLine } from '../src/core/replies.ts';

const long = 'word '.repeat(60).trim();

describe('the line that sums a reply up', () => {
  test.each<[what: string, reply: string, line: string | null]>([
    [
      'the Result line, without the word',
      'I looked.\n\nResult: two are outdated.',
      'two are outdated.',
    ],
    ['the last of several', 'Result: one\nThen more.\nResult: two', 'two'],
    ['what follows it does not count', 'Result: all green\n\nShall I go on?', 'all green'],
    ['any case', 'result: nothing to report', 'nothing to report'],
    ['in bold, the word alone', '**Result:** all green', 'all green'],
    ['in bold, the whole line', '**Result: all green**', 'all green'],
    ['as a list item', '- Result: all green', 'all green'],
    ['as a heading', '## Result: all green', 'all green'],
    ['one with nothing after it is none', 'Two are outdated.\n\nResult:', 'Two are outdated.'],
    ['the word inside a sentence is none', 'The end Result: fine', 'The end Result: fine'],
    ['no Result: the first line', 'Both tests pass.\nI changed one file.', 'Both tests pass.'],
    ['no Result: past empty lines and rules', '\n\n---\n\nDone.', 'Done.'],
    ['a heading', '# What I found\n\nTwo.', 'What I found'],
    ['a list, a number, a task', '1. First\n2. Second', 'First'],
    ['a ticked task', '- [x] Tests pass', 'Tests pass'],
    ['a quote', '> **Note** this', 'Note this'],
    ['a fence’s language', '```ts\nconst a = 1;\n```', 'const a = 1;'],
    ['bold, italic, struck, code', 'A **b** _c_ *d* ~~e~~ `f`', 'A b c d e f'],
    [
      'a link and a picture',
      'See [the notes](https://example.com/a) ![shot](a.png)',
      'See the notes shot',
    ],
    ['names keep their underscores', 'Result: keep_runs, a__b__c', 'keep_runs, a__b__c'],
    ['code keeps its marks', 'Result: **`__init__.py` and `a*b*c`**', '__init__.py and a*b*c'],
    ['stars that are no marks', 'Result: 2 * 3 * 4', '2 * 3 * 4'],
    ['a list’s mark needs its space', '-5 degrees', '-5 degrees'],
    ['Windows line ends', 'Result: fine\r\n', 'fine'],
    ['spaces', '  Result:   two   words  ', 'two words'],
    ['other scripts', 'Result: žádná změna', 'žádná změna'],
    ['nothing', '', null],
    ['no words', '---\n\n***\n', null],
  ])('%s', (_what, reply, line) => {
    expect(resultLine(reply)).toBe(line);
  });

  test(`at most ${RESULT_CHARS} characters, and no character cut in two`, () => {
    const cut = resultLine(`Result: ${long}`) ?? '';
    expect(cut.length).toBeLessThanOrEqual(RESULT_CHARS);
    expect(cut).toEndWith('…');
    expect(long.startsWith(cut.slice(0, -1))).toBe(true);
    expect(resultLine('a'.repeat(RESULT_CHARS))).toBe('a'.repeat(RESULT_CHARS));
    expect(resultLine(`a${'😀'.repeat(RESULT_CHARS)}`)).toBe(`a${'😀'.repeat(RESULT_CHARS - 2)}…`);
  });
});
