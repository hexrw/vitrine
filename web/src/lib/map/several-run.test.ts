import { expect, test } from 'bun:test';
import { SeveralRun } from './several-run';

/** Each post waits until the test answers it. */
function slow() {
  const sent: { to: string; text: string; id: string }[] = [];
  const ends: { ok: () => void; fail: (why: string) => void }[] = [];
  const post = (to: string, text: string, id: string) => {
    sent.push({ to, text, id });
    return new Promise<void>((resolve, reject) => {
      ends.push({ ok: resolve, fail: (why) => reject(new Error(why)) });
    });
  };
  /** Answers the newest one and lets the next begin. */
  const answer = async (why?: string) => {
    const end = ends.at(-1);
    if (why) end?.fail(why);
    else end?.ok();
    await Bun.sleep(0);
  };
  return { sent, post, answer };
}

test('one at a time, in order, and each is told of as it got it', async () => {
  const run = new SeveralRun();
  const { sent, post, answer } = slow();
  const got: string[] = [];
  run.type('Stop');
  const whole = run.send(['a', 'b'], post, (id) => got.push(id));
  expect(sent.map((s) => s.to)).toEqual(['a']);
  await answer();
  expect([sent.map((s) => s.to), got]).toEqual([['a', 'b'], ['a']]);
  await answer();
  expect(await whole).toEqual({ sent: 2, missed: 0 });
  expect(run.get()).toMatchObject({ text: '', sending: false });
});

test('the dialog closed and opened again shows the same sending and starts no second one', async () => {
  const run = new SeveralRun();
  const { sent, post, answer } = slow();
  run.type('Stop');
  const whole = run.send(['a', 'b'], post, () => {});
  run.opened();
  run.type('Another text');
  expect(run.get().text).toBe('Stop');
  expect(run.get().became.get('b')).toEqual({ state: 'sending' });
  expect(await run.send(['b'], post, () => {})).toBeNull();
  await answer();
  await answer();
  await whole;
  expect(sent.map((s) => s.to)).toEqual(['a', 'b']);
});

test('sent again after a failure it has its id until it arrived, also from a dialog opened anew', async () => {
  const run = new SeveralRun();
  const { sent, post, answer } = slow();
  run.type('Stop');
  const first = run.send(['a'], post, () => {});
  await answer('the answer was lost');
  expect(await first).toEqual({ sent: 0, missed: 1 });
  expect(run.get().became.get('a')).toEqual({ state: 'failed', why: 'the answer was lost' });
  run.opened();
  expect([run.get().became.size, run.get().text]).toEqual([0, 'Stop']);
  const again = run.send(['a'], post, () => {});
  await answer();
  await again;
  run.type('Stop');
  const anew = run.send(['a'], post, () => {});
  await answer();
  await anew;
  const [one, two, three] = sent.map((s) => s.id);
  expect(two).toBe(one as string);
  expect(three).not.toBe(one);
});
