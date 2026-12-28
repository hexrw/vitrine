// The New session dialog's Ticket field: a combobox (dialog-parts.tsx) over the project's own
// tickets (those its sessions named) and what its ticket sources find as it is typed (GitHub,
// Jira: src/core/ticket-search.ts, one request per source after a pause; a key typed goes at once).
// Each source shows what it is doing under the list, a failure in words beside the other's
// results, with a link to where the sources are set; a key typed is always taken, whatever the
// sources answer. A choice is cleared with the field's button, Backspace or Delete, or No ticket.
// The list's logic is web/src/lib/ticket-search.ts.
import type { HostedTicket, TicketSourceState } from '@shared/types';
import { keepPreviousData, useQueries } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Check, CircleAlert, CircleMinus, CircleSlash, GitPullRequest } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ticketSearchQuery } from '@/api/hosted';
import { CommandEmpty, CommandGroup, CommandItem } from '@/components/ui/command';
import { Spinner } from '@/components/ui/spinner';
import { TERMINAL } from '@/lib/glossary-terminal';
import { TICKET_SOURCES } from '@/lib/glossary-tickets';
import { type TicketGroup, ticketGroups } from '@/lib/new-session';
import {
  Debounce,
  keyTyped,
  matchesWords,
  mergeTickets,
  SEARCH_MS,
  type SourceResult,
  type SourceStatus,
  sourceStatus,
  type TicketRow,
} from '@/lib/ticket-search';
import { Chosen, Combo } from './dialog-parts';

/** A ticket chosen; its link when a source or the project's ticket gave one. */
export type Ticket = { key: string; title: string | null; url?: string | null };

const GROUP_HEADING: Record<Exclude<TicketGroup, null>, string> = {
  open: TERMINAL.openTickets,
  unknown: TERMINAL.unknownTickets,
  done: TERMINAL.doneTickets,
};

const SOURCE_NAME = { github: TICKET_SOURCES.github, jira: TICKET_SOURCES.jira } as const;

const sameKey = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();

/** The text the sources are searched for: what is typed once typing rests, a key at once. */
function useSearchText(query: string, open: boolean): string {
  const [settled, setSettled] = useState('');
  const pause = useRef<Debounce<string> | null>(null);
  pause.current ??= new Debounce<string>(SEARCH_MS, setSettled, {
    set: (run, ms) => window.setTimeout(run, ms),
    clear: (timer) => window.clearTimeout(timer as number),
  });
  useEffect(() => {
    const debounce = pause.current;
    if (!debounce) return;
    if (!open) {
      debounce.cancel();
      return;
    }
    const text = query.trim();
    debounce.push(text, text === '' || keyTyped(text) !== null);
  }, [query, open]);
  useEffect(() => () => pause.current?.cancel(), []);
  return settled;
}

/** What the sources are doing, under the list, with the way to where they are set. */
function SourcesLine({
  statuses,
  off,
  projectId,
}: {
  statuses: SourceStatus[];
  /** Sources left on Automatic that cannot be searched, with why. */
  off: readonly TicketSourceState[];
  projectId: string | null;
}) {
  return (
    <div className="grid gap-1 border-border/60 border-t px-3 py-2 text-muted-foreground text-xs">
      <ul aria-live="polite" className="grid gap-1">
        {off.map((s) => (
          <li
            key={s.source}
            className="flex min-w-0 items-start gap-1.5"
            data-source-off={s.source}
          >
            <CircleMinus aria-hidden="true" className="mt-px size-3.5 shrink-0" />
            <span className="min-w-0 break-words">{s.problem}</span>
          </li>
        ))}
        {statuses.length === 0 && off.length === 0 ? (
          <li>{TERMINAL.noTicketSource}</li>
        ) : (
          statuses.map((s) => (
            <li key={s.source} className="flex min-w-0 items-start gap-1.5" data-source={s.source}>
              {s.state === 'searching' ? (
                <Spinner aria-hidden="true" className="mt-px size-3.5 shrink-0" />
              ) : s.state === 'failed' ? (
                <CircleAlert
                  aria-hidden="true"
                  className="mt-px size-3.5 shrink-0 text-destructive"
                />
              ) : (
                <Check aria-hidden="true" className="mt-px size-3.5 shrink-0" />
              )}
              <span className="min-w-0 break-words">
                {s.state === 'searching'
                  ? TERMINAL.sourceSearching(s.label)
                  : s.state === 'failed'
                    ? TERMINAL.sourceFailed(s.problem ?? '')
                    : TERMINAL.sourceFound(s.label, s.count)}
              </span>
            </li>
          ))
        )}
      </ul>
      {projectId && (
        <Link
          to="/p/$id"
          params={{ id: projectId }}
          hash="ticket-sources"
          className="w-fit rounded-sm text-link underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {TICKET_SOURCES.title}
        </Link>
      )}
    </div>
  );
}

