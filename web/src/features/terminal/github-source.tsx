// The New session dialog's third way in, beside a project and another folder: a repository on
// GitHub, cloned first. One more choice inside the Project part, not a dialog of its own:
//   Repository  the account's own repositories and its organisations' (the most recently pushed
//               first, loaded page by page as the list is used; owner, private or public, when last
//               pushed), searched by name; or owner/name or a URL pasted. Under it, as whom and how
//               Vitrine reaches GitHub (the GitHub CLI), or what to run when it cannot.
//   Here        when the repository is on this machine already, its folders, each one click from
//               being used instead.
//   Clone into  the folder it goes to, which the server checks as it is typed (the usual parent of
//               the known projects by default, a free name in it), with the folder completion.
// Enter (the dialog's primary action) clones it; git's progress shows as it comes, with Stop. Once
// cloned, the dialog goes on in that folder as for another folder (new-session-dialog.tsx).
import type { HostedCloneHere, HostedRepository } from '@shared/types';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleSlash, Folder, Globe, Lock, RefreshCw, UserCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  cancelClone,
  cloneRepository,
  destinationQuery,
  freshGitHub,
  githubQuery,
  repositoriesQuery,
  repositoryQuery,
} from '@/api/clone';
import { foldersQuery } from '@/api/hosted';
import { CopyButton } from '@/components/copy-button';
import { Phrase } from '@/components/empty-state';
import { Button } from '@/components/ui/button';
import { CommandGroup, CommandItem } from '@/components/ui/command';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { useNow } from '@/hooks/use-now';
import { useSettled } from '@/hooks/use-settled';
import {
  type CloneState,
  cloneStep,
  githubState,
  matchRepositories,
  progressText,
  repositoryName,
  trustAfterClone,
  typedRepository,
} from '@/lib/clone';
import { ago } from '@/lib/format';
import { TERMINAL } from '@/lib/glossary-terminal';
import { shortPath } from '@/lib/hosted';
import { cn } from '@/lib/utils';
import { Chosen, Combo, Field, Note, TEXT_FIELD } from './dialog-parts';

/** How long typing rests before the server checks the folder typed. */
const CHECK_MS = 300;
/** Pages of 100 repositories loaded at most (the rest: paste owner/name). */
const PAGES = 10;
/** Repositories drawn in the list at once (a search finds the rest). */
const SHOWN = 150;

/** A repository cloned: where, what, and whether its folder is trusted at first. */
export interface Cloned {
  path: string;
  name: string;
  trust: boolean;
}

/** The repository chosen: as typed or listed, and as owner/name to show. */
interface Picked {
  input: string;
  name: string;
}

/**
 * The GitHub part's state, for the dialog (its Enter clones, its description says so) and the part
 * itself. Asks the server only while `active`; a clone under way stops when the dialog closes.
 */
