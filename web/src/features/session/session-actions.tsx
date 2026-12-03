import type { Session } from '@shared/types';
import { Check, Copy, Eye, EyeOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { usePatchSession } from '@/api/mutations';
import { Button } from '@/components/ui/button';
import { resumeCommand } from '@/lib/names';

type CopyState = 'idle' | 'copied' | 'failed';

/** Copies `cd <cwd> && claude --resume <id>`; shows it to copy by hand when the clipboard refuses. */
export function CopyResumeButton({ session }: { session: Session }) {
  const [state, setState] = useState<CopyState>('idle');
  const command = resumeCommand(session);

  useEffect(() => {
    if (state !== 'copied') return;
    const timer = setTimeout(() => setState('idle'), 2500);
    return () => clearTimeout(timer);
  }, [state]);

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          navigator.clipboard.writeText(command).then(
            () => setState('copied'),
            () => setState('failed'),
          );
        }}
      >
        {state === 'copied' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        <span aria-live="polite">
          {state === 'copied' ? (
            'Copied'
          ) : (
            <>
              Copy resume<span className="max-sm:sr-only"> command</span>
            </>
          )}
        </span>
      </Button>
      {state === 'failed' && (
        <input
          readOnly
          aria-label="Resume command"
          value={command}
          onFocus={(event) => event.currentTarget.select()}
          className="h-7 min-w-0 flex-1 basis-72 rounded-md border bg-card px-2 font-mono text-sm"
        />
      )}
    </>
  );
}

/** Hides the session from the board, or brings it back. */
export function HideButton({ session }: { session: Session }) {
  const patch = usePatchSession(session.id);
  const hidden = session.archived;
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={patch.isPending}
        onClick={() => patch.mutate({ archived: !hidden })}
      >
        {hidden ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
        {hidden ? (
          <>
            Show<span className="max-sm:sr-only"> on the board again</span>
          </>
        ) : (
          <>
            Hide<span className="max-sm:sr-only"> from the board</span>
          </>
        )}
      </Button>
      {patch.isError && (
        <span role="alert" className="text-destructive text-sm">
          Could not change it: {patch.error.message}
        </span>
      )}
    </>
  );
}
