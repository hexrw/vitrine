import { describe, expect, test } from 'bun:test';
import type { CacheStatus, HostedSession, LiveWhere, Session } from '@shared/types';
import { BOX } from './glossary-chat';
import { ROW_MENU } from './glossary-menus';
import { CAN, TERMINAL } from './glossary-terminal';
import { type CanTarget, continueCost, continueEntry, sessionCan } from './session-can';

const NOW = 1_800_000_000_000;
const HOST = 'studio';

type Hosted = Pick<HostedSession, 'state' | 'archivedAt' | 'liveElsewhere' | 'liveWhere'>;
const hosted = (over: Partial<Hosted> = {}): Hosted => ({
  state: 'sleeping',
  archivedAt: null,
  ...over,
});

type Known = Pick<Session, 'status' | 'cwd' | 'host' | 'archived'>;
const session = (over: Partial<Known> = {}): Known => ({
  status: 'ended',
  cwd: '/Users/me/Work/shop',
  host: HOST,
  archived: false,
  ...over,
});

const KITTY: LiveWhere = {
  kind: 'terminal',
  name: 'kitty',
  program: 'kitty',
  inside: null,
  tty: 'ttys003',
  pid: 4711,
  since: null,
};

const can = (over: CanTarget) => sessionCan({ host: HOST, now: NOW, ...over });

describe('what can be done with a session, by where it runs', () => {
  test('one that runs here: everything, and no words on its row', () => {
    expect(can({ hosted: hosted({ state: 'running' }) })).toEqual({
      place: 'running',
      read: true,
      answers: 'now',
      type: null,
      wake: null,
      continueHere: null,
      short: null,
    });
  });

  test('asleep here: a message wakes it, and so does Wake', () => {
    for (const state of ['sleeping', 'exited'] as const) {
      const c = can({ hosted: hosted({ state }) });
      expect(c).toMatchObject({ place: 'sleeping', type: null, wake: { disabled: null } });
      expect(c.short).toBe('Sleeping: a message wakes it');
      expect(c.continueHere).toBeNull();
    }
  });

  test('archived here: a message brings it back; there is no Wake', () => {
    const c = can({ hosted: hosted({ archivedAt: 1 }) });
    expect(c).toMatchObject({ place: 'archived', type: null, wake: null });
    expect(c.short).toBe('Archived: a message brings it back');
  });

  test('in the list, running elsewhere: read and answered, not typed into nor woken', () => {
    const c = can({ hosted: hosted({ liveElsewhere: true, liveWhere: KITTY }) });
    expect(c).toMatchObject({ place: 'elsewhere', read: true, answers: 'next' });
    expect(c.type).toBe(
      'Running elsewhere: in kitty (pid 4711, ttys003). Here you can read it and answer its questions; write to it in its own terminal, or close it there to go on in Vitrine.',
    );
    expect(c.short).toBe('Running elsewhere: in kitty · read and answer here');
    expect(c.wake).toEqual({ disabled: TERMINAL.elsewhereRow });
    // It has its place in Vitrine already: Wake is the way on once it is closed there.
    expect(c.continueHere).toBeNull();
    // What runs here is never held back by the mark.
    expect(can({ hosted: hosted({ state: 'running', liveElsewhere: true }) }).place).toBe(
      'running',
    );
  });

  test('not in the list, running elsewhere: the same words, Continue disabled with why', () => {
    for (const status of ['busy', 'waiting', 'idle'] as const) {
      const c = can({ hosted: null, session: session({ status }), liveWhere: KITTY });
      const listed = can({ hosted: hosted({ liveElsewhere: true, liveWhere: KITTY }) });
      expect([c.place, c.type, c.short]).toEqual(['elsewhere', listed.type, listed.short]);
      expect(c.continueHere).toEqual({ disabled: 'Running elsewhere: close it there first' });
      expect(c.wake).toBeNull();
    }
    // Where it runs not read: the state alone, then what can be done.
    const unread = can({ hosted: null, session: session({ status: 'idle' }) });
    expect(unread.type).toStartWith('Running elsewhere. Here you can read it');
    expect(unread.short).toBe('Running elsewhere · read and answer here');
  });

  test('ended elsewhere: Continue in Vitrine is the way on', () => {
    const c = can({ hosted: null, session: session() });
    expect(c).toMatchObject({ place: 'ended', answers: 'next', wake: null });
    expect(c.type).toBe(CAN.ended);
    expect(c.type).toContain(CAN.continueHere);
    expect(c.continueHere).toEqual({ disabled: null });
  });

  test('ended, and why it cannot go on here now', () => {
    const why = (over: Partial<Known>) => can({ session: session(over) }).continueHere?.disabled;
    expect(why({ archived: true })).toBe(CAN.archivedFirst);
    expect(why({ cwd: null })).toBe(CAN.noFolder);
  });

  test('ran on another machine: never offered here', () => {
    const c = can({ session: session({ host: 'laptop' }) });
    expect(c).toMatchObject({ place: 'other-machine', continueHere: null, wake: null });
    expect(c.type).toBe(TERMINAL.otherHost('laptop'));
    // Its machine not recorded, or this one's name not read yet: taken as this machine's.
    expect(can({ session: session({ host: null }) }).place).toBe('ended');
    expect(can({ session: session({ host: 'laptop' }), host: null }).place).toBe('ended');
  });

  test('without the daemon nothing is typed, woken or continued', () => {
    const off = { daemon: false };
    expect(can({ hosted: hosted({ state: 'running' }), ...off }).type).toBe(BOX.noDaemon);
    expect(can({ hosted: hosted(), ...off }).wake).toEqual({ disabled: ROW_MENU.noDaemon });
    expect(can({ session: session(), ...off }).continueHere).toEqual({
      disabled: ROW_MENU.noDaemon,
    });
  });

  test('with sessions off on the server, Continue is not offered', () => {
    expect(can({ session: session(), off: true })).toMatchObject({
      type: CAN.endedOnly,
      continueHere: null,
    });
    expect(can({ session: session({ status: 'idle' }), off: true }).continueHere).toBeNull();
  });
});

describe('Continue in Vitrine', () => {
  const RULE = { on: true, overTokens: 500_000 };
  const cache = (tokens: number): CacheStatus => ({
    refreshedAt: NOW,
    expiresAt: NOW + 3_600_000,
    lifetimeMs: 3_600_000,
    lifetimeFrom: 'written',
    tokens,
  });

  test('says what its first message costs by the rule the chat’s send asks by', () => {
    // Read whole again although the cache still lives: a resumed session's request is a new one.
    expect(continueCost(cache(620_000), RULE)).toMatch(/^Its first message here reads all 620/);
    expect(continueCost(cache(500_000), RULE)).toBeNull();
    expect(continueCost(cache(620_000), { ...RULE, on: false })).toBeNull();
    expect(continueCost(null, RULE)).toBeNull();
  });

  test('its menu entry: with what it does or costs, or why not now; none where never offered', () => {
    const ended = can({ session: session() });
    expect(continueEntry(ended)).toMatchObject({
      id: 'continueHere',
      label: 'Continue in Vitrine',
      disabled: null,
      note: CAN.continueNote,
    });
    expect(continueEntry(ended, 'It costs.')?.note).toBe('It costs.');
    expect(continueEntry(can({ session: session({ status: 'busy' }) }))?.disabled).toBe(
      TERMINAL.elsewhereRow,
    );
    expect(continueEntry(can({ hosted: hosted() }))).toBeNull();
    expect(continueEntry(null)).toBeNull();
  });
});
