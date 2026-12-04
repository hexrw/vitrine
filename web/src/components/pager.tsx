import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useRef } from 'react';
import { Button } from '@/components/ui/button';

/**
 * Previous and next page with "3 / 12" between them (0-based `page`). Reaching the first or
 * the last page disables the button just pressed: the focus moves to the other one instead of
 * falling out of the page.
 */
export function Pager({
  page,
  pages,
  onPage,
}: {
  page: number;
  pages: number;
  onPage: (page: number) => void;
}) {
  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const go = (to: number) => {
    onPage(to);
    const other = to <= 0 ? next.current : to >= pages - 1 ? previous.current : null;
    if (other) requestAnimationFrame(() => other.focus());
  };
  return (
    <div className="flex items-center gap-2">
      <Button
        ref={previous}
        variant="outline"
        size="icon"
        className="size-8 bg-card"
        aria-label="Previous page"
        disabled={page === 0}
        onClick={() => go(page - 1)}
      >
        <ChevronLeft aria-hidden="true" />
      </Button>
      <span className="text-muted-foreground tabular-nums">
        {page + 1} / {pages}
      </span>
      <Button
        ref={next}
        variant="outline"
        size="icon"
        className="size-8 bg-card"
        aria-label="Next page"
        disabled={page + 1 >= pages}
        onClick={() => go(page + 1)}
      >
        <ChevronRight aria-hidden="true" />
      </Button>
    </div>
  );
}
