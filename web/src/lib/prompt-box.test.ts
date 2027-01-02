import { describe, expect, test } from 'bun:test';
import type { BoxState } from './conversation';
import { boxEscape, boxFacts, boxOffer, MASTER_DRAFT, masterBox, sessionBox } from './prompt-box';
import { kindOffer } from './session-kind';

describe('one prompt box, configured per page', () => {
  test("a session's chat: files after @, commands after /, attachments, history, its own draft, the terminal's input, the costly-send confirm on its send, prepared and saved prompts", () => {
    expect(sessionBox('h1')).toEqual({
      at: 'files',
      slash: true,
      attach: true,
      images: false,
      draft: 'h1',
      history: true,
      terminal: true,
      now: false,
      cold: 'send',
      prepare: true,
      saved: true,
    });
  });

  test('through the Agent SDK: the same box, no terminal’s input read, images as such, and Send now', () => {
    const terminal = sessionBox('h1', kindOffer({ backing: 'terminal' }));
    expect(terminal).toEqual(sessionBox('h1'));
    expect(sessionBox('h1', kindOffer({ backing: 'chat' }))).toEqual({
      ...terminal,
      images: true,
      terminal: false,
      now: true,
    });
  });

  test('a chat with no hosted session keeps no draft', () => {
    expect(sessionBox(null).draft).toBeNull();
  });

  test('the Master page: sessions after @, no / menu, no attachments, no history; its draft kept; the confirm guards Send as mine; no prepared or saved prompts yet', () => {
    expect(masterBox()).toEqual({
      at: 'sessions',
      slash: false,
      attach: false,
      images: false,
      draft: MASTER_DRAFT,
      history: false,
      terminal: false,
      now: false,
      cold: 'extra',
      prepare: false,
      saved: false,
    });
  });

  test("the master's draft never takes a session's place", () => {
    expect(MASTER_DRAFT).not.toMatch(/^[0-9a-f-]{8,}$/);
    expect(sessionBox(MASTER_DRAFT).draft).toBe(MASTER_DRAFT);
  });
});

describe('what the box does, by kind and state', () => {
  const terminal = sessionBox('h1');
  const sdk = sessionBox('h1', kindOffer({ backing: 'chat' }));
  const at = (state: BoxState, empty = false, held = false) => ({ state, empty, held });

  test('through the Agent SDK: Send, waiting its turn beside Send now, waking, or kept', () => {
    const table: [BoxState, ReturnType<typeof boxOffer>][] = [
      ['ready', { send: 'sends', now: null, interrupt: false }],
      ['busy', { send: 'waits', now: 'ready', interrupt: true }],
      // A card waits on the owner: the text stays, whichever send is pressed.
      ['waiting', { send: null, now: null, interrupt: false }],
      ['asleep', { send: 'wakes', now: null, interrupt: false }],
      ['no-daemon', { send: null, now: null, interrupt: false }],
      ['not-hosted', { send: null, now: null, interrupt: false }],
    ];
    for (const [state, offer] of table) expect(boxOffer(sdk, at(state))).toEqual(offer);
  });

  test('Send now shows while a turn runs, disabled with nothing written', () => {
    expect(boxOffer(sdk, at('busy', true)).now).toBe('empty');
    expect(boxOffer(sdk, at('ready', true)).now).toBeNull();
  });

  test('in a terminal and on the Master page: never Send now, the rest the same', () => {
    for (const state of ['ready', 'busy', 'waiting', 'asleep'] as const) {
      for (const box of [terminal, masterBox()]) {
        expect(boxOffer(box, at(state))).toEqual({ ...boxOffer(sdk, at(state)), now: null });
      }
    }
    // A screen of Claude Code's own is open there: nothing goes, Interrupt stays.
    expect(boxOffer(terminal, at('busy', false, true))).toEqual({
      send: null,
      now: null,
      interrupt: true,
    });
  });
});

describe('Esc in the box', () => {
  const at = (over: Partial<Parameters<typeof boxEscape>[0]> = {}) =>
    boxEscape({ screen: false, state: 'ready', empty: true, open: false, ...over });

  test('leaves an empty box for the page, whatever the session does but work', () => {
    for (const state of ['ready', 'asleep', 'waiting', 'no-daemon', 'not-hosted'] as const) {
      expect(at({ state })).toBe('leave');
    }
  });

  test('does nothing with something written, nor with a menu or a popover open', () => {
    expect(at({ empty: false })).toBeNull();
    expect(at({ open: true })).toBeNull();
    expect(at({ empty: false, open: true })).toBeNull();
  });

  test('interrupts Claude, and closes a screen of its own, before it leaves', () => {
    expect(at({ state: 'busy' })).toBe('interrupt');
    expect(at({ state: 'busy', empty: false })).toBe('interrupt');
    expect(at({ screen: true })).toBe('screen');
    expect(at({ screen: true, state: 'busy', empty: false })).toBe('screen');
  });
});

test('the box’s facts: the model with its short name, and a mode that is not the usual one', () => {
  const modes = {
    model: 'claude-opus-5-6',
    modelName: 'Opus 5.6 (1M context)',
    permission: 'default',
  };
  const model = { name: 'Opus 5.6 (1M context)', short: 'Opus 5.6' };
  expect(boxFacts(modes)).toEqual({ model, mode: null });
  expect(boxFacts({ ...modes, permission: 'plan' })).toEqual({
    model,
    mode: { name: 'plan mode', short: 'plan' },
  });
  // Without the name Claude Code gives it, the one the rest of the app says; never the id.
  expect(boxFacts({ ...modes, modelName: null, permission: 'odd' })).toEqual({
    model: { name: 'Opus 5.6', short: 'Opus 5.6' },
    mode: { name: 'odd', short: 'odd' },
  });
  expect(boxFacts({ model: null, modelName: null, permission: 'plan' })).toEqual({
    model: null,
    mode: { name: 'plan mode', short: 'plan' },
  });
  expect(boxFacts({ model: null, modelName: null, permission: 'manual' })).toBeNull();
  expect(boxFacts(null)).toBeNull();
});
