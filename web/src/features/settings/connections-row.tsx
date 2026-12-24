// Settings' Connections, in Pull requests and tickets: every GitHub, GitLab and Jira login Vitrine
// reads, however it was given (src/core/connection-list.ts): the provider and host, where the
// login comes from (naming the variables), who it is, which projects use it, and its actions:
// Test; Edit and Remove for one added here; Move into Vitrine for one from the environment or
// secrets.env. Add for all three providers (connection-form.tsx). The Composio login has its own
// entry, under its setting (composio-entry.tsx).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { connectionsQuery, moveConnection, removeConnection, testConnection } from '@/api/tickets';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { InlineError } from '@/features/errors/error-box';
import { toastFailure } from '@/features/errors/toast-failure';
import { OnMac } from '@/features/remote/on-mac';
import {
  CONNECTIONS_WORDS,
  isLoginConnection,
  joined,
  type LoginConnection,
  type LoginProvider,
  removeQuestion,
  toDelete,
  whereFrom,
  whoItIs,
} from '@/lib/connections';
import { CONNECTIONS } from '@/lib/glossary-tickets';
import { matchesText } from '@/lib/settings-page';
import { cn } from '@/lib/utils';
import { ConnectionForm, type Outcome, OutcomeLine, why } from './connection-form';
import { Marked } from './settings-group';

const PROVIDERS: LoginProvider[] = ['github', 'gitlab', 'jira'];

function ConnectionItem({ c }: { c: LoginConnection }) {
  const queryClient = useQueryClient();
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [asking, setAsking] = useState(false);
  const [editing, setEditing] = useState(false);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['connections'] });
  const test = useMutation({
    mutationFn: () => testConnection(c.provider, { site: c.host, email: '', token: '' }),
    onMutate: () => setOutcome(null),
    onSuccess: (r) => setOutcome({ ok: true, text: CONNECTIONS.works(r.account) }),
    onError: (error) => setOutcome({ ok: false, text: why(error) }),
    onSettled: refresh,
  });
  const move = useMutation({
    mutationFn: () => moveConnection(c.provider, c.host),
    onMutate: () => setOutcome(null),
    onSuccess: (r) => setOutcome({ ok: true, text: CONNECTIONS.moved(toDelete(r.delete)) }),
    onError: (error) => setOutcome({ ok: false, text: why(error) }),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: () => removeConnection(c.provider, c.host),
    onSuccess: () => {
      toast.success(CONNECTIONS.removed(c.host));
      refresh();
      void queryClient.invalidateQueries({ queryKey: ['ticket-sources'] });
      void queryClient.invalidateQueries({ queryKey: ['hosted-start'] });
    },
    onError: (error) => toastFailure(CONNECTIONS.remove, error),
  });
  const who = whoItIs(c);
  const label = `${CONNECTIONS.provider[c.provider]} ${c.host}`;
  return (
    <li className="grid gap-1.5 py-3" aria-label={label}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="grid min-w-0 gap-0.5">
          <p className="min-w-0">
            <span className="font-medium">{CONNECTIONS.provider[c.provider]}</span>{' '}
            <span className="break-all">{c.host}</span>
            {c.email && <span className="text-muted-foreground text-sm"> · {c.email}</span>}
          </p>
          <p className="text-muted-foreground text-sm [overflow-wrap:anywhere]">{whereFrom(c)}</p>
          <p className={cn('text-sm', who.failed ? 'text-destructive' : 'text-muted-foreground')}>
            {who.text}
          </p>
          <p className="text-muted-foreground text-sm">
            {c.projects.length === 0 ? (
              CONNECTIONS.usedByNone
            ) : (
              <>
                {CONNECTIONS.usedBy}{' '}
                {c.projects.map((p, i) => (
                  <span key={p.id}>
                    {i > 0 && (i === c.projects.length - 1 ? ' and ' : ', ')}
                    <Link to="/p/$id" params={{ id: p.id }}>
                      {p.name}
                    </Link>
                  </span>
                ))}
              </>
            )}
          </p>
          {c.copied && (
            <p className="text-sm">{CONNECTIONS.copied(joined(c.variables.map((v) => v.name)))}</p>
          )}
        </div>
        <OnMac quiet>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={test.isPending}
              onClick={() => test.mutate()}
            >
              {test.isPending && <Spinner />}
              {test.isPending ? CONNECTIONS.testing : CONNECTIONS.test}
            </Button>
            {c.movable && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={move.isPending}
                onClick={() => move.mutate()}
              >
                {move.isPending && <Spinner />}
                {move.isPending ? CONNECTIONS.moving : CONNECTIONS.move}
              </Button>
            )}
            {c.removable && (
              <>
                <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>
                  {CONNECTIONS.edit}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="text-destructive"
                  disabled={remove.isPending}
                  onClick={() => setAsking(true)}
                >
                  {CONNECTIONS.remove}
                </Button>
              </>
            )}
          </div>
        </OnMac>
      </div>
      <OutcomeLine outcome={outcome} />
      {editing && (
        <ConnectionForm
          provider={c.provider}
          initialSite={c.host}
          initialEmail={c.email ?? ''}
          editing
          onSaved={() => setEditing(false)}
          onCancel={() => setEditing(false)}
        />
      )}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{CONNECTIONS.remove}</AlertDialogTitle>
            <AlertDialogDescription>{removeQuestion(c)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{CONNECTIONS.cancel}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => remove.mutate()}>
              {CONNECTIONS.remove}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

