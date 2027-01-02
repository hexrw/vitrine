// The project page's Ticket sources: where New session's Ticket field searches for this project
// and what its tickets board shows (GitHub with the GitHub Project for its columns, or GitLab where
// the repository is there; Jira with a project key or a JQL filter), each Automatic by default
// (src/core/ticket-sources.ts says what that gives), a line under each saying what it does as
// saved and why not, and the way to finish here: Connect a Jira site, GitHub or GitLab opens the
// same form as Settings in a dialog, and connecting a site sets it and the suggested key, ready
// to Save. One Save for the panel.
import type {
  ProjectTicketSourcesResponse,
  TicketSourceSettings,
  TicketSourceState,
} from '@shared/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, CircleAlert, CircleCheck } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ticketBoardQuery } from '@/api/ticket-board';
import { saveTicketSources, ticketSourcesQuery } from '@/api/tickets';
import { GROUP_HEADING } from '@/components/page-group';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { InlineError } from '@/features/errors/error-box';
import { toastFailure } from '@/features/errors/toast-failure';
import { ConnectionForm } from '@/features/settings/connection-form';
import { afterConnect, joined, sourceLine, switchGitHub } from '@/lib/connections';
import { CONNECTIONS, TICKET_SOURCES } from '@/lib/glossary-tickets';
import { GitHubProjectChoice } from './github-project-choice';

export const TICKET_SOURCES_ANCHOR = 'ticket-sources';

type Choice = 'auto' | 'on' | 'off';
const choiceOf = (v: boolean | null): Choice => (v === null ? 'auto' : v ? 'on' : 'off');
const flagOf = (c: Choice): boolean | null => (c === 'auto' ? null : c === 'on');

function Switch3({
  label,
  value,
  onChange,
}: {
  label: string;
  value: Choice;
  onChange: (next: Choice) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      size="sm"
      spacing={0.5}
      aria-label={label}
      value={value}
      onValueChange={(next) => {
        if (next === 'auto' || next === 'on' || next === 'off') onChange(next);
      }}
      className="segmented grid w-full auto-cols-fr grid-flow-col sm:w-72"
    >
      <ToggleGroupItem value="auto">{TICKET_SOURCES.automatic}</ToggleGroupItem>
      <ToggleGroupItem value="on">{TICKET_SOURCES.on}</ToggleGroupItem>
      <ToggleGroupItem value="off">{TICKET_SOURCES.off}</ToggleGroupItem>
    </ToggleGroup>
  );
}

/** What a source does as saved, in plain words, and why not when it does not search. */
function StateLine({
  state,
  settings,
}: {
  state: TicketSourceState;
  settings: TicketSourceSettings;
}) {
  const Icon = state.on ? CircleCheck : CircleAlert;
  return (
    <p
      className="flex min-w-0 items-start gap-1.5 text-muted-foreground text-sm"
      data-testid={`ticket-source-line-${state.source}`}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 break-words">{sourceLine(state, settings)}</span>
    </p>
  );
}

/** One source: what it reads, its three choices, and under them what it does and may be told. */
function SourceRow({
  name,
  about,
  value,
  onChange,
  children,
}: {
  name: string;
  about: string;
  /** Null: Automatic. */
  value: boolean | null;
  onChange: (on: boolean | null) => void;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-3 px-3 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
      <div className="min-w-0">
        <p className="font-semibold">{name}</p>
        <p className="text-muted-foreground text-sm">{about}</p>
      </div>
      <Switch3 label={name} value={choiceOf(value)} onChange={(c) => onChange(flagOf(c))} />
      <div className="grid min-w-0 gap-3 sm:col-span-2">{children}</div>
    </div>
  );
}

type Connectable = NonNullable<TicketSourceState['connect']>;
const CONNECT: Record<Connectable, string> = {
  jira: TICKET_SOURCES.connectJira,
  github: TICKET_SOURCES.connectGitHub,
  gitlab: TICKET_SOURCES.connectGitLab,
};

