import type { SavedAction } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { toast } from 'sonner';
import { savedActionsQuery, useRunAction } from '@/api/saved-actions';
import { toastFailure } from '@/features/errors/toast-failure';
import { SavedActionRun } from '@/features/settings/saved-action-run';
import { inApp } from '@/lib/desktop-app';
import { SAVED_ACTIONS } from '@/lib/glossary-saved';
import { endOf, listed } from '@/lib/saved-actions';

/** The most of an answer a toast shows; Run in Settings shows all of it. */
const SHOWN = 300;

export interface SavedLine {
  id: string;
  label: string;
  run: () => void;
}

/**
 * The owner's saved actions as lines of the palette, in the desktop app alone: a browser lists none.
 * One without inputs runs at once and says how it ended; one with inputs asks for them in `dialog`.
 */
export function useSavedLines(query: string): { lines: SavedLine[]; dialog: ReactNode } {
  const data = useQuery({ ...savedActionsQuery, enabled: inApp(window) }).data;
  const { mutateAsync } = useRunAction();
  const [asked, setAsked] = useState<SavedAction | null>(null);
  const runNow = async ({ id, name }: SavedAction) => {
    try {
      const end = endOf(await mutateAsync({ id, values: {} }));
      const how = { description: end?.text.slice(0, SHOWN) };
      if (end?.ok) toast.success(SAVED_ACTIONS.ranNamed(name), how);
      else toast.error(SAVED_ACTIONS.failedNamed(name), how);
    } catch (error) {
      toastFailure(SAVED_ACTIONS.couldNot.run, error);
    }
  };
  return {
    lines: (data ? listed(data, query) : []).map((action) => ({
      id: `saved-action:${action.id}`,
      label: action.args.length > 0 ? `${action.name}…` : action.name,
      run: () => (action.args.length > 0 ? setAsked(action) : void runNow(action)),
    })),
    dialog: asked && <SavedActionRun action={asked} onClose={() => setAsked(null)} />,
  };
}
