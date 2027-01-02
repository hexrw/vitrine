// The user guide in the app (docs/guide.md, "The page"): its pages by section with a search box
// over them (the search `vitrine guide` runs), and a page of it as Markdown, whose links open the
// pages they name. The address holds all of it: `/guide?q=`, `/guide?page=&part=`.
import type { GuidePageRef, GuideResponse } from '@shared/types';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { BookOpen, ChevronDown, ChevronLeft, Search } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError } from '@/api/client';
import { guidePageQuery, guideQuery, guideSearchQuery } from '@/api/guide';
import { EmptyState } from '@/components/empty-state';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { GROUP, GROUP_HEADING } from '@/components/page-group';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import Markdown from '@/features/session/insights/markdown';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { usePhoneLayout } from '@/hooks/use-phone';
import { COLUMN } from '@/lib/glossary';
import { GUIDE } from '@/lib/glossary-guide';
import { type GuideSearch, guideLink, partOf, sectionOf } from '@/lib/guide';
import { cn } from '@/lib/utils';

export function GuidePage({ page, part, q }: GuideSearch): ReactNode {
  return page ? <GuideArticle key={page} id={page} part={part} /> : <GuideList q={q ?? ''} />;
}

/** The page read last: a phone's list opens its section on the way back from it. */
let lastRead: string | null = null;

/**
 * A page in a list, the whole row its link: its title, what it helps with, the part that matches.
 * The link is named by the title alone, the rest is its description.
 */
