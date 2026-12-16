// Settings' Jira row, in Pull requests and tickets: the Jira sites Vitrine reads, each with where
// its login comes from, Test connection and Remove (one connected here); and the form that
// connects one: the site's address, the account's email and an API token, tested as typed or
// saved (which tests it first). The token is sent once and never comes back (src/server/
// connection-routes.ts); the field is empty again after saving.
import type { JiraConnection } from '@shared/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, CircleCheck, ExternalLink } from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { jiraConnectionsQuery, removeJira, saveJira, testJira } from '@/api/tickets';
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
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { InlineError } from '@/features/errors/error-box';
import { toastFailure } from '@/features/errors/toast-failure';
import { JIRA_CONNECTION } from '@/lib/glossary-tickets';
import { matchesText } from '@/lib/settings-page';
import { cn } from '@/lib/utils';
import { Marked } from './settings-group';

/** Atlassian's page where an account makes its API tokens. */
const TOKENS_PAGE = 'https://id.atlassian.com/manage-profile/security/api-tokens';

/** What people call this row besides what it shows, for the Settings search. */
export const JIRA_WORDS = `${JIRA_CONNECTION.title} ${JIRA_CONNECTION.site} ${JIRA_CONNECTION.token} ${JIRA_CONNECTION.test} atlassian connect api token`;

type Outcome = { ok: true; text: string } | { ok: false; text: string } | null;

function OutcomeLine({ outcome }: { outcome: Outcome }) {
  if (!outcome) return null;
  return (
    <p
      role={outcome.ok ? 'status' : 'alert'}
      className={cn(
        'flex min-w-0 items-start gap-1.5 text-sm',
        outcome.ok ? 'text-foreground' : 'text-destructive',
      )}
    >
      {outcome.ok ? (
        <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      ) : (
        <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      )}
      <span className="min-w-0 break-words">{outcome.text}</span>
    </p>
  );
}

