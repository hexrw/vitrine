import { describe, expect, test } from 'bun:test';
import { WARM, warmOrder, warmUp } from './warm';

describe('what is fetched ahead once the page rests', () => {
  test('the pieces of what is opened next, a session first', () => {
    expect(warmOrder({ saveData: false, phone: false })).toEqual(WARM);
    expect(WARM[0]).toBe('chat');
  });

  test('a phone shows no terminal unasked, and one that saves data fetches nothing ahead', () => {
    expect(warmOrder({ saveData: false, phone: true })).toEqual(
      WARM.filter((part) => part !== 'terminal'),
    );
    for (const phone of [true, false]) expect(warmOrder({ saveData: true, phone })).toEqual([]);
  });
});

describe('fetching ahead', () => {
  /** A run that writes down what it does; `fails` is a part whose file does not come. */
  const run = async (until: number, fails?: string) => {
    const log: string[] = [];
    let asked = 0;
    await warmUp(['a', 'b', 'c'], {
      idle: async () => {
        log.push('idle');
      },
      load: async (part) => {
        asked++;
        log.push(`${part} asked`);
        await Promise.resolve();
        if (part === fails) throw new TypeError('Failed to fetch');
        log.push(`${part} here`);
      },
      stopped: () => asked >= until,
    });
    return log.join(', ');
  };

  test('one at a time, each once the browser has nothing to do', async () => {
    expect(await run(9)).toBe(
      'idle, a asked, a here, idle, b asked, b here, idle, c asked, c here',
    );
  });

  test('a page that is gone asks for nothing more', async () => {
    expect(await run(1)).toBe('idle, a asked, a here, idle');
  });

  test('a file that does not come ends it quietly: the page asks again when it needs one', async () => {
    expect(await run(9, 'b')).toBe('idle, a asked, a here, idle, b asked');
  });
});
