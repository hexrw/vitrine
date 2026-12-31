import { describe, expect, test } from 'bun:test';
import { acceptedEntries, refusalEntries, switchEntries } from './auto-accept';
import { interleave } from './self-compact';

describe('accepted by itself, in the Activity', () => {
  test('each automatic answer is a line: what was accepted and by which rule', () => {
    const entries = acceptedEntries([
      { at: 30, tool: 'Edit', target: 'src/cart.ts', rule: 'edits' },
      { at: 10, tool: 'Bash', target: 'bun test', rule: 'commands' },
    ]);
    expect(entries.map((e) => [e.kind, e.title, e.detail])).toEqual([
      ['accepted', 'Accepted by itself', 'Edited src/cart.ts · file edits'],
      ['accepted', 'Accepted by itself', 'Ran bun test · commands'],
    ]);
    expect(acceptedEntries(undefined)).toEqual([]);
    // Among the calls by time, newest first.
    const rows = interleave([{ at: 20 }], (n) => n.at, entries);
    expect(rows.map((r) => (r.entry ? r.entry.at : r.node?.at))).toEqual([30, 20, 10]);
  });
});

describe('who switched it, in the Activity', () => {
  test('a line each time: on or off, from which part of the page or a request without one', () => {
    const entries = switchEntries([
      { at: 50, on: false, who: 'request', via: null, client: 'curl/8.7.1' },
      { at: 40, on: true, who: 'page', via: 'row', client: 'HeadlessChrome 131, automated' },
      { at: 30, on: true, who: 'page', via: null, client: null },
    ]);
    expect(entries.map((e) => [e.kind, e.title, e.detail])).toEqual([
      [
        'switch',
        'Accept prompts by itself: switched off',
        'by a request without a page (a script or a command) · curl/8.7.1',
      ],
      [
        'switch',
        'Accept prompts by itself: switched on',
        'from its row’s menu · HeadlessChrome 131, automated',
      ],
      ['switch', 'Accept prompts by itself: switched on', 'from the page'],
    ]);
    expect(switchEntries(undefined)).toEqual([]);
  });
});

test('what was refused by itself says by what, and the line of the list it is on', () => {
  const [never, away] = refusalEntries([
    { at: 2, by: 'never-run', tool: 'Bash', target: 'rm -rf ~', line: 'rm -r ~' },
    { at: 1, by: 'away', tool: 'Bash', target: 'npm publish', line: null },
  ]);
  expect(never).toMatchObject({ kind: 'refused', title: 'Refused: never run' });
  expect(never?.detail).toEndWith('rm -rf ~ · on your list as “rm -r ~”');
  expect(away?.title).toBe('Declined while you were away');
  expect(away?.detail).toEndWith('npm publish');
  expect(refusalEntries(undefined)).toEqual([]);
});
