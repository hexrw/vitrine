// Back in a page's bar on a phone, where a line's detail is a page of its own: first in the bar on
// To do, the Inbox and Routines, 44 px of it.
import { ChevronLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';

export function BarBack({ label, onBack }: { label: string; onBack: () => void }): ReactNode {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      data-bar-back=""
      className="size-11 shrink-0"
      aria-label={label}
      onClick={onBack}
    >
      <ChevronLeft aria-hidden="true" />
    </Button>
  );
}
