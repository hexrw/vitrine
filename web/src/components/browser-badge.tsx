// The mark on a session while it drives a browser (lib/now.ts says when): on its row and terminal
// bar on the Sessions page, its board card and its page.
import { Globe } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { USING_BROWSER } from '@/lib/glossary';
import { cn } from '@/lib/utils';

export function BrowserBadge({
  className,
  compact = false,
}: {
  className?: string;
  compact?: boolean;
}) {
  return (
    <Badge
      variant="secondary"
      data-browser-badge=""
      title={USING_BROWSER}
      className={cn('shrink-0 gap-1 px-1.5 py-0 font-medium text-[0.6875rem] leading-4', className)}
    >
      <Globe aria-hidden="true" className="size-3" />
      <span className={cn(compact && 'sr-only')}>{USING_BROWSER}</span>
    </Badge>
  );
}
