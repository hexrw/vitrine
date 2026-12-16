import { describe, expect, test } from 'bun:test';
import type { ScreenDialog } from '@shared/types';
import { CARD_GRACE_MS, commandOf, FROM_HERE_MS, screenNotice } from './screen-notice';
import { BUILT_IN_COMMANDS } from './slash-commands';

const NOW = 1_000_000;
const model: ScreenDialog = {
  kind: 'other',
  title: 'Select model',
  name: 'Select model',
  keys: '↑/↓ to navigate · enter to save · esc to cancel',
  escCloses: true,
};
const base = {
  status: 'idle',
  waitingFor: null,
  statusAt: NOW - 60_000,
  card: false,
  dialog: undefined,
  sent: null,
  now: NOW,
};

describe('screenNotice', () => {
  test('nothing while Claude takes prompts or works in its input box', () => {
    expect(screenNotice(base)).toBeNull();
    expect(screenNotice({ ...base, status: 'busy', dialog: null })).toBeNull();
    expect(screenNotice({ ...base, status: null, dialog: model })).toBeNull();
  });

  test('Claude Code opened a dialog of its own: said at once, named once the screen is read', () => {
    const opened = { ...base, status: 'waiting', waitingFor: 'dialog open', statusAt: NOW - 100 };
    expect(screenNotice(opened)).toEqual({
      name: null,
      command: null,
      keys: null,
      escCloses: true,
      question: false,
      fromHere: false,
    });
    expect(screenNotice({ ...opened, dialog: model })).toMatchObject({
      name: 'Select model',
      keys: model.keys,
      escCloses: true,
    });
  });

  test('a command sent from this box names it and lets the page show the terminal', () => {
    const sent = { command: '/login', at: NOW - 2000 };
    const notice = screenNotice({
      ...base,
      status: 'waiting',
      waitingFor: 'dialog open',
      dialog: { ...model, title: null, name: null },
      sent,
    });
    expect(notice).toMatchObject({ name: '/login', command: '/login', fromHere: true });
    // Long ago, it is not what opened this one.
    const old = { command: '/login', at: NOW - FROM_HERE_MS - 1 };
    expect(
      screenNotice({ ...base, status: 'waiting', waitingFor: 'dialog open', sent: old }),
    ).toMatchObject({ name: null, command: null, fromHere: false });
  });

  test('a card answers it: nothing more', () => {
    expect(
      screenNotice({ ...base, status: 'waiting', waitingFor: 'permission prompt', card: true }),
    ).toBeNull();
  });

  test('a permission prompt with no card: after a moment, and never Esc', () => {
    const wait = { ...base, status: 'waiting', waitingFor: 'permission prompt' };
    expect(screenNotice({ ...wait, statusAt: NOW - CARD_GRACE_MS + 200 })).toBeNull();
    expect(screenNotice({ ...wait, statusAt: NOW - CARD_GRACE_MS })).toMatchObject({
      escCloses: false,
      fromHere: false,
    });
    expect(
      screenNotice({ ...wait, dialog: { ...model, kind: 'question', name: 'Colour' } }),
    ).toMatchObject({ question: true, escCloses: false, name: 'Colour' });
  });

  test('a screen read without the status (press Enter): said; gone once the screen is', () => {
    const enter: ScreenDialog = {
      kind: 'continue',
      title: null,
      name: null,
      keys: 'Press Enter to continue…',
      escCloses: false,
    };
    expect(screenNotice({ ...base, dialog: enter })).toMatchObject({ escCloses: false });
    expect(
      screenNotice({ ...base, status: 'waiting', waitingFor: 'dialog open', dialog: null }),
    ).not.toBeNull();
    expect(screenNotice({ ...base, dialog: null })).toBeNull();
  });
});

describe('commandOf and the / menu', () => {
  test('the command a prompt is, without its arguments', () => {
    expect(commandOf('/model')).toBe('/model');
    expect(commandOf('  /add-dir ../other')).toBe('/add-dir');
    expect(commandOf('plugin:skill /x')).toBeNull();
    expect(commandOf('What does /login do?')).toBeNull();
  });

  test('the commands that open a screen in the terminal are marked, /login among them', () => {
    const screens = BUILT_IN_COMMANDS.filter((c) => c.screen).map((c) => c.name);
    for (const name of ['config', 'model', 'login', 'status', 'resume', 'help', 'permissions']) {
      expect(screens).toContain(name);
    }
    expect(BUILT_IN_COMMANDS.find((c) => c.name === 'compact')?.screen).toBeUndefined();
    // Each name once.
    expect(new Set(BUILT_IN_COMMANDS.map((c) => c.name)).size).toBe(BUILT_IN_COMMANDS.length);
  });
});