export function TicketField({
  id,
  autoFocus,
  projectId,
  tickets,
  sources,
  value,
  chosenId,
  onPick,
  onTitle,
  onEnter,
}: {
  id: string;
  autoFocus: boolean;
  /** The project searched; null for another folder (its own tickets only, nothing searched). */
  projectId: string | null;
  tickets: HostedTicket[];
  /** The sources the project searches, those on (the tickets answer). */
  sources: readonly TicketSourceState[];
  value: Ticket | null;
  /** The project's entry for the ticket chosen; null when it has none (a key typed). */
  chosenId: string | null;
  onPick: (ticket: Ticket | null) => void;
  onTitle: (title: string) => void;
  onEnter: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const onSearch = useCallback((q: string) => setQuery(q), []);
  const onOpen = useCallback((o: boolean) => setOpen(o), []);
  const text = useSearchText(query, open);
  const searched = projectId ? sources.filter((s) => s.on) : [];
  const answers = useQueries({
    queries: searched.map((s) => ({
      ...ticketSearchQuery(projectId ?? '', s.source, text),
      enabled: open && !!projectId,
      placeholderData: keepPreviousData,
    })),
  });
  const results: SourceResult[] = searched.map((s, i) => {
    const answer = answers[i];
    // Typed further than the answer shown: still searching, the previous answer kept meanwhile.
    const behind = text !== query.trim() || !!answer?.isPlaceholderData || !answer?.data;
    // The answer for an earlier text, while this one is searched: only its issues these words
    // still match, so none that does not is first in the list.
    const hits = answer?.data?.hits ?? [];
    return {
      source: s.source,
      hits: behind ? hits.filter((h) => matchesWords(query, h.key, h.title)) : hits,
      loading: !answer?.error && behind,
      problem: answer?.data?.problem ?? answer?.error?.message ?? null,
    };
  });
  const statuses = sourceStatus(searched, results);
  const searching = statuses.some((s) => s.state === 'searching');
  // The entry the highlight starts on as the answers come: the key typed, else the first issue,
  // else the words as a title (the order the list draws them in).
  const now = mergeTickets({ known: tickets, typed: query, results });
  const firstRow = ticketGroups(now.rows)[0]?.tickets[0];
  const typedNow = query.trim();
  const first = now.typedKey
    ? `key:${now.typedKey}`
    : (firstRow?.value ?? (typedNow && !keyTyped(typedNow) ? `title:${typedNow}` : ''));
  // The list's value of the ticket chosen, for one a source found (it has no work item).
  const [chosenValue, setChosenValue] = useState<{ key: string; value: string } | null>(null);
  const selected = chosenId
    ? `ticket:${chosenId}`
    : value && chosenValue && sameKey(chosenValue.key, value.key)
      ? chosenValue.value
      : undefined;

  return (
    <Combo
      id={id}
      autoFocus={autoFocus}
      firstFocus={autoFocus}
      display={
        value ? (
          // The ticket as the tracker names it; the session's own title is the Title field's.
          <>
            <span className="shrink-0 font-semibold tabular-nums">{value.key}</span>
            {value.title && (
              <span className="min-w-0 truncate text-muted-foreground">{value.title}</span>
            )}
          </>
        ) : null
      }
      placeholder={TERMINAL.noTicket}
      search={TERMINAL.findTicketIn(searched.map((s) => SOURCE_NAME[s.source]))}
      selected={selected}
      first={first}
      wide
      fact
      label={TERMINAL.ticket}
      onEnter={onEnter}
      onClear={() => onPick(null)}
      clearLabel={TERMINAL.clearTheTicket}
      onSearch={onSearch}
      onOpen={onOpen}
      footer={
        <SourcesLine
          statuses={statuses}
          off={projectId ? sources.filter((s) => !s.on && s.problem) : []}
          projectId={projectId}
        />
      }
    >
      {(typing, close) => {
        const typed = typing.trim();
        const pick = (next: Ticket | null) => {
          onPick(next);
          close();
        };
        const { rows, typedKey } = mergeTickets({ known: tickets, typed, results });
        const groups = ticketGroups(rows);
        const item = (row: TicketRow, heading: string | null) => (
          <CommandItem
            key={row.value}
            value={row.value}
            onSelect={() => {
              setChosenValue({ key: row.key, value: row.value });
              pick({ key: row.key, title: row.title, url: row.url });
            }}
            className="items-start gap-2 pointer-coarse:py-3 [&>svg]:mt-0.5"
          >
            <Chosen on={!!value && (row.known === chosenId || sameKey(row.key, value.key))} />
            <span className="flex shrink-0 items-center gap-1 font-semibold tabular-nums">
              {row.kind === 'Pull request' && (
                <GitPullRequest
                  role="img"
                  aria-label={TERMINAL.pullRequest}
                  className="size-3.5 text-muted-foreground"
                />
              )}
              {row.key}
            </span>
            {/* The whole title, the subject after " > " too: two lines before it is cut. */}
            <span
              title={row.title ?? undefined}
              className="line-clamp-2 min-w-0 flex-1 break-words"
            >
              {row.title}
            </span>
            {/* Said once: not "open" again under Open. */}
            {row.state && row.state.toLowerCase() !== heading?.toLowerCase() && (
              <span className="mt-0.5 shrink-0 text-muted-foreground text-xs">{row.state}</span>
            )}
          </CommandItem>
        );
        return (
          <>
            <CommandEmpty>
              {searching ? TERMINAL.searchingTickets : TERMINAL.noTicketMatch}
            </CommandEmpty>
            {typedKey && (
              <CommandGroup>
                <CommandItem
                  value={`key:${typedKey}`}
                  onSelect={() => pick({ key: typedKey, title: null })}
                  className="pointer-coarse:py-3"
                >
                  {TERMINAL.takeKey(typedKey)}
                </CommandItem>
              </CommandGroup>
            )}
            {groups.map((g) => {
              const heading = g.group ? GROUP_HEADING[g.group] : null;
              return (
                <CommandGroup key={g.group ?? 'all'} heading={heading ?? undefined}>
                  {g.tickets.map((row) => item(row, heading))}
                </CommandGroup>
              );
            })}
            {typed && !typedKey && !keyTyped(typed) && (
              <CommandGroup>
                <CommandItem
                  value={`title:${typed}`}
                  onSelect={() => {
                    onTitle(typed);
                    close();
                  }}
                  className="pointer-coarse:py-3"
                >
                  {TERMINAL.takeAsTitle(typed)}
                </CommandItem>
              </CommandGroup>
            )}
            {/* Last, as before: End (or ↑ from the first) reaches it. */}
            {value && !typed && (
              <CommandGroup>
                <CommandItem
                  value="no-ticket"
                  onSelect={() => pick(null)}
                  className="pointer-coarse:py-3"
                >
                  <CircleSlash aria-hidden="true" className="text-muted-foreground" />
                  {TERMINAL.clearTicket}
                </CommandItem>
              </CommandGroup>
            )}
          </>
        );
      }}
    </Combo>
  );
}
