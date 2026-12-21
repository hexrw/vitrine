import { describe, expect, test } from 'bun:test';
import {
  ADD_DIRS_OPTION,
  EFFORT_OPTION,
  PERMISSION_OPTION,
  RESTART_FIRST,
} from '@shared/start-options';
import type { StartOptionsResponse } from '@shared/types';
import {
  choiceValue,
  sameStart,
  sessionStartBadge,
  startNote,
  startPart,
  startRequest,
  withStartOption,
} from './start-options';

const plain: StartOptionsResponse = { applies: true, defaults: {} };

describe('the one-line summary', () => {
  test('with no option: Claude Code’s defaults', () => {
    expect(startPart(null, plain).summary).toBe(
      'Permissions: Claude Code’s default · Effort: default',
    );
  });

  test('prefilled with the defaults, then what is chosen for this session', () => {
    const info: StartOptionsResponse = {
      applies: true,
      defaults: { permissionMode: 'plan', effort: 'high' },
    };
    expect(startPart(null, info).summary).toBe('Permissions: Plan only · Effort: High');
    const chosen = {
      permissionMode: 'bypassPermissions' as const,
      addDirs: ['/Users/me/a', '/Users/me/b'],
    };
    expect(startPart(chosen, info).summary).toBe(
      'Permissions: Bypass permissions · Effort: default · Other folders: 2',
    );
    expect(startPart(chosen, info).changed).toBe(true);
    expect(startPart({ permissionMode: 'plan', effort: 'high' }, info).changed).toBe(false);
  });

  test('an older running daemon: the part says what applies them', () => {
    expect(startNote({ applies: false, defaults: {} })).toBe(RESTART_FIRST);
    expect(startNote({ applies: true, defaults: {} })).toBeNull();
    expect(startNote({ applies: null, defaults: {} })).toBeNull();
    expect(startNote(null)).toBeNull();
    expect(RESTART_FIRST).toContain('restarted');
  });
});

describe('what a create sends', () => {
  test('untouched: the defaults; an older server: nothing', () => {
    expect(startRequest(null, { applies: true, defaults: { effort: 'low' } })).toEqual({
      effort: 'low',
    });
    expect(startRequest(null, null)).toBeUndefined();
    expect(startRequest(null, undefined)).toBeUndefined();
  });

  test('chosen: the whole record, Claude Code’s default left out', () => {
    let record = withStartOption({}, PERMISSION_OPTION, 'plan');
    record = withStartOption(record, EFFORT_OPTION, 'max');
    record = withStartOption(record, ADD_DIRS_OPTION, ['/Users/me/docs']);
    expect(startRequest(record, plain)).toEqual({
      permissionMode: 'plan',
      effort: 'max',
      addDirs: ['/Users/me/docs'],
    });
    record = withStartOption(record, EFFORT_OPTION, 'default');
    record = withStartOption(record, ADD_DIRS_OPTION, []);
    expect(record).toEqual({ permissionMode: 'plan' });
    expect(choiceValue(record, EFFORT_OPTION)).toBe('default');
    expect(choiceValue(record, PERMISSION_OPTION)).toBe('plan');
  });

  test('two records alike start claude alike', () => {
    expect(sameStart({}, { permissionMode: null, addDirs: [] })).toBe(true);
    expect(sameStart({ addDirs: ['/a'] }, { addDirs: ['/b'] })).toBe(false);
  });
});

describe('the badge', () => {
  test('only bypassPermissions and dontAsk carry one, with the mode’s words', () => {
    expect(sessionStartBadge({ startOptions: { permissionMode: 'bypassPermissions' } })).toBe(
      'Bypass permissions',
    );
    expect(sessionStartBadge({ startOptions: { permissionMode: 'dontAsk' } })).toBe('Don’t ask');
    for (const mode of ['manual', 'plan', 'acceptEdits', 'auto'] as const) {
      expect(sessionStartBadge({ startOptions: { permissionMode: mode } })).toBeNull();
    }
    expect(sessionStartBadge({ startOptions: null })).toBeNull();
    expect(sessionStartBadge({})).toBeNull();
  });
});
