// Which settings a Claude Code session may change with `vitrine settings`: decided from the
// registry (sessionMayChange), each key's answer pinned here, refused inside a session by `set` and
// `reset`, and the owner's at a shell as ever.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { MAC_ONLY_SETTINGS, sessionMayChange } from '../src/server/mac-only.ts';
import { sessionRefusal } from '../src/server/owner-table.ts';
import { SETTINGS } from '../src/shared/settings-registry.ts';
import { makeCli } from './run-cli.ts';

// The command runs as a child process, several times a test.
setDefaultTimeout(30_000);

const SID = 'settings-owner-session';
const cli = makeCli('vitrine-settings-owner-', SID);
afterAll(() => rmSync(cli.home, { recursive: true, force: true }));
const OWNER = { env: { CLAUDE_CODE_SESSION_ID: '' } };

/**
 * What a session may change: when Vitrine on this computer tells, tidies and reminds. None that is
 * the person's: with linked computers it would change every one of them. A setting added to the registry without `helper: 'never'` or `session: 'never'` fails
 * the test below until it is named here: does changing it loosen what holds a session, spend the
 * owner's usage or hide something from them? Then mark it instead.
 */
const SESSION_MAY: readonly string[] = [
  'hiddenProjects',
  'iconFetch',
  'systemNotifications',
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
  'compactReminders',
  'compactRemindAt',
  'compactRemindEvery',
  'compactContinue',
  'compactHandoffDir',
  'usageFlag',
  'usageFlagFloorUsd',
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

  test('none that is the person’s: it is copied to every linked computer', () => {
    const persons = SETTINGS.filter((def) => def.of === 'person');
    expect(persons.length).toBeGreaterThan(20);
    expect(persons.filter(sessionMayChange).map((def) => def.key)).toEqual([]);
    // What says whether the person sees a warning is each computer's own, and no session's.
    for (const key of ['inboxToasts', 'inboxQuiet', 'inboxMuted'] as const) {
      const def = SETTINGS.find((one) => one.key === key);
      expect([key, def?.of, def && sessionMayChange(def)]).toEqual([key, 'computer', false]);
    }
  });

  test('nor does a request below a session change anything else that is copied', () => {
    // The saved prompts, the groups, when the home pane was read (src/core/shared-rows.ts).
    for (const [method, path] of [
      ['PATCH', '/api/settings'],
      ['POST', '/api/settings/reset'],
      ['POST', '/api/hosted-sessions/chat/saved-prompts'],
      ['PUT', '/api/hosted-sessions/chat/saved-prompts/p1'],
      ['DELETE', '/api/hosted-sessions/chat/saved-prompts/p1'],
      ['POST', '/api/hosted-sessions/groups'],
      ['PATCH', '/api/hosted-sessions/groups/g1'],
      ['DELETE', '/api/hosted-sessions/groups/g1'],
      ['POST', '/api/hosted-sessions/read-marks'],
    ] as const) {
      expect([method, path, sessionRefusal(method, path) !== null]).toEqual([method, path, true]);
    }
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
    ['inboxToasts', 'false'],
    ['inboxMutedSessions', 'another-session'],
    ['askSpendUsd', '50'],
    ['sdkSessions', 'true'],
    ['masterConfirm', 'auto'],
    ['daemonRestartAnyway', 'true'],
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
    // How the pages look is the same on every linked computer: the owner's as well.
    const look = await cli.run(['settings', 'set', 'accent', 'teal']);
    expect(look.code).toBe(2);
    expect(look.err).toContain(
      'accent is a setting for all of the owner’s computers, which only the owner',
    );
    expect((await cli.run(['settings', 'set', 'todoRemindAfterDays', '9'])).code).toBe(0);
  });

  test('the owner at a shell sets them; a reset inside a session leaves them, by name or all', async () => {
    const set = await cli.run(['settings', 'set', 'autoAcceptWaitSeconds', '45'], OWNER);
    expect(set.err).toBe('');
    expect(set.code).toBe(0);
    expect((await cli.run(['settings', 'set', 'accent', 'teal'], OWNER)).code).toBe(0);
    expect((await cli.run(['settings', 'set', 'todoRemindAfterDays', '9'])).code).toBe(0);
    const one = await cli.run(['settings', 'reset', 'autoAcceptWaitSeconds']);
    expect(one.code).toBe(2);
    expect(one.err).toContain('only the owner changes');
    const all = await cli.run(['settings', 'reset']);
    expect(all.code).toBe(0);
    expect(all.out).toContain('those only the owner changes stay as they are');
    expect((await cli.run(['settings', 'get', 'todoRemindAfterDays'])).out.trim()).toBe('3');
    expect((await cli.run(['settings', 'get', 'accent'])).out.trim()).toBe('teal');
    const kept = await cli.run(['settings', 'get', 'autoAcceptWaitSeconds']);
    expect(kept.out.trim()).toBe('45');
    expect((await cli.run(['settings', 'reset', 'autoAcceptWaitSeconds'], OWNER)).code).toBe(0);
  });
});
