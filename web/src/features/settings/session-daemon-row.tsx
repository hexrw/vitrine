// Settings, Sessions: the session daemon restarted once nothing works (docs/sessions.md): how it
// stands now, the button with how long it may wait, and Cancel while one waits. On a paired device
// it is read only.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { sessionDaemonQuery, useDaemonRestart } from '@/api/session-daemon';
import { Button } from '@/components/ui/button';
import { toastFailure } from '@/features/errors/toast-failure';
import { OnMac } from '@/features/remote/on-mac';
import { useNow } from '@/hooks/use-now';
import {
  daemonLine,
  WAIT_CHOICES,
  WAIT_DEFAULT,
  type WaitChoice,
  waitMs,
} from '@/lib/daemon-restart';
import { SESSION_DAEMON as W } from '@/lib/glossary-daemon';
import { matchesText } from '@/lib/settings-page';
import { ChoiceSelect } from './controls';
import { Row } from './settings-group';

/** Every word the row answers to, for the Settings page's search. */
export const SESSION_DAEMON_WORDS = `${W.title} ${W.about} ${W.ask} ${W.words}`;

export function SessionDaemonRow({ query = '' }: { query?: string }) {
  const { data, isError } = useQuery(sessionDaemonQuery);
  const change = useDaemonRestart();
  const now = useNow();
  const [wait, setWait] = useState<WaitChoice>(WAIT_DEFAULT);
  const send = (byMs: number | null) =>
    change.mutate(byMs, { onError: (error) => toastFailure(W.refused, error) });
  return (
    <Row
      title={W.title}
      match={query !== '' && matchesText(SESSION_DAEMON_WORDS, query)}
      query={query}
      description={
        <>
          <p>{W.about}</p>
          <p role="status" data-session-daemon={data?.state ?? 'none'} className="text-foreground">
            {daemonLine(data, isError, now)}
          </p>
        </>
      }
    >
      <OnMac>
        {data?.request ? (
          <Button
            variant="outline"
            size="sm"
            className="pointer-coarse:h-11"
            disabled={change.isPending || data.state === 'restarting'}
            onClick={() => send(null)}
          >
            {W.cancel}
          </Button>
        ) : (
          <span className="flex flex-wrap items-center gap-2">
            <ChoiceSelect
              label={W.within.label}
              value={wait}
              options={WAIT_CHOICES}
              onChange={setWait}
            />
            <Button
              variant="outline"
              size="sm"
              className="pointer-coarse:h-11"
              disabled={change.isPending || !data?.daemon}
              onClick={() => send(waitMs(wait))}
            >
              {W.ask}
            </Button>
          </span>
        )}
      </OnMac>
    </Row>
  );
}
