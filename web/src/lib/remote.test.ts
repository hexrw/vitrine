import { describe, expect, test } from 'bun:test';
import type { RemoteDevice, RemoteStatusResponse } from '@shared/types';
import { asksWho, firstScreen } from './first-screen';
import { REMOTE } from './glossary-remote';
import {
  addressParts,
  codeTries,
  countdown,
  deviceLine,
  needsWarning,
  openedLine,
  setupSteps,
  shownCode,
  statusEvery,
  switchLine,
  typedCode,
  wayLine,
} from './remote';

const OFF: RemoteStatusResponse = {
  on: false,
  address: null,
  name: 'mac.example.ts.net',
  login: 'ana@example.com',
  since: null,
  way: 'Fake way',
  ready: true,
  refusal: null,
  offReason: null,
  warnCertificates: true,
  offByHand: 'fake-way off',
};

describe('the state in words', () => {
  test('off and ready, on, and off with a refusal and what to do', () => {
    expect(switchLine(OFF)).toBe(REMOTE.switchOff);
    expect(switchLine({ ...OFF, waiting: true })).toBe(
      'Waiting for Fake way to answer; remote access then goes on again by itself.',
    );
    expect(wayLine(OFF)).toBe('Fake way: running, HTTPS on');
    const on = { ...OFF, on: true, address: 'https://mac.example.ts.net', since: 1 };
    expect(switchLine(on)).toBe(REMOTE.switchOn);
    expect(wayLine(on)).toBe('Fake way serves this Mac');
    const refused = {
      ...OFF,
      ready: false,
      refusal: { code: 'no-https', words: 'HTTPS is off.', todo: 'Turn it on.' },
    } satisfies RemoteStatusResponse;
    expect(wayLine(refused)).toBe('HTTPS is off. Turn it on.');
    expect(setupSteps(refused)).toEqual([]);
  });

  test('no Tailscale: what is wrong in one line, then the steps, the phone among them', () => {
    const none = {
      ...OFF,
      ready: false,
      refusal: { code: 'not-installed', words: 'Not installed.', todo: 'Install it.' },
    } satisfies RemoteStatusResponse;
    expect(wayLine(none)).toBe('Not installed.');
    expect(setupSteps(none)).toHaveLength(3);
    expect(setupSteps(none)[1]).toContain('the same login');
    expect(setupSteps(none)[2]).toContain(REMOTE.pair);
    expect(setupSteps({ ...none, on: true })).toEqual([]);
    expect(setupSteps(OFF)).toEqual([]);
    // Read again by itself until Tailscale is there; never once it is.
    expect(statusEvery(none)).toBe(10_000);
    expect(statusEvery(OFF)).toBe(false);
    expect(statusEvery(undefined)).toBe(false);
    expect(statusEvery({ ...OFF, waiting: true })).toBe(5_000);
  });

  test('the warning: shown before the first On only; its own refusal is not the way in line', () => {
    expect(needsWarning(OFF)).toBe(true);
    expect(needsWarning({ ...OFF, warnCertificates: false })).toBe(false);
    const asked = {
      ...OFF,
      refusal: { code: 'certificates', words: 'Confirm.', todo: null },
    } satisfies RemoteStatusResponse;
    expect(wayLine(asked)).toBe('Fake way: running, HTTPS on');
  });

  test('a shown code: its wrong tries; nothing for another code', () => {
    const shown = { expiresAt: 100 };
    const state = { expiresAt: 100, live: true, wrongTries: 0 };
    expect(codeTries(undefined, shown)).toBeNull();
    expect(codeTries(null, shown)).toBeNull();
    expect(codeTries(state, shown)).toBeNull();
    expect(codeTries({ ...state, wrongTries: 1 }, shown)).toBe('1 wrong try');
    expect(codeTries({ ...state, wrongTries: 2 }, { expiresAt: 101 })).toBeNull();
    expect(codeTries({ ...state, live: false, wrongTries: 12 }, shown)).toBe('12 wrong tries');
  });

  test('a device: paired and seen, never seen, until when it is let in, revoked, expired', () => {
    const when = (ms: number) => `t${ms}`;
    const device: RemoteDevice = {
      id: 'd',
      name: 'Phone',
      pairedAt: 1,
      lastSeenAt: 2,
      revokedAt: null,
      expiresAt: 100,
      actions: [],
    };
    expect(deviceLine(device, 50, when)).toBe('paired t1, seen t2, let in until t100');
    expect(deviceLine({ ...device, lastSeenAt: null }, 50, when)).toBe(
      'paired t1, not seen yet, let in until t100',
    );
    expect(deviceLine({ ...device, revokedAt: 3 }, 50, when)).toBe('paired t1, revoked t3');
    const day = 86_400_000;
    const unused = { ...device, expiresAt: 2 + 30 * day };
    expect(deviceLine(unused, 3, when)).toBe(
      `paired t1, seen t2, let in until t${2 + 30 * day} unless used before then`,
    );
    expect(deviceLine(unused, 31 * day, when)).toBe(`paired t1, ${REMOTE.expired}`);
    // Used until its 90 days since pairing were over.
    const old = { ...device, lastSeenAt: 89 * day, expiresAt: 1 + 90 * day };
    expect(deviceLine(old, 91 * day, when)).toBe(`paired t1, ${REMOTE.tooOld}`);
    // The session it opened last; nothing before the first, or from an older server.
    expect(openedLine(device, when)).toBeNull();
    expect(openedLine({ opened: [] }, when)).toBeNull();
    const opened = [
      { at: 9, view: 'chat' as const, sessionId: 's2', title: 'Cart total' },
      { at: 8, view: 'terminal' as const, sessionId: 's1', title: 'Notes' },
    ];
    expect(openedLine({ opened }, when)).toBe('Last opened: Cart total, t9');
  });
});

