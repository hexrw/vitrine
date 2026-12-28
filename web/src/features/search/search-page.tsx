import type { SearchHit, SearchKind, SessionCard, WorkItemSummary } from '@shared/types';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { FileText, FolderKanban, MessageSquare, NotebookPen, Search, Ticket } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { searchQuery, workItemsQuery } from '@/api/page-queries';
import { boardQuery } from '@/api/queries';
import { EmptyLine } from '@/components/empty-state';
import { IconMark } from '@/components/icon-mark';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { StatusDot } from '@/components/status-dot';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { PullRequestMark, SyncWarning, WorkItemChips } from '@/components/work-chips';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { EMPTY } from '@/lib/glossary';
import { groupHits, hitTarget, KIND_TITLE } from '@/lib/hits';
import { cardMark, hitMark } from '@/lib/icons';
import { cn } from '@/lib/utils';
import { Chips } from '../session/insights/parts';
import { HitSnippet } from './hit-snippet';

const LIMIT = 60;

const ICON: Record<SearchKind, typeof Search> = {
  session: FolderKanban,
  prompt: MessageSquare,
  report: FileText,
  workItem: Ticket,
  item: FileText,
  note: NotebookPen,
  file: FileText,
  record: NotebookPen,
};

/** A hit as a link to the exact place it was found. */
function HitLink({ hit, children }: { hit: SearchHit; children: ReactNode }) {
  const target = hitTarget(hit);
  const className =
    'grid min-h-(--row-h) content-center rounded-sm px-1 py-1 text-foreground no-underline outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset';
  if (!target) return <div className={className}>{children}</div>;
  if (target.kind === 'workItem') {
    return (
      <Link to="/w/$id" params={{ id: target.id }} className={className}>
        {children}
      </Link>
    );
  }
  return (
    <Link
      to="/s/$id"
      params={{ id: target.id }}
      hash={target.hash ?? undefined}
      className={className}
    >
      {children}
    </Link>
  );
}

/**
 * Where the hit's work stands: a work item's state and type, or for a
 * session its own ticket and pull request. Plain chips: the row is a link.
 */
function HitWork({
  hit,
  workItems,
  cards,
}: {
  hit: SearchHit;
  workItems: ReadonlyMap<string, WorkItemSummary>;
  cards: ReadonlyMap<string, SessionCard>;
}) {
  if (hit.kind === 'workItem') {
    const item = hit.workItemId ? workItems.get(hit.workItemId) : undefined;
    if (!item) return null;
    return (
      <span className="flex shrink-0 items-center gap-1.5">
        <SyncWarning error={item.syncError} />
        <WorkItemChips item={item} className="flex-nowrap" />
      </span>
    );
  }
  if (hit.kind !== 'session') return null;
  const card = hit.sessionId ? cards.get(hit.sessionId) : undefined;
  const item = card?.workItems?.find((w) => w.link.main && w.state);
  const pr =
    card?.pullRequests?.find((p) => p.link.main) ?? card?.pullRequests?.find((p) => p.link.created);
  if (!item && !pr) return null;
  return (
    <span className="flex shrink-0 items-center gap-2 text-muted-foreground text-xs">
      {item && <WorkItemChips item={{ state: item.state, stateCategory: item.stateCategory }} />}
      {pr && <PullRequestMark pr={pr} />}
    </span>
  );
}

function HitRow({
  hit,
  now,
  workItems,
  cards,
}: {
  hit: SearchHit;
  now: number;
  workItems: ReadonlyMap<string, WorkItemSummary>;
  cards: ReadonlyMap<string, SessionCard>;
}) {
  const Icon = ICON[hit.kind] ?? FileText;
  // A hit that is a session shows its mark, as the board draws it; any other, its kind's icon.
  const card = hit.sessionId ? cards.get(hit.sessionId) : undefined;
  const mark = hitMark(hit, card && cardMark(card));
  // A match in the title: the title is the snippet, marked where it matched.
  const titled = hit.inTitle && hit.snippet === hit.title;
  // The gutter holds a session's state; the group's heading says the kind of every other hit.
  const status = hit.kind === 'session' ? card?.status : undefined;
  return (
    <li>
      <HitLink hit={hit}>
        <span className="flex min-w-0 items-center gap-1">
          <span className="grid w-(--gutter-w) shrink-0 place-items-center">
            {status && <StatusDot status={status} />}
          </span>
          {mark?.icon ? (
            <IconMark {...mark} size="xs" className="mr-1" />
          ) : (
            hit.kind !== 'session' && (
              <Icon aria-hidden="true" className="mr-1 size-3.5 shrink-0 text-muted-foreground" />
            )
          )}
          <span className="min-w-0 flex-1 truncate">
            {titled ? (
              <HitSnippet snippet={hit.snippet} highlights={hit.highlights} />
            ) : (
              (hit.title ?? 'Untitled')
            )}
          </span>
          <HitWork hit={hit} workItems={workItems} cards={cards} />
          {hit.at && <time className="fact ml-2 shrink-0">{ago(hit.at, now)}</time>}
        </span>
        {hit.snippet && !titled && (
          <HitSnippet
            snippet={hit.snippet}
            highlights={hit.highlights}
            className="line-clamp-2 pl-[calc(var(--gutter-w)+0.25rem)] text-muted-foreground text-xs"
          />
        )}
      </HitLink>
    </li>
  );
}

