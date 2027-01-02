// How a session's last turn ended, read from its transcript's end (src/core/last-turn.ts): what a
// resting row says, and when a promise counts as stopped before the end.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  endsOnReply,
  firstWords,
  lastTurn,
  readLastTurn,
  WORDS_CHARS,
} from '../src/core/last-turn.ts';

let dir = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'vitrine-last-turn-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const AT = '2026-05-04T10:00:00.000Z';
let made = 0;
const file = (...lines: object[]) => {
  const path = join(dir, `t${made++}.jsonl`);
  writeFileSync(path, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
  return path;
};
const prompt = (text: string) => ({
  type: 'user',
  timestamp: AT,
  promptSource: 'typed',
  message: { role: 'user', content: text },
});
const block = (id: string, content: object, model = 'claude-sonnet-5-6') => ({
  type: 'assistant',
  timestamp: AT,
  message: { id, role: 'assistant', model, content: [content] },
});
const says = (text: string, id = 'm1') => block(id, { type: 'text', text });
const calls = (name: string, input: object, id = 'm1') =>
  block(id, { type: 'tool_use', id: `t-${name}`, name, input });
const result = (text: string) => ({
  type: 'user',
  timestamp: AT,
  message: {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: 't-Bash', content: text }],
  },
});

describe('the first sentence of a message', () => {
  test('is plain text, without what follows it', () => {
    expect(firstWords('**Done.** The total is rounded once, in `cart.ts`.')).toBe('Done.');
    expect(firstWords('The [cart](src/cart.ts) owns the total. It is rounded once.')).toBe(
      'The cart owns the total.',
    );
  });
  test('passes over headings, code and tables', () => {
    expect(firstWords('## Summary\n\nAll 14 tests pass.')).toBe('All 14 tests pass.');
    expect(firstWords('```sh\nrm -rf build\n```\n\nThe build is clean.')).toBe(
      'The build is clean.',
    );
    expect(firstWords('| a | b |\n|---|---|\n| 1 | 2 |\n\nTwo rows differ.')).toBe(
      'Two rows differ.',
    );
    expect(firstWords('## Only a heading')).toBe('Only a heading');
    expect(firstWords('```\nonly code\n```')).toBeNull();
  });
  test('does not end at a number or a shortened word', () => {
    expect(firstWords('It took 3.5 s, e.g. On a slow core. Then it was fine.')).toBe(
      'It took 3.5 s, e.g. On a slow core.',
    );
  });
  test('is cut at a word, with an ellipsis', () => {
    const said = firstWords(`The cart ${'keeps its total and '.repeat(12)}rounds it.`) ?? '';
    expect([...said].length).toBeLessThanOrEqual(WORDS_CHARS);
    expect(said.endsWith('…')).toBe(true);
    expect(said).not.toContain('  ');
  });
  test('keeps no secret', () => {
    expect(firstWords('The key is API_KEY=sk_live_abcdef0123456789abcdef.')).not.toContain(
      'abcdef0123456789',
    );
  });
});

describe('the last turn', () => {
  test('says the last message, not a tool’s output or a subagent’s words', () => {
    const path = file(
      prompt('Fix it'),
      says('I look at the cart first.', 'm0'),
      calls('Bash', { command: 'bun test' }, 'm0'),
      result('SECRET OUTPUT'),
      says('The total is rounded once now. 14 tests pass.'),
      { ...says('A subagent speaks.', 'm9'), isSidechain: true },
    );
    expect(readLastTurn(path)).toEqual({
      words: 'The total is rounded once now.',
      at: Date.parse(AT),
      promises: false,
    });
  });
  test('ending on a promise says so', () => {
    const path = file(prompt('Fix it'), says("Found it: rounded twice.\n\nI'll now fix it."));
    expect(readLastTurn(path)?.promises).toBe(true);
  });
  test('a call after the promise kept it', () => {
    const path = file(
      prompt('Fix it'),
      says("I'll now fix it."),
      calls('Edit', { file_path: 'a' }),
    );
    expect(readLastTurn(path)).toMatchObject({ words: "I'll now fix it.", promises: false });
  });
  test('a prompt, an interruption or an error after it is not the session stopping', () => {
    const promise = says("I'll now fix it.");
    for (const after of [
      prompt('Wait'),
      prompt('[Request interrupted by user]'),
      block('m2', { type: 'text', text: 'API Error: 500' }, '<synthetic>'),
    ]) {
      const turn = readLastTurn(file(prompt('Fix it'), promise, after));
      expect(turn).toMatchObject({ words: "I'll now fix it.", promises: false });
    }
  });
  test('work the turn left running, or a wake-up it asked for, is what it waits for', () => {
    const promise = says("I'll check the result.", 'm2');
    for (const call of [
      calls('Bash', { command: 'bun run build', run_in_background: true }),
      calls('Monitor', { command: 'tail -f log' }),
      calls('Bash', { command: 'vitrine wake 20m "look at the build"' }),
    ]) {
      expect(readLastTurn(file(prompt('Go'), call, result('ok'), promise))?.promises).toBe(false);
    }
    const plain = file(prompt('Go'), calls('Bash', { command: 'ls' }), result('ok'), promise);
    expect(readLastTurn(plain)?.promises).toBe(true);
    // What an earlier turn left is not this turn's.
    const earlier = file(
      prompt('Go'),
      calls('Bash', { command: 'bun run build', run_in_background: true }),
      says('Started.'),
      prompt('And now?'),
      promise,
    );
    expect(readLastTurn(earlier)?.promises).toBe(true);
  });
  test('a message far back behind long output is found', () => {
    const path = file(prompt('Go'), says('All is well.'), {
      type: 'user',
      isMeta: true,
      timestamp: AT,
      message: { role: 'user', content: 'x'.repeat(200_000) },
    });
    expect(readLastTurn(path)?.words).toBe('All is well.');
  });
  test('is read again only once the file changed', () => {
    const path = file(prompt('Go'), says('First.'));
    const once = lastTurn(path);
    expect(once?.words).toBe('First.');
    expect(lastTurn(path)).toBe(once);
    appendFileSync(path, `${JSON.stringify(says('Second.', 'm2'))}\n`);
    expect(lastTurn(path)?.words).toBe('Second.');
    expect(lastTurn(join(dir, 'none.jsonl'))).toBeNull();
    expect(lastTurn(null)).toBeNull();
  });
});

describe('whether the conversation ends on a reply', () => {
  const ran = [prompt('Fix it'), calls('Bash', { command: 'bun test' }), result('ok')];
  test('after Claude’s last words it does, whatever Claude Code notes down behind them', () => {
    const note = { type: 'system', subtype: 'turn_duration', timestamp: AT };
    expect(endsOnReply(file(...ran, says('Done.', 'm2'), note))).toBe(true);
  });
  test('in the middle of a turn, after an error and without a file it does not', () => {
    expect(endsOnReply(file(...ran.slice(0, 2)))).toBe(false);
    expect(endsOnReply(file(...ran))).toBe(false);
    expect(endsOnReply(file(...ran, says('Done.', 'm2'), prompt('And now?')))).toBe(false);
    const error = block('m3', { type: 'text', text: 'API Error: overloaded' }, '<synthetic>');
    expect(endsOnReply(file(...ran, error))).toBe(false);
    expect(endsOnReply(join(dir, 'none.jsonl'))).toBe(false);
  });
});
