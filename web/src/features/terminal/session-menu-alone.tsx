// A session's row menu with what it is drawn from: in the Sessions list, and alone where no list is
// drawn, on a phone's other pages. The Map asks for either (row-menu-ask.ts), so a session has the
// same menu there as in the list.
import type { HostedSession } from '@shared/types';
import { useEffect, useRef, useState } from 'react';
import { type RowMenuControl, useRowMenu } from '@/components/row-menu';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { TERMINAL } from '@/lib/glossary-terminal';
import { automaticTitle } from '@/lib/hosted';
import { groupChoices } from '@/lib/session-groups';
import { teamChoices } from '@/lib/team';
import { projectKey } from '@/lib/terminal-list';
import { RenameField } from './rename-field';
import { type ChoiceThere, offerRowMenu } from './row-menu-ask';
import type { SessionListProps } from './session-list';
import { SessionRowMenu } from './session-menu';

/** The rows' menu, which the Map asks for too (row-menu-ask.ts). */
interface AskedMenu {
  menu: RowMenuControl<HostedSession>;
  /** While it is open for the Map: the choice of several there. */
  there: ChoiceThere | null;
}

export function useAskedMenu(): AskedMenu {
  const menu = useRowMenu<HostedSession>((a, b) => a.id === b.id);
  const { openAt } = menu;
  const ask = useRef(openAt);
  ask.current = openAt;
  // While the menu is open for that very object, Choose and what is for several are the Map's.
  const asked = useRef<{ target: HostedSession; there: ChoiceThere } | null>(null);
  useEffect(
    () =>
      offerRowMenu((s, from, place, there) => {
        const target = { ...s };
        asked.current = { target, there };
        ask.current(target, from, place);
      }),
    [],
  );
  const there =
    menu.state && asked.current?.target === menu.state.target ? asked.current.there : null;
  return { menu, there };
}

export function ListMenu({
  menu,
  there,
  groups,
  startRename,
  ...props
}: SessionListProps & AskedMenu & { startRename: (session: HostedSession) => void }) {
  const { actions, byProject, sessionGroups, teams } = props;
  const shown = groups.flatMap((g) => g.sessions);
  return (
    <SessionRowMenu
      menu={menu}
      shown={there?.sessions ?? shown}
      chosen={there?.chosen ?? props.chosen ?? []}
      daemon={props.daemon}
      selected={props.selected}
      openView={props.openView}
      paneView={props.paneView}
      isUnseen={props.isUnseen}
      actions={
        there ? { ...actions, choose: (s) => there.choose(s), clearChoice: there.clear } : actions
      }
      startRename={startRename}
      // What a row's menu (or the bar's, or the palette) offers to move rows between groups.
      groupsFor={
        sessionGroups
          ? (rows) => groupChoices(rows, rows.map(projectKey), sessionGroups, byProject)
          : undefined
      }
      teamsFor={(rows) => teamChoices(rows, teams)}
      viewOf={(s) => ({
        slot: props.slotRoleOf?.(s) ?? null,
        doing: props.doingOf?.(s) ?? null,
        byProject,
        byCache: props.threads.order === 'cache',
        now: props.now,
        limits: props.limits,
      })}
    />
  );
}

/**
 * The rows' menu where no list is drawn, on a phone's other pages: the Map asks for it. The name a
 * row edits in place is edited in a dialog then.
 */
export function SessionMenuAlone(props: SessionListProps) {
  const asked = useAskedMenu();
  const [named, setNamed] = useState<HostedSession | null>(null);
  return (
    <>
      <ListMenu {...props} {...asked} startRename={setNamed} />
      <Dialog open={named !== null} onOpenChange={(open) => !open && setNamed(null)}>
        <DialogContent aria-describedby={undefined} className="gap-3">
          <DialogHeader>
            <DialogTitle>{TERMINAL.rename}</DialogTitle>
          </DialogHeader>
          {named && (
            <RenameField
              title={named.title ?? ''}
              placeholder={automaticTitle(named)}
              onDone={(title) => {
                if (title !== null) props.actions.rename(named, title.trim() || null);
                setNamed(null);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
