import { type ReactNode, useId } from 'react';
import { Label } from '@/components/ui/label';

/** One setting: what it is and does on the left, its control on the right (stacked on a phone). */
export function Row({
  title,
  description,
  htmlFor,
  children,
}: {
  title: string;
  description: ReactNode;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 px-5 py-4">
      <div className="min-w-0 flex-[1_1_18rem]">
        {htmlFor ? (
          <Label htmlFor={htmlFor} className="font-medium text-[15px]">
            {title}
          </Label>
        ) : (
          <p className="font-medium text-[15px]">{title}</p>
        )}
        <p className="mt-0.5 text-muted-foreground text-sm">{description}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="mt-8 first:mt-0">
      <h2 id={id} className="mb-2 px-1 font-semibold text-[15px] tracking-[-0.01em]">
        {title}
      </h2>
      <div className="divide-y overflow-hidden rounded-2xl bg-card border border-black/[0.06] dark:border-white/[0.08]">
        {children}
      </div>
    </section>
  );
}
