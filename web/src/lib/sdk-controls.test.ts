// The header's mode and model of a session through the Agent SDK: what each shows and offers by
// the session's kind and state, by who asks, and by what was chosen and not said yet.
import { describe, expect, test } from 'bun:test';
import type { HostedSession } from '@shared/types';
import { ROW_MENU } from './glossary-menus';
import { SDK_CONTROLS } from './glossary-terminal';
import {
  type ChosenControls,
  type ControlsContext,
  controlsButton,
  sdkControls,
  stillChosen,
} from './sdk-controls';

type Session = Pick<HostedSession, 'backing' | 'state' | 'sdk'>;
const sdk = (over: Partial<NonNullable<HostedSession['sdk']>> = {}): Session => ({
  backing: 'chat',
  state: 'running',
  sdk: { turn: false, pending: 0, mode: 'default', model: 'claude-opus-5-5', ...over },
});
const view = (s: Session, over: Partial<ControlsContext> = {}) => {
  const [mode, model] = sdkControls(s, { daemon: true, ...over });
  if (!mode || !model) throw new Error('expected both controls');
  return { mode, model };
};
const picked = (c: { entry: { sub?: readonly { arg?: string; checked?: boolean }[] } }) =>
  c.entry.sub?.filter((e) => e.checked).map((e) => e.arg);

describe('the mode and the model in effect', () => {
  test('a session in a terminal has neither', () => {
    expect(sdkControls({ ...sdk(), backing: 'terminal' }, { daemon: true })).toEqual([]);
  });

  test('named as the start options name them; the SDK’s default is Ask first', () => {
    const { mode, model } = view(sdk());
    expect([mode.entry.label, mode.value, picked(mode)]).toEqual([
      SDK_CONTROLS.mode,
      'Ask first',
      ['manual'],
    ]);
    expect([model.entry.label, model.value, picked(model)]).toEqual([
      SDK_CONTROLS.model,
      'Opus 5.5',
      ['opus'],
    ]);
    expect(view(sdk({ mode: 'plan' })).mode.value).toBe('Plan only');
  });

  test('not said yet: no value, nothing ticked, still to be chosen', () => {
    const { mode, model } = view(sdk({ mode: null, model: null }));
    expect([mode.value, model.value, picked(mode), picked(model)]).toEqual([null, null, [], []]);
    expect(mode.entry.disabled).toBeNull();
  });
});

describe('the header’s one button', () => {
  const button = (s: Session) => controlsButton(sdkControls(s, { daemon: true }));

  test('names the mode, then the model, and says what each is', () => {
    expect(button(sdk())).toEqual({
      values: [
        { what: 'mode', value: 'Ask first' },
        { what: 'model', value: 'Opus 5.5' },
      ],
      name: 'Permission mode: Ask first, Model: Opus 5.5',
    });
  });

  test('leaves out what the session has not said', () => {
    expect(button(sdk({ model: null }))).toEqual({
      values: [{ what: 'mode', value: 'Ask first' }],
      name: 'Permission mode: Ask first, Model',
    });
    expect(button(sdk({ mode: null, model: null })).values).toEqual([]);
  });
});

describe('what the menus offer', () => {
  test('four modes, never Bypass permissions; three models and the default', () => {
    const { mode, model } = view(sdk());
    expect(mode.entry.sub?.map((e) => e.arg)).toEqual(['manual', 'plan', 'acceptEdits', 'auto']);
    expect(model.entry.sub?.map((e) => e.arg)).toEqual(['default', 'opus', 'sonnet', 'haiku']);
    expect(mode.entry.sub?.every((e) => !e.disabled)).toBe(true);
  });

  test('a mode it was started with and cannot be put in shows, ticked and disabled', () => {
    const { mode } = view(sdk({ mode: 'dontAsk' }));
    expect(mode.value).toBe('Don’t ask');
    expect(mode.entry.sub?.at(-1)).toMatchObject({
      arg: 'dontAsk',
      checked: true,
      disabled: SDK_CONTROLS.fromTheStart,
    });
  });

  test('on a paired device a mode that asks less is the Mac’s; the model is not', () => {
    const { mode, model } = view(sdk(), { away: true });
    expect(mode.entry.sub?.map((e) => [e.arg, e.disabled ?? null])).toEqual([
      ['manual', null],
      ['plan', null],
      ['acceptEdits', SDK_CONTROLS.atTheMac],
      ['auto', SDK_CONTROLS.atTheMac],
    ]);
    expect(model.entry.sub?.some((e) => e.disabled)).toBe(false);
  });

  test('asleep, or without the daemon, both say why not', () => {
    const asleep = view({ backing: 'chat', state: 'sleeping', sdk: null });
    expect([asleep.mode.entry.disabled, asleep.model.entry.disabled]).toEqual([
      SDK_CONTROLS.asleep,
      SDK_CONTROLS.asleep,
    ]);
    expect(view(sdk(), { daemon: false }).mode.entry.disabled).toBe(ROW_MENU.noDaemon);
  });
});

describe('chosen here, not said by the session yet', () => {
  const chosen: ChosenControls = { model: { value: 'sonnet', was: 'claude-opus-5-5' } };

  test('it shows until the session says a model', () => {
    const { model } = view(sdk(), { chosen });
    expect([model.value, picked(model)]).toEqual(['Sonnet', ['sonnet']]);
    const said = view(sdk({ model: 'claude-sonnet-5-5' }), { chosen });
    expect([said.model.value, picked(said.model)]).toEqual(['Sonnet 5.5', ['sonnet']]);
  });

  test('the default chosen is not taken for a model of that name', () => {
    const { model } = view(sdk(), {
      chosen: { model: { value: 'default', was: 'claude-opus-5-5' } },
    });
    expect(picked(model)).toEqual(['default']);
  });

  test('answered or asleep, it is forgotten; the rest waits on', () => {
    const both: ChosenControls = { ...chosen, mode: { value: 'plan', was: 'default' } };
    expect(stillChosen(sdk(), both)).toBe(both);
    expect(stillChosen(sdk({ mode: 'plan' }), both)).toEqual(chosen);
    expect(stillChosen({ ...sdk(), state: 'sleeping', sdk: null }, both)).toEqual({});
  });
});
