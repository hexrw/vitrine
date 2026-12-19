// Composio's apps in Settings (docs/composio.md, "Apps"), under the kept key while Composio is on
// and the key tests: the apps as rows (name, the account as Composio names it, state, scope,
// mode), Connect an app (a search over Composio's catalogue, then the sign-in in a tab the click
// itself opened, so a popup blocker lets it through, pointed at Composio's page once it answers;
// the page polls and says connected or how to try again), and each row's Reconnect, Scope, Mode
// and Remove in its menu and as buttons. The logic is in lib/composio-apps.ts.
import type { ComposioApp, ComposioToolkit } from '@shared/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Plus } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  composioAppQuery,
  composioAppsQuery,
  composioToolkitsQuery,
  connectComposioApp,
  reconnectComposioApp,
  removeComposioApp,
  setComposioMode,
  setComposioScope,
} from '@/api/composio';
import { projectsQuery } from '@/api/queries';
import type { RowMenuTriggers } from '@/components/menu-triggers';
import { MenuEntries, MoreButton, RowMenu, useRowMenu } from '@/components/row-menu';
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { InlineError } from '@/features/errors/error-box';
import { toastFailure } from '@/features/errors/toast-failure';
import {
  actionLabel,
  appButtons,
  appRow,
  type ComposioAppAction,
  composioAppMenu,
  connectRequest,
  manageable,
  POLL_EVERY_MS,
  pollStep,
  providerPage,
  scopeRequest,
} from '@/lib/composio-apps';
import { COMPOSIO_APPS } from '@/lib/glossary-composio';
import { ROW_MENU } from '@/lib/glossary-menus';
import { CONNECTIONS } from '@/lib/glossary-tickets';
import { cn } from '@/lib/utils';
import { why } from './connection-form';

const refreshKey = ['connections', 'composio'] as const;

/** A sign-in under way: the app's row, the page it opened, whether its tab got it. */
interface Flow {
  id: string;
  name: string;
  link: string | null;
  opened: boolean;
  startedAt: number;
}

/**
 * A tab opened by the click itself, so a popup blocker lets it through, saying it is on its way;
 * cut from this page (no opener) before it is pointed at Composio. Null when the browser refused.
 */
function reserveTab(): Window | null {
  const tab = window.open('', '_blank');
  if (!tab) return null;
  try {
    tab.opener = null;
    tab.document.title = COMPOSIO_APPS.tabTitle;
    tab.document.body.textContent = COMPOSIO_APPS.tabText;
  } catch {
    // A tab that cannot be written to still goes to the link.
  }
  return tab;
}

/** Points the reserved tab at the link (or closes it when there is none); false when it is gone. */
function pointTab(tab: Window | null, link: string | null): boolean {
  if (!link) {
    tab?.close();
    return true;
  }
  if (!tab || tab.closed) return false;
  tab.location.href = link;
  return true;
}

