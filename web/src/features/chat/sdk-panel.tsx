// In place of the terminal, for a session that has none (docs/web.md, "A session's page by kind"):
// what it runs in, Continue in a terminal, and while it sleeps the command that goes on with it in a
// terminal outside Vitrine. Shown above its chat when its terminal is asked for (the bar's button, T, a link).
import type { HostedSession } from '@shared/types';
import { Copy, MessageSquareCode, SquareTerminal, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { isPairedDevice } from '@/features/remote/caller';
import { copyText } from '@/features/terminal/clipboard';
import { ROW_MENU } from '@/lib/glossary-menus';
import { RUNS_IN } from '@/lib/glossary-terminal';
import { switchEntry } from '@/lib/kind-switch';
import { continueCommand } from '@/lib/session-kind';
import { cn } from '@/lib/utils';

export function SdkPanel({
  session,
  daemon,
  onContinue,
  onClose,
  className,
}: {
  session: HostedSession;
  daemon: boolean;
  /** Goes on with it in a terminal here (the menus' entry). */
  onContinue: () => void;
  onClose: () => void;
  className?: string;
}) {
  const command = continueCommand(session);
  // Only the Mac may move a session between the two kinds (src/server/mac-only.ts).
  const here = isPairedDevice() ? null : switchEntry(session, { daemon });
  return (
    <section
      aria-label={RUNS_IN.sdk}
      data-sdk-panel=""
      className={cn(
        'flex items-start gap-3 rounded-lg border bg-fill px-3 py-2 text-sm',
        className,
      )}
    >
      <MessageSquareCode
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
      />
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="font-semibold">{RUNS_IN.sdk}</p>
        <p className="text-muted-foreground">{RUNS_IN.about}</p>
        {here && (
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button
              variant="outline"
              size="xs"
              className="pointer-coarse:h-11"
              data-sdk-in-terminal=""
              disabled={Boolean(here.disabled)}
              onClick={onContinue}
            >
              <SquareTerminal aria-hidden="true" /> {here.label}
            </Button>
            {here.disabled && (
              <span className="text-muted-foreground text-xs">{here.disabled}</span>
            )}
          </div>
        )}
        {command && (
          <div className="mt-1 grid gap-1.5" data-sdk-continue="">
            <p className="text-muted-foreground">{RUNS_IN.continueOutside}</p>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <code className="min-w-0 rounded-md bg-card px-2 py-1 font-mono text-xs [overflow-wrap:anywhere]">
                {command}
              </code>
              <Button
                variant="outline"
                size="xs"
                className="pointer-coarse:h-11"
                onClick={() => copyText(command, ROW_MENU.what.resume)}
              >
                <Copy aria-hidden="true" /> {RUNS_IN.copy}
              </Button>
            </div>
          </div>
        )}
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        className="-my-1 -mr-1.5 shrink-0 text-muted-foreground pointer-coarse:size-11"
        aria-label={RUNS_IN.close}
        onClick={onClose}
      >
        <X aria-hidden="true" />
      </Button>
    </section>
  );
}