function PageRow({ page, heading }: { page: GuidePageRef; heading?: string | null }): ReactNode {
  const id = useId();
  return (
    <li>
      <Link
        to="/guide"
        search={{ page: page.id, ...(heading ? { part: partOf(heading) } : {}) }}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-about`}
        className="grid min-h-(--row-two-h) content-center gap-0.5 rounded-sm px-2 py-2 text-foreground text-sm no-underline outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span id={`${id}-title`} className="font-medium">
          {page.title}
        </span>
        <span id={`${id}-about`} className="grid gap-0.5 text-muted-foreground text-xs">
          <span>{page.summary}</span>
          {heading && <span>{GUIDE.part(heading)}</span>}
        </span>
      </Link>
    </li>
  );
}

/**
 * Every page by section (the guide's folders). At a desk a card per section, in two columns where
 * there is room; on a phone one card of sections that open, the last page's open already. A
 * section of one page is that page's row: a heading over it would say the same twice.
 */
function Sections({ sections }: { sections: GuideResponse['sections'] }): ReactNode {
  const id = useId();
  const phone = usePhoneLayout();
  const [chosen, setChosen] = useState<Readonly<Record<string, boolean>>>({});
  const last = sectionOf(sections, lastRead);
  if (phone) {
    return (
      <ul className={cn(GROUP, 'mt-4')}>
        {sections.map(({ section, pages }) => {
          const [first] = pages;
          if (first && pages.length === 1) return <PageRow key={section} page={first} />;
          const open = chosen[section] ?? section === last;
          return (
            <li key={section} data-guide-section={section}>
              <Collapsible
                open={open}
                onOpenChange={(next) => setChosen({ ...chosen, [section]: next })}
              >
                <h2 className="type-section">
                  <CollapsibleTrigger className="flex min-h-(--row-h) w-full items-center gap-2 rounded-sm px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
                    <span className="min-w-0 flex-1">{section}</span>{' '}
                    <span className="font-normal text-muted-foreground tabular-nums">
                      {pages.length}
                    </span>
                    <ChevronDown
                      aria-hidden="true"
                      className={cn(
                        'size-4 shrink-0 text-muted-foreground transition-transform',
                        open && 'rotate-180',
                      )}
                    />
                  </CollapsibleTrigger>
                </h2>
                <CollapsibleContent>
                  <ul className="divide-y border-t pl-2">
                    {pages.map((page) => (
                      <PageRow key={page.id} page={page} />
                    ))}
                  </ul>
                </CollapsibleContent>
              </Collapsible>
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <div className="mt-4 gap-5 lg:columns-2">
      {sections.map(({ section, pages }, i) => (
        <section
          key={section}
          data-guide-section={section}
          aria-labelledby={`${id}-${i}`}
          className="mb-5 grid break-inside-avoid"
        >
          <h2 id={`${id}-${i}`} className={pages.length === 1 ? 'sr-only' : GROUP_HEADING}>
            {section}
          </h2>
          <ul className={GROUP}>
            {pages.map((page) => (
              <PageRow key={page.id} page={page} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Waiting(): ReactNode {
  return (
    <div className="mt-6 grid gap-3" aria-busy="true">
      <Skeleton className="h-6 w-2/5" />
      <Skeleton className="h-4 w-4/5" />
      <Skeleton className="h-4 w-3/5" />
    </div>
  );
}

function GuideList({ q }: { q: string }): ReactNode {
  useDocumentTitle(COLUMN.guide);
  const id = useId();
  const navigate = useNavigate({ from: '/guide' });
  const [text, setText] = useState(q);
  const words = q.trim();
  // The address follows the field a moment after typing stops.
  useEffect(() => {
    if (text.trim() === q.trim()) return;
    const timer = window.setTimeout(() => {
      void navigate({
        search: text.trim() ? { q: text.trim() } : {},
        replace: true,
        resetScroll: false,
        viewTransition: false,
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [text, q, navigate]);

  const guide = useQuery(guideQuery);
  const found = useQuery({
    ...guideSearchQuery(words),
    enabled: words !== '',
    placeholderData: keepPreviousData,
  });
  const sections = guide.data?.sections ?? [];
  const failed = words ? found.error : guide.error;
  const hits = found.data?.hits;

  let body: ReactNode;
  if (failed) {
    body = <EmptyState title={GUIDE.failed}>{failed.message}</EmptyState>;
  } else if (guide.data && sections.length === 0) {
    body = (
      <EmptyState title={GUIDE.missing} icon={BookOpen}>
        {GUIDE.missingNote}
      </EmptyState>
    );
  } else if (words) {
    if (!hits) body = <Waiting />;
    else if (hits.length === 0) {
      body = (
        <EmptyState title={GUIDE.none(words)} icon={Search}>
          {GUIDE.noneNote}
        </EmptyState>
      );
    } else {
      body = (
        <section aria-labelledby={`${id}-found`} className="mt-6">
          <h2 id={`${id}-found`} className={GROUP_HEADING}>
            {GUIDE.results}
          </h2>
          <ul className={GROUP}>
            {hits.map((hit) => (
              <PageRow key={hit.id} page={hit} heading={hit.heading} />
            ))}
          </ul>
        </section>
      );
    }
  } else if (!guide.data) body = <Waiting />;
  else body = <Sections sections={sections} />;

  return (
    <PageFrame crumb={COLUMN.guide} underBoard={false} ground="grouped">
      <PageTitle>{COLUMN.guide}</PageTitle>
      <div className="relative max-w-2xl">
        <label htmlFor={`${id}-q`} className="sr-only">
          {GUIDE.search}
        </label>
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          id={`${id}-q`}
          type="search"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={GUIDE.placeholder}
          autoComplete="off"
          className="h-8 pl-9 text-base phone:h-11"
        />
      </div>
      <div data-guide-list="">{body}</div>
    </PageFrame>
  );
}

function GuideArticle({ id, part }: { id: string; part?: string | undefined }): ReactNode {
  const page = useQuery(guidePageQuery(id));
  useDocumentTitle(page.data?.title ?? COLUMN.guide);
  const article = useRef<HTMLDivElement>(null);
  const body = page.data?.body;
  useEffect(() => {
    lastRead = id;
  }, [id]);

  // The part a link or a search result names, once the text is there.
  useEffect(() => {
    if (!part || body === undefined) return;
    const headings = article.current?.querySelectorAll('h2, h3') ?? [];
    [...headings].find((h) => partOf(h.textContent ?? '') === part)?.scrollIntoView();
  }, [part, body]);

  const link = useCallback(
    (href: string, children: ReactNode) => {
      const to = guideLink(id, href);
      return to ? (
        <Link to="/guide" search={to}>
          {children}
        </Link>
      ) : null;
    },
    [id],
  );

  const all = (
    <Link to="/guide" search={{}} className="text-muted-foreground no-underline">
      {COLUMN.guide}
    </Link>
  );
  const gone = page.error instanceof ApiError && page.error.status === 404;
  return (
    <PageFrame
      crumb={page.data?.title ?? COLUMN.guide}
      parents={[all]}
      back={
        <Button asChild variant="ghost" size="sm" className="-ml-2 px-2">
          <Link to="/guide" search={{}} data-guide-back="">
            <ChevronLeft aria-hidden="true" />
            {COLUMN.guide}
          </Link>
        </Button>
      }
      underBoard={false}
      width="reading"
    >
      {page.data ? (
        <article data-guide-page={id}>
          <PageTitle>{page.data.title}</PageTitle>
          <p className="mt-1 text-muted-foreground">{page.data.summary}</p>
          <div ref={article}>
            <Markdown
              text={page.data.body}
              className="mt-5 [&_:is(h2,h3)]:scroll-mt-16"
              link={link}
            />
          </div>
        </article>
      ) : page.error ? (
        <EmptyState
          page
          title={gone ? GUIDE.noPage : GUIDE.failed}
          icon={BookOpen}
          action={
            <Button asChild variant="outline">
              <Link to="/guide" search={{}}>
                {GUIDE.all}
              </Link>
            </Button>
          }
        >
          {gone ? GUIDE.noPageNote : page.error.message}
        </EmptyState>
      ) : (
        <Waiting />
      )}
    </PageFrame>
  );
}
