import { describe, expect, test } from 'bun:test';
import { Overtaken } from './overtaken';

/** An answer that comes when it is told to. */
function later<T>() {
  let answer: (value: T) => void = () => {};
  let fail: (error: Error) => void = () => {};
  const promise = new Promise<T>((resolve, reject) => {
    answer = resolve;
    fail = reject;
  });
  return { ask: () => promise, answer, fail };
}

describe('a read that a write of the page overtook', () => {
  test('begun during the write, answered before it or after it: what is shown stays', async () => {
    for (const readFirst of [true, false]) {
      const settings = new Overtaken();
      const write = later<string>();
      const read = later<string>();
      const wrote = settings.write(write.ask);
      const got = settings.read(read.ask, () => 'the change');
      if (readFirst) read.answer('from before');
      else write.answer('the change');
      await Promise.resolve();
      if (readFirst) write.answer('the change');
      else read.answer('from before');
      expect(await got).toBe('the change');
      expect(await wrote).toBe('the change');
    }
  });

  test('begun before the write', async () => {
    const settings = new Overtaken();
    const read = later<string>();
    const got = settings.read(read.ask, () => 'the change');
    await settings.write(async () => 'the change');
    read.answer('from before');
    expect(await got).toBe('the change');
  });

  test('with no write meanwhile, or with nothing shown yet, the answer counts', async () => {
    const settings = new Overtaken();
    const refused = later<string>();
    const failed = settings.write(refused.ask);
    refused.fail(new Error('refused'));
    await expect(failed).rejects.toThrow('refused');
    expect(
      await settings.read(
        async () => 'the server’s',
        () => 'shown',
      ),
    ).toBe('the server’s');

    const write = later<string>();
    const wrote = settings.write(write.ask);
    expect(
      await settings.read(
        async () => 'the server’s',
        () => undefined,
      ),
    ).toBe('the server’s');
    write.answer('');
    await wrote;
  });
});
