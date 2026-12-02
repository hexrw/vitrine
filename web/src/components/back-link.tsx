import { Link } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import { lastBoardSearch } from '@/features/board/last-search';

/** Back to the board, as it was left. */
export function BackLink() {
  return (
    <Link
      to="/"
      search={lastBoardSearch()}
      className="inline-flex items-center gap-1.5 text-muted-foreground no-underline hover:text-foreground"
    >
      <ArrowLeft aria-hidden="true" className="size-4" />
      All sessions
    </Link>
  );
}