/**
 * The Connections row of Pull requests and tickets. `open`: the address asked for its Add buttons
 * (the palette's Add a connection): the focus moves to the first once the list shows, and
 * `onOpened` forgets it.
 */
export function ConnectionsRow({
  query,
  rowClass,
  open = false,
  onOpened,
}: {
  query: string;
  /** The section's row look, tinted when the search found it. */
  rowClass: (match: boolean) => string;
  open?: boolean;
  onOpened?: () => void;
}) {
  const match = query !== '' && matchesText(`${CONNECTIONS.about} ${CONNECTIONS_WORDS}`, query);
  const { data, error, refetch, isFetching } = useQuery(connectionsQuery);
  const [adding, setAdding] = useState<LoginProvider | null>(null);
  const buttons = useRef<HTMLDivElement>(null);
  const shown = data !== undefined;
  useEffect(() => {
    if (!open || !shown) return;
    setAdding(null);
    // After the buttons are back in place of a form left open.
    requestAnimationFrame(() => buttons.current?.querySelector('button')?.focus());
    onOpened?.();
  }, [open, shown, onOpened]);
  const list = (data?.connections ?? []).filter(isLoginConnection);
  return (
    <div data-match={match || undefined} className={rowClass(match)} id="connections">
      <p className="type-card-title">
        <Marked text={CONNECTIONS.title} query={query} />
      </p>
      <p className="mt-0.5 text-muted-foreground text-sm">
        <Marked text={CONNECTIONS.about} query={query} />
      </p>
      {error ? (
        <InlineError
          error={error}
          title={CONNECTIONS.unreadable}
          onTryAgain={() => void refetch()}
          retrying={isFetching}
          className="mt-2"
        />
      ) : !data ? (
        <Skeleton className="mt-2 h-8 w-72" />
      ) : (
        <div className="mt-1 grid">
          {list.length > 0 ? (
            <ul className="grid divide-y">
              {list.map((c) => (
                <ConnectionItem key={`${c.provider} ${c.host}`} c={c} />
              ))}
            </ul>
          ) : (
            <p className="py-2 text-muted-foreground text-sm">{CONNECTIONS.none}</p>
          )}
          <OnMac>
            {adding ? (
              <ConnectionForm
                key={adding}
                provider={adding}
                onSaved={() => setAdding(null)}
                onCancel={() => setAdding(null)}
              />
            ) : (
              <div ref={buttons} className="flex flex-wrap gap-2 py-2">
                {PROVIDERS.map((p) => (
                  <Button
                    key={p}
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setAdding(p)}
                  >
                    <Plus aria-hidden="true" />
                    {CONNECTIONS.add[p]}
                  </Button>
                ))}
              </div>
            )}
          </OnMac>
        </div>
      )}
    </div>
  );
}
