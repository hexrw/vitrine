// The warning about a listen address beyond this machine (src/core/host-names.ts), which the
// server's log and `vitrine doctor` say: the page has no password.
import { expect, test } from 'bun:test';
import { listenWarning } from '../src/core/host-names.ts';

test('nothing for an address only this machine reaches', () => {
  for (const host of [
    '127.0.0.1',
    '127.0.1.1',
    'localhost',
    'LocalHost',
    '::1',
    '[::1]',
    '::ffff:127.0.0.1',
  ])
    expect([host, listenWarning(host)]).toEqual([host, null]);
});

test('every address of the machine: no password, and who can reach it', () => {
  for (const host of ['0.0.0.0', '::', '[::]']) {
    const said = listenWarning(host) ?? '';
    expect(said).toContain('NO PASSWORD');
    expect(said).toContain('every network address of this computer');
    expect(said).toContain('anyone whose device can reach that address');
    expect(said).not.toContain('\n');
  }
});

test('one address or a name beyond this machine is named', () => {
  for (const host of ['192.0.2.7', 'board.example.com', '127.example.com', '2001:db8::7'])
    expect(listenWarning(host)).toContain(`listens on ${host}, beyond this computer`);
});
