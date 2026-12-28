// The Inbox's bar: its name and unread count, the views of its list, then at the right its filters,
// what acts on the whole list and the page's own menu. In a narrow pane the views stand over the
// list (`Views` drawn there) and the worded button is in the menu alone.
import {
  BookOpen,
  CheckCheck,
  CircleDot,
  Ellipsis,
  MailOpen,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { FilterMenu } from '@/components/filter-menu';
import { MenuEntries, RowMenu, useRowMenu } from '@/components/row-menu';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
  /** null: not known until it is asked for. */
  counts: Record<InboxView, number | null>;
  onChange: (view: InboxView) => void;
  className?: string;
}) {
  const option = (value: InboxView, words: string) => ({
    value,
    title: withKey(words, 'inbox.view'),
    label: (
      <>
        {words} {counts[value] !== null && <span className="fact">{counts[value]}</span>}
      </>
    ),
  });
  return (
    <Chips
      label={INBOX.show}
      value={view}
      options={[
        option('all', INBOX.all),
        option('unread', INBOX.unread),
        option('dismissed', INBOX.dismissedView),
      ]}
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

/** How long after the last letter the words are asked for (ms). */
const TYPED_MS = 200;

/**
 * The search, in the name's place in the bar while it is open. Esc clears it, then leaves it; Enter
 * and ↓ go to the lines it found.
 */
export function SearchField({
  q,
  onChange,
  onLines,
  onLeave,
}: {
  q: string;
  onChange: (q: string) => void;
  onLines: () => void;
  onLeave: () => void;
}) {
  const [text, setText] = useState(q);
  const typed = text.trim();
  const change = useRef(onChange);
  useEffect(() => {
    change.current = onChange;
  });
  useEffect(() => {
    if (typed === q) return;
    const timer = window.setTimeout(() => change.current(typed), TYPED_MS);
    return () => window.clearTimeout(timer);
  }, [typed, q]);
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5 pl-1.5">
      <Search aria-hidden="true" className="size-4 shrink-0 text-glass-ink-soft" />
      <Input
        type="search"
        data-inbox-search=""
        aria-label={INBOX.search}
        placeholder={INBOX.searchHint}
        value={text}
        maxLength={100}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            if (text) setText('');
            else onLeave();
          } else if (event.key === 'Enter' || event.key === 'ArrowDown') {
            event.preventDefault();
            if (typed !== q) onChange(typed);
            onLines();
          }
        }}
        className="h-7 min-w-0 flex-1 border-0 bg-transparent px-0 text-sm shadow-none focus-visible:ring-0 md:text-sm dark:bg-transparent pointer-coarse:h-11 [&::-webkit-search-cancel-button]:hidden"
      />
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={INBOX.leaveSearch}
        title={`${INBOX.leaveSearch} (Esc)`}
        className={ICON}
        onClick={onLeave}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}

/** The page's name and how many are unread, at the bar's left; or the search in their place. */
export function BarName({
  unread,
  search,
  children,
}: {
  unread: number;
  search?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <>
      <h1
        data-page-name=""
        tabIndex={-1}
        className={cn(
          'min-w-0 truncate font-semibold text-sm outline-none',
          search !== undefined && 'sr-only',
        )}
      >
        {INBOX_PAGE}
      </h1>
      {search}
      {unread > 0 && search === undefined && (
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
  onSearch,
  run,
}: {
  groups: readonly FilterGroup[];
  /** Unread notices among those listed. */
  unread: number;
  /** Read ones, listed or not. */
  read: number;
  /** Sessions with something new, on Everything. */
  sessions: number;
  /** Opens the search; absent while it is open. */
  onSearch?: () => void;
  run: (id: InboxPageAction) => void;
}) {
  const modes = useMode();
  const menu = useRowMenu<'page'>(() => true);
  return (
    <>
      {onSearch && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={INBOX.search}
          title={withKey(INBOX.search, 'inbox.search')}
          aria-keyshortcuts="/"
          className={ICON}
          onClick={onSearch}
        >
          <Search aria-hidden="true" />
        </Button>
      )}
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
