// What a test file leaves in HOME and its like does not reach the next file of the same run
// (tests/own-environment.ts, put back by tests/heavy-preload.ts).
import { afterAll, expect, test } from 'bun:test';
import { keepOwn, OWN } from './own-environment.ts';

const own = { ...process.env };
afterAll(() => {
  for (const name of OWN) {
    if (own[name] === undefined) delete process.env[name];
    else process.env[name] = own[name];
  }
});

test('a changed name is put back, one that was not set is unset, and others are left', () => {
  const env: Record<string, string | undefined> = { HOME: '/Users/me', PATH: '/usr/bin' };
  const putBack = keepOwn(env);
  env.HOME = '/tmp/leak';
  env.XDG_CONFIG_HOME = '/tmp/leak/.config';
  delete env.PATH;
  env.VITRINE_HOME = '/tmp/store';
  putBack();
  expect(env).toEqual({ HOME: '/Users/me', PATH: '/usr/bin', VITRINE_HOME: '/tmp/store' });
});

test('the run puts them back as it comes to its next test file', async () => {
  for (const name of OWN) process.env[name] = '/tmp/leak';
  process.env.VITRINE_LEFT = 'as it is';
  // Bun asks for a file by its path before it loads it; that this one is missing comes after.
  const next = './no-such-file.test.ts';
  await import(next).catch(() => null);
  for (const name of OWN) expect(process.env[name]).toBe(own[name] as string);
  expect(process.env.VITRINE_LEFT).toBe('as it is');
  delete process.env.VITRINE_LEFT;
});
