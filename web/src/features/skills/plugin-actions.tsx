// Installing, updating and removing a plugin, and refreshing a marketplace, each through Claude
// Code's own command on the server. Nothing changes until the owner presses the button in a dialog
// that repeats what the plugin brings, with what runs code in every session set apart, and names
// the command that will run. A command that fails leaves the dialog open with what Claude Code
// printed; one that succeeds ends in a toast that says what changed and when sessions notice.
import type {
  PluginActionResponse,
  PluginInstallInfo,
  PluginResponse,
  PluginSummary,
  SkillDestination,
} from '@shared/types';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  installPlugin,
  refreshMarketplace,
  refreshPlugins,
  uninstallPlugin,
  updatePlugin,
} from '@/api/skills';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { toastFailure } from '@/features/errors/toast-failure';
import { undoToastAt } from '@/hooks/use-phone';
import { PLUGINS, SKILLS, scopeText } from '@/lib/glossary-skills';
import {
  type InstallScope,
  installedThere,
  installProject,
  pluginLabel,
  type ScopeChoice,
} from '@/lib/plugins-list';
import { lastPart } from '@/lib/skills-manage';
import { Brings, CommandOutput, RunsCode } from './plugin-parts';

const TOUCH_ITEM = 'pointer-coarse:min-h-11';
const SCOPES: readonly InstallScope[] = ['user', 'project', 'local'];

/** Refreshes a marketplace's catalogue, with a toast that says how it went. */
export function useMarketplaceRefresh() {
  const client = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const run = (name: string) => {
    if (busy) return;
    setBusy(name);
    const pending = toast.loading(PLUGINS.refreshing(name));
    refreshMarketplace(name)
      .then((answer) => {
        void refreshPlugins(client);
        if (answer.ok)
          toast.success(PLUGINS.refreshed(name), { id: pending, description: answer.message });
        else
          toast.error(PLUGINS.refreshFailed(name), {
            id: pending,
            description: answer.output || answer.message,
          });
      })
      .catch((error: Error) => toastFailure(PLUGINS.refreshFailed(name), error, { id: pending }))
      .finally(() => setBusy(null));
  };
  return { busy, run };
}

export type PluginDialog =
  | { action: 'install' }
  | { action: 'update' | 'uninstall'; install: number };

function CommandLine({ words }: { words: string }) {
  return (
    <p className="text-muted-foreground text-sm">
      {PLUGINS.runsCommand}{' '}
      <code className="break-all rounded-md bg-fill px-1.5 font-mono text-xs text-foreground">
        {words}
      </code>
    </p>
  );
}

