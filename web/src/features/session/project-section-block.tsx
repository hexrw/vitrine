// A project section on a session's page (docs/project-sections.md): a block of its own beside
// Verified and Evidence, collapsed to its title and one line of state (empty, what is missing,
// filled, does not apply and why), open to the session's summary (its words as sanitised
// Markdown, never raw HTML), its steps, its items drawn as evidence is, who filled it and when,
// what the project asks, and the way to the project's definition.
import type { Item, SessionSection } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { useNow } from '@/hooks/use-now';
import { loadMarkdown } from '@/lazy';
import { ago } from '@/lib/format';
import { SECTIONS } from '@/lib/glossary-sections';
import { owed, stateLine } from '@/lib/project-sections';
import { cn } from '@/lib/utils';
import { ItemChip, isChip, Strip } from './evidence-strip';
import { TONE_CLASS } from './record-list';

const Markdown = lazy(loadMarkdown);

const CHIP = 'inline-flex h-5 shrink-0 items-center rounded-full px-2 font-medium text-[0.6875rem]';

/** Its items: pictures and documents in a strip, links and files under it as chips. */
function SectionItems({ items, label }: { items: readonly Item[]; label: string }) {
  const tiles = items.filter((i) => !isChip(i));
  const chips = items.filter(isChip);
  return (
    <div className="grid gap-3">
      {tiles.length > 0 && <Strip items={tiles} label={label} />}
      {chips.length > 0 && (
        <ul aria-label={`${label}: links and files`} className="flex flex-wrap gap-2">
          {chips.map((item) => (
            <li key={item.id} className="min-w-0 max-w-full">
              <ItemChip item={item} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Text a session or the owner wrote, as Markdown once its renderer has loaded. */
function Prose({ text }: { text: string }) {
  return (
    <Suspense fallback={<p className="whitespace-pre-line break-words">{text}</p>}>
      <Markdown text={text} />
    </Suspense>
  );
}

export function ProjectSectionBlock({
  id,
  section,
  items,
  open,
  onOpenChange,
}: {
  /** The block's anchor. */
  id: string;
  section: SessionSection;
  items: ReadonlyMap<number, Item>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const now = useNow();
  const mine = section.itemIds.flatMap((i) => {
    const item = items.get(i);
    return item ? [item] : [];
  });
  const newest = mine.reduce((max, i) => Math.max(max, i.createdAt), 0);
  const when = section.filledAt ?? (newest > 0 ? newest : null);
  const line = stateLine(section);
  const tone = section.state === 'filled' ? 'good' : section.state === 'na' ? 'plain' : null;
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} asChild>
      <section
        id={id}
        data-row={id}
        data-project-section={section.title}
        aria-label={`${section.title}, ${SECTIONS.one.toLowerCase()}`}
        className="mt-3 scroll-mt-20 rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]"
      >
        <h2>
          <CollapsibleTrigger
            data-row-trigger=""
            className="group/row flex min-h-11 w-full min-w-0 items-center gap-3 rounded-2xl py-1.5 pr-4 pl-3 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
          >
            <ChevronRight
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground transition-transform duration-[var(--duration-ui)] ease-spring group-aria-expanded/row:rotate-90"
            />
            <span className="min-w-0 max-w-[60%] shrink-0 truncate font-semibold text-[0.9375rem] tracking-[-0.01em]">
              {section.title}
            </span>
            {mine.length > 0 && (
              <span className="shrink-0 text-muted-foreground text-sm tabular-nums">
                {mine.length}
                <span className="sr-only">{mine.length === 1 ? ' item' : ' items'}</span>
              </span>
            )}
            {(section.removed || !section.enabled) && (
              <span className={cn(CHIP, TONE_CLASS.plain, 'max-sm:hidden')}>
                {section.removed ? SECTIONS.removedMark : SECTIONS.offMark}
              </span>
            )}
            <span
              data-section-state={section.state}
              className={cn(
                'ml-auto min-w-0 truncate text-xs',
                tone
                  ? cn('rounded-full px-2 py-0.5 font-medium', TONE_CLASS[tone])
                  : owed(section)
                    ? 'font-medium text-foreground'
                    : 'text-muted-foreground',
              )}
            >
              {line}
            </span>
          </CollapsibleTrigger>
        </h2>
        <CollapsibleContent className="grid gap-4 px-4 pt-1 pb-4 sm:pl-10">
          <div className="grid max-w-[80ch] gap-3 text-[0.9375rem] leading-6">
            {section.na ? (
              <p className="break-words">
                <span className="font-medium">{SECTIONS.state.na}: </span>
                {section.na}
              </p>
            ) : section.summary ? (
              <Prose text={section.summary} />
            ) : (
              mine.length === 0 &&
              section.steps.length === 0 && (
                <p className="text-muted-foreground">{SECTIONS.nothingFilled}</p>
              )
            )}
            {section.steps.length > 0 && (
              <div>
                <h3 className="mb-1 font-medium text-muted-foreground text-sm">{SECTIONS.steps}</h3>
                <ol className="list-decimal space-y-1 pl-5 marker:text-muted-foreground">
                  {section.steps.map((step, i) => (
                    // Steps are a list the session gave in order; the index is its identity.
                    // biome-ignore lint/suspicious/noArrayIndexKey: steps may repeat
                    <li key={i} className="break-words">
                      {step}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
          {mine.length > 0 && (
            <div className="wall-host min-w-0">
              <SectionItems items={mine} label={section.title} />
            </div>
          )}
          <div className="flex max-w-[80ch] flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground text-xs">
            {when !== null && (
              <span>
                {section.filledBy ? SECTIONS.filledBy[section.filledBy] : SECTIONS.filledBy.agent},{' '}
                {ago(when, now)}
              </span>
            )}
            {!section.removed && (
              <Link
                to="/p/$id"
                params={{ id: section.projectId }}
                hash={`section-${section.id}`}
                className="text-link no-underline hover:underline"
              >
                {SECTIONS.editInProject}
              </Link>
            )}
          </div>
          {section.instructions.trim() && (
            <Collapsible className="max-w-[80ch] rounded-xl bg-muted/50 dark:bg-white/[0.03]">
              <CollapsibleTrigger className="group/ask flex min-h-9 w-full items-center gap-2 rounded-xl px-3 text-left font-medium text-muted-foreground text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
                <ChevronRight
                  aria-hidden="true"
                  className="size-3.5 shrink-0 transition-transform duration-[var(--duration-ui)] ease-spring group-aria-expanded/ask:rotate-90"
                />
                {SECTIONS.instructionsOf}
              </CollapsibleTrigger>
              <CollapsibleContent className="px-3 pb-3 text-sm">
                <Prose text={section.instructions} />
              </CollapsibleContent>
            </Collapsible>
          )}
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}
