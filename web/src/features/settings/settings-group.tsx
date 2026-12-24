import { Fragment, type ReactNode, useId } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { SETTINGS } from '@/lib/glossary-settings';
import { markWords } from '@/lib/settings-page';
import { cn } from '@/lib/utils';

/** Text with the search's words marked in it. */
export function Marked({ text, query }: { text: string; query?: string }): ReactNode {
  if (!query) return text;
  // Each piece is keyed by where it starts in the text.
  const starts: { at: number; text: string; hit: boolean }[] = [];
  let at = 0;
  for (const part of markWords(text, query)) {
    starts.push({ ...part, at });
    at += part.text.length;
  }
  return starts.map((part) =>
    part.hit ? (
      <mark key={part.at} className="rounded-[0.1875rem] bg-tint px-px text-tint-ink">
        {part.text}
      </mark>
    ) : (
      <Fragment key={part.at}>{part.text}</Fragment>
    ),
  );
}

/** A setting's way back to its default: shown while it differs. */
export interface RowReset {
  /** The setting's name, for the button's label. */
  setting: string;
  /** The default, in words. */
  to: string;
  onReset: () => void;
}

/**
 * One setting: what it is and does on the left, its control on the right (stacked on a phone),
 * and while it differs from its default a way back under the description. A search shows its
 * whole group; the rows it found are tinted and their words marked.
 */
export function Row({
  title,
  description,
  htmlFor,
  reset,
  match = false,
  query,
  wide,
  children,
}: {
  title: string;
  description: ReactNode;
  htmlFor?: string;
  reset?: RowReset | null;
  /** The search found this row. */
  match?: boolean;
  /** The search's words, marked in the title and description. */
  query?: string;
  /** The control takes the row's whole width, under the words. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      data-match={match || undefined}
      className={cn(
        'flex flex-wrap items-center justify-between gap-x-8 gap-y-3 px-5 py-4',
        match && 'bg-[var(--accent-wash)]',
      )}
    >
      <div className="min-w-0 flex-[1_1_18rem]">
        {htmlFor ? (
          <Label htmlFor={htmlFor} className="font-semibold text-[0.9375rem]">
            {/* One piece of text: the label lays its children out with gaps. */}
            <span>
              <Marked text={title} query={query} />
            </span>
          </Label>
        ) : (
          <p className="type-card-title">
            <Marked text={title} query={query} />
          </p>
        )}
        <p className="mt-0.5 text-muted-foreground text-sm">
          {typeof description === 'string' ? (
            <Marked text={description} query={query} />
          ) : (
            description
          )}
        </p>
        {reset && (
          <Button
            variant="link"
            size="sm"
            onClick={reset.onReset}
            aria-label={SETTINGS.resetLabel(reset.setting, reset.to)}
            className="mt-0.5 h-auto p-0 text-link text-sm"
          >
            {SETTINGS.resetTo(reset.to)}
          </Button>
        )}
      </div>
      <div className={wide ? 'min-w-0 basis-full' : 'max-w-full shrink-0'}>{children}</div>
    </div>
  );
}

/**
 * A group of settings: its name and what it is about (with `aside` beside them: a preview, a way
 * to reset the group; under them on a narrow screen), then the settings on a panel of the page's
 * whole width.
 */
export function Group({
  title,
  description,
  aside,
  hidden,
  anchor,
  children,
}: {
  title: string;
  description?: ReactNode;
  aside?: ReactNode;
  /** Left out by the search. */
  hidden?: boolean;
  /** Its id, for the page's group index to jump to (its heading takes the focus). */
  anchor?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      id={anchor}
      aria-labelledby={id}
      hidden={hidden}
      data-group={anchor}
      className="grid scroll-mt-32 grid-cols-[minmax(0,1fr)] gap-3 xl:scroll-mt-20"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <div className="min-w-0 max-w-[70ch] flex-[1_1_18rem] lg:flex-[1_1_12rem]">
          <h2
            id={id}
            tabIndex={-1}
            className="w-fit scroll-mt-32 type-section outline-none xl:scroll-mt-20 focus-visible:rounded-sm focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {title}
          </h2>
          {description && <p className="mt-1 text-muted-foreground text-sm">{description}</p>}
        </div>
        {aside && <div className="grid gap-3 empty:hidden">{aside}</div>}
      </div>
      <div className="card min-w-0 divide-y overflow-hidden">{children}</div>
    </section>
  );
}
