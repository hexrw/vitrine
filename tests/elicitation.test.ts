// The form an MCP server's question asks for (src/shared/elicitation.ts): which schemas make
// fields, which do not and are answered as JSON, and what fits a field.
import { describe, expect, test } from 'bun:test';
import { elicitFields, elicitMisfit, elicitProblem, elicitUrl } from '../src/shared/elicitation.ts';
import type { ElicitField } from '../src/shared/types.ts';

const form = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const one = (schema: Record<string, unknown>, required = false): ElicitField => {
  const field = elicitFields(form({ it: schema }, required ? ['it'] : []))?.[0];
  if (!field) throw new Error('not drawn');
  return field;
};

describe('the fields of a schema', () => {
  test('a text, a number, yes or no and one of a list, in the schema’s order', () => {
    const fields = elicitFields(
      form(
        {
          name: { type: 'string', title: 'Name', description: 'As on the door', maxLength: 40 },
          mail: { type: 'string', format: 'email', default: 'me@example.com' },
          age: { type: 'integer', minimum: 1 },
          price: { type: 'number' },
          gift: { type: 'boolean', default: false },
          size: { type: 'string', enum: ['s', 'l'], enumNames: ['Small', 'Large'], default: 'l' },
          colour: { oneOf: [{ const: 'r', title: 'Red' }, { const: 'b' }] },
        },
        ['name'],
      ),
    );
    expect(fields?.map((f) => [f.name, f.type, f.label, f.required, f.initial])).toEqual([
      ['name', 'text', 'Name', true, null],
      ['mail', 'text', 'mail', false, 'me@example.com'],
      ['age', 'number', 'age', false, null],
      ['price', 'number', 'price', false, null],
      ['gift', 'boolean', 'gift', false, false],
      ['size', 'choice', 'size', false, 'l'],
      ['colour', 'choice', 'colour', false, null],
    ]);
    expect(fields?.[0]).toMatchObject({ description: 'As on the door', max: 40 });
    expect(fields?.[2]).toMatchObject({ whole: true, min: 1 });
    expect(fields?.[5]?.options[1]).toEqual({ value: 'l', label: 'Large' });
    expect(fields?.[6]?.options).toEqual([
      { value: 'r', label: 'Red' },
      { value: 'b', label: 'b' },
    ]);
  });

  test('no schema, or one with no properties: nothing to fill in', () => {
    for (const schema of [undefined, null, {}, { type: 'object' }, form({})]) {
      expect(elicitFields(schema)).toEqual([]);
    }
  });

  test('anything else is not drawn, and one such field is enough', () => {
    for (const schema of [
      'text',
      { type: 'array' },
      { properties: [] },
      form({ tags: { type: 'array', items: { type: 'string' } } }),
      form({ name: { type: 'string' }, home: { type: 'object' } }),
      form({ odd: true }),
      form({ level: { type: 'integer', enum: [1, 2] } }),
      form({ none: { enum: [] } }),
      form({ name: { type: 'string' } }, ['other']),
    ]) {
      expect(elicitFields(schema)).toBeNull();
    }
  });
});

describe('what fits a field', () => {
  test('its type, its limits, and whether it may be left out', () => {
    expect(elicitProblem(one({ type: 'string' }), undefined)).toBeNull();
    expect(elicitProblem(one({ type: 'string' }, true), undefined)).toBe('missing');
    const text = one({ type: 'string', minLength: 2, maxLength: 3 });
    expect(['a', 'ab', 'abcd'].map((v) => elicitProblem(text, v))).toEqual(['least', null, 'most']);
    const whole = one({ type: 'integer', minimum: 0, maximum: 9 });
    expect([1, 1.5, -1, 10, '1', Number.NaN].map((v) => elicitProblem(whole, v))).toEqual([
      null,
      'whole',
      'least',
      'most',
      'number',
      'number',
    ]);
    expect(elicitProblem(one({ type: 'boolean' }), 'yes')).toBe('other');
    expect(elicitProblem(one({ enum: ['a'] }), 'b')).toBe('other');
  });

  test('the first one that does not', () => {
    const fields = elicitFields(form({ a: { type: 'string' }, b: { type: 'boolean' } }, ['b']));
    expect(elicitMisfit(fields ?? [], { a: 'x', b: true })).toBeNull();
    expect(elicitMisfit(fields ?? [], { a: 'x' })?.name).toBe('b');
    expect(elicitMisfit(fields ?? [], { a: 1, b: true })?.name).toBe('a');
  });
});

test('only a web address is offered as a link', () => {
  expect(elicitUrl('https://example.com/a?b=c')).toBe('https://example.com/a?b=c');
  for (const url of ['javascript:alert(1)', 'file:///etc/hosts', 'example.com', 7, undefined]) {
    expect(elicitUrl(url)).toBeNull();
  }
});
