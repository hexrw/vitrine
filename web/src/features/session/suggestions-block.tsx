// A session page's Suggestions block (docs/improvements.md, "The pages"): beside Verified and the
// project sections, the improvements this session suggested, newest first, each with its state,
// its details and its menu (Withdraw among them). Shown only when it has any and the setting is on.
import type { SuggestionEntry } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import { useId, useState } from 'react';
import { settingsQuery } from '@/api/queries';
import { sessionSuggestionsQuery } from '@/api/suggestions';
import { MoreButton, type RowMenuControl, useRowMenu } from '@/components/row-menu';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  copyChange,
  StateChip,
  SuggestionDetails,
  SuggestionMenu,
  useWithdraw,
} from '@/features/improvements/suggestion-parts';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { IMPROVE } from '@/lib/glossary-improvements';
import {
  type ImprovementAction,
  improvementRow,
  type Names,
  sessionSuggestions,
} from '@/lib/improvements';

const NO_NAMES: Names = { sessions: new Map(), projects: new Map() };

function Item({
  entry,
  open,
  now,
  onToggle,
  menu,
  withdrawing,
  onWithdraw,
}: {
  entry: SuggestionEntry;
  open: boolean;
  now: number;
  onToggle: () => void;
  menu: RowMenuControl<SuggestionEntry>;
  withdrawing: boolean;
  onWithdraw: () => void;
}) {
  const bodyId = useId();
  const row = improvementRow(entry, NO_NAMES);
  return (
    <li data-suggestion={entry.id} className="group/row relative" {...menu.triggers(entry)}>
      <div className="flex items-start gap-3 py-2.5">
        <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-1">
          <button
            type="button"
            data-suggestion-row={entry.id}
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={onToggle}
            className="-mx-1 truncate rounded-md px-1 text-left text-[0.9375rem] leading-6 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {row.change}
          </button>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-muted-foreground text-xs">
            <StateChip state={entry.state} />
            <span>{row.target}</span>
            <span>{ago(row.when, now)}</span>
          </p>
          <div id={bodyId} hidden={!open} className="mt-2">
            {open && (
              <SuggestionDetails
                entry={entry}
                row={row}
                now={now}
                onSessionPage
                withdrawing={withdrawing}
                onWithdraw={onWithdraw}
              />
            )}
          </div>
        </div>
        <MoreButton
          name={row.change}
          expanded={menu.isOpenFor(entry)}
          onOpen={(button) => menu.openAt(entry, button, 'button')}
          className="pointer-coarse:size-11"
        />
      </div>
    </li>
  );
}

export function SuggestionsBlock({
  id,
  sessionId,
  open,
  onOpenChange,
}: {
  /** The block's anchor. */
  id: string;
  sessionId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const now = useNow();
  const on = useQuery(settingsQuery).data?.settings?.improvements !== false;
  const { data } = useQuery({ ...sessionSuggestionsQuery(sessionId), enabled: on });
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const menu = useRowMenu<SuggestionEntry>((a, b) => a.id === b.id);
  const withdraw = useWithdraw();
  const block = sessionSuggestions(data?.suggestions ?? [], sessionId);
  if (!on || block.entries.length === 0) return null;

  const toggle = (e: SuggestionEntry) =>
    setShown((before) => {
      const next = new Set(before);
      if (next.has(e.id)) next.delete(e.id);
      else next.add(e.id);
      return next;
    });
  const run = (e: SuggestionEntry, action: ImprovementAction) => {
    if (action === 'open') toggle(e);
    else if (action === 'copy') copyChange(e);
    else if (action === 'withdraw') withdraw.run(e);
  };

  return (
    <Collapsible open={open} onOpenChange={onOpenChange} asChild>
      <section
        id={id}
        data-row={id}
        data-suggestions-block=""
        aria-label={IMPROVE.block}
        className="mt-3 scroll-mt-20 rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]"
      >
        <SuggestionMenu menu={menu} isOpen={(e) => shown.has(e.id)} onSessionPage run={run} />
        <h2>
          <CollapsibleTrigger
            data-row-trigger=""
            className="group/row flex min-h-11 w-full min-w-0 items-center gap-3 rounded-2xl py-1.5 pr-4 pl-3 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
          >
            <ChevronRight
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground transition-transform duration-[var(--duration-ui)] ease-spring group-aria-expanded/row:rotate-90"
            />
            <span className="shrink-0 font-semibold text-[0.9375rem] tracking-[-0.01em]">
              {IMPROVE.block}
            </span>
            <span className="shrink-0 text-muted-foreground text-sm tabular-nums">
              {block.entries.length}
            </span>
            <span className="ml-auto min-w-0 truncate text-muted-foreground text-xs">
              {block.line}
            </span>
          </CollapsibleTrigger>
        </h2>
        <CollapsibleContent className="px-4 pb-3 sm:pl-10">
          <ul aria-label={IMPROVE.block} className="divide-y">
            {block.entries.map((e) => (
              <Item
                key={e.id}
                entry={e}
                open={shown.has(e.id)}
                now={now}
                onToggle={() => toggle(e)}
                menu={menu}
                withdrawing={withdraw.pending === e.id}
                onWithdraw={() => withdraw.run(e)}
              />
            ))}
          </ul>
          <Link
            to="/improvements"
            className="mt-1 inline-block text-link text-xs no-underline hover:underline"
          >
            {IMPROVE.page}
          </Link>
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}