/** Connect a Jira site, GitHub or GitLab: the form Settings shows, in a dialog. */
function ConnectDialog({
  provider,
  site,
  open,
  onOpenChange,
  onSaved,
}: {
  provider: Connectable;
  site: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (host: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{CONNECT[provider]}</DialogTitle>
          <DialogDescription>{CONNECTIONS.about}</DialogDescription>
        </DialogHeader>
        <ConnectionForm
          provider={provider}
          initialSite={site}
          onSaved={onSaved}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function HowItWorks() {
  return (
    <Collapsible className="px-3 py-2">
      <CollapsibleTrigger className="group flex items-center gap-1 text-sm underline-offset-2 hover:underline">
        <ChevronRight
          aria-hidden="true"
          className="size-4 transition-transform group-data-[state=open]:rotate-90"
        />
        {TICKET_SOURCES.howTitle}
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2 grid gap-1.5 text-muted-foreground text-sm">
        {TICKET_SOURCES.how.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
}

function Form({ project, data }: { project: string; data: ProjectTicketSourcesResponse }) {
  const queryClient = useQueryClient();
  const ids = { key: useId(), jql: useId(), site: useId() };
  const [draft, setDraft] = useState<TicketSourceSettings>(data.settings);
  // A save elsewhere (another tab) shows here; the same settings read again (after connecting a
  // site, which changes the sites, not the settings) keep what is being changed.
  const [seen, setSeen] = useState(data.settings);
  /** The GitHub Project is being given by its address. */
  const [byAddress, setByAddress] = useState(false);
  if (JSON.stringify(seen) !== JSON.stringify(data.settings)) {
    setSeen(data.settings);
    setDraft(data.settings);
    setByAddress(false);
  }
  // An address not given yet is no choice: saved, it would drop the one that is set.
  const unsaved =
    JSON.stringify(draft) !== JSON.stringify(data.settings) && !(byAddress && !draft.githubProject);
  const save = useMutation({
    mutationFn: () => saveTicketSources(project, draft),
    onSuccess: (next) => {
      queryClient.setQueryData(ticketSourcesQuery(project).queryKey, next);
      // An address that names what was set already changes nothing but the field.
      setDraft(next.settings);
      setByAddress(false);
      // The board shows another source's tickets, or the same in other columns.
      void queryClient.invalidateQueries({ queryKey: ticketBoardQuery(project).queryKey });
      // The New session dialog asks again for the sources it searches.
      void queryClient.invalidateQueries({ queryKey: ['hosted-start', project, 'tickets'] });
      toast.success(TICKET_SOURCES.saved);
    },
    onError: (error) => toastFailure(TICKET_SOURCES.notSaved, error),
  });
  const [github, gitlab, jira] = (['github', 'gitlab', 'jira'] as const).map((name) =>
    data.sources.find((s) => s.source === name),
  );
  const sites = data.suggested.jiraSites;
  const accounts = new Map((data.sites ?? []).map((s) => [s.host, s.account]));
  const [connecting, setConnecting] = useState<Connectable | null>(null);
  const suggestedKey = data.suggested.jiraProject;
  const jiraOff = draft.jira === false;
  const searched = data.sources.filter((s) => s.on && s.label);
  const connect = (provider: Connectable) => (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="w-fit"
      onClick={() => setConnecting(provider)}
    >
      {CONNECT[provider]}
    </Button>
  );

  return (
    <form
      className="card divide-y"
      onSubmit={(event) => {
        event.preventDefault();
        if (unsaved && !save.isPending) save.mutate();
      }}
    >
      {gitlab ? (
        <SourceRow
          name={TICKET_SOURCES.gitlab}
          about={TICKET_SOURCES.gitlabAbout}
          value={draft.gitlab ?? null}
          onChange={(on) => setDraft((d) => ({ ...d, gitlab: on }))}
        >
          <StateLine state={gitlab} settings={data.settings} />
          {gitlab.connect === 'gitlab' && connect('gitlab')}
        </SourceRow>
      ) : (
        <SourceRow
          name={TICKET_SOURCES.github}
          about={TICKET_SOURCES.githubAbout}
          value={draft.github}
          onChange={(on) => {
            const next = switchGitHub(draft, on, data.settings, byAddress);
            setDraft(next.draft);
            setByAddress(next.byAddress);
          }}
        >
          {github && <StateLine state={github} settings={data.settings} />}
          {github?.connect === 'github' && connect('github')}
          {data.suggested.githubRepo && draft.github !== false && (
            <GitHubProjectChoice
              set={data.settings.githubProject ?? null}
              value={draft.githubProject ?? null}
              linked={data.suggested.githubProjects ?? []}
              byAddress={byAddress}
              onChange={(githubProject, typing) => {
                setByAddress(typing);
                setDraft((d) => ({ ...d, githubProject }));
              }}
            />
          )}
        </SourceRow>
      )}

      <SourceRow
        name={TICKET_SOURCES.jira}
        about={TICKET_SOURCES.jiraAbout}
        value={draft.jira}
        onChange={(on) => setDraft((d) => ({ ...d, jira: on }))}
      >
        {jira && <StateLine state={jira} settings={data.settings} />}
        {!jiraOff && sites.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,8rem)_minmax(0,1fr)]">
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-1.5">
              <Label htmlFor={ids.site} className="text-sm">
                {TICKET_SOURCES.site}
              </Label>
              <Select
                value={draft.jiraSite ?? sites[0] ?? ''}
                onValueChange={(next) =>
                  setDraft((d) => ({ ...d, jiraSite: next === sites[0] ? null : next }))
                }
              >
                <SelectTrigger
                  id={ids.site}
                  size="sm"
                  // A long address ends in an ellipsis, as a Project's title does (github-project-choice.tsx).
                  className="w-full *:data-[slot=select-value]:block *:data-[slot=select-value]:truncate"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sites.map((host) => (
                    <SelectItem key={host} value={host}>
                      {TICKET_SOURCES.siteOption(host, accounts.get(host) ?? null)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid min-w-0 content-start gap-1.5">
              <Label htmlFor={ids.key} className="text-sm">
                {TICKET_SOURCES.projectKey}
              </Label>
              <Input
                id={ids.key}
                autoComplete="off"
                spellCheck={false}
                value={draft.jiraProject ?? ''}
                placeholder={data.suggested.jiraProject ?? 'PRJ'}
                onChange={(event) =>
                  setDraft((d) => ({
                    ...d,
                    jiraProject: event.target.value.toUpperCase().trim() || null,
                  }))
                }
                className="h-8 uppercase"
              />
              {suggestedKey && draft.jiraProject === null && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 w-fit px-2"
                  onClick={() => setDraft((d) => ({ ...d, jiraProject: suggestedKey }))}
                >
                  {TICKET_SOURCES.keyChoice(suggestedKey)}
                </Button>
              )}
            </div>
            <div className="grid min-w-0 content-start gap-1.5">
              <Label htmlFor={ids.jql} className="text-sm">
                {TICKET_SOURCES.jql}
              </Label>
              <Input
                id={ids.jql}
                autoComplete="off"
                spellCheck={false}
                value={draft.jiraJql ?? ''}
                placeholder={TICKET_SOURCES.jqlHint}
                aria-describedby={`${ids.jql}-about`}
                onChange={(event) =>
                  setDraft((d) => ({ ...d, jiraJql: event.target.value || null }))
                }
                className="h-8"
              />
              <p id={`${ids.jql}-about`} className="text-muted-foreground text-xs">
                {TICKET_SOURCES.jqlAbout}
              </p>
            </div>
          </div>
        )}
        {jira?.connect === 'jira' && connect('jira')}
      </SourceRow>

      <HowItWorks />
      <ConnectDialog
        provider={connecting ?? 'jira'}
        site={
          {
            github: data.suggested.githubHost,
            gitlab: data.suggested.gitlabHost,
            jira: data.suggested.jiraSiteNamed,
          }[connecting ?? 'jira'] ?? ''
        }
        open={connecting !== null}
        onOpenChange={(open) => {
          if (!open) setConnecting(null);
        }}
        onSaved={(host) => {
          if (connecting === 'jira') setDraft((d) => afterConnect(d, host, suggestedKey));
          setConnecting(null);
        }}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
        <p className="min-w-0 text-muted-foreground text-sm" aria-live="polite">
          {searched.length > 0
            ? `${TICKET_SOURCES.searches}: ${joined(searched.flatMap((s) => s.label ?? []))}.`
            : TICKET_SOURCES.searchesNothing}
        </p>
        <Button type="submit" size="sm" disabled={!unsaved || save.isPending}>
          {save.isPending && <Spinner />}
          {save.isPending ? TICKET_SOURCES.saving : TICKET_SOURCES.save}
        </Button>
      </div>
    </form>
  );
}

/** The section, under the project's tickets; `#ticket-sources` scrolls to it once it shows. */
export function TicketSourcesSection({ project }: { project: string }) {
  const { data, error, refetch, isFetching } = useQuery(ticketSourcesQuery(project));
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = !!data;
  useEffect(() => {
    if (!shown || window.location.hash !== `#${TICKET_SOURCES_ANCHOR}`) return;
    heading.current?.scrollIntoView({ block: 'start' });
    heading.current?.focus({ preventScroll: true });
  }, [shown]);
  return (
    <section
      id={TICKET_SOURCES_ANCHOR}
      aria-labelledby={`${TICKET_SOURCES_ANCHOR}-title`}
      className="mt-8 scroll-mt-20"
    >
      <h2
        id={`${TICKET_SOURCES_ANCHOR}-title`}
        ref={heading}
        tabIndex={-1}
        className={`${GROUP_HEADING} outline-none`}
      >
        {TICKET_SOURCES.title}
      </h2>
      <p className="mb-3 px-3 text-muted-foreground text-xs">{TICKET_SOURCES.about}</p>
      {error ? (
        <InlineError
          error={error}
          title={TICKET_SOURCES.unreadable}
          onTryAgain={() => void refetch()}
          retrying={isFetching}
        />
      ) : !data ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : (
        <Form project={project} data={data} />
      )}
    </section>
  );
}
