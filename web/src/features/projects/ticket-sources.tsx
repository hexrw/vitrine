// The project page's Ticket sources: where New session's Ticket field searches for this project
// (GitHub, Jira with a project key or a JQL filter, both, or neither), each Automatic by default
// (src/core/ticket-sources.ts says what that gives), with what the field searches as saved, and
// the way to Settings when no Jira site is connected. One Save for the panel.
import type {
  ProjectTicketSourcesResponse,
  TicketSourceSettings,
  TicketSourceState,
} from '@shared/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CircleAlert } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { saveTicketSources, ticketSourcesQuery } from '@/api/tickets';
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
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { InlineError } from '@/features/errors/error-box';
import { toastFailure } from '@/features/errors/toast-failure';
import { TICKET_SOURCES } from '@/lib/glossary-tickets';

const HEADING = 'mb-1 font-semibold text-[0.9375rem] tracking-[-0.01em]';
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

/** Why a source, as saved, is not searched; nothing when it is (the foot says what is). */
function StateLine({ state }: { state: TicketSourceState }) {
  if (state.on || !state.problem) return null;
  return (
    <p className="flex min-w-0 items-start gap-1.5 text-muted-foreground text-sm">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 break-words">{state.problem}</span>
    </p>
  );
}

function Form({ project, data }: { project: string; data: ProjectTicketSourcesResponse }) {
  const queryClient = useQueryClient();
  const ids = { key: useId(), jql: useId(), site: useId() };
  const [draft, setDraft] = useState<TicketSourceSettings>(data.settings);
  // A save elsewhere (another tab) shows here unless something is being changed.
  const [seen, setSeen] = useState(data.settings);
  if (seen !== data.settings) {
    setSeen(data.settings);
    setDraft(data.settings);
  }
  const changed = JSON.stringify(draft) !== JSON.stringify(data.settings);
  const save = useMutation({
    mutationFn: () => saveTicketSources(project, draft),
    onSuccess: (next) => {
      queryClient.setQueryData(ticketSourcesQuery(project).queryKey, next);
      // The New session dialog asks again for the sources it searches.
      void queryClient.invalidateQueries({ queryKey: ['hosted-start', project, 'tickets'] });
      toast.success(TICKET_SOURCES.saved);
    },
    onError: (error) => toastFailure(TICKET_SOURCES.notSaved, error),
  });
  const [github, jira] = data.sources;
  const sites = data.suggested.jiraSites;
  const jiraOff = draft.jira === false;
  const searched = data.sources.filter((s) => s.on && s.label);

  return (
    <form
      className="divide-y overflow-hidden rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]"
      onSubmit={(event) => {
        event.preventDefault();
        if (changed && !save.isPending) save.mutate();
      }}
    >
      <div className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
        <div className="min-w-0">
          <p className="font-medium">{TICKET_SOURCES.github}</p>
          <p className="text-muted-foreground text-sm">{TICKET_SOURCES.githubAbout}</p>
        </div>
        <Switch3
          label={TICKET_SOURCES.github}
          value={choiceOf(draft.github)}
          onChange={(c) => setDraft((d) => ({ ...d, github: flagOf(c) }))}
        />
        <div className="grid gap-1 sm:col-span-2">
          {draft.github === null && (
            <p className="text-muted-foreground text-sm">
              {TICKET_SOURCES.githubAuto(data.suggested.githubRepo !== null)}
            </p>
          )}
          {github && <StateLine state={github} />}
        </div>
      </div>

      <div className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
        <div className="min-w-0">
          <p className="font-medium">{TICKET_SOURCES.jira}</p>
          <p className="text-muted-foreground text-sm">{TICKET_SOURCES.jiraAbout}</p>
        </div>
        <Switch3
          label={TICKET_SOURCES.jira}
          value={choiceOf(draft.jira)}
          onChange={(c) => setDraft((d) => ({ ...d, jira: flagOf(c) }))}
        />
        <div className="grid gap-3 sm:col-span-2">
          {draft.jira === null && (
            <p className="text-muted-foreground text-sm">
              {TICKET_SOURCES.jiraAuto(sites.length > 0 && data.suggested.jiraProject !== null)}
            </p>
          )}
          {!jiraOff && sites.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,8rem)_minmax(0,1fr)]">
              <div className="grid min-w-0 content-start gap-1.5">
                <Label htmlFor={ids.site} className="text-[0.8125rem]">
                  {TICKET_SOURCES.site}
                </Label>
                <Select
                  value={draft.jiraSite ?? sites[0] ?? ''}
                  onValueChange={(next) =>
                    setDraft((d) => ({ ...d, jiraSite: next === sites[0] ? null : next }))
                  }
                >
                  <SelectTrigger id={ids.site} size="sm" className="w-full bg-card">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {sites.map((host) => (
                      <SelectItem key={host} value={host}>
                        {host}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid min-w-0 content-start gap-1.5">
                <Label htmlFor={ids.key} className="text-[0.8125rem]">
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
              </div>
              <div className="grid min-w-0 content-start gap-1.5">
                <Label htmlFor={ids.jql} className="text-[0.8125rem]">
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
          {jira && <StateLine state={jira} />}
          {sites.length === 0 && (
            <Button asChild variant="outline" size="sm" className="w-fit">
              <Link to="/settings" hash="settings-providers" className="no-underline">
                {TICKET_SOURCES.connectJira}
              </Link>
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 bg-fill/40 px-4 py-3">
        <p className="min-w-0 text-muted-foreground text-sm" aria-live="polite">
          {searched.length > 0
            ? `${TICKET_SOURCES.searches}: ${searched.map((s) => s.label).join(' and ')}.`
            : TICKET_SOURCES.searchesNothing}
        </p>
        <Button type="submit" size="sm" disabled={!changed || save.isPending}>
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
        className={`${HEADING} outline-none`}
      >
        {TICKET_SOURCES.title}
      </h2>
      <p className="mb-3 text-muted-foreground text-sm">{TICKET_SOURCES.about}</p>
      {error ? (
        <InlineError
          error={error}
          title={TICKET_SOURCES.unreadable}
          onTryAgain={() => void refetch()}
          retrying={isFetching}
        />
      ) : !data ? (
        <Skeleton className="h-40 rounded-2xl" />
      ) : (
        <Form project={project} data={data} />
      )}
    </section>
  );
}
