import { describe, expect, test } from 'bun:test';
import type { AppSettings } from '@shared/types';
import { SettingWrites, withKeys } from './settings-writes';

const settings = (glass: string, density: string) =>
  ({ glass, density, accent: 'blue' }) as unknown as AppSettings;

describe('two settings changed within one round trip', () => {
  // The page shows both at once; each answer is the server's settings as it had written them.
  const shown = settings('off', 'compact');
  const first = settings('off', 'regular');
  const both = settings('off', 'compact');

  const run = (order: readonly ('first' | 'second')[]) => {
    const writes = new SettingWrites();
    const of = {
      first: { keys: ['glass'], write: writes.start(['glass']), answer: first },
      second: { keys: ['density'], write: writes.start(['density']), answer: both },
    };
    return order.reduce((now, name) => {
      const { keys, write, answer } = of[name];
      return withKeys(now, answer, writes.own(write, keys));
    }, shown);
  };

  test('answered in either order, both new values stand at every step', () => {
    expect(run(['first'])).toEqual(both);
    expect(run(['first', 'second'])).toEqual(both);
    expect(run(['second', 'first'])).toEqual(both);
  });

  test('one setting changed twice keeps the later value, whatever the first is answered', () => {
    const writes = new SettingWrites();
    const one = writes.start(['glass']);
    const two = writes.start(['glass']);
    const now = settings('full', 'regular');
    expect(withKeys(now, settings('off', 'regular'), writes.own(one, ['glass']))).toEqual(now);
    expect(writes.own(two, ['glass'])).toEqual(['glass']);
  });

  test('a failed write puts back its own setting alone', () => {
    const writes = new SettingWrites();
    const write = writes.start(['glass']);
    writes.start(['density']);
    const before = settings('full', 'regular');
    expect(withKeys(shown, before, writes.own(write, ['glass']))).toEqual(
      settings('full', 'compact'),
    );
  });
});
