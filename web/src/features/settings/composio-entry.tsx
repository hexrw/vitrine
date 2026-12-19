// Composio's entry in Settings (docs/composio.md), under the `composio` setting's switch: the
// project API key (a password field, sent once and never shown again), its region, Test (asks
// Composio who the key is), Save (tests first, keeps nothing when it fails) and Remove. Off, it
// says how to turn Composio on; a kept key can still be removed. The logic is in lib/composio.ts.
// Under a kept key that tests, the apps connected through it (composio-apps.tsx).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { connectionsQuery, removeConnection, saveConnection, testConnection } from '@/api/tickets';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { InlineError } from '@/features/errors/error-box';
import { toastFailure } from '@/features/errors/toast-failure';
import {
  COMPOSIO_REGIONS,
  type ComposioRegion,
  composioKeyProblem,
  composioOf,
  composioReady,
  composioRequest,
  composioView,
  composioWho,
  isComposioRegion,
  keptLine,
} from '@/lib/composio';
import { appsShown } from '@/lib/composio-apps';
import { COMPOSIO } from '@/lib/glossary-composio';
import { CONNECTIONS } from '@/lib/glossary-tickets';
import { cn } from '@/lib/utils';
import { ComposioApps } from './composio-apps';
import { type Outcome, OutcomeLine, why } from './connection-form';

const refreshKeys = [['connections']] as const;