/**
 * Search across everything Vitrine keeps: sessions, first prompts, reports,
 * tickets, evidence, notes, text files and work records. The query and the
 * kind live in the address; each result opens the exact place it was found.
 */
export function SearchPage() {
  const search = useSearch({ from: '/search' });
  const navigate = useNavigate({ from: '/search' });
  const now = useNow();
  const id = useId();
  const q = search.q ?? '';
  const kind = search.kind ?? null;
  const [text, setText] = useState(q);
  const input = useRef<HTMLInputElement>(null);
  useDocumentTitle(q ? `Search: ${q}` : 'Search');

  // The address follows the field a moment after typing stops.
  useEffect(() => {
    if (text.trim() === q.trim()) return;
    const timer = window.setTimeout(() => {
      void navigate({
        search: (prev) => ({ ...prev, q: text.trim() || undefined }),
        replace: true,
        resetScroll: false,
        viewTransition: false,
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [text, q, navigate]);

  // Back and forward change the address: the field follows.
  const last = useRef(q);
  useEffect(() => {
    if (q !== last.current && q.trim() !== text.trim()) setText(q);
    last.current = q;
  }, [q, text]);

  const enabled = q.trim().length > 0;
  const result = useQuery({
    ...searchQuery(q.trim(), kind, LIMIT),
    enabled,
    placeholderData: keepPreviousData,
  });
  const hits = enabled ? (result.data?.hits ?? []) : [];
  const groups = groupHits(hits);
  // Where the work the hits name stands: the work items' list when a ticket is among them, the
  // board's cards for sessions (already loaded for the sidebar).
  const wantsItems = hits.some((h) => h.kind === 'workItem');
  const itemList = useQuery({ ...workItemsQuery, enabled: wantsItems }).data?.workItems;
  const workItems = new Map((itemList ?? []).map((w) => [w.id, w]));
  const cards = new Map((useQuery(boardQuery).data?.sessions ?? []).map((c) => [c.id, c]));
  const kinds = [...new Set(hits.map((h) => h.kind))];

  const setKind = (next: string) =>
    void navigate({
      search: (prev) => ({ ...prev, kind: next === 'all' ? undefined : (next as SearchKind) }),
      replace: true,
      resetScroll: false,
      viewTransition: false,
    });

  return (
    <PageFrame crumb="Search" underBoard={false}>
      <PageTitle>Search</PageTitle>
      <form
        className="max-w-2xl"
        onSubmit={(event) => {
          event.preventDefault();
          void navigate({
            search: (prev) => ({ ...prev, q: text.trim() || undefined }),
            replace: true,
          });
        }}
      >
        <label htmlFor={`${id}-q`} className="sr-only">
          Search everything
        </label>
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            ref={input}
            id={`${id}-q`}
            type="search"
            autoFocus
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Sessions, prompts, reports, tickets, notes, files…"
            autoComplete="off"
            className="h-8 pl-9 text-base phone:h-11 pointer-coarse:h-11"
          />
        </div>
      </form>

      {enabled && (kinds.length > 1 || kind) && (
        <Chips
          label="Show"
          value={kind ?? 'all'}
          options={[
            { value: 'all', label: EMPTY.searchAll },
            ...(kind && !kinds.includes(kind) ? [kind, ...kinds] : kinds).map((k) => ({
              value: k,
              label: KIND_TITLE[k],
            })),
          ]}
          onChange={setKind}
          className="mt-2"
        />
      )}

      <div aria-live="polite" className="mt-3">
        {!enabled ? (
          <p className="text-muted-foreground">
            Type a word or two. Results open the exact place: the session's row, the item or the
            record.
          </p>
        ) : !result.data ? (
          result.error ? (
            <p className="text-muted-foreground">Search failed: {result.error.message}</p>
          ) : (
            <div role="status" aria-label="Searching" className="grid gap-2">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-(--row-two-h)" />
              ))}
            </div>
          )
        ) : hits.length === 0 ? (
          <EmptyLine
            icon={Search}
            action={
              kind ? (
                <Button variant="outline" size="sm" onClick={() => setKind('all')}>
                  {EMPTY.searchAll}
                </Button>
              ) : undefined
            }
          >
            {kind ? EMPTY.searchKind(q, KIND_TITLE[kind]) : EMPTY.search(q)}
          </EmptyLine>
        ) : (
          <div className={cn('grid gap-4', result.isFetching && 'opacity-70')}>
            <p className="px-1 text-muted-foreground text-xs">
              {hits.length === LIMIT ? `The best ${LIMIT}` : hits.length}{' '}
              {hits.length === 1 ? 'result' : 'results'}
              {result.data.engine === 'like' && ', unranked (plain text search)'}
            </p>
            {groups.map((group) => (
              <section key={group.kind} aria-labelledby={`${id}-${group.kind}`}>
                <h2 id={`${id}-${group.kind}`} className="mb-1 px-1 type-section">
                  {group.title} <span className="fact font-normal">{group.hits.length}</span>
                </h2>
                <ul className="border-t pt-1">
                  {group.hits.map((hit) => (
                    <HitRow
                      key={`${hit.kind}:${hit.sessionId}:${hit.itemId}:${hit.recordId}:${hit.workItemId}:${hit.snippet.slice(0, 48)}`}
                      hit={hit}
                      now={now}
                      workItems={workItems}
                      cards={cards}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </PageFrame>
  );
}
