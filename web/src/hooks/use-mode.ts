import { useQuery } from '@tanstack/react-query';
import { settingsQuery } from '@/api/queries';
import { setOwnMode, useOnPhone, useOwnMode } from '@/features/mode/mode-store';
import { isPairedDevice } from '@/features/remote/caller';
import {
  type Mode,
  type ModeContext,
  modeContext,
  modeOf,
  type OwnMode,
  ownChoice,
} from '@/lib/modes-shell';
import { useSaveSetting } from './use-save-setting';

export interface ModeState {
  /** What the table (lib/modes.ts) is read with here. */
  ctx: ModeContext;
  mode: Mode;
  /** The install's setting; undefined until the settings are read. */
  setting: boolean | undefined;
  /** This browser's own choice. */
  own: OwnMode;
  /** The device always shows the simple view (a phone): the switch cannot change it. */
  phone: boolean;
  /** The quick switch: Advanced mode on or off in this browser (lib/modes.ts ownChoice). */
  turn: (on: boolean) => void;
  /** The install's setting, as Settings changes it. */
  turnInstall: (on: boolean) => void;
  /** Keeps a choice for this browser alone, or (null) follows the install again. */
  keepHere: (own: OwnMode) => void;
}

/**
 * The one way the app reads the modes: the column, the palette, the keys and their overlay, the
 * menus, the Settings page and the page frame's line all ask it (docs/web.md, "Simple mode and
 * Advanced mode").
 */
export function useMode(): ModeState {
  const settings = useQuery(settingsQuery).data?.settings;
  const own = useOwnMode();
  const phone = useOnPhone();
  const saveSetting = useSaveSetting();
  const setting = settings?.advancedMode;
  const paired = isPairedDevice();
  const mode = modeOf({ setting, own, phone, paired });
  return {
    ctx: modeContext(mode, settings?.vault === true, paired, phone),
    mode,
    setting,
    own,
    phone,
    turn: (on) => setOwnMode(ownChoice(setting, on, paired)),
    turnInstall: (on) => saveSetting({ advancedMode: on }),
    keepHere: setOwnMode,
  };
}
