import type { ProviderHost, ProviderName, ProviderSyncResponse } from '@shared/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { ApiError, api, jsonBody } from '@/api/client';
import { githubQuery } from '@/api/clone';
import { providersQuery } from '@/api/page-queries';
import { Phrase } from '@/components/empty-state';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { toastFailure } from '@/features/errors/toast-failure';
import { useNow } from '@/hooks/use-now';
import { CONNECTIONS_WORDS } from '@/lib/connections';
import { ago } from '@/lib/format';
import { TERMINAL } from '@/lib/glossary-terminal';
import { CONNECTIONS } from '@/lib/glossary-tickets';
import {
  credentialText,
  PROVIDER_LABEL,
  rateLimitText,
  runSummary,
  setupGuidance,
} from '@/lib/providers';
import { matchesText } from '@/lib/settings-page';
import { cn } from '@/lib/utils';
import { ConnectionsRow } from './connections-row';
import { Group, Marked } from './settings-group';

const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** "VITRINE_A, VITRINE_B and VITRINE_C", each set off as a name to type. */
function Names({ names }: { names: readonly string[] }) {
  return (
    <>
      {names.map((name, i) => (
        <span key={name}>
          {i > 0 && (i === names.length - 1 ? ' and ' : ', ')}
          <Phrase>{name}</Phrase>
        </span>
      ))}
    </>
  );
}

/**
 * What to set so the sync can read the hosts not configured yet, said once: where secrets go,
 * then each provider's names (secret names only, never a value).
 */
