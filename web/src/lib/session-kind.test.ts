import { describe, expect, test } from 'bun:test';
import { BACKINGS } from '@shared/start-options';
import type { HostedSession } from '@shared/types';
import { COMPACT_NOW, TERMINAL } from './glossary-terminal';
import { startProblem } from './hosted';
import {
  asleepLine,
  continueCommand,
  kindMark,
  kindOffer,
  noTerminal,
  paneOf,
  removeWords,
  runsInLine,
  sdkSessionIds,
  throughSdk,
} from './session-kind';
import { viewEntries } from './session-views';

const session = (over: Partial<HostedSession> = {}) => ({
  backing: 'chat' as HostedSession['backing'],
  state: 'sleeping' as HostedSession['state'],
  claudeSessionId: 'c1',
  cwd: '/Users/me/Work/shop',
  ...over,
});

describe('what a session’s page offers by its kind', () => {
  test('in a terminal: both views, its screen, its hooks, woken when opened, no Send now', () => {
    const all = {
      terminal: true,
      screen: true,
      hooks: true,
      wakeOnOpen: true,
      sendNow: false,
      ownCommands: false,
      images: false,
    };
    expect(kindOffer({ backing: 'terminal' })).toEqual(all);
    // No record yet, or one from a server that says nothing of it: as every session was.
    for (const s of [null, undefined, {}]) expect(kindOffer(s)).toEqual(all);
  });

  test('through the Agent SDK: the chat, nothing that needs a terminal, and Send now', () => {
    expect(kindOffer({ backing: 'chat' })).toEqual({
      terminal: false,
      screen: false,
      hooks: false,
      wakeOnOpen: false,
      sendNow: true,
      ownCommands: true,
      images: true,
    });
  });

  test('the pane shows the view asked for, or the chat where there is no terminal', () => {
    for (const asked of ['chat', 'terminal'] as const) {
      expect(paneOf({ backing: 'terminal' }, asked)).toBe(asked);
      expect(paneOf(undefined, asked)).toBe(asked);
      expect(paneOf({ backing: 'chat' }, asked)).toBe('chat');
    }
  });

  test('its views on a phone: Terminal stays listed, disabled with why', () => {
    const why = noTerminal({ backing: 'chat' });
    expect(why).toContain('no terminal');
    expect(viewEntries('chat', true, why).find((e) => e.id === 'terminal')?.disabled).toBe(why);
    expect(noTerminal({ backing: 'terminal' })).toBeNull();
    expect(viewEntries('chat', true, null)).toEqual(viewEntries('chat', true));
    expect(viewEntries('chat', true).some((e) => 'disabled' in e)).toBe(false);
  });
});

describe('going on in a terminal outside Vitrine', () => {
  test('the command, only while it sleeps here', () => {
    expect(continueCommand(session())).toBe('cd /Users/me/Work/shop && claude --resume c1');
    expect(continueCommand(session({ state: 'exited' }))).toContain('claude --resume c1');
    expect(continueCommand(session({ state: 'running' }))).toBeNull();
  });

  test('none while its Claude session is not known, it runs elsewhere, or it has a terminal', () => {
    expect(continueCommand(session({ claudeSessionId: null }))).toBeNull();
    expect(continueCommand(session({ liveElsewhere: true }))).toBeNull();
    expect(continueCommand(session({ backing: 'terminal' }))).toBeNull();
  });
});

test('Remove is named for what it takes away: no terminal where there is none', () => {
  expect(removeWords({ backing: 'terminal' }).entry).toBe('Remove terminal');
  expect(removeWords(null).entry).toBe('Remove terminal');
  const sdk = removeWords({ backing: 'chat' });
  expect(sdk.entry).toBe('End and take off the list');
  for (const words of Object.values(sdk)) expect(words).not.toMatch(/terminal/i);
});

