import { type ReactNode, useId } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { SETTINGS } from '@/lib/glossary-settings';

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
 * and while it differs from its default a way back under the description.
 */
export function Row({
  title,
  description,
  htmlFor,
  reset,
  hidden,
  wide,
  children,
}: {
  title: string;
  description: ReactNode;
  htmlFor?: string;
  reset?: RowReset | null;
  /** Left out by the search. */
  hidden?: boolean;
  /** The control takes the row's whole width, under the words. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      hidden={hidden}
      className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 px-5 py-4"
    >
      <div className="min-w-0 flex-[1_1_18rem]">
        {htmlFor ? (
          <Label htmlFor={htmlFor} className="font-medium text-[0.9375rem]">
            {title}
          </Label>
        ) : (
          <p className="font-medium text-[0.9375rem]">{title}</p>
        )}
        <p className="mt-0.5 text-muted-foreground text-sm">{description}</p>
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
 * A group of settings: its name and what it is about on the left on a wide screen (with
 * `aside` under them: a preview, a way to reset the group), the settings on a panel beside it;
 * stacked on a narrow one.
 */
export function Group({
  title,
  description,
  aside,
  hidden,
  children,
}: {
  title: string;
  description?: ReactNode;
  aside?: ReactNode;
  /** Left out by the search. */
  hidden?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      hidden={hidden}
      className="mt-8 grid gap-x-10 gap-y-2 first:mt-0 lg:mt-10 lg:grid-cols-[minmax(12rem,17rem)_minmax(0,1fr)]"
    >
      <div className="grid content-start gap-3 px-1 lg:pt-3">
        <div>
          <h2 id={id} className="font-semibold text-[0.9375rem] tracking-[-0.01em]">
            {title}
          </h2>
          {description && <p className="mt-1 text-muted-foreground text-sm">{description}</p>}
        </div>
        {aside}
      </div>
      <div className="min-w-0 divide-y overflow-hidden rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]">
        {children}
      </div>
    </section>
  );
}
