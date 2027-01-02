// Addresses of repositories, pull requests and issues (src/core/forge.ts): whose host they name.
import { expect, test } from 'bun:test';
import { isHost, parsePullRequestUrl, parseRemote, parseWorkItemUrl } from '../src/core/forge.ts';

const HOSTS = [
  'github.com',
  'git.example.com:8443',
  'github.com-work',
  'my_gitlab',
  '10.0.0.7',
  '[2001:db8::1]:443',
];
const NONE = [
  '',
  'a.example#.github.com',
  'a.example?.github.com',
  'a.example\\.github.com',
  'a.example/.github.com',
  'me@a.example',
  'a.example%23.github.com',
  '-a.example',
  'a.example:x',
  'a b.example',
];

test('a host is a name or an address with its port, and nothing else', () => {
  expect(HOSTS.filter((host) => !isHost(host))).toEqual([]);
  expect(NONE.filter(isHost)).toEqual([]);
  // What an address made with it is asked of.
  for (const host of HOSTS) expect(new URL(`http://${host}/x`).host).toBe(host);
});

test('a remote, a pull request and an issue name a plain host or none', () => {
  expect(parseRemote('git@github.com-work:example/shop.git')?.host).toBe('github.com-work');
  expect(parseRemote('ssh://git@git.example.com:22/example/shop')?.host).toBe('git.example.com');
  // With a slash in it, what stands before the slash is the host.
  const named = (of: { host: string | null } | null) => of?.host ?? 'a.example';
  for (const host of NONE) {
    expect(named(parseRemote(`git@${host}:example/shop`))).toBe('a.example');
    for (const path of ['pull/1', '-/merge_requests/1']) {
      expect(named(parsePullRequestUrl(`https://${host}/example/shop/${path}`))).toBe('a.example');
    }
    for (const path of ['example/shop/issues/1', 'example/shop/-/issues/1', 'browse/PRJ-1']) {
      expect(named(parseWorkItemUrl(`https://${host}/${path}`))).toBe('a.example');
    }
  }
});