describe('the code', () => {
  test('shown in two groups; typed tidied as it is typed', () => {
    expect(shownCode('K7MPQ4RW')).toBe('K7MP-Q4RW');
    expect(typedCode('k7mp')).toBe('K7MP');
    expect(typedCode('k7mpq')).toBe('K7MP-Q');
    expect(typedCode(' k7 mp-q4rw extra')).toBe('K7MP-Q4RW');
  });

  test('the countdown: minutes and seconds left, null once over', () => {
    expect(countdown(300_000, 0)).toBe('5:00');
    expect(countdown(291_000, 0)).toBe('4:51');
    expect(countdown(1_500, 1_000)).toBe('0:01');
    expect(countdown(1_000, 1_000)).toBeNull();
  });

  test('only a page over HTTPS asks who it is', () => {
    expect(asksWho('https:')).toBe(true);
    expect(asksWho('http:')).toBe(false);
  });

  test('over HTTPS without an answer from "who am I", the app is not drawn', () => {
    expect(firstScreen('http:', null)).toBe('app');
    expect(firstScreen('https:', null)).toBe('no-answer');
    expect(firstScreen('https:', { caller: 'unpaired' })).toBe('pairing');
    for (const caller of ['device', 'local', 'outside'] as const) {
      expect(firstScreen('https:', { caller })).toBe('app');
    }
  });
});

describe('addressParts', () => {
  test('the host to type without https://, the full address to copy and scan', () => {
    expect(addressParts('https://mac.example.ts.net')).toEqual({
      host: 'mac.example.ts.net',
      full: 'https://mac.example.ts.net',
    });
  });

  test('a trailing slash and spaces are dropped from the host', () => {
    expect(addressParts(' https://mac.example.ts.net/ ').host).toBe('mac.example.ts.net');
  });

  test('an address without a scheme is its own host', () => {
    expect(addressParts('mac.example.ts.net').host).toBe('mac.example.ts.net');
  });
});