export function useGitHubSource(active: boolean, onCloned: (cloned: Cloned) => void) {
  const client = useQueryClient();
  const status = useQuery({ ...githubQuery, enabled: active });
  const state = githubState(status.data);
  const [chosen, setChosen] = useState<Picked | null>(null);
  const check = useQuery({ ...repositoryQuery(chosen?.input ?? ''), enabled: active && !!chosen });
  const info = chosen ? (check.data ?? null) : null;
  const [destTyped, setDestTyped] = useState<string | null>(null);
  const destination = destTyped ?? (info?.destination ? shortPath(info.destination) : '');
  const typed = destination.trim();
  const settled = useSettled(typed, CHECK_MS);
  const place = useQuery({
    ...destinationQuery(settled),
    enabled: active && !!info?.found && !!settled,
  });
  const placeNow = info?.found && settled === typed ? (place.data ?? null) : null;
  const [clone, setClone] = useState<CloneState>({ kind: 'idle' });
  const abort = useRef<AbortController | null>(null);
  // The dialog closing (or the part going) closes the stream: the server stops the clone.
  useEffect(() => () => abort.current?.abort(), []);
  const cloning = clone.kind === 'cloning';
  const ready =
    active &&
    state.kind === 'ready' &&
    !!info?.found &&
    !info.problem &&
    !!placeNow?.path &&
    !placeNow.problem &&
    !cloning;

  const choose = (next: Picked | null) => {
    if (cloning) return;
    setChosen(next);
    setDestTyped(null);
    setClone({ kind: 'idle' });
  };

  const start = async () => {
    if (!ready || !info?.repository || !placeNow?.path) return;
    const controller = new AbortController();
    abort.current = controller;
    const name = repositoryName(info.repository);
    const trust = trustAfterClone(info.own);
    let now: CloneState = {
      kind: 'cloning',
      id: null,
      path: placeNow.path,
      makes: placeNow.makes,
      phase: null,
      percent: null,
      stopping: false,
    };
    setClone(now);
    try {
      await cloneRepository(
        { repository: name, destination: placeNow.path },
        (event) => {
          now = cloneStep(now, event);
          setClone(now);
        },
        controller.signal,
      );
      // Set by each event as it came (TypeScript does not follow that into the callback).
      const last = now as CloneState;
      if (last.kind === 'done') {
        const path = last.path;
        void client.invalidateQueries({ queryKey: ['hosted-clone-destination'] });
        void client.invalidateQueries({ queryKey: ['hosted-github-repository'] });
        onCloned({ path, name, trust });
      } else if (last.kind === 'cloning') {
        setClone({ kind: 'failed', error: 'The clone ended without saying how.', path: last.path });
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      setClone({
        kind: 'failed',
        error: error instanceof Error ? error.message : String(error),
        path: null,
      });
    } finally {
      if (abort.current === controller) abort.current = null;
    }
  };

  const stop = () => {
    if (clone.kind !== 'cloning' || clone.stopping) return;
    setClone({ ...clone, stopping: true });
    const closeStream = () => {
      abort.current?.abort();
      setClone({ kind: 'cancelled' });
    };
    if (clone.id) void cancelClone(clone.id).catch(closeStream);
    else closeStream();
  };

  return {
    status,
    state,
    chosen,
    choose,
    check,
    info,
    destination,
    setDestination: setDestTyped,
    checking: !!info?.found && !!typed && (!placeNow || place.isFetching),
    place: placeNow,
    placeError: place.error,
    clone,
    cloning,
    ready,
    start,
    stop,
  };
}

export type GitHubSourceState = ReturnType<typeof useGitHubSource>;

export function GitHubSource({
  source,
  ids,
  autoFocus,
  onEnter,
  onUse,
}: {
  source: GitHubSourceState;
  ids: { repository: string; destination: string };
  /** The repository list takes the focus as it shows (From GitHub was just chosen). */
  autoFocus: boolean;
  onEnter: () => void;
  /** Use a folder the repository is in already, instead of cloning it. */
  onUse: (here: HostedCloneHere) => void;
}) {
  const { state, info, clone } = source;
  if (state.kind === 'checking') {
    return source.status.error ? (
      <p role="alert" className="text-destructive text-sm">
        {source.status.error.message}
      </p>
    ) : (
      <Skeleton className="h-9 rounded-xl" />
    );
  }
  if (state.kind !== 'ready') {
    return <NotConnected source={source} />;
  }
  const account = state.account;
  const failedAt = clone.kind === 'failed' ? clone.path : null;
  return (
    <div className="grid min-w-0 gap-3.5">
      <Field id={ids.repository} label={TERMINAL.repository}>
        <RepositoryCombo
          id={ids.repository}
          autoFocus={autoFocus}
          host={account.host}
          chosen={source.chosen}
          found={info?.found ?? null}
          disabled={source.cloning}
          onPick={source.choose}
          onEnter={onEnter}
        />
        <Note icon={UserCheck}>
          {TERMINAL.connectedAs(account.login, account.host)}
          {!account.privateRepositories && account.fix && (
            <>
              . {TERMINAL.noPrivate} <Phrase>{account.fix}</Phrase>.
            </>
          )}
        </Note>
      </Field>

      {source.chosen && source.check.isPending && <Skeleton className="h-9 rounded-xl" />}
      {info?.problem && (
        <p role="alert" className="text-destructive text-sm">
          {info.problem}
        </p>
      )}

      {info?.found && info.here.length > 0 && (
        <div className="grid min-w-0 gap-2 rounded-xl bg-tint/60 px-3 py-2.5 text-sm text-tint-ink">
          <p className="min-w-0 break-words">{TERMINAL.alreadyHere(repositoryName(info.found))}</p>
          <ul className="grid min-w-0 gap-1.5">
            {info.here.map((here) => (
              <li key={here.path} className="flex min-w-0 items-center gap-2">
                <Folder aria-hidden="true" className="size-4 shrink-0 opacity-70" />
                <span className="min-w-0 flex-1 truncate" title={here.path}>
                  {shortPath(here.path)}
                  {here.project && <span className="opacity-70"> · {here.project.name}</span>}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={source.cloning}
                  className="h-7 shrink-0 pointer-coarse:h-11"
                  onClick={() => onUse(here)}
                >
                  {TERMINAL.useThisFolder}
                </Button>
              </li>
            ))}
          </ul>
          <p className="text-xs opacity-80">{TERMINAL.cloneAgain}</p>
        </div>
      )}

      {info?.found && <DestinationField id={ids.destination} source={source} />}

      {clone.kind === 'cloning' && (
        <div
          role="status"
          aria-live="polite"
          aria-label={TERMINAL.cloning}
          className="grid min-w-0 gap-2 rounded-xl bg-fill/60 px-3 py-2.5"
        >
          <div className="flex min-w-0 items-center justify-between gap-3 text-sm">
            <span className="flex min-w-0 items-center gap-2">
              <Spinner aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="min-w-0 truncate tabular-nums">
                {progressText(clone.phase, clone.percent)}
              </span>
            </span>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={clone.stopping}
              className="h-7 shrink-0 pointer-coarse:h-11"
              onClick={source.stop}
            >
              {clone.stopping ? TERMINAL.stoppingClone : TERMINAL.stopClone}
            </Button>
          </div>
          <Progress
            value={clone.percent ?? 0}
            aria-label={TERMINAL.cloneProgress}
            className="h-1.5 bg-fill-strong"
          />
        </div>
      )}
      {clone.kind === 'failed' && (
        <p
          role="alert"
          className="min-w-0 break-words rounded-xl bg-destructive/10 px-3 py-2 text-destructive text-sm"
        >
          {TERMINAL.cloneFailed(clone.error)}
          {failedAt && !/Nothing was left/.test(clone.error)
            ? ` ${TERMINAL.nothingLeft(shortPath(failedAt))}`
            : ''}
        </p>
      )}
      {clone.kind === 'cancelled' && <Note icon={CircleSlash}>{TERMINAL.cloneStopped}</Note>}
    </div>
  );
}

/** gh missing or logged in nowhere: what to run where Vitrine runs, and Check again. */
function NotConnected({ source }: { source: GitHubSourceState }) {
  const { state } = source;
  const client = useQueryClient();
  // gh is asked again now, not what the server asked lately: the person may just have logged in.
  const again = useMutation({
    mutationFn: () => freshGitHub(),
    onSuccess: (data) => client.setQueryData(githubQuery.queryKey, data),
  });
  if (state.kind !== 'missing' && state.kind !== 'logged-out') return null;
  const command = (text: string) => (
    <div className="flex min-w-0 items-center gap-1">
      <Phrase>{text}</Phrase>
      <CopyButton text={text} what={TERMINAL.copyCommand} className="pointer-coarse:size-11" />
    </div>
  );
  return (
    <div role="alert" className="grid min-w-0 gap-2 rounded-xl bg-fill/60 px-3 py-3 text-sm">
      <p className="font-medium">{state.problem}</p>
      <p className="text-muted-foreground">
        {state.kind === 'missing' ? TERMINAL.ghMissingBody : TERMINAL.ghLoggedOutBody}
      </p>
      {state.fix && command(state.fix)}
      {state.kind === 'missing' ? (
        <>
          <p className="text-muted-foreground">{TERMINAL.ghThen}</p>
          {command('gh auth login')}
        </>
      ) : (
        <p className="text-muted-foreground text-xs">{TERMINAL.ghScope}</p>
      )}
      <div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={again.isPending}
          className="pointer-coarse:h-11"
          onClick={() => again.mutate()}
        >
          {again.isPending ? <Spinner /> : <RefreshCw aria-hidden="true" />}
          {TERMINAL.checkAgain}
        </Button>
      </div>
      {again.error && <p className="text-destructive text-xs">{again.error.message}</p>}
    </div>
  );
}

/** Private or public, as a mark with its word for those who do not see it. */
function Visibility({ repository }: { repository: Pick<HostedRepository, 'private'> }) {
  const Icon = repository.private ? Lock : Globe;
  const word = repository.private ? TERMINAL.private : TERMINAL.public;
  return (
    <span title={word} className="flex shrink-0 items-center text-muted-foreground">
      <Icon aria-hidden="true" className="size-3.5" />
      <span className="sr-only">{word}</span>
    </span>
  );
}

function RepositoryCombo({
  id,
  autoFocus,
  host,
  chosen,
  found,
  disabled,
  onPick,
  onEnter,
}: {
  id: string;
  autoFocus: boolean;
  host: string;
  chosen: Picked | null;
  /** What GitHub says of the repository chosen, once it has. */
  found: HostedRepository | null;
  disabled: boolean;
  onPick: (chosen: Picked) => void;
  onEnter: () => void;
}) {
  const now = useNow();
  const list = useInfiniteQuery(repositoriesQuery(host));
  const pages = list.data?.pages ?? [];
  const all = pages.flatMap((p) => p.repositories);
  // The rest of the account's repositories come in behind the first page, so a search finds them.
  useEffect(() => {
    if (list.hasNextPage && !list.isFetchingNextPage && !list.isError && pages.length < PAGES) {
      void list.fetchNextPage();
    }
  }, [list.hasNextPage, list.isFetchingNextPage, list.isError, pages.length, list.fetchNextPage]);
  const keyOf = (r: Pick<HostedRepository, 'owner' | 'name'>) =>
    `${r.owner}/${r.name}`.toLowerCase();
  const chosenKey = chosen ? chosen.name.toLowerCase() : null;
  const shown = found ?? all.find((r) => keyOf(r) === chosenKey) ?? null;

  return (
    <div className={cn(disabled && 'pointer-events-none opacity-60')}>
      <Combo
        id={id}
        autoFocus={autoFocus}
        firstFocus={autoFocus}
        label={TERMINAL.repository}
        display={
          chosen ? (
            <>
              {shown && <Visibility repository={shown} />}
              <span className="max-w-[60%] shrink-0 truncate font-medium">
                {shown?.name ?? chosen.name.split('/')[1]}
              </span>
              <span className="min-w-0 truncate text-muted-foreground text-xs">
                {shown?.owner ?? chosen.name.split('/')[0]}
              </span>
            </>
          ) : null
        }
        placeholder={TERMINAL.chooseRepository}
        search={TERMINAL.findRepository}
        selected={chosenKey ? `repo:${chosenKey}` : undefined}
        wide
        onEnter={onEnter}
      >
        {(query, close) => {
          const typed = typedRepository(query);
          const matched = matchRepositories(all, query);
          const listed = typed && all.some((r) => keyOf(r) === typed.full.toLowerCase());
          const pick = (next: Picked) => {
            onPick(next);
            close();
          };
          return (
            <>
              {typed && !listed && (
                <CommandGroup>
                  <CommandItem
                    value={`typed:${typed.input}`}
                    onSelect={() => pick({ input: typed.input, name: typed.full })}
                    className="pointer-coarse:py-3"
                  >
                    {TERMINAL.takeRepository(typed.full)}
                  </CommandItem>
                </CommandGroup>
              )}
              {list.isPending ? (
                <div className="grid gap-2 p-2">
                  <Skeleton className="h-7 rounded-lg" />
                  <Skeleton className="h-7 rounded-lg" />
                  <Skeleton className="h-7 rounded-lg" />
                </div>
              ) : list.error && all.length === 0 ? (
                <p className="px-3 py-3 text-muted-foreground text-sm">{list.error.message}</p>
              ) : matched.length === 0 && !typed ? (
                <p className="px-3 py-6 text-center text-muted-foreground text-sm">
                  {TERMINAL.noRepositoryMatch}
                </p>
              ) : null}
              {matched.length > 0 && (
                <CommandGroup heading={query ? undefined : TERMINAL.repositorySuggestions}>
                  {matched.slice(0, SHOWN).map((r) => (
                    <CommandItem
                      key={keyOf(r)}
                      value={`repo:${keyOf(r)}`}
                      onSelect={() =>
                        pick({ input: repositoryName(r), name: `${r.owner}/${r.name}` })
                      }
                      className="gap-2.5 pointer-coarse:py-3"
                    >
                      <Chosen on={keyOf(r) === chosenKey} />
                      <Visibility repository={r} />
                      <span className="grid min-w-0 flex-1 grid-cols-[fit-content(calc(100%_-_0.5rem))_minmax(0,1fr)] items-baseline gap-2">
                        <span className="truncate font-medium">{r.name}</span>
                        <span className="truncate text-muted-foreground text-xs">{r.owner}</span>
                      </span>
                      {r.pushedAt && (
                        <span
                          title={TERMINAL.pushed(ago(r.pushedAt, now))}
                          className="shrink-0 text-muted-foreground text-xs tabular-nums"
                        >
                          {ago(r.pushedAt, now)}
                        </span>
                      )}
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {matched.length > SHOWN && (
                <p className="px-3 py-2 text-muted-foreground text-xs">
                  {TERMINAL.moreRepositories(matched.length - SHOWN)}
                </p>
              )}
              {list.isFetchingNextPage && (
                <p className="flex items-center gap-2 px-3 py-2 text-muted-foreground text-xs">
                  <Spinner className="size-3" /> {TERMINAL.loadingRepositories}
                </p>
              )}
            </>
          );
        }}
      </Combo>
    </div>
  );
}

/**
 * The folder to clone into, with what the server finds of it (the absolute path it lands in, a
 * parent made first, or why not) and, while it is being typed, the folders it may go on to: one
 * chosen takes the repository's name inside it.
 */
function DestinationField({ id, source }: { id: string; source: GitHubSourceState }) {
  const value = source.destination;
  const name = source.info?.repository?.name ?? '';
  const [focused, setFocused] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // The folders offered show while the field, or one of them, has the focus.
  const leave = (next: EventTarget | null) => {
    if (!(next instanceof Node && box.current?.contains(next))) setFocused(false);
  };
  const typed = value.trim();
  const asking = focused && (typed.startsWith('/') || typed.startsWith('~'));
  const folders = useQuery({ ...foldersQuery(typed), enabled: asking }).data?.folders ?? [];
  const choices = asking ? folders.filter((f) => `${shortPath(f.path)}/${name}` !== typed) : [];
  const place = source.place;
  const problem = place?.problem ?? (source.placeError ? source.placeError.message : null);
  const hint = problem
    ? problem
    : place?.path
      ? `${place.empty ? TERMINAL.takesEmpty(place.path) : TERMINAL.clonesInto(place.path)}${place.makes ? TERMINAL.makesFolder(shortPath(place.makes)) : ''}.`
      : '';
  return (
    <Field id={id} label={TERMINAL.cloneInto}>
      <div ref={box} className="grid min-w-0 gap-1.5">
        <Input
          id={id}
          autoComplete="off"
          spellCheck={false}
          value={value}
          disabled={source.cloning}
          aria-invalid={problem ? true : undefined}
          aria-describedby={`${id}-hint`}
          onChange={(event) => source.setDestination(event.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={(event) => leave(event.relatedTarget)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' && choices.length > 0) {
              event.preventDefault();
              box.current?.querySelector<HTMLButtonElement>('li button')?.focus();
            }
          }}
          className={TEXT_FIELD}
        />
        <p
          id={`${id}-hint`}
          role={problem ? 'alert' : undefined}
          className={cn(
            'flex min-w-0 items-start gap-1.5 text-xs',
            problem ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {source.checking && !problem && <Spinner className="mt-px size-3 shrink-0" />}
          <span className="min-w-0 break-words">{hint || TERMINAL.folderHint}</span>
        </p>
        {choices.length > 0 && (
          <ul
            aria-label={TERMINAL.folderSuggestions}
            onBlur={(event) => leave(event.relatedTarget)}
            className="grid max-h-40 grid-cols-[minmax(0,1fr)] gap-0.5 overflow-y-auto overscroll-contain rounded-xl bg-fill/50 p-1"
            onKeyDown={(event) => {
              const buttons = [
                ...(box.current?.querySelectorAll<HTMLButtonElement>('li button') ?? []),
              ];
              const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const next = at + (event.key === 'ArrowDown' ? 1 : -1);
                if (next < 0) document.getElementById(id)?.focus();
                else buttons[Math.min(next, buttons.length - 1)]?.focus();
              }
            }}
          >
            {choices.slice(0, 20).map((f) => (
              <li key={f.path}>
                <button
                  type="button"
                  onClick={() => {
                    source.setDestination(`${shortPath(f.path)}/${name}`);
                    document.getElementById(id)?.focus();
                  }}
                  className="flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm outline-none hover:bg-fill focus-visible:bg-fill focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:py-3"
                >
                  <Folder aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{shortPath(f.path)}/</span>
                  <span className="shrink-0 text-muted-foreground text-xs">{name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Field>
  );
}
