// A session's prepared prompts at the chat's box (docs/chat.md, "Prepared and saved prompts"): a
// compact list, folded into a count past three, each row its first line with Send now, Edit, Move
// up and down and Delete as small buttons and all of them (Save too) in its menu: the "more"
// button, a right-click, the menu key or a long press. The box runs every action (prompt-box.tsx);
// nothing here sends by itself. Logic in lib/prepared-prompts.ts. On a phone the list is always
// folded and its count sits in the box's strip above the row (prompt-box.tsx), which unfolds it.
import { ArrowUp, ChevronDown, ChevronUp, Pencil, Trash2 } from 'lucide-react';
import type { RefObject } from 'react';
import { MenuEntries, MoreButton, RowMenu, useRowMenu } from '@/components/row-menu';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { PREPARED } from '@/lib/glossary-chat';
import {
  firstLine,
  folds,
  type PreparedAction,
  type PreparedPrompt,
  preparedMenu,
} from '@/lib/prepared-prompts';
import { cn } from '@/lib/utils';

const ICONS = {
  sendNow: ArrowUp,
  edit: Pencil,
  moveUp: ChevronUp,
  moveDown: ChevronDown,
  delete: Trash2,
} as const;

export function PreparedList({
  list,
  open,
  onOpen,
  sendRefusal,
  saved,
  onAction,
  listRef,
  phone,
}: {
  list: readonly PreparedPrompt[];
  /** Unfolded, when there are more than three. */
  open: boolean;
  onOpen: (open: boolean) => void;
  /** Why the box would refuse to send now, in its own words; null when it would send. */
  sendRefusal: string | null;
  /** Saved prompts are on: Save in the menu. */
  saved: boolean;
  onAction: (action: PreparedAction, item: PreparedPrompt) => void;
  listRef?: RefObject<HTMLUListElement | null>;
  /** On a phone: always folded, its count drawn by the box (the strip above the row). */
  phone?: boolean;
}) {
  const menu = useRowMenu<PreparedPrompt>((a, b) => a.id === b.id);
  if (list.length === 0) return null;
  const folded = phone || folds(list.length);
  const shown = !folded || open;
  const small = (
    action: Exclude<PreparedAction, 'save'>,
    item: PreparedPrompt,
    disabled: string | null,
    className?: string,
  ) => {
    const Icon = ICONS[action];
    return (
      <Button
        variant="ghost"
        size="icon-xs"
        className={cn('shrink-0 text-muted-foreground', className)}
        aria-label={`${PREPARED[action]}: ${firstLine(item, 40)}`}
        title={disabled ? `${PREPARED[action]}: ${disabled}` : PREPARED[action]}
        // Disabled with its reason still said: aria-disabled keeps it reachable and named.
        aria-disabled={disabled ? true : undefined}
        data-prepared-action={action}
        onClick={() => {
          if (!disabled || action === 'sendNow') onAction(action, item);
        }}
      >
        <Icon aria-hidden="true" />
      </Button>
    );
  };
  return (
    <Collapsible open={shown} onOpenChange={onOpen} data-prepared-list="">
      {folded && !phone && (
        <CollapsibleTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1.5 px-1.5 text-muted-foreground text-xs"
            data-prepared-count={list.length}
          >
            {shown ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
            {PREPARED.count(list.length)} · {shown ? PREPARED.hide : PREPARED.show}
          </Button>
        </CollapsibleTrigger>
      )}
      <CollapsibleContent>
        <ul
          ref={listRef}
          aria-label={PREPARED.list}
          title={PREPARED.kept}
          className="grid max-h-40 gap-0.5 overflow-y-auto overscroll-contain"
        >
          {list.map((item, index) => (
            <li
              key={item.id}
              data-prepared={item.id}
              className="flex min-w-0 items-center gap-1 rounded-lg border bg-card py-0.5 pr-0.5 pl-2 text-xs"
              {...menu.triggers(item)}
            >
              <span className="min-w-0 flex-1 truncate" data-prepared-line="">
                {firstLine(item)}
              </span>
              {item.files.length > 0 && (
                <span className="shrink-0 text-muted-foreground">
                  {PREPARED.files(item.files.length)}
                </span>
              )}
              {small('sendNow', item, sendRefusal)}
              {small('edit', item, null)}
              {small('moveUp', item, index === 0 ? PREPARED.first : null, 'max-sm:hidden')}
              {small(
                'moveDown',
                item,
                index === list.length - 1 ? PREPARED.last : null,
                'max-sm:hidden',
              )}
              {small('delete', item, null)}
              <MoreButton
                name={PREPARED.menuFor(firstLine(item, 40))}
                expanded={menu.isOpenFor(item)}
                onOpen={(button) => menu.openAt(item, button, 'button')}
                className="size-6 pointer-coarse:size-9"
              />
            </li>
          ))}
        </ul>
      </CollapsibleContent>
      <RowMenu menu={menu} label={(item) => PREPARED.menuFor(firstLine(item, 40))}>
        {(item) => {
          const index = list.findIndex((p) => p.id === item.id);
          return (
            <MenuEntries<PreparedAction>
              entries={preparedMenu({ index, count: list.length }, { sendRefusal, saved })}
              run={(action) => onAction(action, item)}
              icons={ICONS}
            />
          );
        }}
      </RowMenu>
    </Collapsible>
  );
}
