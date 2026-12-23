// The permission mode and the model of a session through the Agent SDK, while it runs (docs/web.md,
// "A session's page by kind"): what its header, its menus and the palette show of them and offer.
// The modes, the models and who may choose which are in src/shared/sdk-control.ts. Plain data.
import { fromSdkMode, remoteModeRefusal, SESSION_MODELS, SESSION_MODES } from '@shared/sdk-control';
import { CLAUDE_DEFAULT, PERMISSION_MODES } from '@shared/start-options';
import type { HostedSession } from '@shared/types';
import { ROW_MENU } from './glossary-menus';
import { SDK_CONTROLS } from './glossary-terminal';
import type { MenuEntry } from './row-menu';
import { throughSdk } from './session-kind';
import { modelName } from './usage';

export type SdkControl = 'mode' | 'model';
type ControlAction = 'setMode' | 'setModel';

/**
 * What was chosen here and the session does not say yet: Claude Code names a new model only with
 * its next turn. `was`: what it said when it was chosen.
 */
export interface Chosen {
  value: string;
  was: string | null;
}
export type ChosenControls = Partial<Record<SdkControl, Chosen>>;

type OfSession = Pick<HostedSession, 'backing' | 'state' | 'sdk' | 'startOptions'>;

/** What the session says now, before any choice made here. */
export const saidNow = (s: Pick<HostedSession, 'sdk'>, what: SdkControl): string | null =>
  s.sdk?.[what] ?? null;

/**
 * The mode its process was started with (src/core/agent/session-options.ts names one always): in
 * effect until the session says another. Every start goes back to it, after a switch from a
 * terminal too, so a mode it was in before that is not the one it runs in.
 */
const startedMode = (s: Pick<HostedSession, 'startOptions'>): string =>
  s.startOptions?.permissionMode ?? 'manual';

/** The choices the session has not answered yet; the same object when all still wait. */
export function stillChosen(s: OfSession, chosen: ChosenControls): ChosenControls {
  const waits = (['mode', 'model'] as const).filter((what) => {
    const c = chosen[what];
    return c !== undefined && s.state === 'running' && saidNow(s, what) === c.was;
  });
  if (waits.length === Object.keys(chosen).length) return chosen;
  const still: ChosenControls = {};
  for (const what of waits) still[what] = chosen[what];
  return still;
}

/** A mode as the page names it. */
function modeWords(said: string): string {
  const mode = fromSdkMode(said);
  return PERMISSION_MODES.find((m) => m.value === mode)?.label ?? mode;
}

/** A model as the page names it: an alias or the default by its choice's words, else its name. */
const modelWords = (said: string | null): string | null =>
  said === null ? null : (SESSION_MODELS.find((m) => m.value === said)?.label ?? modelName(said));

/** Whether `said` (a full name, or what was chosen) is the choice `value`. */
const isModel = (said: string | null, value: string): boolean =>
  said !== null &&
  (said === value || (value !== CLAUDE_DEFAULT && said.toLowerCase().split('-').includes(value)));

export interface ControlsContext {
  daemon: boolean;
  /** This page is a paired device's: a mode that asks less is chosen only at the Mac. */
  away?: boolean;
  /** Chosen here, not said by the session yet. */
  chosen?: ChosenControls;
  /**
   * The model of its newest reply, in either kind (its transcript's): shown until the session says
   * one, which it does with its first turn after a start or a switch from a terminal.
   */
  lastModel?: string | null;
}

export interface ControlView {
  what: SdkControl;
  /** Its value in words; null for a model while none is known. */
  value: string | null;
  /** Its menu: one entry with a choice each in its submenu. */
  entry: MenuEntry<ControlAction>;
}

/**
 * The header's one button for both: the values it names, the mode's first (alone while no reply
 * named a model yet), and its whole name for a screen reader and its tooltip.
 */
export function controlsButton(controls: readonly ControlView[]): {
  values: { what: SdkControl; value: string }[];
  name: string;
} {
  return {
    values: controls.flatMap(({ what, value }) => (value === null ? [] : [{ what, value }])),
    name: controls
      .map(({ value, entry }) =>
        value === null ? entry.label : SDK_CONTROLS.inEffect(entry.label, value),
      )
      .join(', '),
  };
}

/**
 * The mode and the model of a session through the Agent SDK, in that order; none for one in a
 * terminal. Asleep, each says why it cannot change now.
 */
export function sdkControls(s: OfSession, ctx: ControlsContext): ControlView[] {
  if (!throughSdk(s)) return [];
  const chosen = stillChosen(s, ctx.chosen ?? {});
  const mode = chosen.mode?.value ?? saidNow(s, 'mode') ?? startedMode(s);
  const model = chosen.model?.value ?? saidNow(s, 'model') ?? ctx.lastModel ?? null;
  const disabled = !ctx.daemon
    ? ROW_MENU.noDaemon
    : s.state === 'running'
      ? null
      : SDK_CONTROLS.asleep;
  const current = fromSdkMode(mode);
  const modes = SESSION_MODES.map(
    (m): MenuEntry<ControlAction> => ({
      id: 'setMode',
      arg: m.value,
      label: m.label,
      group: 'state',
      checked: m.value === current,
      note: m.description,
      disabled: ctx.away && remoteModeRefusal(m.value) ? SDK_CONTROLS.atTheMac : null,
    }),
  );
  // One it was started with, which a running session cannot be put in from here.
  if (!SESSION_MODES.some((m) => m.value === current)) {
    modes.push({
      id: 'setMode',
      arg: current,
      label: modeWords(current),
      group: 'state',
      checked: true,
      disabled: SDK_CONTROLS.fromTheStart,
    });
  }
  const models = SESSION_MODELS.map(
    (m): MenuEntry<ControlAction> => ({
      id: 'setModel',
      arg: m.value,
      label: m.label,
      group: 'state',
      checked: isModel(model, m.value),
    }),
  );
  return [
    {
      what: 'mode',
      value: modeWords(mode),
      entry: { id: 'setMode', label: SDK_CONTROLS.mode, group: 'state', disabled, sub: modes },
    },
    {
      what: 'model',
      value: modelWords(model),
      entry: { id: 'setModel', label: SDK_CONTROLS.model, group: 'state', disabled, sub: models },
    },
  ];
}