describe('asleep, with opening waking nothing', () => {
  const asleep = (over: Partial<HostedSession> = {}) => ({
    ...session(),
    archivedAt: null as HostedSession['archivedAt'],
    exitReason: null as HostedSession['exitReason'],
    exitCode: null as HostedSession['exitCode'],
    ...over,
  });

  test('a line above the box says what wakes it', () => {
    expect(asleepLine(asleep(), true)).toBe('Asleep. Sending a message wakes it.');
  });

  test('none while it runs, sending cannot wake it, it is archived, or opening wakes it', () => {
    expect(asleepLine(asleep({ state: 'running' }), true)).toBeNull();
    expect(asleepLine(asleep(), false)).toBeNull();
    expect(asleepLine(asleep({ archivedAt: 1 }), true)).toBeNull();
    expect(asleepLine(asleep({ backing: 'terminal' }), true)).toBeNull();
    expect(asleepLine(null, true)).toBeNull();
  });

  test('one that opening wakes, left asleep since the tab was opened from outside: why', () => {
    const terminal = asleep({ backing: 'terminal' });
    const why = 'Opened from outside Vitrine, so it was left asleep.';
    expect(asleepLine(terminal, true, true)).toBe(why);
    expect(asleepLine({ ...terminal, state: 'exited' }, true, true)).toBe(why);
    expect(asleepLine({ ...terminal, state: 'running' }, true, true)).toBeNull();
    expect(asleepLine({ ...terminal, archivedAt: 1 }, true, true)).toBeNull();
    // Through the Agent SDK opening wakes nothing anyway: its own line.
    expect(asleepLine(asleep(), true, true)).toBe('Asleep. Sending a message wakes it.');
  });

  test('one whose wake found no Claude Code: the words of the bar under the terminal', () => {
    const missing = asleep({
      backing: 'terminal',
      state: 'exited',
      exitReason: 'crashed',
      exitCode: 127,
    });
    expect(asleepLine(missing, true)).toBe(startProblem(missing));
    expect(asleepLine(missing, true)).toContain('no claude command was found');
    // Before why it was left asleep: a message would meet the same end.
    expect(asleepLine(missing, true, true)).toBe(startProblem(missing));
    // Gone while a wake waits its turn, once it runs, for any other end and when archived.
    expect(asleepLine({ ...missing, wakeAhead: 0 }, true)).toBeNull();
    expect(asleepLine({ ...missing, state: 'running' }, true)).toBeNull();
    expect(asleepLine({ ...missing, exitCode: 1 }, true)).toBeNull();
    expect(asleepLine({ ...missing, archivedAt: 1 }, true)).toBeNull();
    expect(asleepLine(missing, false)).toBeNull();
  });
});

describe('words both kinds read', () => {
  test('name no terminal: one without has none to show or to lose', () => {
    for (const words of [COMPACT_NOW.body, TERMINAL.removedBody]) {
      expect(words.toLowerCase()).not.toContain('terminal');
    }
  });
});

describe('where the kind shows', () => {
  test('a mark and a line for the Agent SDK, nothing for a terminal', () => {
    expect(kindMark({ backing: 'chat' })).toBe('Runs through the Agent SDK');
    expect(runsInLine({ backing: 'chat' })).toBe('Runs in: The Agent SDK');
    for (const s of [{ backing: 'terminal' as const }, {}, null]) {
      expect(kindMark(s)).toBeNull();
      expect(runsInLine(s)).toBeNull();
      expect(throughSdk(s)).toBe(false);
    }
  });

  test('in the words New session chose it by', () => {
    const line = runsInLine({ backing: 'chat' }) ?? '';
    expect(line.startsWith(TERMINAL.startRunsIn)).toBe(true);
    expect(line).toContain(BACKINGS.find((b) => b.value === 'chat')?.label ?? '?');
  });

  test('the board’s cards find theirs by its Claude session, once that is known', () => {
    expect(
      sdkSessionIds([
        session({ claudeSessionId: 'c1' }),
        session({ claudeSessionId: 'c2', backing: 'terminal' }),
        session({ claudeSessionId: null }),
      ]),
    ).toEqual(['c1']);
    expect(sdkSessionIds([])).toEqual([]);
  });
});