const why = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** One site Vitrine reads: where its login is from, Test connection, Remove. */
function SiteRow({ site }: { site: JiraConnection }) {
  const queryClient = useQueryClient();
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [asking, setAsking] = useState(false);
  const test = useMutation({
    mutationFn: () => testJira({ site: site.host, email: '', token: '' }),
    onMutate: () => setOutcome(null),
    onSuccess: (r) => setOutcome({ ok: true, text: JIRA_CONNECTION.works(r.account) }),
    onError: (error) => setOutcome({ ok: false, text: why(error) }),
  });
  const remove = useMutation({
    mutationFn: () => removeJira(site.host),
    onSuccess: () => {
      toast.success(JIRA_CONNECTION.removed(site.host));
      void queryClient.invalidateQueries({ queryKey: jiraConnectionsQuery.queryKey });
    },
    onError: (error) => toastFailure(JIRA_CONNECTION.remove, error),
  });
  return (
    <li className="grid gap-2 py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p className="min-w-0">
          <span className="break-all font-medium">{site.host}</span>{' '}
          <span className="text-muted-foreground text-sm">
            {site.email} · {JIRA_CONNECTION.connected(site.account)}.{' '}
            {JIRA_CONNECTION.from(site.source)}
          </span>
        </p>
        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={test.isPending}
            onClick={() => test.mutate()}
          >
            {test.isPending && <Spinner />}
            {test.isPending ? JIRA_CONNECTION.testing : JIRA_CONNECTION.test}
          </Button>
          {site.removable && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="text-destructive"
              disabled={remove.isPending}
              onClick={() => setAsking(true)}
            >
              {JIRA_CONNECTION.remove}
            </Button>
          )}
        </div>
      </div>
      <OutcomeLine outcome={outcome} />
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{JIRA_CONNECTION.remove}</AlertDialogTitle>
            <AlertDialogDescription>{JIRA_CONNECTION.removeAsk(site.host)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{JIRA_CONNECTION.cancel}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => remove.mutate()}
            >
              {JIRA_CONNECTION.remove}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

/** Connecting a site: tested as typed, or saved (tested first; nothing kept when it fails). */
function ConnectForm({ onDone }: { onDone: (() => void) | null }) {
  const queryClient = useQueryClient();
  const ids = { site: useId(), email: useId(), token: useId() };
  const [site, setSite] = useState('');
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [outcome, setOutcome] = useState<Outcome>(null);
  const login = { site, email, token };
  const test = useMutation({
    mutationFn: () => testJira(login),
    onMutate: () => setOutcome(null),
    onSuccess: (r) => setOutcome({ ok: true, text: JIRA_CONNECTION.works(r.account) }),
    onError: (error) => setOutcome({ ok: false, text: why(error) }),
  });
  const save = useMutation({
    mutationFn: () => saveJira(login),
    onMutate: () => setOutcome(null),
    onSuccess: (r) => {
      setToken('');
      setSite('');
      setEmail('');
      toast.success(JIRA_CONNECTION.saved(r.site.host));
      void queryClient.invalidateQueries({ queryKey: jiraConnectionsQuery.queryKey });
      // The projects' Ticket fields may search it now.
      void queryClient.invalidateQueries({ queryKey: ['ticket-sources'] });
      void queryClient.invalidateQueries({ queryKey: ['hosted-start'] });
      onDone?.();
    },
    onError: (error) => setOutcome({ ok: false, text: why(error) }),
  });
  const busy = test.isPending || save.isPending;
  const filled = site.trim() !== '' && email.trim() !== '' && token.trim() !== '';
  return (
    <form
      className="grid gap-3 py-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (filled && !busy) save.mutate();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor={ids.site} className="text-[0.8125rem]">
            {JIRA_CONNECTION.site}
          </Label>
          <Input
            id={ids.site}
            autoComplete="off"
            spellCheck={false}
            value={site}
            placeholder={JIRA_CONNECTION.siteHint}
            onChange={(e) => setSite(e.target.value)}
            className="h-8 bg-card"
          />
        </div>
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor={ids.email} className="text-[0.8125rem]">
            {JIRA_CONNECTION.email}
          </Label>
          <Input
            id={ids.email}
            type="email"
            autoComplete="email"
            spellCheck={false}
            value={email}
            placeholder={JIRA_CONNECTION.emailHint}
            onChange={(e) => setEmail(e.target.value)}
            className="h-8 bg-card"
          />
        </div>
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor={ids.token} className="text-[0.8125rem]">
            {JIRA_CONNECTION.token}
          </Label>
          <Input
            id={ids.token}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={token}
            placeholder={JIRA_CONNECTION.tokenHint}
            onChange={(e) => setToken(e.target.value)}
            className="h-8 bg-card"
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={!filled || busy}>
          {save.isPending && <Spinner />}
          {save.isPending ? JIRA_CONNECTION.saving : JIRA_CONNECTION.save}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!filled || busy}
          onClick={() => test.mutate()}
        >
          {test.isPending && <Spinner />}
          {test.isPending ? JIRA_CONNECTION.testing : JIRA_CONNECTION.test}
        </Button>
        {onDone && (
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onDone}>
            {JIRA_CONNECTION.cancel}
          </Button>
        )}
        <a
          href={TOKENS_PAGE}
          target="_blank"
          rel="noopener noreferrer"
          className="ml-auto inline-flex items-center gap-1 text-link text-sm underline-offset-2 hover:underline"
        >
          {JIRA_CONNECTION.makeToken}
          <ExternalLink aria-hidden="true" className="size-3.5" />
        </a>
      </div>
      <OutcomeLine outcome={outcome} />
    </form>
  );
}

/** The Jira row of Pull requests and tickets. */
export function JiraConnectionRow({
  query,
  rowClass,
}: {
  query: string;
  /** The section's row look, tinted when the search found it. */
  rowClass: (match: boolean) => string;
}) {
  const match = query !== '' && matchesText(`${JIRA_CONNECTION.about} ${JIRA_WORDS}`, query);
  const { data, error, refetch, isFetching } = useQuery(jiraConnectionsQuery);
  const [adding, setAdding] = useState(false);
  const sites = data?.sites ?? [];
  return (
    <div data-match={match || undefined} className={rowClass(match)} id="jira-connection">
      <p className="font-medium text-[0.9375rem]">
        <Marked text={JIRA_CONNECTION.title} query={query} />
      </p>
      <p className="mt-0.5 text-muted-foreground text-sm">
        <Marked text={JIRA_CONNECTION.about} query={query} />
      </p>
      {error ? (
        <InlineError
          error={error}
          title={JIRA_CONNECTION.unreadable}
          onTryAgain={() => void refetch()}
          retrying={isFetching}
          className="mt-2"
        />
      ) : !data ? (
        <Skeleton className="mt-2 h-8 w-72" />
      ) : (
        <div className="mt-1 grid">
          {sites.length > 0 && (
            <ul className="grid divide-y">
              {sites.map((s) => (
                <SiteRow key={s.host} site={s} />
              ))}
            </ul>
          )}
          {sites.length === 0 || adding ? (
            <ConnectForm onDone={sites.length > 0 ? () => setAdding(false) : null} />
          ) : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="w-fit"
              onClick={() => setAdding(true)}
            >
              {JIRA_CONNECTION.another}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
