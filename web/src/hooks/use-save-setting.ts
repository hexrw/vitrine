import type { SettingsPatch } from '@shared/types';
import { usePatchSettings } from '@/api/mutations';
import { orToast } from '@/features/errors/or-toast';
import { SETTING_NOT_SAVED } from '@/lib/glossary-shell';

/**
 * Saves a setting from a quick control (the theme, Advanced mode, the board's density): drawn at
 * once, and when it is not saved, drawn back and said, with Try again where that can help. A page
 * that also says it was saved uses usePatchSettings with words of its own.
 */
export function useSaveSetting(): (change: SettingsPatch) => void {
  const { mutateAsync } = usePatchSettings();
  const save = (change: SettingsPatch): void =>
    orToast(mutateAsync(change), SETTING_NOT_SAVED, {
      id: 'settings-saved',
      retry: () => save(change),
    });
  return save;
}
