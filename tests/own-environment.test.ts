// What a test file leaves in the environment does not reach the next file of the same run
// (tests/own-environment.ts, put back by tests/heavy-preload.ts).
import { afterAll, expect, test } from 'bun:test';
import { keepOwn } from './own-environment.ts';

const LEAKS = ['HOME', 'PATH', 'XDG_CONFIG_HOME', 'VITRINE_HOME', 'VITRINE_SESSIONS_SOCKET'];
const own = { ...process.env };
afterAll(() => {
  for (const name of LEAKS) {
    if (own[name] === undefined) delete process.env[name];
    else process.env[name] = own[name];
  }
});

/** Bun asks for a file by its path before it loads it; that this one is missing comes after. */
async function nextFile(): Promise<void> {
  const next = './no-such-file.test.ts';
  await import(next).catch(() => null);
}

test('a changed name and a deleted one are put back, and one that was added is gone', () => {
  const env: Record<string, string | undefined> = {
    HOME: '/Users/me',
    PATH: '/usr/bin',
    VITRINE_COMPUTER_WORD: 'Mac',
    EMPTY: '',
  };
  const began = { ...env };
  const putBack = keepOwn(env);
  env.HOME = '/tmp/leak';
  env.VITRINE_COMPUTER_WORD = 'computer';
  env.EMPTY = 'full';
  env.XDG_CONFIG_HOME = '/tmp/leak/.config';
  env.VITRINE_SESSIONS_SOCKET = '/tmp/leak/none.sock';
  delete env.PATH;
  putBack();
  expect(env).toEqual(began);
  expect(Object.keys(env).sort()).toEqual(Object.keys(began).sort());
});

test('the run puts them back as it comes to its next test file', async () => {
  for (const name of LEAKS) process.env[name] = '/tmp/leak';
  await nextFile();
  // Names alone: a failure must not print what the environment holds.
  const names = Object.keys({ ...own, ...process.env });
  expect(names.filter((name) => process.env[name] !== own[name])).toEqual([]);
});

test('the time zone and a proxy too, which Bun keeps when their names are only deleted', async () => {
  const offset = () => new Date(2027, 0, 1).getTimezoneOffset();
  const before = offset();
  process.env.TZ = before === -60 ? 'America/New_York' : 'Europe/Prague';
  process.env.HTTP_PROXY = 'http://127.0.0.1:9';
  expect(offset()).not.toBe(before);
  await nextFile();
  expect(offset()).toBe(before);
  expect(process.env.HTTP_PROXY ?? '').toBe(own.HTTP_PROXY ?? '');
});
