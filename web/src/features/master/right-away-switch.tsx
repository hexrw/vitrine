// Act right away (masterConfirm auto): one function for the Master page's menu, the palette's
// entry and Settings. Turning it on asks first, the first time in a browser session, with the
// setting's own warning (the registry's description); turning it off never asks.
import { settingOf } from '@shared/settings-registry';
import { type ReactNode, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { MASTER_TEXT } from '@/lib/glossary-master';
import { rightAwayAsks, rightAwayWarning } from '@/lib/master';

/** Kept for the browser session: Act right away was confirmed once here. */
const CONFIRMED = 'vitrine.master.rightAwayConfirmed';

const confirmedHere = (): boolean => {
  try {
    return sessionStorage.getItem(CONFIRMED) === '1';
  } catch {
    return false;
  }
};

const WARNING = rightAwayWarning(settingOf('masterConfirm')?.description ?? '');

/**
 * `turn(on, apply)`: runs `apply` at once, or, the first time it is turned on in this browser
 * session, once "Turn on" is pressed in the confirmation (Cancel leaves it off). `dialog` is
 * rendered by the page that uses it.
 */
export function useRightAwaySwitch(): {
  turn: (on: boolean, apply: () => void) => void;
  dialog: ReactNode;
} {
  const [pending, setPending] = useState<(() => void) | null>(null);
  const turn = (on: boolean, apply: () => void) => {
    if (rightAwayAsks(on, confirmedHere())) setPending(() => apply);
    else apply();
  };
  const dialog = (
    <AlertDialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{MASTER_TEXT.rightAwayConfirmTitle}</AlertDialogTitle>
          <AlertDialogDescription>{WARNING}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{MASTER_TEXT.rightAwayCancel}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              try {
                sessionStorage.setItem(CONFIRMED, '1');
              } catch {
                // No storage: it asks again next time.
              }
              pending?.();
              setPending(null);
            }}
          >
            {MASTER_TEXT.rightAwayTurnOn}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { turn, dialog };
}
