// The form that adds or edits a login, for Settings' Connections and the project page's Connect
// dialogs: a Jira site (address, account email, API token), a GitHub token (with the host for
// Enterprise) or a GitLab host and token. Test asks the provider who the login is; Save tests
// first and keeps nothing when it fails (src/server/connection-routes.ts). The token is sent once
// and never comes back; the field is empty again after saving.
import type { ConnectionProvider } from '@shared/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, CircleCheck, ExternalLink } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { toast } from 'sonner';
import { saveConnection, testConnection } from '@/api/tickets';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { savedHost, tokenPage } from '@/lib/connections';
import { CONNECTIONS } from '@/lib/glossary-tickets';
import { cn } from '@/lib/utils';

export type Outcome = { ok: boolean; text: string } | null;

export function OutcomeLine({ outcome }: { outcome: Outcome }) {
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

export const why = (error: unknown) => (error instanceof Error ? error.message : String(error));

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id} className="text-[0.8125rem]">
        {label}
      </Label>
      {children}
    </div>
  );
}

export function ConnectionForm({
  provider,
  initialSite = '',
  initialEmail = '',
  editing = false,
  onSaved,
  onCancel,
}: {
  provider: ConnectionProvider;
  initialSite?: string;
  initialEmail?: string;
  /** A login added here: its address stays, an empty token keeps the one saved. */
  editing?: boolean;
  onSaved?: (host: string) => void;
  onCancel: (() => void) | null;
}) {
  const queryClient = useQueryClient();
  const ids = { site: useId(), email: useId(), token: useId() };
  const [site, setSite] = useState(initialSite);
  const [email, setEmail] = useState(initialEmail);
  const [token, setToken] = useState('');
  const [outcome, setOutcome] = useState<Outcome>(null);
  const jira = provider === 'jira';
  const login = jira ? { site, email, token } : { site, token };
  const test = useMutation({
    mutationFn: () => testConnection(provider, login),
    onMutate: () => setOutcome(null),
    onSuccess: (r) => setOutcome({ ok: true, text: CONNECTIONS.works(r.account) }),
    onError: (error) => setOutcome({ ok: false, text: why(error) }),
  });
  const save = useMutation({
    mutationFn: () => saveConnection(provider, login),
    onMutate: () => setOutcome(null),
    onSuccess: (r) => {
      const host = savedHost(r);
      setToken('');
      toast.success(CONNECTIONS.saved(host));
      void queryClient.invalidateQueries({ queryKey: ['connections'] });
      // The projects' Ticket fields may search it now.
      void queryClient.invalidateQueries({ queryKey: ['ticket-sources'] });
      void queryClient.invalidateQueries({ queryKey: ['hosted-start'] });
      onSaved?.(host);
    },
    onError: (error) => setOutcome({ ok: false, text: why(error) }),
  });
  const busy = test.isPending || save.isPending;
  const filled =
    (!jira || (site.trim() !== '' && email.trim() !== '')) && (editing || token.trim() !== '');
  return (
    <form
      className="grid gap-3 py-2"
      aria-label={CONNECTIONS.add[provider]}
      onSubmit={(event) => {
        event.preventDefault();
        if (filled && !busy) save.mutate();
      }}
    >
      <div className={cn('grid gap-3', jira ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
        <Field id={ids.site} label={jira ? CONNECTIONS.site : CONNECTIONS.host}>
          <Input
            id={ids.site}
            autoComplete="off"
            spellCheck={false}
            readOnly={editing}
            value={site}
            placeholder={
              provider === 'jira'
                ? 'example.atlassian.net'
                : provider === 'github'
                  ? 'github.com'
                  : 'gitlab.com'
            }
            onChange={(e) => setSite(e.target.value)}
            className="h-8 bg-card"
          />
        </Field>
        {jira && (
          <Field id={ids.email} label={CONNECTIONS.email}>
            <Input
              id={ids.email}
              type="email"
              autoComplete="email"
              spellCheck={false}
              value={email}
              placeholder={CONNECTIONS.emailHint}
              onChange={(e) => setEmail(e.target.value)}
              className="h-8 bg-card"
            />
          </Field>
        )}
        <Field id={ids.token} label={jira ? CONNECTIONS.apiToken : CONNECTIONS.token}>
          <Input
            id={ids.token}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={token}
            placeholder={editing ? CONNECTIONS.tokenKept : CONNECTIONS.tokenHint}
            onChange={(e) => setToken(e.target.value)}
            className="h-8 bg-card"
          />
        </Field>
      </div>
      <p className="text-muted-foreground text-sm">
        {CONNECTIONS.tokenAbout[provider]}{' '}
        <a
          href={tokenPage(provider, site)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-link underline-offset-2 hover:underline"
        >
          {CONNECTIONS.tokenPage[provider]}
          <ExternalLink aria-hidden="true" className="size-3.5" />
        </a>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={!filled || busy}>
          {save.isPending && <Spinner />}
          {save.isPending ? CONNECTIONS.saving : CONNECTIONS.save}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!filled || busy}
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
      <OutcomeLine outcome={outcome} />
    </form>
  );
}
