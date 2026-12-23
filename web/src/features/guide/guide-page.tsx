// The user guide in the app (docs/guide.md, "The page"): its pages by section with a search box
// over them (the search `vitrine guide` runs), and a page of it as Markdown, whose links open the
// pages they name. The address holds all of it: `/guide?q=`, `/guide?page=&part=`.
import type { GuidePageRef } from '@shared/types';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { BookOpen, Search } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError } from '@/api/client';
import { guidePageQuery, guideQuery, guideSearchQuery } from '@/api/guide';
import { EmptyState } from '@/components/empty-state';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import Markdown from '@/features/session/insights/markdown';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { COLUMN } from '@/lib/glossary';
import { GUIDE } from '@/lib/glossary-guide';
import { type GuideSearch, guideLink, partOf } from '@/lib/guide';

export function GuidePage({ page, part, q }: GuideSearch): ReactNode {
  return page ? <GuideArticle key={page} id={page} part={part} /> : <GuideList q={q ?? ''} />;
}

/** A page in a list: its title as the link, what it helps with, the part that matches. */
function PageRow({ page, heading }: { page: GuidePageRef; heading?: string | null }): ReactNode {
  return (
    <li className="grid gap-0.5">
      <Link
        to="/guide"
        search={{ page: page.id, ...(heading ? { part: partOf(heading) } : {}) }}
        className="w-fit font-medium"
      >
        {page.title}
      </Link>
      <p className="text-muted-foreground text-sm">{page.summary}</p>
      {heading && <p className="text-muted-foreground text-xs">{GUIDE.part(heading)}</p>}
    </li>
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
          <h2 id={`${id}-found`} className="type-section">
            {GUIDE.results}
          </h2>
          <ul className="mt-3 grid gap-4">
            {hits.map((hit) => (
              <PageRow key={hit.id} page={hit} heading={hit.heading} />
            ))}
          </ul>
        </section>
      );
    }
  } else if (!guide.data) body = <Waiting />;
  else {
    body = sections.map(({ section, pages }, i) => (
      <section key={section} aria-labelledby={`${id}-${i}`} className="mt-8 first:mt-6">
        <h2 id={`${id}-${i}`} className="type-section">
          {section}
        </h2>
        <ul className="mt-3 grid gap-4">
          {pages.map((page) => (
            <PageRow key={page.id} page={page} />
          ))}
        </ul>
      </section>
    ));
  }

  return (
    <PageFrame crumb={COLUMN.guide} underBoard={false} width="reading">
      <PageTitle>{COLUMN.guide}</PageTitle>
      <div className="relative mt-3 max-w-2xl">
        <label htmlFor={`${id}-q`} className="sr-only">
          {GUIDE.search}
        </label>
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          id={`${id}-q`}
          type="search"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={GUIDE.placeholder}
          autoComplete="off"
          className="h-11 pl-10 text-[0.9375rem]"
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
