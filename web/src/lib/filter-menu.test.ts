import { describe, expect, test } from 'bun:test';
import { filtersOn, filtersText } from './filter-menu';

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
