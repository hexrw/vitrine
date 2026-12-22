import { describe, expect, test } from 'bun:test';
import { InFlight, newSendId, promptSendKey } from './send-once';

/** A send whose answer the test gives: resolve or reject it by hand. */
function pending() {
  let answer: (ok: boolean) => void = () => {};
  let fail: (error: Error) => void = () => {};
  const promise = new Promise<boolean>((res, rej) => {
    answer = res;
    fail = rej;
  });
  return { promise, answer, fail };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('one press, one prompt', () => {
  test('Enter, the button, the sheet and Send now in one gesture: one request, one answer', async () => {
    const flight = new InFlight<boolean>();
    const key = promptSendKey('h1', 'Tidy the shop notes');
    let requests = 0;
    const call = pending();
    const start = () => {
      requests++;
      return call.promise;
    };
    // Each trigger of the gesture goes through the same send.
    const answers = ['enter', 'button', 'sheet', 'sendNow'].map(() => flight.run(key, start));
    expect(requests).toBe(1);
    expect(new Set(answers).size).toBe(1);
    expect(flight.going(key)).toBe(true);
    call.answer(true);
    expect(await Promise.all(answers)).toEqual([true, true, true, true]);
  });

  test('a second trigger while in flight is ignored; once answered, the next press goes', async () => {
    const flight = new InFlight<boolean>();
    const key = promptSendKey('h1', 'one');
    let requests = 0;
    const first = pending();
    flight.run(key, () => {
      requests++;
      return first.promise;
    });
    flight.run(key, () => {
      requests++;
      return Promise.resolve(true);
    });
    expect(requests).toBe(1);
    first.answer(true);
    await settle();
    expect(flight.going(key)).toBe(false);
    await flight.run(key, () => {
      requests++;
      return Promise.resolve(true);
    });
    expect(requests).toBe(2);
  });

  test('a failure lets go: Send again sends', async () => {
    const flight = new InFlight<boolean>();
    const key = promptSendKey('h1', 'one');
    const first = pending();
    const going = flight.run(key, () => first.promise);
    first.fail(new Error('offline'));
    await expect(going).rejects.toThrow('offline');
    await settle();
    expect(flight.going(key)).toBe(false);
    let again = 0;
    await flight.run(key, () => {
      again++;
      return Promise.resolve(true);
    });
    expect(again).toBe(1);
  });

  test('the box’s own send: held while its promise runs, a plain result holds nothing', async () => {
    const flight = new InFlight<boolean>();
    const call = pending();
    flight.hold('own', call.promise);
    expect(flight.going('own')).toBe(true);
    call.answer(false);
    await settle();
    expect(flight.going('own')).toBe(false);
  });

  test('other words or another session are another send; white space is not', () => {
    expect(promptSendKey('h1', ' one\n two ')).toBe(promptSendKey('h1', 'one two'));
    expect(promptSendKey('h1', 'one')).not.toBe(promptSendKey('h1', 'two'));
    expect(promptSendKey('h1', 'one')).not.toBe(promptSendKey('h2', 'one'));
    const flight = new InFlight<boolean>();
    let requests = 0;
    const start = () => {
      requests++;
      return pending().promise;
    };
    flight.run(promptSendKey('h1', 'one'), start);
    flight.run(promptSendKey('h1', 'two'), start);
    flight.run(promptSendKey('h2', 'one'), start);
    expect(requests).toBe(3);
  });

  test('a one-time id per press: 32 hex characters, never the same twice', () => {
    const ids = new Set(Array.from({ length: 50 }, newSendId));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{32}$/);
  });
});
