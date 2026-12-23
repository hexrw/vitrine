// A message's menu in the chat (lib/branch.ts, messageMenu): Branch from here, and its text. It
// opens by a right-click, the menu key or Shift+F10 on the message, and its "more" button (on a phone
// as a sheet). One menu for the whole conversation. Unlike a row's (docs/web.md, "Where an action
// lives") it never opens by a long press: that chooses text, as people copy a part of an answer. A
// right-click on chosen text, a link or a picture stays the browser's for the same reason.
import type { ChatItem, HostedSession } from '@shared/types';
import { Copy, type LucideIcon, Split } from 'lucide-react';
import type { HTMLAttributes } from 'react';
import {
  MenuEntries,
  MoreButton,
  RowMenu,
  type RowMenuControl,
  useRowMenu,
} from '@/components/row-menu';
import { openBranch } from '@/features/branch/branch-store';
import { copyText } from '@/features/terminal/clipboard';
import { useMode } from '@/hooks/use-mode';
import { branchPoint, firstWords, type MessageAction, messageMenu } from '@/lib/branch';
import { ROW_MENU } from '@/lib/glossary-menus';
import { hostedTitle } from '@/lib/hosted';
import { menuIn } from '@/lib/modes';

const ICONS: Partial<Record<MessageAction, LucideIcon>> = { branchHere: Split, copyText: Copy };
const NAME_CHARS = 40;

export type MessageMenuControl = RowMenuControl<ChatItem>;

export const useMessageMenu = (): MessageMenuControl =>
  useRowMenu<ChatItem>((a, b) => a.id === b.id);

/** Whether the message has a menu at all: a prompt or a reply. */
export const hasMenu = (item: ChatItem): boolean => messageMenu(item, { daemon: true }).length > 0;

const nameOf = (item: ChatItem): string =>
  branchPoint(item)?.words.slice(0, NAME_CHARS) ??
  (item.kind === 'text' || item.kind === 'prompt' ? firstWords(item.text, NAME_CHARS) : '');

/** What a right-click means there is the browser's: chosen text, a link, a picture. */
function browsersOwn(target: EventTarget): boolean {
  if (target instanceof Element && target.closest('a[href], img, video')) return true;
  const chosen = window.getSelection();
  return chosen !== null && !chosen.isCollapsed && chosen.toString().trim() !== '';
}

/**
 * Whether a finger pressed last: the contextmenu a browser fires then is its long press, not a
 * right-click. The width of the window does not say it: a paired computer has a mouse.
 */
let finger = false;

/** What a message's article takes to open its menu by a right-click and by the keys. */
export function messageTriggers(
  menu: MessageMenuControl,
  item: ChatItem,
): HTMLAttributes<HTMLElement> {
  const { onKeyDown, onContextMenu } = menu.triggers(item);
  return {
    onKeyDown,
    onPointerDown: (event) => {
      finger = event.pointerType === 'touch';
    },
    onContextMenu: (event) => {
      // The menu key fires it with no pointer: that is the message's whatever is chosen.
      const pointer = event.clientX !== 0 || event.clientY !== 0;
      if (pointer && (finger || browsersOwn(event.target))) return;
      onContextMenu(event);
    },
  };
}

/** The message's "more" button: quiet until the message is hovered or has the focus. */
export function MessageMore({
  menu,
  item,
  className,
}: {
  menu: MessageMenuControl;
  item: ChatItem;
  className?: string;
}) {
  return (
    <MoreButton
      name={nameOf(item)}
      expanded={menu.isOpenFor(item)}
      onOpen={(button) => menu.openAt(item, button, 'button')}
      className={className}
    />
  );
}

export function MessageMenu({
  menu,
  sessionId,
  hosted,
  daemon,
}: {
  menu: MessageMenuControl;
  sessionId: string;
  hosted: HostedSession | null;
  daemon: boolean;
}) {
  const modes = useMode();
  return (
    <RowMenu menu={menu} label={(item) => ROW_MENU.menuFor(nameOf(item))}>
      {(item) => (
        <MenuEntries
          entries={menuIn(messageMenu(item, { daemon }), 'message', modes)}
          icons={ICONS}
          run={(id) => {
            if (id === 'copyText') {
              if (item.kind === 'text' || item.kind === 'prompt') {
                copyText(item.text, ROW_MENU.what.text);
              }
              return;
            }
            openBranch({
              ref: hosted?.id ?? sessionId,
              title: hosted ? hostedTitle(hosted) : null,
              session: hosted,
              point: branchPoint(item),
            });
          }}
        />
      )}
    </RowMenu>
  );
}