export function ComposioApps({ connect }: { connect: { open: boolean; onOpened: () => void } }) {
  const queryClient = useQueryClient();
  const { data, error, refetch, isFetching } = useQuery(composioAppsQuery);
  const [connecting, setConnecting] = useState(false);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [scoping, setScoping] = useState<ComposioApp | null>(null);
  const [moding, setModing] = useState<ComposioApp | null>(null);
  const [removing, setRemoving] = useState<ComposioApp | null>(null);
  const menu = useRowMenu<ComposioApp>((a, b) => a.id === b.id);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: refreshKey });

  // The palette's Connect an app opens the dialog once, then forgets it.
  useEffect(() => {
    if (!connect.open) return;
    setConnecting(true);
    connect.onOpened();
  }, [connect]);

  /** Reconnect: the tab reserved by this click, then pointed at the new sign-in. */
  const reconnect = (app: ComposioApp) => {
    const id = app.id;
    if (!id) return;
    const tab = reserveTab();
    reconnectComposioApp(id).then(
      (r) => {
        const opened = pointTab(tab, r.link);
        setFlow({ id, name: app.name, link: r.link, opened, startedAt: Date.now() });
        refresh();
      },
      (e: unknown) => {
        tab?.close();
        toastFailure(COMPOSIO_APPS.actions.reconnect, e);
        refresh();
      },
    );
  };

  const act = (app: ComposioApp, action: ComposioAppAction) => {
    if (!manageable(app)) return;
    if (action === 'reconnect') reconnect(app);
    else if (action === 'scope') setScoping(app);
    else if (action === 'mode') setModing(app);
    else setRemoving(app);
  };

  const apps = data?.apps ?? [];
  return (
    <section
      className="grid gap-3 border-t pt-4"
      aria-labelledby="composio-apps"
      data-composio-apps=""
    >
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="grid min-w-0 gap-0.5">
          <h3 id="composio-apps" className="font-medium">
            {COMPOSIO_APPS.title}
          </h3>
          <p className="text-muted-foreground text-sm">{COMPOSIO_APPS.about}</p>
        </div>
        <Button type="button" size="sm" onClick={() => setConnecting(true)}>
          <Plus aria-hidden="true" />
          {COMPOSIO_APPS.connect}
        </Button>
      </div>
      {error ? (
        <InlineError
          error={error}
          title={COMPOSIO_APPS.unreadable}
          onTryAgain={() => void refetch()}
          retrying={isFetching}
        />
      ) : !data ? (
        <Skeleton className="h-12 w-full" />
      ) : (
        <>
          {data.problem && (
            <p className="text-destructive text-sm">{COMPOSIO_APPS.listProblem(data.problem)}</p>
          )}
          {apps.length === 0 ? (
            <p className="text-muted-foreground text-sm">{COMPOSIO_APPS.none}</p>
          ) : (
            <ul className="grid gap-2" aria-label={COMPOSIO_APPS.title}>
              {apps.map((app) => (
                <AppRow
                  key={app.id ?? `service:${app.accountId}`}
                  app={app}
                  triggers={manageable(app) ? menu.triggers(app) : {}}
                  expanded={menu.isOpenFor(app)}
                  onMore={(button) => menu.openAt(app, button, 'button')}
                  act={act}
                />
              ))}
            </ul>
          )}
        </>
      )}
      <RowMenu menu={menu} label={(a) => ROW_MENU.menuFor(a.name)}>
        {(a) => (
          <MenuEntries<ComposioAppAction>
            entries={composioAppMenu(a)}
            run={(action) => act(a, action)}
          />
        )}
      </RowMenu>
      <ConnectDialog
        open={connecting}
        onOpenChange={setConnecting}
        onStarted={(started) => {
          setConnecting(false);
          setFlow(started);
          refresh();
        }}
      />
      {flow && (
        <SignInDialog
          flow={flow}
          onClose={() => {
            setFlow(null);
            refresh();
          }}
          onRetry={(app) => reconnect(app)}
          onSettled={refresh}
        />
      )}
      {scoping && <ScopeDialog app={scoping} onClose={() => setScoping(null)} onSaved={refresh} />}
      {moding && <ModeDialog app={moding} onClose={() => setModing(null)} onSaved={refresh} />}
      <RemoveDialog app={removing} onClose={() => setRemoving(null)} onSettled={refresh} />
    </section>
  );
}