/** The key and region form: a new key, or Change key for the kept one. */
function KeyForm({
  kept,
  onDone,
  onCancel,
}: {
  kept: { region?: 'us' | 'eu' | null } | null;
  onDone: () => void;
  onCancel: (() => void) | null;
}) {
  const queryClient = useQueryClient();
  const ids = { key: useId(), region: useId() };
  const [key, setKey] = useState('');
  const [region, setRegion] = useState<ComposioRegion>(kept?.region ?? 'us');
  const [outcome, setOutcome] = useState<Outcome>(null);
  const refresh = () => {
    for (const queryKey of refreshKeys) void queryClient.invalidateQueries({ queryKey });
  };
  const test = useMutation({
    mutationFn: () => testConnection('composio', composioRequest(key, region)),
    onMutate: () => setOutcome(null),
    onSuccess: (r) => setOutcome({ ok: true, text: COMPOSIO.works(r.account) }),
    onError: (error) => setOutcome({ ok: false, text: why(error) }),
    onSettled: refresh,
  });
  const save = useMutation({
    mutationFn: () => saveConnection('composio', composioRequest(key, region)),
    onMutate: () => setOutcome(null),
    onSuccess: () => {
      setKey('');
      toast.success(COMPOSIO.saved);
      refresh();
      onDone();
    },
    onError: (error) => setOutcome({ ok: false, text: why(error) }),
  });
  const busy = test.isPending || save.isPending;
  const refused = composioKeyProblem(key);
  const ready = composioReady(key, region, kept);
  return (
    <form
      className="grid gap-3"
      aria-label={COMPOSIO.title}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !busy) save.mutate();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor={ids.key} className="text-[0.8125rem]">
            {COMPOSIO.key}
          </Label>
          <Input
            id={ids.key}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            placeholder={kept ? COMPOSIO.keyKept : COMPOSIO.keyPlaceholder}
            aria-invalid={refused ? true : undefined}
            onChange={(e) => setKey(e.target.value)}
            className="h-8 bg-card"
          />
        </div>
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor={ids.region} className="text-[0.8125rem]">
            {COMPOSIO.region}
          </Label>
          <Select value={region} onValueChange={(v) => isComposioRegion(v) && setRegion(v)}>
            <SelectTrigger id={ids.region} size="sm" className="w-full bg-card">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {COMPOSIO_REGIONS.map((r) => (
                <SelectItem key={r} value={r}>
                  {COMPOSIO.regions[r]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <p className="text-muted-foreground text-sm">
        {COMPOSIO.keyAbout}{' '}
        <a
          href={COMPOSIO.keyPageUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-link underline-offset-2 hover:underline"
        >
          {COMPOSIO.keyPage}
          <ExternalLink aria-hidden="true" className="size-3.5" />
        </a>{' '}
        {COMPOSIO.regionAbout}
      </p>
      <p className="text-muted-foreground text-sm">{COMPOSIO.keptWhere}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={!ready || busy}>
          {save.isPending && <Spinner />}
          {save.isPending ? CONNECTIONS.saving : CONNECTIONS.save}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!ready || busy}
          onClick={() => test.mutate()}
        >
          {test.isPending && <Spinner />}
          {test.isPending ? CONNECTIONS.testing : CONNECTIONS.test}
        </Button>
        {onCancel && (
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
            {CONNECTIONS.cancel}
          </Button>
        )}
      </div>
      <OutcomeLine outcome={refused ? { ok: false, text: refused } : outcome} />
    </form>
  );
}

/** The Composio entry: `on` is the `composio` setting. */
export function ComposioEntry({
  on,
  connect = { open: false, onOpened: () => undefined },
}: {
  on: boolean;
  /** The palette's Connect an app: its dialog opens once the apps show. */
  connect?: { open: boolean; onOpened: () => void };
}) {
  const queryClient = useQueryClient();
  const { data, error, refetch, isFetching } = useQuery(connectionsQuery);
  const kept = composioOf(data?.connections ?? []);
  const view = composioView(on, kept);
  const [changing, setChanging] = useState(false);
  const [asking, setAsking] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const refresh = () => {
    for (const queryKey of refreshKeys) void queryClient.invalidateQueries({ queryKey });
  };
  // A key removed or the setting turned off closes Change key.
  useEffect(() => {
    if (view.kind !== 'kept') setChanging(false);
  }, [view.kind]);
  const test = useMutation({
    mutationFn: () => testConnection('composio', { site: '', token: '' }),
    onMutate: () => setOutcome(null),
    onSuccess: (r) => setOutcome({ ok: true, text: COMPOSIO.works(r.account) }),
    onError: (e) => setOutcome({ ok: false, text: why(e) }),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (host: string) => removeConnection('composio', host),
    onSuccess: () => {
      toast.success(COMPOSIO.removed);
      setOutcome(null);
      refresh();
    },
    onError: (e) => toastFailure(CONNECTIONS.remove, e),
  });
  const body = error ? (
    <InlineError
      error={error}
      title={COMPOSIO.unreadable}
      onTryAgain={() => void refetch()}
      retrying={isFetching}
    />
  ) : !data ? (
    <Skeleton className="h-8 w-72" />
  ) : view.kind === 'none' ? (
    <KeyForm kept={null} onDone={() => undefined} onCancel={null} />
  ) : (
    <>
      {view.kind === 'off' && (
        <p className="text-muted-foreground text-sm">
          {view.kept ? COMPOSIO.offKept : COMPOSIO.off}
        </p>
      )}
      {view.kept && (
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
          <div className="grid min-w-0 gap-0.5">
            <p className="min-w-0">
              <span className="font-medium">{COMPOSIO.title}</span>{' '}
              <span className="break-all">{view.kept.host}</span>
            </p>
            <p className="text-muted-foreground text-sm [overflow-wrap:anywhere]">
              {keptLine(view.kept)}
            </p>
            <WhoLine c={view.kept} />
          </div>
          <div className="flex flex-wrap gap-2">
            {view.kind === 'kept' && (
              <>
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
                <Button type="button" size="sm" variant="outline" onClick={() => setChanging(true)}>
                  {COMPOSIO.change}
                </Button>
              </>
            )}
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
          </div>
        </div>
      )}
      <OutcomeLine outcome={outcome} />
      {view.kind === 'kept' && changing && (
        <KeyForm
          kept={view.kept}
          onDone={() => setChanging(false)}
          onCancel={() => setChanging(false)}
        />
      )}
      {appsShown(view.kind, view.kept) && <ComposioApps connect={connect} />}
    </>
  );
  return (
    <div className="grid gap-3 px-5 py-4" id="composio" data-composio={view.kind}>
      {body}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{CONNECTIONS.remove}</AlertDialogTitle>
            <AlertDialogDescription>{COMPOSIO.removeAsk}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{CONNECTIONS.cancel}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => kept && remove.mutate(kept.host)}
            >
              {CONNECTIONS.remove}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function WhoLine({ c }: { c: Parameters<typeof composioWho>[0] }) {
  const who = composioWho(c);
  return (
    <p className={cn('text-sm', who.failed ? 'text-destructive' : 'text-muted-foreground')}>
      {who.text}
    </p>
  );
}
