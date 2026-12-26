import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CANNOT_PLAY } from '@/lib/glossary-story';
import { cn } from '@/lib/utils';

/** A video this browser cannot play (Safari and some WebM files): says so and offers the file. */
export function CannotPlay({ file, className }: { file: string | null; className?: string }) {
  return (
    <div
      role="status"
      data-cannot-play=""
      className={cn(
        'flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-center text-sm',
        className,
      )}
    >
      <p>{CANNOT_PLAY.words}</p>
      {file && (
        <Button asChild variant="secondary" size="sm">
          <a href={file} download className="no-underline">
            <Download aria-hidden="true" /> {CANNOT_PLAY.download}
          </a>
        </Button>
      )}
    </div>
  );
}
