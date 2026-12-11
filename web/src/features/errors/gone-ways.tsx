// Where to go from something that is not there: what "not found" offers on every page.
import { Link, useRouter } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { ERRORS } from '@/lib/glossary-errors';

/** Where to go from something not found: search, `list` (its kind's page), the board, back. */
export function GoneWays({ list }: { list?: ReactNode }): ReactNode {
  const router = useRouter();
  return (
    <>
      <Button asChild className="max-sm:col-span-2">
        <Link to="/search">{ERRORS.search}</Link>
      </Button>
      {list}
      <Button asChild variant="outline" className="text-foreground">
        <Link to="/" search={{}}>
          {ERRORS.board}
        </Link>
      </Button>
      {window.history.length > 1 && (
        <Button variant="outline" onClick={() => router.history.back()}>
          <ArrowLeft aria-hidden="true" />
          {ERRORS.back}
        </Button>
      )}
    </>
  );
}
