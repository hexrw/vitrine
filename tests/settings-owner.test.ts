// Which settings a Claude Code session may change with `vitrine settings`: decided from the
// registry (sessionMayChange), each key's answer pinned here, refused inside a session by `set` and
// `reset`, and the owner's at a shell as ever.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { MAC_ONLY_SETTINGS, sessionMayChange } from '../src/server/mac-only.ts';
import { SETTINGS } from '../src/shared/settings-registry.ts';
import { makeCli } from './run-cli.ts';

// The command runs as a child process, several times a test.
setDefaultTimeout(30_000);

const SID = 'settings-owner-session';
const cli = makeCli('vitrine-settings-owner-', SID);
afterAll(() => rmSync(cli.home, { recursive: true, force: true }));
const OWNER = { env: { CLAUDE_CODE_SESSION_ID: '' } };

/**
 * What a session may change: how Vitrine looks and what its lists show, when it tells, tidies and
 * reminds. A setting added to the registry without `helper: 'never'` or `session: 'never'` fails
 * the test below until it is named here: does changing it loosen what holds a session, spend the
 * owner's usage or hide something from them? Then mark it instead.
 */
const SESSION_MAY: readonly string[] = [
  'advancedMode',
  'theme',
  'accent',
  'glass',
  'uiDensity',
  'textSize',
  'chatWidth',
  'reduceMotion',
  'timeFormat',
  'dateFormat',
  'terminalFont',
  'terminalFontName',
  'terminalFontSize',
  'terminalLineHeight',
  'terminalCursor',
  'terminalCursorBlink',
  'terminalScrollback',
  'terminalTheme',
  'startPage',
  'sidebarOrder',
  'sidebarHidden',
  'defaultView',
  'boardSort',
  'density',
  'hiddenProjects',
  'sessionsGroup',
  'sessionsOrder',
  'sessionsDensity',
  'sessionDefaultView',
  'chatHookNotes',
  'voiceLanguages',
  'iconFetch',
  'sessionNotifications',
  'sessionSleepAfterHours',
  'sessionRestartWithinHours',
  'sessionContinueAfterRestart',
  'ticketStartsWork',
  'ticketStartPrompt',
  'coldSendWarn',
  'coldSendAt',
  'sessionArchiveAfterDays',
  'todoRemindAfterDays',
  'helperQuietMinutes',
  'helperAfterQuiet',
  'inboxToasts',
  'compactReminders',
  'compactRemindAt',
  'compactRemindEvery',
  'compactContinue',
  'compactHandoffDir',
  'usageFlag',
  'usageFlagFloorUsd',
  'usageShowCost',
  'planLimits',
  'planLimitsRefresh',
  'planLimitsWarnAt',
];

describe('sessionMayChange', () => {
  test('answers for every setting of the registry as pinned: a new one needs a decision', () => {
    const answers = SETTINGS.map((def) => [def.key, sessionMayChange(def)]);
    const pinned = SETTINGS.map((def) => [def.key, SESSION_MAY.includes(def.key)]);
    expect(answers).toEqual(pinned);
    const keys = SETTINGS.map((def): string => def.key);
    expect(SESSION_MAY.filter((key) => !keys.includes(key))).toEqual([]);
  });

  test('none the helper may never change, and none a paired device may not', () => {
    for (const def of SETTINGS) {
      if (def.helper === 'never' || MAC_ONLY_SETTINGS.has(def.key)) {
        expect([def.key, sessionMayChange(def)]).toEqual([def.key, false]);
      }
    }
  });
});

describe('vitrine settings', () => {
  const LOOSER: readonly (readonly [string, string])[] = [
    ['autoAccept', 'everything'],
    ['autoAcceptWaitSeconds', '0'],
    ['inboxMuted', 'session-sent'],
    ['inboxQuiet', 'session-sent'],
    ['inboxMutedSessions', 'another-session'],
    ['askSpendUsd', '50'],
    ['sdkSessions', 'true'],
    ['masterConfirm', 'auto'],
  ];

  test('inside a session set refuses what loosens its hold, whichever variable names the session', async () => {
    for (const [key, value] of LOOSER) {
      const was = (await cli.run(['settings', 'get', key])).out;
      const refused = await cli.run(['settings', 'set', key, value]);
      expect([key, refused.code]).toEqual([key, 2]);
      expect(refused.err).toContain(`${key} is a setting only the owner changes: in Settings`);
      expect((await cli.run(['settings', 'get', key])).out).toBe(was);
    }
    const hosted = await cli.run(['settings', 'set', 'autoAccept', 'everything'], {
      env: { CLAUDE_CODE_SESSION_ID: '', VITRINE_TERMINAL: 'a-terminal' },
    });
    expect(hosted.code).toBe(2);
    // What only changes how Vitrine looks is a session's to set, as before.
    expect((await cli.run(['settings', 'set', 'accent', 'teal'])).code).toBe(0);
  });

  test('the owner at a shell sets them; a reset inside a session leaves them, by name or all', async () => {
    const set = await cli.run(['settings', 'set', 'autoAcceptWaitSeconds', '45'], OWNER);
    expect(set.err).toBe('');
    expect(set.code).toBe(0);
    expect((await cli.run(['settings', 'set', 'accent', 'teal'], OWNER)).code).toBe(0);
    const one = await cli.run(['settings', 'reset', 'autoAcceptWaitSeconds']);
    expect(one.code).toBe(2);
    expect(one.err).toContain('only the owner changes');
    const all = await cli.run(['settings', 'reset']);
    expect(all.code).toBe(0);
    expect(all.out).toContain('those only the owner changes stay as they are');
    expect((await cli.run(['settings', 'get', 'accent'])).out.trim()).toBe('blue');
    const kept = await cli.run(['settings', 'get', 'autoAcceptWaitSeconds']);
    expect(kept.out.trim()).toBe('45');
    expect((await cli.run(['settings', 'reset', 'autoAcceptWaitSeconds'], OWNER)).code).toBe(0);
  });
});