function Guidance({ providers }: { providers: readonly ProviderName[] }) {
  return (
    <div className="grouped-row grid gap-1.5 px-3 py-2 text-muted-foreground text-sm">
      <p className="type-card-title text-foreground">Connect a host</p>
      <p>
        Set its secrets in <Phrase>data/secrets.env</Phrase> or the server&apos;s environment, then
        restart the server. Until then its records stay as they are.
      </p>
      <ul className="grid gap-1">
        {providers.map((provider) => {
          const guide = setupGuidance(provider);
          return (
            <li key={provider}>
              <span className="font-medium text-foreground">{PROVIDER_LABEL[provider]}:</span>{' '}
              <Names names={guide.secrets} />
              {guide.login && (
                <>
                  , or log in with <Phrase>{guide.login}</Phrase> on this machine
                </>
              )}
              {guide.labelled.length > 0 && (
                <>
                  . A second {provider === 'jira' ? 'site' : 'host'}:{' '}
                  <Names names={guide.labelled} />
                </>
              )}
              {provider === 'jira' && ', or connect it under Jira above'}.
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function HostRow({ host, now, query }: { host: ProviderHost; now: number; query: string }) {
  const label = PROVIDER_LABEL[host.provider];
  const match = query !== '' && matchesText(`${label} ${host.host} ${HOST_NAMES}`, query);
  const limited = rateLimitText(host.rateLimitedUntil, now);
  const records = [
    host.pullRequests > 0 ? count(host.pullRequests, 'pull request', 'pull requests') : null,
    host.workItems > 0 ? count(host.workItems, 'ticket', 'tickets') : null,
  ].filter((r) => r !== null);
  return (
    <div data-match={match || undefined} className={matchClass(match)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <p className="min-w-0">
          <span className="type-card-title">
            <Marked text={label} query={query} />
          </span>{' '}
          <span className="break-all text-muted-foreground">
            <Marked text={host.host} query={query} />
          </span>
        </p>
        <p className="text-muted-foreground text-sm tabular-nums">
          {records.length > 0 ? records.join(', ') : 'No records yet'}
        </p>
      </div>
      <p className="mt-0.5 text-muted-foreground text-sm">
        {host.configured && host.source
          ? `Read with ${credentialText(host.source)}.`
          : 'Not configured: see Connect a host below.'}
      </p>
      {(host.failing > 0 || limited) && (
        <p className="mt-1 flex items-center gap-1.5 text-muted-foreground text-sm">
          <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />
          {[
            host.failing > 0 ? `${count(host.failing, 'record', 'records')} failed to sync` : null,
            limited,
          ]
            .filter((p) => p !== null)
            .join('. ')}
        </p>
      )}
    </div>
  );
}

/**
 * The GitHub CLI, which new sessions from GitHub clone with: as whom it is logged in on each host,
 * or what to run (where Vitrine runs) when it is not. Vitrine never asks for a token itself.
 */
function GitHubCliRow({ query }: { query: string }) {
  const match =
    query !== '' && matchesText(`${TERMINAL.ghTitle} ${TERMINAL.ghAbout} ${GH_NAMES}`, query);
  const { data, error } = useQuery(githubQuery);
  const usable = data?.accounts.filter((a) => !a.problem) ?? [];
  const state = !data
    ? null
    : !data.cli
      ? TERMINAL.ghNotInstalled
      : usable.length > 0
        ? TERMINAL.ghConnected
        : TERMINAL.ghNotConnected;
  const run = (command: string) => (
    <>
      {TERMINAL.ghRun} <Phrase>{command}</Phrase> {TERMINAL.ghWhere}
    </>
  );
  return (
    <div data-match={match || undefined} className={matchClass(match)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <p className="min-w-0">
          <span className="type-card-title">
            <Marked text={TERMINAL.ghTitle} query={query} />
          </span>{' '}
          <span className="text-muted-foreground">
            <Marked text={TERMINAL.ghAbout} query={query} />
          </span>
        </p>
        {state && <p className="text-muted-foreground text-sm">{state}</p>}
      </div>
      {error ? (
        <p className="mt-0.5 text-muted-foreground text-sm">
          {TERMINAL.ghUnreadable(error.message)}
        </p>
      ) : !data ? (
        <Skeleton className="mt-1.5 h-4 w-56" />
      ) : (
        <div className="mt-0.5 grid gap-1 text-muted-foreground text-sm">
          {usable.map((a) => (
            <p key={a.host}>{TERMINAL.ghAccount(a.login, a.host, a.protocol)}</p>
          ))}
          {usable.length === 0 && data.problem && (
            <p>
              {data.problem}{' '}
              {data.fix &&
                (data.cli ? (
                  run(data.fix)
                ) : (
                  <>
                    {TERMINAL.ghRun} <Phrase>{data.fix}</Phrase>, {TERMINAL.ghThenInline}{' '}
                    <Phrase>gh auth login</Phrase>.
                  </>
                ))}
            </p>
          )}
          {usable
            .filter((a) => !a.privateRepositories && a.fix)
            .map((a) => (
              <p key={`${a.host}-scope`}>
                {TERMINAL.ghPrivateFix} <Phrase>{a.fix}</Phrase>
              </p>
            ))}
        </div>
      )}
    </div>
  );
}

/**
 * Where pull request and ticket titles and states come from: each provider
 * host, the login it is read with (or what to set when there is none), its
 * records, the last run, and "Sync now".
 */
export const PROVIDERS_TITLE = 'Pull requests and tickets';
const TITLE = PROVIDERS_TITLE;
const ABOUT =
  'Titles, states, CI and reviews, read from GitHub, GitLab and Jira, and the issues New session’s Ticket field searches. Vitrine never writes to them.';
const SYNC = 'Provider sync';
/** What people call the rows besides what they show, for the search. */
const SYNC_NAMES = 'providers sync now refresh';
const HOST_NAMES = 'host token login credentials';
const GH_NAMES = 'gh github auth clone';
/** Words the Settings page's search finds each row of this section by, common names among them. */
export const PROVIDERS_WORDS: readonly string[] = [
  `${TITLE} ${ABOUT}`,
  `${SYNC} ${SYNC_NAMES}`,
  ...Object.values(PROVIDER_LABEL).map((label) => `${label} ${HOST_NAMES}`),
  `${TERMINAL.ghTitle} ${TERMINAL.ghAbout} ${GH_NAMES}`,
  `${CONNECTIONS.about} ${CONNECTIONS_WORDS}`,
];

/** A row the search found: tinted, as the settings' rows are. */
const matchClass = (match: boolean) => cn('grouped-row px-3 py-2', match && 'bg-fill');

/**
 * `query`: the Settings page's search; the rows it finds are marked. `addConnection`: the address
 * asked for Connections' Add buttons (the palette's), forgotten by `onOpened`.
 */
export function ProvidersSection({
  anchor,
  query = '',
  addConnection = false,
  onOpened,
}: {
  anchor?: string;
  query?: string;
  addConnection?: boolean;
  onOpened?: () => void;
}) {
  const syncFound = query !== '' && matchesText(`${SYNC} ${SYNC_NAMES}`, query);
  const now = useNow();
  const queryClient = useQueryClient();
  const { data, error } = useQuery({
    ...providersQuery,
    // While a run goes, ask again now and then until it is done.
    refetchInterval: (query) => (query.state.data?.running ? 2000 : false),
  });
  const sync = useMutation({
    mutationFn: () =>
      api<ProviderSyncResponse>('/api/providers/sync', { method: 'POST', body: jsonBody({}) }),
    onSuccess: ({ run }) => {
      toast.success('Synced', { description: runSummary(run) });
      void queryClient.invalidateQueries({ queryKey: providersQuery.queryKey });
    },
    onError: (failure) => {
      if (failure instanceof ApiError && failure.status === 409) {
        toast('A sync is already running', { description: 'This page shows it when it is done.' });
        void queryClient.invalidateQueries({ queryKey: providersQuery.queryKey });
      } else {
        toastFailure('The sync did not run', failure);
      }
    },
  });
  const running = sync.isPending || data?.running === true;
  const unconfigured = [
    ...new Set((data?.hosts ?? []).filter((h) => !h.configured).map((h) => h.provider)),
  ];
  const last = data?.lastRun ?? null;

  return (
    <Group title={TITLE} description={ABOUT} anchor={anchor}>
      {error ? (
        <p className="px-3 py-2 text-muted-foreground">
          The sync status could not be read: {error.message}
        </p>
      ) : !data ? (
        <div className="grid gap-2 p-5">
          <Skeleton className="h-5 w-64" />
          <Skeleton className="h-5 w-48" />
        </div>
      ) : (
        <>
          <div
            data-match={syncFound || undefined}
            className={cn(
              'flex flex-wrap items-center justify-between gap-x-8 gap-y-3',
              matchClass(syncFound),
            )}
          >
            <div className="min-w-0 flex-[1_1_18rem]">
              <p className="type-card-title">
                <Marked text={SYNC} query={query} />
              </p>
              <p className="mt-0.5 text-muted-foreground text-sm" aria-live="polite">
                {running
                  ? 'Syncing: reading titles, states, CI and reviews.'
                  : last
                    ? `Last run ${ago(last.finishedAt ?? last.startedAt, now)}, ${last.trigger === 'manual' ? 'asked for' : 'on its own'}: ${runSummary(last)}.`
                    : 'No run since the server started.'}{' '}
                {data.background
                  ? 'Refreshes on its own while a browser is open.'
                  : 'Refreshes on its own once a browser stays open.'}
              </p>
            </div>
            <Button size="sm" variant="outline" disabled={running} onClick={() => sync.mutate()}>
              {running ? <Spinner /> : <RefreshCw aria-hidden="true" />}
              {running ? 'Syncing' : 'Sync now'}
            </Button>
          </div>
          {last && last.errors.length > 0 && (
            <details className="px-3 py-2 text-sm">
              <summary className="text-muted-foreground">
                {count(last.errors.length, 'error', 'errors')} in the last run
              </summary>
              <ul className="mt-2 grid gap-1 text-muted-foreground">
                {last.errors.map((e) => (
                  <li key={e} className="[overflow-wrap:anywhere]">
                    {e}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {data.hosts.map((host) => (
            <HostRow key={`${host.provider}:${host.host}`} host={host} now={now} query={query} />
          ))}
          <GitHubCliRow query={query} />
          <ConnectionsRow
            query={query}
            rowClass={matchClass}
            open={addConnection}
            onOpened={onOpened}
          />
          {unconfigured.length > 0 && <Guidance providers={unconfigured} />}
          {data.untouched > 0 && (
            <p className="px-3 py-2 text-muted-foreground text-sm">
              {count(data.untouched, 'ticket is', 'tickets are')} never read: the tracker is unknown
              or has no provider.
            </p>
          )}
        </>
      )}
    </Group>
  );
}
