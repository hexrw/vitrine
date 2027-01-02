import { describe, expect, test } from 'bun:test';
import {
  ADD_DIRS_OPTION,
  EFFORT_OPTION,
  PERMISSION_OPTION,
  RESTART_FIRST,
  SDK_NO_BYPASS,
  SDK_NOT_TRUSTED,
  SDK_OFF,
  START_OPTIONS,
} from '@shared/start-options';
import type { StartOptionsResponse } from '@shared/types';
import { RUNS_IN } from './glossary-terminal';
import {
  backingRequest,
  backingRow,
  choiceValue,
  folderToAsk,
  kindRefusal,
  modeFact,
  modelFact,
  modelRequest,
  optionRefusal,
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
    expect(startPart(null, plain).summary).toBe('Effort: default');
    expect(modeFact({})).toBe('Default mode');
    expect(modelFact('default')).toBe('Default model');
  });

  test('prefilled with the defaults, then what is chosen for this session', () => {
    const info: StartOptionsResponse = {
      applies: true,
      defaults: { permissionMode: 'plan', effort: 'high' },
    };
    // The permission mode and the model are buttons of their own, so the line leaves them out.
    expect(startPart(null, info).summary).toBe('Effort: High');
    expect(modeFact(startPart(null, info).value)).toBe('Plan only');
    const chosen = {
      permissionMode: 'bypassPermissions' as const,
      addDirs: ['/Users/me/a', '/Users/me/b'],
    };
    expect(startPart(chosen, info).summary).toBe('Effort: default · Other folders: 2');
    expect(modeFact(chosen)).toBe('Bypass permissions');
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

describe('the Runs in row', () => {
  const cannot: StartOptionsResponse = {
    ...plain,
    sdk: { applies: false, why: RESTART_FIRST, startBacking: 'chat' },
  };
  const can: StartOptionsResponse = { ...plain, sdk: { applies: true, startBacking: 'chat' } };

  test('no row until the settings are read, or while the server says nothing of the Agent SDK', () => {
    expect(backingRow(null, null, can)).toBeNull();
    expect(backingRow(null, false, plain)).toBeNull();
    expect(backingRow(null, true, plain)).toBeNull();
    expect(backingRow(null, true, null)).toBeNull();
    expect(backingRow(null, true, undefined)).toBeNull();
  });

  test('the setting off: a terminal, the Agent SDK in view but disabled, and where it is turned on', () => {
    const off: StartOptionsResponse = { ...plain, sdk: { applies: false, why: SDK_OFF } };
    for (const info of [off, can]) {
      for (const chosen of [null, 'chat', 'terminal'] as const) {
        const row = backingRow(chosen, false, info);
        expect(row).toMatchObject({ value: 'terminal', note: null, off: true });
        expect(row?.choices.map((c) => c.disabled)).toEqual([false, true]);
        expect(backingRequest(row)).toEqual({ backing: 'terminal' });
        expect(startPart(null, info, row).summary).toBe('Effort: default');
      }
    }
    expect(`${RUNS_IN.isOff} ${RUNS_IN.turnOn}`).toBe('The Agent SDK is off: turn on in Settings');
  });

  test('while it does not apply: a terminal, the other choice disabled, and why', () => {
    for (const chosen of [null, 'chat', 'terminal'] as const) {
      const row = backingRow(chosen, true, cannot);
      expect(row).toEqual({
        value: 'terminal',
        choices: [
          { value: 'terminal', label: 'A terminal', disabled: false },
          { value: 'chat', label: 'The Agent SDK', disabled: true },
        ],
        note: RESTART_FIRST,
        off: false,
      });
      expect(backingRequest(row)).toEqual({ backing: 'terminal' });
    }
  });

  test('once it applies: the default, then what is chosen; either one is sent by name', () => {
    const byDefault = backingRow(null, true, can);
    expect(byDefault).toMatchObject({ value: 'chat', note: null });
    expect(byDefault?.choices.some((c) => c.disabled)).toBe(false);
    expect(backingRequest(byDefault)).toEqual({ backing: 'chat' });
    // Named, since a create that names no kind is started as the default says: the Agent SDK here.
    expect(backingRequest(backingRow('terminal', true, can))).toEqual({ backing: 'terminal' });
    expect(backingRow(null, true, { ...plain, sdk: { applies: true } })?.value).toBe('terminal');
    // No row: an older server, which may not know the word.
    expect(backingRequest(null)).toEqual({});
  });

  test('with no mode chosen the Agent SDK asks first, whatever Claude Code’s own default is', () => {
    expect(modeFact({}, backingRow('chat', true, can))).toBe('Ask first');
    expect(modeFact({ permissionMode: 'plan' }, backingRow('chat', true, can))).toBe('Plan only');
    expect(modeFact({}, backingRow('terminal', true, can))).toBe('Default mode');
  });

  test('the folder asked about before a start: only for the Agent SDK, a new worktree by its repository', () => {
    const sdk = backingRow('chat', true, can);
    const shop = '/Users/me/Work/shop';
    expect(folderToAsk(sdk, shop)).toBe(shop);
    expect(folderToAsk(sdk, `${shop}-coupon`, shop)).toBe(shop);
    expect(folderToAsk(sdk, null)).toBeNull();
    expect(folderToAsk(backingRow('terminal', true, can), shop)).toBeNull();
    expect(folderToAsk(null, shop)).toBeNull();
  });
});

describe('a create refused for its kind', () => {
  test('the server’s words, for the row; any other refusal is the dialog’s', () => {
    for (const message of [SDK_NOT_TRUSTED, SDK_OFF]) {
      expect(kindRefusal({ status: 409, message })).toBe(message);
      expect(kindRefusal({ status: 500, message })).toBeNull();
    }
    expect(kindRefusal({ status: 409, message: RESTART_FIRST })).toBeNull();
    expect(kindRefusal({ status: 409, message: 'It runs in another terminal.' })).toBeNull();
    // No answer at all: an error without a status.
    expect(kindRefusal(new Error(SDK_OFF))).toBeNull();
    expect(kindRefusal(null)).toBeNull();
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

describe('the options of a session through the Agent SDK', () => {
  const can: StartOptionsResponse = {
    applies: true,
    defaults: { permissionMode: 'plan' },
    sdk: { applies: true, startBacking: 'terminal' },
  };
  const sdk = backingRow('chat', true, can);
  const terminal = backingRow('terminal', true, can);

  test('the one line names the kind first; a terminal’s is as it was', () => {
    expect(startPart(null, can, sdk).summary).toBe('Runs in: The Agent SDK · Effort: default');
    for (const row of [terminal, null]) {
      expect(startPart(null, can, row).summary).toBe('Effort: default');
    }
  });

  test('a model chosen is named on its button and sent by its alias; the default is not sent', () => {
    expect(modelFact('opus')).toBe('Opus');
    expect(modelRequest('opus')).toEqual({ model: 'opus' });
    expect(modelRequest('default')).toEqual({});
  });

  test('every value of every option as for a terminal, but Bypass permissions, with why', () => {
    const refused = START_OPTIONS.flatMap((option) =>
      option.kind === 'choice'
        ? option.choices.flatMap((c) => {
            expect(optionRefusal(option, c.value, terminal)).toBeNull();
            expect(optionRefusal(option, c.value, null)).toBeNull();
            const why = optionRefusal(option, c.value, sdk);
            return why ? [[option.key, c.value, why]] : [];
          })
        : [],
    );
    expect(refused).toEqual([['permissionMode', 'bypassPermissions', SDK_NO_BYPASS]]);
  });
});
