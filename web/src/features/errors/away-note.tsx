// The server away, as a calm note that comes and goes by itself: a deploy restarts the server in
// seconds, so nothing shows for the first 1.5 s; then "Reconnecting" while the browser retries,
// with the way to start it after 30 s; "Back in touch" for a moment once it answers. If the server
// came back with a newer build, the note stays with Reload, since this page's files are gone.
// Nothing on the page is replaced, so what was typed stays.
import { Loader2, RefreshCw, Wifi, X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useConnection } from '@/api/live';
import { Button } from '@/components/ui/button';
import { isPairedDevice } from '@/features/remote/caller';
import { ERRORS } from '@/lib/glossary-errors';
import { newerBuild } from './view';

type Phase = 'none' | 'away' | 'long' | 'back' | 'updated';

export function AwayNote(): ReactNode {
  const connection = useConnection();
  const [phase, setPhase] = useState<Phase>('none');
  // Whether the server was away since the note last looked: a return to "live" after it is news.
  const wasLost = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (connection === 'lost') {
      wasLost.current = true;
      const away = window.setTimeout(() => setPhase((p) => (p === 'updated' ? p : 'away')), 1500);
      const long = window.setTimeout(() => setPhase((p) => (p === 'updated' ? p : 'long')), 30_000);
      return () => {
        window.clearTimeout(away);
        window.clearTimeout(long);
      };
    }
    if (connection !== 'live' || !wasLost.current) return;
    wasLost.current = false;
    // Not dropped when the connection changes again meanwhile: the answer is about the server.
    void newerBuild().then((newer) => {
      if (!mounted.current) return;
      if (newer) setPhase('updated');
      else setPhase((p) => (p === 'away' || p === 'long' ? 'back' : p));
    });
  }, [connection]);

  // "Back in touch" shows for a moment.
  useEffect(() => {
    if (phase !== 'back') return;
    const id = window.setTimeout(() => setPhase((p) => (p === 'back' ? 'none' : p)), 2500);
    return () => window.clearTimeout(id);
  }, [phase]);

  const words =
    phase === 'away'
      ? { title: ERRORS.away.title, hint: ERRORS.away.hint }
      : phase === 'long'
        ? {
            title: ERRORS.away.title,
            hint: isPairedDevice() ? ERRORS.away.longOnDevice : ERRORS.away.long,
          }
        : phase === 'back'
          ? { title: ERRORS.away.back, hint: null }
          : phase === 'updated'
            ? { title: ERRORS.away.updated, hint: ERRORS.away.updatedHint }
            : null;
  const Icon = phase === 'updated' ? RefreshCw : phase === 'back' ? Wifi : Loader2;

  return (
    // Always in the page, so a screen reader hears each change of it.
    <div
      role="status"
      data-away={phase}
      className="pointer-events-none fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 flex justify-center px-3"
    >
      {words && (
        <div className="glass pointer-events-auto flex max-w-[36rem] items-center gap-3 rounded-2xl py-2.5 pr-2.5 pl-4 text-glass-ink text-sm shadow-lg">
          <Icon
            aria-hidden="true"
            className={
              phase === 'away' || phase === 'long'
                ? 'size-4 shrink-0 animate-spin text-glass-ink-soft motion-reduce:animate-none'
                : 'size-4 shrink-0 text-glass-ink-soft'
            }
          />
          <p className="min-w-0 flex-1 py-0.5">
            <span className="font-medium">{words.title}</span>
            {words.hint && <span className="text-glass-ink-soft"> {words.hint}</span>}
          </p>
          {phase === 'updated' && (
            <>
              <Button size="sm" onClick={() => window.location.reload()}>
                {ERRORS.reload}
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label={ERRORS.away.dismiss}
                onClick={() => setPhase('none')}
                className="size-8 text-glass-ink-soft"
              >
                <X aria-hidden="true" />
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