/** One of install, update and uninstall, confirmed in a dialog first. */
export function PluginActionDialog({
  dialog,
  plugin,
  detail,
  projects,
  onClose,
}: {
  dialog: PluginDialog;
  plugin: PluginSummary;
  detail: PluginResponse | undefined;
  projects: readonly SkillDestination[];
  onClose: () => void;
}) {
  const client = useQueryClient();
  const name = pluginLabel(plugin);
  const [choice, setChoice] = useState<ScopeChoice>({ scope: 'user', project: null, checkout: 0 });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ message: string; output: string } | null>(null);
  const install: PluginInstallInfo | undefined =
    dialog.action === 'install' ? undefined : plugin.installs[dialog.install];
  const where = install ? scopeText(install.scope, installProject(install)) : null;
  const project = projects.find((p) => p.key === choice.project);
  const needsProject = dialog.action === 'install' && choice.scope !== 'user';
  const there = dialog.action === 'install' && installedThere(plugin, choice, projects);
  const scopeWord = install?.scope ?? choice.scope;
  const command = `claude plugin ${dialog.action} ${plugin.id} --scope ${scopeWord}`;

  const run = () => {
    setBusy(true);
    setFailed(null);
    const call: Promise<PluginActionResponse> =
      dialog.action === 'install'
        ? installPlugin(plugin.id, {
            scope: choice.scope,
            project: choice.project,
            checkout: choice.checkout,
          })
        : dialog.action === 'update'
          ? updatePlugin(plugin.id, { install: dialog.install })
          : uninstallPlugin(plugin.id, { install: dialog.install });
    call
      .then((answer) => {
        setBusy(false);
        if (!answer.ok) {
          setFailed({
            message: answer.shownCommand
              ? `${PLUGINS.shownCommand} ${answer.shownCommand}`
              : answer.message,
            output: answer.output,
          });
          return;
        }
        onClose();
        void refreshPlugins(client);
        const said =
          dialog.action === 'install'
            ? PLUGINS.installedName(name)
            : dialog.action === 'update'
              ? PLUGINS.updated(name)
              : PLUGINS.uninstalled(name);
        toast.success(said, {
          ...undoToastAt(),
          duration: 10_000,
          description: `${answer.message} ${PLUGINS.when}`,
        });
      })
      .catch((error: Error) => {
        setBusy(false);
        setFailed({ message: error.message, output: '' });
      });
  };

  const title =
    dialog.action === 'install'
      ? PLUGINS.installTitle(name)
      : dialog.action === 'update'
        ? PLUGINS.updateTitle(name)
        : PLUGINS.uninstallTitle(name);
  const about =
    dialog.action === 'install'
      ? PLUGINS.installAbout
      : dialog.action === 'update'
        ? PLUGINS.updateAbout(install?.version ?? null, plugin.version, where ?? '')
        : PLUGINS.uninstallAbout(where ?? '');
  const contents = detail?.contents ?? null;
  // What an update brings is the catalogue's copy; an installed copy says nothing of the new one.
  const bringsKnown =
    contents !== null && (dialog.action === 'install' || contents.from === 'catalogue');

  return (
    <AlertDialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words">{title}</AlertDialogTitle>
          <AlertDialogDescription className="break-words">{about}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
          {dialog.action === 'install' && (
            <>
              <div className="grid gap-1.5">
                <span id="plugin-scope" className="font-semibold text-sm">
                  {PLUGINS.where}
                </span>
                <Select
                  value={choice.scope}
                  onValueChange={(value) => {
                    const scope = SCOPES.find((s) => s === value) ?? 'user';
                    setChoice({
                      scope,
                      project:
                        scope === 'user' ? null : (choice.project ?? projects[0]?.key ?? null),
                      checkout: 0,
                    });
                  }}
                >
                  <SelectTrigger
                    aria-labelledby="plugin-scope"
                    className="w-full pointer-coarse:h-11"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SCOPES.filter((s) => s === 'user' || projects.length > 0).map((s) => (
                      <SelectItem key={s} value={s} className={TOUCH_ITEM}>
                        {PLUGINS.scope[s]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-muted-foreground text-sm">{PLUGINS.scopeNote[choice.scope]}</p>
              </div>
              {needsProject && (
                <div className="grid gap-1.5">
                  <span id="plugin-project" className="font-semibold text-sm">
                    {PLUGINS.project}
                  </span>
                  <Select
                    value={choice.project ?? ''}
                    onValueChange={(value) => setChoice({ ...choice, project: value, checkout: 0 })}
                  >
                    <SelectTrigger
                      aria-labelledby="plugin-project"
                      className="w-full pointer-coarse:h-11"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {projects.map((p) => (
                        <SelectItem key={p.key} value={p.key} className={TOUCH_ITEM}>
                          {p.name ?? p.key}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {needsProject && project && project.checkouts.length > 1 && (
                <div className="grid gap-1.5">
                  <span id="plugin-checkout" className="font-semibold text-sm">
                    {SKILLS.checkout}
                  </span>
                  <Select
                    value={String(choice.checkout)}
                    onValueChange={(v) => setChoice({ ...choice, checkout: Number(v) })}
                  >
                    <SelectTrigger
                      aria-labelledby="plugin-checkout"
                      className="w-full pointer-coarse:h-11"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {project.checkouts.map((path, index) => (
                        <SelectItem key={path} value={String(index)} className={TOUCH_ITEM}>
                          {lastPart(path)}{' '}
                          <span className="text-muted-foreground">
                            ({index === 0 ? SKILLS.mainCheckout : SKILLS.worktree})
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {there && <p className="font-semibold text-sm">{PLUGINS.alreadyThere}</p>}
            </>
          )}

          {dialog.action !== 'uninstall' &&
            (detail === undefined ? (
              <div role="status" aria-label={SKILLS.planning} className="grid gap-2">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            ) : (
              <>
                {dialog.action === 'update' && (
                  <h3 className="font-semibold text-sm">{PLUGINS.updateNew}</h3>
                )}
                <RunsCode contents={bringsKnown ? contents : null} headingLevel={4} />
                {bringsKnown && contents && <Brings contents={contents} compact />}
              </>
            ))}

          <CommandLine words={command} />
          {failed && <CommandOutput message={failed.message} output={failed.output} />}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel className="pointer-coarse:h-11" disabled={busy}>
            {SKILLS.cancel}
          </AlertDialogCancel>
          <AlertDialogAction
            variant={dialog.action === 'uninstall' ? 'destructive' : 'default'}
            className="pointer-coarse:h-11"
            disabled={busy || there || (needsProject && !project)}
            onClick={(event) => {
              event.preventDefault();
              run();
            }}
          >
            {busy
              ? PLUGINS.running
              : dialog.action === 'install'
                ? PLUGINS.installAction
                : dialog.action === 'update'
                  ? PLUGINS.updateAction
                  : PLUGINS.uninstallAction}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
