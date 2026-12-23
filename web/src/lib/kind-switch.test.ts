// Continue without a terminal, Continue in a terminal: which one a session has, when it can be
// asked for, and what a refusal says.
import { describe, expect, test } from 'bun:test';
import type { HostedSession } from '@shared/types';
import { ROW_MENU } from './glossary-menus';
import { RUNS_IN, TERMINAL } from './glossary-terminal';
import { SWITCH_TO, switchEntry, switchRefusal } from './kind-switch';

const terminal: Pick<HostedSession, 'backing' | 'liveElsewhere'> = { backing: 'terminal' };
const sdk: typeof terminal = { backing: 'chat' };

describe('the entry of each kind', () => {
  test('one each, to the other kind', () => {
    const there = switchEntry(terminal, { daemon: true, sdkOn: true });
    expect([there.id, there.label, there.disabled]).toEqual([
      'withoutTerminal',
      'Continue without a terminal',
      null,
    ]);
    expect(SWITCH_TO[there.id]).toBe('chat');
    const back = switchEntry(sdk, { daemon: true, sdkOn: true });
    expect([back.id, back.label, back.disabled]).toEqual([
      'inTerminal',
      'Continue in a terminal',
      null,
    ]);
    expect(SWITCH_TO[back.id]).toBe('terminal');
  });

  test('while the setting is off, or not read yet: no way in, always a way back', () => {
    for (const sdkOn of [false, undefined]) {
      expect(switchEntry(terminal, { daemon: true, sdkOn }).disabled).toBe(RUNS_IN.off);
      expect(switchEntry(sdk, { daemon: true, sdkOn }).disabled).toBeNull();
    }
  });

  test('without the daemon, or while it runs elsewhere: neither, with why', () => {
    for (const s of [terminal, sdk]) {
      expect(switchEntry(s, { daemon: false, sdkOn: true }).disabled).toBe(ROW_MENU.noDaemon);
      expect(
        switchEntry({ ...s, liveElsewhere: true }, { daemon: true, sdkOn: true }).disabled,
      ).toBe(TERMINAL.elsewhereRow);
    }
  });
});

test('a refusal says the server’s words; a server that knows no switch, the page’s own', () => {
  expect(switchRefusal({ status: 409, message: 'A turn runs.' })).toBe('A turn runs.');
  expect(switchRefusal({ status: 503, message: 'not running' })).toBe('not running');
  expect(switchRefusal({ status: 404, message: 'not found' })).toBe(RUNS_IN.cannotSwitch);
});
