import { describe, expect, test } from 'bun:test';
import type { ChatHookState, ChatHooksResponse } from '@shared/types';
import { hooksNote, lastTextAt, ownSince, SILENT_AFTER_MS } from './hooks-note';

const NOW = 2_000_000;
const STARTED = NOW - 600_000;
const here = (event: string): ChatHookState => ({
  event,
  state: 'here',
  url: `http://127.0.0.1:4747/api/hooks/${event}`,
});
const hooks = (display: Partial<ChatHookState> = {}, more: Partial<ChatHooksResponse> = {}) => ({
  hooks: [{ ...here('MessageDisplay'), ...display }, here('PermissionRequest')],
  file: '/Users/me/.claude/settings.json',
  unreadable: null,
  base: 'http://127.0.0.1:4747',
  startedAt: STARTED,
  heardAt: null,
  refused: null,
  command: 'vitrine hooks install',
  ...more,
});
const input = { heardAt: null, lastTextAt: null, since: null, busy: true, now: NOW };

describe('hooksNote', () => {
  test('nothing while not read, and nothing when all is well and Claude has not written yet', () => {
    expect(hooksNote({ ...input, hooks: undefined })).toBeNull();
    expect(hooksNote({ ...input, hooks: hooks() })).toBeNull();
    // Written before the server started: its hooks could not have been heard.
    expect(hooksNote({ ...input, hooks: hooks(), lastTextAt: STARTED - 1000 })).toBeNull();
    // Heard: all is well.
    expect(
      hooksNote({ ...input, hooks: hooks(), heardAt: NOW - 100, lastTextAt: NOW - 9000 }),
    ).toBeNull();
  });

  test('not installed: said while Claude works, with Install', () => {
    const missing = hooks({ state: 'missing', url: null });
    expect(hooksNote({ ...input, hooks: missing })).toEqual({
      kind: 'missing',
      detail: null,
      installs: true,
    });
    expect(hooksNote({ ...input, hooks: missing, busy: false })).toBeNull();
  });

  test('another address, an old secret, unreadable settings, a server beyond this machine', () => {
    const url = 'http://127.0.0.1:4800/api/hooks/MessageDisplay';
    expect(hooksNote({ ...input, hooks: hooks({ state: 'elsewhere', url }) })).toEqual({
      kind: 'elsewhere',
      detail: url,
      installs: true,
    });
    expect(hooksNote({ ...input, hooks: hooks({ state: 'secret' }) })).toMatchObject({
      kind: 'secret',
      installs: true,
    });
    expect(
      hooksNote({ ...input, hooks: hooks({}, { unreadable: 'not valid JSON; left as it is' }) }),
    ).toEqual({ kind: 'unreadable', detail: 'not valid JSON; left as it is', installs: false });
    expect(hooksNote({ ...input, hooks: hooks({}, { base: null }) })).toMatchObject({
      kind: 'remote',
      installs: false,
    });
  });

  test('installed, yet Claude wrote since the server started without a call: said, working or not', () => {
    const wrote = { ...input, hooks: hooks(), lastTextAt: NOW - SILENT_AFTER_MS };
    expect(hooksNote(wrote)).toEqual({ kind: 'silent', detail: null, installs: false });
    expect(hooksNote({ ...wrote, busy: false })).toMatchObject({ kind: 'silent' });
    // A moment after the text came, the call may be on its way: not yet.
    expect(hooksNote({ ...wrote, lastTextAt: NOW - 1000 })).toBeNull();
  });

  test('a reply from before the session began here says nothing of its hook, until its own turn', () => {
    const copied = { ...input, hooks: hooks(), lastTextAt: NOW - 60_000, since: NOW - 30_000 };
    expect(hooksNote(copied)).toBeNull();
    expect(hooksNote({ ...copied, busy: false })).toBeNull();
    expect(hooksNote({ ...copied, lastTextAt: NOW - 10_000 })).toMatchObject({ kind: 'silent' });
    expect(hooksNote({ ...copied, lastTextAt: NOW - 10_000, heardAt: NOW - 12_000 })).toBeNull();
    // A problem in the settings is still said while Claude works.
    expect(hooksNote({ ...copied, hooks: hooks({ state: 'missing', url: null }) })).toMatchObject({
      kind: 'missing',
    });
  });
});

describe('ownSince', () => {
  const at = { createdAt: 1000, startedAt: 2000 };

  test('its process starting here, else its creation; nothing for a session not run here', () => {
    expect(ownSince(at)).toBe(2000);
    expect(ownSince({ ...at, startedAt: null })).toBe(1000);
    expect(ownSince(null)).toBeNull();
    expect(ownSince(undefined)).toBeNull();
  });

  test('a branch made and a rewind done in a process that already ran', () => {
    expect(ownSince({ ...at, branchedAt: 5000 })).toBe(5000);
    expect(ownSince({ ...at, branchedAt: 1500 })).toBe(2000);
    const rewoundFrom = [
      { id: 'later', title: null, at: 9000 },
      { id: 'first', title: null, at: 4000 },
    ];
    expect(ownSince({ ...at, rewoundFrom })).toBe(9000);
  });
});

test('lastTextAt: the newest text that says when', () => {
  expect(
    lastTextAt([
      { kind: 'text', at: 10 },
      { kind: 'prompt', at: 30 },
      { kind: 'text', at: null },
    ]),
  ).toBe(10);
  expect(lastTextAt([{ kind: 'prompt', at: 5 }])).toBeNull();
});
