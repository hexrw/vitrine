// The Inbox's bar: its name and unread count, the views of its list, then at the right its filters,
// what acts on the whole list and the page's own menu. In a narrow pane the views stand over the
// list (`Views` drawn there) and the worded button is in the menu alone.
import {
  BookOpen,
  CheckCheck,
  CircleDot,
  Ellipsis,
  MailOpen,
  SlidersHorizontal,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { FilterMenu } from '@/components/filter-menu';
import { MenuEntries, RowMenu, useRowMenu } from '@/components/row-menu';
import { Button } from '@/components/ui/button';
import { Chips } from '@/features/session/insights/parts';
import { useMode } from '@/hooks/use-mode';
import { type FilterGroup, filtersOn } from '@/lib/filter-menu';
import { FILTERS } from '@/lib/glossary';
import { INBOX, INBOX_PAGE } from '@/lib/glossary-inbox';
import type { InboxView } from '@/lib/inbox';
import { type InboxPageAction, inboxPageMenu } from '@/lib/inbox-menu';
import { menuIn } from '@/lib/modes';
import { cn } from '@/lib/utils';
import { withKey } from './inbox-detail';

/** The list's views, each with its count. */
export function Views({
  view,
  counts,
  onChange,
  className,
}: {
  view: InboxView;
  counts: Record<InboxView, number>;
  onChange: (view: InboxView) => void;
  className?: string;
}) {
  const option = (value: InboxView, words: string) => ({
    value,
    title: withKey(words, 'inbox.view'),
    label: (
      <>
        {words} <span className="fact">{counts[value]}</span>
      </>
    ),
  });
  return (
    <Chips
      label={INBOX.show}
      value={view}
      options={[option('all', INBOX.all), option('unread', INBOX.unread)]}
      onChange={onChange}
      className={cn('flex-nowrap', className)}
    />
  );
}

const ICON = 'shrink-0 text-glass-ink-soft hover:text-glass-ink pointer-coarse:size-11';

/**
 * The filters as an icon: the menu's own button, its words cut at the icon's edge; filled in the
 * selection's colour while one is on.
 */
function Filters({ groups }: { groups: readonly FilterGroup[] }) {
  return (
    <span data-inbox-filters="" title={withKey(FILTERS.name, 'inbox.filters')} className="flex">
      <FilterMenu
        groups={groups}
        className={cn(
          'size-8 justify-start gap-2 overflow-hidden px-2 pointer-coarse:size-11 pointer-coarse:gap-3.5 pointer-coarse:px-3.5',
          filtersOn(groups) === 0 && 'bg-transparent text-glass-ink-soft hover:bg-fill',
        )}
      />
    </span>
  );
}

/** Opens the filters from their key, as the arrow does on their button. */
export function openFilters(): boolean {
  const button = document.querySelector<HTMLElement>('[data-inbox-filters] button');
  if (!button) return false;
  button.focus();
  return !button.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
  );
}

/** The page's name and how many are unread, at the bar's left. */
export function BarName({ unread, children }: { unread: number; children?: ReactNode }) {
  return (
    <>
      <h1
        data-page-name=""
        tabIndex={-1}
        className="min-w-0 truncate font-semibold text-sm outline-none"
      >
        {INBOX_PAGE}
      </h1>
      {unread > 0 && (
        <span className="fact shrink-0">
          <span className="sr-only">{INBOX.unread}: </span>
          {unread}
        </span>
      )}
      {children}
    </>
  );
}

/** The bar's right: the filters, what acts on the whole list, the page's menu. */
export function BarActions({
  groups,
  unread,
  read,
  sessions,
  run,
}: {
  groups: readonly FilterGroup[];
  /** Unread notices among those listed. */
  unread: number;
  /** Read ones, listed or not. */
  read: number;
  /** Sessions with something new, on Everything. */
  sessions: number;
  run: (id: InboxPageAction) => void;
}) {
  const modes = useMode();
  const menu = useRowMenu<'page'>(() => true);
  return (
    <>
      <Filters groups={groups} />
      {unread > 0 && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={INBOX.markAllRead}
          title={withKey(INBOX.markAllRead, 'inbox.readAll')}
          aria-keyshortcuts="a"
          className={ICON}
          onClick={() => run('readAll')}
        >
          <MailOpen aria-hidden="true" />
        </Button>
      )}
      <Button
        variant="outline"
        size="sm"
        disabled={read === 0}
        aria-keyshortcuts="c"
        title={withKey(INBOX.dismissAllReadLong, 'inbox.dismissRead')}
        className="@max-[36rem]/pane:hidden"
        onClick={() => run('dismissRead')}
      >
        <CheckCheck aria-hidden="true" />
        {INBOX.dismissAllRead}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={INBOX.pageMenu}
        title={INBOX.pageMenu}
        aria-haspopup="menu"
        aria-expanded={menu.state !== null}
        className={ICON}
        onClick={(event) => menu.openAt('page', event.currentTarget, 'button')}
      >
        <Ellipsis aria-hidden="true" />
      </Button>
      <RowMenu menu={menu} label={() => INBOX.pageMenu}>
        {() => (
          <MenuEntries<InboxPageAction>
            entries={menuIn(inboxPageMenu({ unread, read, sessions }), 'inboxPage', modes.ctx)}
            run={run}
            icons={{
              readAll: MailOpen,
              dismissRead: CheckCheck,
              unreadSessions: CircleDot,
              kinds: SlidersHorizontal,
              about: BookOpen,
            }}
          />
        )}
      </RowMenu>
    </>
  );
}
