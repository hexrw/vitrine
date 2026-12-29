import { describe, expect, test } from 'bun:test';
import { computerGroup, filtersOn, filtersText } from './filter-menu';

const kind = (value: string) => ({
  label: 'Kind',
  value,
  none: 'all',
  options: [
    { value: 'all', label: 'Everything' },
    { value: 'question', label: 'Questions', count: 2 },
  ],
});
const group = (value: string) => ({
  label: 'Group',
  value,
  none: 'none',
  options: [
    { value: 'none', label: 'Newest first' },
    { value: 'project', label: 'By project' },
  ],
});

describe('a page’s Filters menu', () => {
  test('counts the groups that hold another choice than the one they start on', () => {
    expect(filtersOn([])).toBe(0);
    expect(filtersOn([kind('all'), group('none')])).toBe(0);
    expect(filtersOn([kind('question'), group('none')])).toBe(1);
    expect(filtersOn([kind('question'), group('project')])).toBe(2);
  });

  test('switches count and are named beside the groups', () => {
    const switches = [
      { label: 'With something to show', on: true },
      { label: 'Archived', on: false },
    ];
    expect(filtersOn([], switches)).toBe(1);
    expect(filtersOn([kind('question')], switches)).toBe(2);
    expect(filtersText([], switches)).toBe('With something to show');
    expect(filtersText([kind('question')], switches)).toBe(
      'Kind: Questions, With something to show',
    );
  });

  test('says what is on in words; a value no option names as it is', () => {
    expect(filtersText([kind('all'), group('none')])).toBe('');
    expect(filtersText([kind('question'), group('project')])).toBe(
      'Kind: Questions, Group: By project',
    );
    expect(filtersText([kind('gone')])).toBe('Kind: gone');
  });
});

describe('the filter by computer', () => {
  const choices = [
    { value: 'all', label: 'All computers' },
    { value: 'here', label: 'Desk' },
    { value: 'b', label: 'Server' },
  ];
  const rows = [{ computerId: 'b' }, { computerId: 'b' }, { computerId: 'c' }];
  const made = (value: string, given = choices) =>
    computerGroup({ choices: given, value, here: 4, rows, onChange: () => {} });

  test('is there only while a computer is linked', () => {
    expect(made('all', [])).toBeNull();
  });

  test('says how many sessions each choice keeps', () => {
    expect(made('all')?.options.map((o) => [o.label, o.count])).toEqual([
      ['All computers', 7],
      ['Desk', 4],
      ['Server', 2],
    ]);
  });

  test('counts as on, and is named, while one computer is chosen', () => {
    const [all, server] = [made('all'), made('b')];
    if (!all || !server) throw new Error('no filter');
    expect(filtersOn([all])).toBe(0);
    expect(filtersOn([server])).toBe(1);
    expect(filtersText([server])).toBe('Computer: Server');
  });

  test('hands on what is chosen', () => {
    let chosen = '';
    computerGroup({
      choices,
      value: 'all',
      here: 0,
      rows,
      onChange: (next) => {
        chosen = next;
      },
    })?.onChange('b');
    expect(chosen).toBe('b');
  });
});