function AppRow({
  app,
  triggers,
  expanded,
  onMore,
  act,
}: {
  app: ComposioApp;
  triggers: Partial<RowMenuTriggers>;
  expanded: boolean;
  onMore: (button: HTMLElement) => void;
  act: (app: ComposioApp, action: ComposioAppAction) => void;
}) {
  const row = appRow(app);
  return (
    <li
      data-composio-app={app.toolkit}
      data-state={app.state}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-card px-3 py-2.5 sm:px-4"
      {...triggers}
    >
      <div className="grid min-w-0 flex-1 gap-0.5">
        <p className="min-w-0 [overflow-wrap:anywhere]">
          <span className="font-medium">{row.title}</span>
          {row.label && <span className="text-muted-foreground"> · {row.label}</span>}
        </p>
        <p className="text-muted-foreground text-sm">
          {row.scope} · {row.mode}
        </p>
        <p
          className={cn(
            'text-sm',
            row.tone === 'bad' ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {row.about}
        </p>
      </div>
      <Badge variant={row.tone === 'ok' ? 'secondary' : 'outline'}>{row.state}</Badge>
      <div className="flex flex-wrap items-center gap-1">
        {appButtons(app).map((action) => (
          <Button
            key={action}
            type="button"
            size="sm"
            variant="outline"
            className={action === 'remove' ? 'text-destructive' : undefined}
            onClick={(event) => {
              event.stopPropagation();
              act(app, action);
            }}
          >
            {actionLabel(action, app)}
          </Button>
        ))}
        {manageable(app) && (
          <MoreButton
            name={app.name}
            expanded={expanded}
            onOpen={onMore}
            className="pointer-coarse:size-11"
          />
        )}
      </div>
    </li>
  );
}

/** Connect an app: an optional alias, then the catalogue searched; choosing one starts the sign-in. */
function ConnectDialog({
  open,
  onOpenChange,
  onStarted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStarted: (flow: Flow) => void;
}) {
  const id = useId();
  const [words, setWords] = useState('');
  const [asked, setAsked] = useState('');
  const [alias, setAlias] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setAsked(words.trim()), 300);
    return () => clearTimeout(timer);
  }, [words]);
  const found = useQuery({ ...composioToolkitsQuery(asked), enabled: open });
  const start = useMutation({
    mutationFn: ({ toolkit }: { toolkit: ComposioToolkit; tab: Window | null }) => {
      const request = connectRequest(toolkit, alias);
      if (!request) throw new Error(toolkit.refused ?? COMPOSIO_APPS.ownConnection);
      return connectComposioApp(request);
    },
    onMutate: () => setProblem(null),
    onSuccess: (r, { tab }) => {
      const opened = pointTab(tab, r.link);
      if (r.app.id) {
        onStarted({ id: r.app.id, name: r.app.name, link: r.link, opened, startedAt: Date.now() });
      }
      setAlias('');
      setWords('');
    },
    onError: (e, { tab }) => {
      tab?.close();
      setProblem(why(e));
    },
  });
  const choose = (toolkit: ComposioToolkit) => {
    if (toolkit.refused) {
      setProblem(toolkit.refused);
      return;
    }
    // Opened now, inside the click, so a popup blocker lets it through.
    start.mutate({ toolkit, tab: reserveTab() });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{COMPOSIO_APPS.connect}</DialogTitle>
          <DialogDescription>{COMPOSIO_APPS.pickAbout}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-alias`}>{COMPOSIO_APPS.alias}</Label>
          <Input
            id={`${id}-alias`}
            value={alias}
            maxLength={64}
            onChange={(e) => setAlias(e.target.value)}
          />
          <p className="text-muted-foreground text-xs">{COMPOSIO_APPS.aliasAbout}</p>
        </div>
        <Command shouldFilter={false} className="rounded-lg border">
          <CommandInput
            value={words}
            onValueChange={setWords}
            placeholder={COMPOSIO_APPS.search}
            aria-label={COMPOSIO_APPS.search}
          />
          <CommandList>
            {found.isFetching && !found.data ? (
              <p className="px-3 py-2 text-muted-foreground text-sm">{COMPOSIO_APPS.searching}</p>
            ) : found.error ? (
              <p className="px-3 py-2 text-destructive text-sm">{why(found.error)}</p>
            ) : (
              <CommandEmpty>{COMPOSIO_APPS.noMatch}</CommandEmpty>
            )}
            {(found.data?.toolkits ?? []).map((t) => (
              <CommandItem
                key={t.slug}
                value={t.slug}
                disabled={start.isPending}
                onSelect={() => choose(t)}
                data-toolkit={t.slug}
              >
                <div className="grid min-w-0 gap-0.5">
                  <span className="font-medium">{t.name}</span>
                  <span className="text-muted-foreground text-xs">
                    {t.refused ? COMPOSIO_APPS.ownConnection : (t.description ?? t.slug)}
                  </span>
                </div>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
        {start.isPending && (
          <p className="flex items-center gap-2 text-muted-foreground text-sm">
            <Spinner />
            {COMPOSIO_APPS.tabText}
          </p>
        )}
        {problem && <p className="text-destructive text-sm">{problem}</p>}
      </DialogContent>
    </Dialog>
  );
}

/** The sign-in under way: polled until connected, or said why not with Try again. */
function SignInDialog({
  flow,
  onClose,
  onRetry,
  onSettled,
}: {
  flow: Flow;
  onClose: () => void;
  onRetry: (app: ComposioApp) => void;
  onSettled: () => void;
}) {
  const polled = useQuery({
    ...composioAppQuery(flow.id),
    refetchInterval: (q) =>
      pollStep(q.state.data?.app, Date.now(), flow.startedAt) === 'wait' ? POLL_EVERY_MS : false,
  });
  const app = polled.data?.app;
  const step = pollStep(app, Date.now(), flow.startedAt);
  // The list is asked again once, when the sign-in ends, whatever the parent renders meanwhile.
  const settled = useRef(onSettled);
  settled.current = onSettled;
  useEffect(() => {
    if (step !== 'wait') settled.current();
  }, [step]);
  const reason =
    app?.problem ??
    (polled.error ? why(polled.error) : app ? COMPOSIO_APPS.stateAbout[app.state] : '');
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" data-composio-signin={step}>
        <DialogHeader>
          <DialogTitle>{flow.name}</DialogTitle>
          <DialogDescription>
            {step === 'wait'
              ? COMPOSIO_APPS.waiting(flow.name)
              : step === 'connected'
                ? COMPOSIO_APPS.connected(flow.name)
                : COMPOSIO_APPS.stopped(flow.name, reason)}
          </DialogDescription>
        </DialogHeader>
        {step === 'wait' && (
          <div className="grid gap-2">
            <p className="flex items-center gap-2 text-muted-foreground text-sm">
              <Spinner />
              {COMPOSIO_APPS.states.pending}
            </p>
            {!flow.opened && <p className="text-sm">{COMPOSIO_APPS.blocked}</p>}
            {flow.link && (
              <Button asChild variant="outline" size="sm" className="justify-self-start">
                <a href={flow.link} target="_blank" rel="noopener noreferrer">
                  <ExternalLink aria-hidden="true" />
                  {COMPOSIO_APPS.openPage}
                </a>
              </Button>
            )}
          </div>
        )}
        <DialogFooter>
          {step === 'stopped' && app && (
            <Button type="button" variant="outline" onClick={() => onRetry(app)}>
              {COMPOSIO_APPS.tryAgain}
            </Button>
          )}
          <Button type="button" onClick={onClose}>
            {COMPOSIO_APPS.done}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Scope: all projects, or some, ticked from the same project list the vault's dialogs use. */
function ScopeDialog({
  app,
  onClose,
  onSaved,
}: {
  app: ComposioApp;
  onClose: () => void;
  onSaved: () => void;
}) {
  const id = useId();
  const projects = useQuery(projectsQuery).data?.projects ?? [];
  const [all, setAll] = useState(app.scope === 'all');
  const [ticked, setTicked] = useState<string[]>(app.projectIds);
  const request = scopeRequest(all, ticked);
  const save = useMutation({
    mutationFn: () => {
      if (!app.id || !request) throw new Error(COMPOSIO_APPS.scopePick);
      return setComposioScope(app.id, request);
    },
    onSuccess: () => {
      toast.success(COMPOSIO_APPS.saved);
      onSaved();
      onClose();
    },
    onError: (e) => toastFailure(COMPOSIO_APPS.actions.scope, e),
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{COMPOSIO_APPS.scopeTitle(app.name)}</DialogTitle>
          <DialogDescription>{COMPOSIO_APPS.scopeAbout}</DialogDescription>
        </DialogHeader>
        <ToggleGroup
          type="single"
          variant="outline"
          value={all ? 'all' : 'some'}
          onValueChange={(v) => v && setAll(v === 'all')}
        >
          <ToggleGroupItem value="all">{COMPOSIO_APPS.scopeAll}</ToggleGroupItem>
          <ToggleGroupItem value="some">{COMPOSIO_APPS.scopeSome}</ToggleGroupItem>
        </ToggleGroup>
        {!all &&
          (projects.length === 0 ? (
            <p className="text-muted-foreground text-sm">{COMPOSIO_APPS.noProjectsKnown}</p>
          ) : (
            <ul
              className="grid max-h-64 gap-2 overflow-y-auto"
              aria-label={COMPOSIO_APPS.scopeSome}
            >
              {projects.map((p) => (
                <li key={p.id} className="flex items-center gap-2">
                  <Checkbox
                    id={`${id}-${p.id}`}
                    checked={ticked.includes(p.id)}
                    onCheckedChange={(on) =>
                      setTicked((was) =>
                        on === true ? [...was, p.id] : was.filter((x) => x !== p.id),
                      )
                    }
                  />
                  <Label htmlFor={`${id}-${p.id}`} className="font-normal">
                    {p.name}
                  </Label>
                </li>
              ))}
            </ul>
          ))}
        {!request && <p className="text-muted-foreground text-sm">{COMPOSIO_APPS.scopePick}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {CONNECTIONS.cancel}
          </Button>
          <Button type="button" disabled={!request || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Spinner />}
            {COMPOSIO_APPS.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Mode: read only, or all tools with what that lets a session do. */
function ModeDialog({
  app,
  onClose,
  onSaved,
}: {
  app: ComposioApp;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [mode, setMode] = useState(app.mode);
  const save = useMutation({
    mutationFn: () => {
      if (!app.id) throw new Error(COMPOSIO_APPS.otherUser);
      return setComposioMode(app.id, { mode });
    },
    onSuccess: () => {
      toast.success(COMPOSIO_APPS.saved);
      onSaved();
      onClose();
    },
    onError: (e) => toastFailure(COMPOSIO_APPS.actions.mode, e),
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{COMPOSIO_APPS.modeTitle(app.name)}</DialogTitle>
          <DialogDescription>{COMPOSIO_APPS.modeAbout[mode]}</DialogDescription>
        </DialogHeader>
        <ToggleGroup
          type="single"
          variant="outline"
          value={mode}
          onValueChange={(v) => (v === 'read' || v === 'all') && setMode(v)}
        >
          <ToggleGroupItem value="read">{COMPOSIO_APPS.modes.read}</ToggleGroupItem>
          <ToggleGroupItem value="all">{COMPOSIO_APPS.modes.all}</ToggleGroupItem>
        </ToggleGroup>
        {mode === 'all' && <p className="text-destructive text-sm">{COMPOSIO_APPS.allWarning}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {CONNECTIONS.cancel}
          </Button>
          <Button type="button" disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Spinner />}
            {COMPOSIO_APPS.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Remove: what it does at the service, the provider's own page, then revoke, delete, forget. */
function RemoveDialog({
  app,
  onClose,
  onSettled,
}: {
  app: ComposioApp | null;
  onClose: () => void;
  onSettled: () => void;
}) {
  const remove = useMutation({
    mutationFn: (target: ComposioApp) => {
      if (!target.id) throw new Error(COMPOSIO_APPS.otherUser);
      return removeComposioApp(target.id);
    },
    onSuccess: (r, target) =>
      toast.success(
        r.revoked ? COMPOSIO_APPS.removedRevoked(target.name) : COMPOSIO_APPS.removed(target.name),
      ),
    onError: (e) => toastFailure(COMPOSIO_APPS.notRemoved, e),
    onSettled,
  });
  const page = app ? providerPage(app.toolkit) : null;
  return (
    <AlertDialog open={app !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{app ? COMPOSIO_APPS.removeTitle(app.name) : ''}</AlertDialogTitle>
          <AlertDialogDescription>
            {app ? COMPOSIO_APPS.removeAsk(app.name) : ''}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {page && (
          <Button asChild variant="link" className="h-auto justify-self-start p-0">
            <a href={page.url} target="_blank" rel="noopener noreferrer">
              <ExternalLink aria-hidden="true" />
              {COMPOSIO_APPS.providerPage(page.provider)}
            </a>
          </Button>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{CONNECTIONS.cancel}</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-white hover:bg-destructive/90"
            onClick={() => app && remove.mutate(app)}
          >
            {app && app.state === 'removing' ? COMPOSIO_APPS.removeAgain : CONNECTIONS.remove}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
