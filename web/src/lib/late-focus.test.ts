import { describe, expect, test } from 'bun:test';
import { lateFocus } from './late-focus';

const at = (active: string | null, field: string | null) =>
  lateFocus({ active, body: 'body', box: 'box', field });

describe('a popover whose contents come after it opened', () => {
  test('its field takes the focus the empty box was given', () => {
    expect(at('box', null)).toBe('wait');
    expect(at('box', 'field')).toBe('take');
  });

  test('and the focus nothing has', () => {
    expect(at('body', 'field')).toBe('take');
    expect(at(null, 'field')).toBe('take');
  });

  test('never from where the person is: the field itself, another control in it, one outside', () => {
    for (const active of ['field', 'another', 'outside']) {
      expect(at(active, 'field')).toBe('over');
      expect(at(active, null)).toBe('over');
    }
  });
});
