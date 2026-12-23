import { describe, expect, test } from 'bun:test';
import type { ElicitField } from '@shared/types';
import { elicitDraft, elicitForm, elicitJson, elicitSecondsLeft } from './elicitation';

const field = (over: Partial<ElicitField> & { name: string }): ElicitField => ({
  type: 'text',
  label: over.name,
  description: null,
  required: false,
  whole: false,
  min: null,
  max: null,
  format: null,
  options: [],
  initial: null,
  ...over,
});
const FIELDS = [
  field({ name: 'city', required: true }),
  field({ name: 'nights', type: 'number', whole: true, min: 1 }),
  field({ name: 'garage', type: 'boolean' }),
  field({ name: 'room', type: 'choice', options: [{ value: 's', label: 'Small' }] }),
];

describe('the form of an MCP server’s question', () => {
  test('opens with what the server filled in', () => {
    expect(
      elicitDraft([
        field({ name: 'a', initial: 'x' }),
        field({ name: 'b', type: 'number', initial: 0 }),
        field({ name: 'c', type: 'boolean', initial: false }),
        field({ name: 'd' }),
      ]),
    ).toEqual({ a: 'x', b: '0', c: 'no', d: '' });
  });

  test('gives each field in its own type, and leaves out what is empty', () => {
    expect(
      elicitForm(FIELDS, { city: 'Springfield', nights: ' 2 ', garage: 'no', room: 's' }).content,
    ).toEqual({ city: 'Springfield', nights: 2, garage: false, room: 's' });
    expect(elicitForm(FIELDS, { city: 'Springfield', nights: '' }).content).toEqual({
      city: 'Springfield',
    });
  });

  test('one still to fill in holds Send back without a word; a wrong one says what is wrong', () => {
    expect(elicitForm(FIELDS, elicitDraft(FIELDS))).toEqual({ content: null, problems: {} });
    const problem = (nights: string) => elicitForm(FIELDS, { city: 'x', nights });
    expect(problem('two').problems).toEqual({ nights: 'A number is needed.' });
    expect(problem('1.5').problems).toEqual({ nights: 'A whole number is needed.' });
    expect(problem('0').problems).toEqual({ nights: 'At least 1.' });
    expect(problem('0').content).toBeNull();
    const long = [field({ name: 'code', max: 3 })];
    expect(elicitForm(long, { code: 'abcd' }).problems).toEqual({ code: 'At most 3 characters.' });
  });

  test('with no fields there is nothing to fill in, and Send may go', () => {
    expect(elicitForm([], {})).toEqual({ content: {}, problems: {} });
  });

  test('an answer written as JSON is an object or nothing', () => {
    expect(elicitJson('{"tags": ["a"]}')).toEqual({ tags: ['a'] });
    for (const text of ['', '[1]', '"a"', 'null', '{']) expect(elicitJson(text)).toBeNull();
  });

  test('the seconds left never go below none', () => {
    expect(elicitSecondsLeft({ until: 30_000 }, 500)).toBe(30);
    expect(elicitSecondsLeft({ until: 30_000 }, 29_999)).toBe(1);
    expect(elicitSecondsLeft({ until: 30_000 }, 31_000)).toBe(0);
  });
});
