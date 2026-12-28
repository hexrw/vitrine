// One plugin beside the list: its name, who made it and what it says it does; where it is
// installed (where, which version, on or off, and whether the catalogue has another); what runs
// code in every session, set apart; the skills, commands and agents it brings and what their
// descriptions add to every session's context; where it comes from; and its read me. The bar holds
// the one thing to do next (install it, or update it) and a menu with every install's update and
// removal (plugin-actions.tsx). Catalogue text is shown as text, its read me through the sanitising
// Markdown renderer, and a link only when it is a plain http(s) address.
import type { PluginSummary, PluginsResponse } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronLeft,
  Download,
  MoreHorizontal,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { lazy, type ReactNode, Suspense, useState } from 'react';
import { pluginQuery } from '@/api/skills';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { onlyOnMac } from '@/features/remote/caller';
import { loadMarkdown } from '@/lazy';
import { ago } from '@/lib/format';
import { originText, PLUGINS, scopeText } from '@/lib/glossary-skills';
import {
  installProject,
  ownInstalls,
  pluginLabel,
  pluginTopics,
  safeHref,
} from '@/lib/plugins-list';
import { cn } from '@/lib/utils';
import { PluginActionDialog, type PluginDialog } from './plugin-actions';
import { Brings, RunsCode } from './plugin-parts';

const Markdown = lazy(loadMarkdown);
const TOUCH_ITEM = 'pointer-coarse:min-h-11';

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid grid-cols-[minmax(0,1fr)] gap-2.5">
      <h3 id={id} className="type-section">
        {title}
      </h3>
      {children}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-0.5 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-muted-foreground text-sm leading-6">{label}</dt>
      <dd className="min-w-0 break-words text-sm leading-6">{children}</dd>
    </div>
  );
}

/** A catalogue's link: opened only when it is a plain http(s) address, else shown as text. */
function SafeLink({ url }: { url: string }) {
  const href = safeHref(url);
  if (!href) return <span className="break-all">{url}</span>;
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className="break-all">
      {url}
    </a>
  );
}

export function PluginDetail({
  summary,
  data,
  now,
  onBack,
}: {
  summary: PluginSummary;
  data: PluginsResponse;
  now: number;
  onBack: () => void;
}) {
  const detail = useQuery(pluginQuery(summary.id));
  // The list's summary changes first after a change; the page follows when read again.
  const plugin = summary;
  const contents = detail.data?.contents ?? null;
  const marketplace =
    detail.data?.marketplace ??
    data.marketplaces.find((m) => m.name === plugin.marketplace) ??
    null;
  const [dialog, setDialog] = useState<PluginDialog | null>(null);
  const [readmeOpen, setReadmeOpen] = useState(false);
  const name = pluginLabel(plugin);
  const own = ownInstalls(plugin);
  const away = onlyOnMac();
  const canChange = data.command !== null && away === null;
  const canInstall = canChange && plugin.listed && marketplace?.known === true;
  const behind = own.find((x) => x.install.update);
  const primary: { label: string; dialog: PluginDialog } | null =
    canChange && plugin.listed && behind
      ? { label: PLUGINS.update, dialog: { action: 'update', install: behind.index } }
      : canInstall && plugin.installs.length === 0
        ? { label: PLUGINS.install, dialog: { action: 'install' } }
        : null;
  const origin = plugin.origin;

  return (
    <>
      <div
        data-plugin-bar=""
        className="flex h-12 shrink-0 items-center gap-2 border-b px-2 sm:px-3"
      >
        <Button
          variant="ghost"
          size="icon-sm"
          className="in-data-[list-detail=beside]:hidden pointer-coarse:size-11"
          aria-label={PLUGINS.back}
          onClick={onBack}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <p className="min-w-0 flex-1 truncate pl-1 font-medium">{name}</p>
        <span className="shrink-0 truncate text-muted-foreground text-xs max-sm:hidden">
          {plugin.marketplace}
        </span>
        {primary && (
          <Button
            size="sm"
            className="shrink-0 pointer-coarse:h-11"
            onClick={() => setDialog(primary.dialog)}
          >
            {primary.label}
          </Button>
        )}
        {canChange && (canInstall || own.length > 0) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={PLUGINS.actionsFor(name)}
                className="shrink-0 pointer-coarse:size-11"
              >
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72">
              {canInstall && (
                <DropdownMenuItem
                  className={TOUCH_ITEM}
                  onSelect={() => setDialog({ action: 'install' })}
                >
                  <Download aria-hidden="true" />
                  {PLUGINS.install}
                </DropdownMenuItem>
              )}
              {plugin.listed &&
                own
                  .filter((x) => x.install.update)
                  .map((x) => (
                    <DropdownMenuItem
                      key={`update-${x.index}`}
                      className={cn(TOUCH_ITEM, 'items-start')}
                      onSelect={() => setDialog({ action: 'update', install: x.index })}
                    >
                      <RefreshCw aria-hidden="true" />
                      <span className="grid min-w-0">
                        <span>{PLUGINS.update}</span>
                        <span className="text-muted-foreground text-xs leading-4">
                          {scopeText(x.install.scope, installProject(x.install))}
                        </span>
                      </span>
                    </DropdownMenuItem>
                  ))}
              {own.length > 0 && canInstall && <DropdownMenuSeparator />}
              {own.map((x) => (
                <DropdownMenuItem
                  key={`uninstall-${x.index}`}
                  variant="destructive"
                  className={cn(TOUCH_ITEM, 'items-start')}
                  onSelect={() => setDialog({ action: 'uninstall', install: x.index })}
                >
                  <Trash2 aria-hidden="true" />
                  <span className="grid min-w-0">
                    <span>{PLUGINS.uninstall}</span>
                    <span className="text-muted-foreground text-xs leading-4">
                      {scopeText(x.install.scope, installProject(x.install))}
                    </span>
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <article className="grid grid-cols-[minmax(0,1fr)] max-w-[80ch] gap-8 px-4 py-5 sm:px-6">
          <header className="grid grid-cols-[minmax(0,1fr)] gap-3">
            <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
              <h2 className="break-words font-semibold text-[1.375rem] leading-tight tracking-[-0.015em]">
                {name}
              </h2>
              <p className="text-muted-foreground text-sm">
                <code className="break-all rounded-md bg-fill px-1.5 font-mono text-[0.78125rem] text-foreground">
                  {plugin.id}
                </code>
                {plugin.author && <> {PLUGINS.by(plugin.author)}</>}
              </p>
            </div>
            {plugin.description && (
              <p className="whitespace-pre-line break-words text-[1.0625rem] leading-relaxed">
                {plugin.description}
              </p>
            )}
            {!plugin.listed && (
              <p className="rounded-xl bg-fill px-3 py-2 text-sm">{PLUGINS.unlisted}.</p>
            )}
            {marketplace && !marketplace.known && (
              <p className="rounded-xl bg-fill px-3 py-2 text-sm">{PLUGINS.unknown}</p>
            )}
            {!canChange && (
              <p className="rounded-xl bg-fill px-3 py-2 text-sm">{away ?? PLUGINS.noCommand}</p>
            )}
          </header>

          <Section id="plugin-installs" title={PLUGINS.installs}>
            {plugin.installs.length === 0 ? (
              <p className="text-muted-foreground text-sm">{PLUGINS.notInstalled}</p>
            ) : (
              <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5 text-sm">
                {plugin.installs.map((i) => (
                  <li
                    key={`${i.scope}:${i.projectPath ?? ''}`}
                    className="grid grid-cols-[minmax(0,1fr)]"
                  >
                    <span>
                      <span className="font-medium">{scopeText(i.scope, installProject(i))}</span>
                      {i.version && <span className="text-muted-foreground">, {i.version}</span>}
                      <span className="text-muted-foreground">
                        , {i.enabled ? PLUGINS.installOn : PLUGINS.installOff}
                      </span>
                      {i.updatedAt && (
                        <span className="text-muted-foreground">, {ago(i.updatedAt, now)}</span>
                      )}
                    </span>
                    {i.update && (
                      <span className="font-medium">{PLUGINS.updateTo(plugin.version)}</span>
                    )}
                    {i.projectPath && (
                      <code className="break-all font-mono text-[0.75rem] text-muted-foreground">
                        {i.projectPath}
                      </code>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {plugin.installs.length > 0 && (
              <p className="text-muted-foreground text-sm">{PLUGINS.when}</p>
            )}
          </Section>

          {detail.isPending ? (
            <div className="grid gap-2">
              <Skeleton className="h-24 w-full rounded-xl" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          ) : (
            <RunsCode contents={contents} />
          )}

          {contents && (
            <Section id="plugin-brings" title={PLUGINS.brings}>
              <Brings contents={contents} />
              <p className="text-muted-foreground text-sm">
                {PLUGINS.readFrom[contents.from]}{' '}
                <code className="break-all font-mono text-[0.75rem]">{contents.path}</code>
              </p>
              {contents.problems.length > 0 && (
                <div className="grid gap-1 text-sm">
                  <span className="font-medium">{PLUGINS.problems}</span>
                  <ul className="grid list-disc gap-0.5 pl-4 text-muted-foreground">
                    {contents.problems.map((p) => (
                      <li key={p} className="break-words">
                        {p}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Section>
          )}

          <dl className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <Fact label={PLUGINS.marketplace}>
              <span className="font-medium">{plugin.marketplace}</span>
              {marketplace && (
                <span className="block text-muted-foreground">
                  {PLUGINS.marketplaceFrom(marketplace.source, marketplace.from)}
                </span>
              )}
            </Fact>
            <Fact label={PLUGINS.origin}>
              {originText(origin)}
              {(origin.ref || origin.sha) && (
                <span className="block text-muted-foreground">
                  {[
                    origin.ref ? PLUGINS.originRef(origin.ref) : null,
                    origin.sha ? PLUGINS.originSha(origin.sha) : null,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </span>
              )}
            </Fact>
            <Fact label={PLUGINS.version}>{plugin.version ?? PLUGINS.versionNone}</Fact>
            {pluginTopics(plugin).length > 0 && (
              <Fact label={PLUGINS.category}>{pluginTopics(plugin).join(', ')}</Fact>
            )}
            {(plugin.homepage || plugin.repository) && (
              <Fact label={PLUGINS.links}>
                {plugin.homepage && (
                  <span className="block">
                    {PLUGINS.homepage}: <SafeLink url={plugin.homepage} />
                  </span>
                )}
                {plugin.repository && (
                  <span className="block">
                    {PLUGINS.repository}: <SafeLink url={plugin.repository} />
                  </span>
                )}
              </Fact>
            )}
          </dl>

          {detail.data?.readme && (
            <Collapsible open={readmeOpen} onOpenChange={setReadmeOpen}>
              <CollapsibleTrigger asChild>
                <Button variant="ghost" size="sm" className="-ml-2 gap-1.5 pointer-coarse:h-11">
                  <ChevronDown
                    aria-hidden="true"
                    className={cn('transition-transform', readmeOpen && 'rotate-180')}
                  />
                  {readmeOpen ? PLUGINS.readmeHide : PLUGINS.readmeShow}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="mt-2">
                  <Suspense fallback={<Skeleton className="h-32 w-full" />}>
                    <Markdown text={detail.data.readme} className="max-w-none" />
                  </Suspense>
                </div>
              </CollapsibleContent>
            </Collapsible>
          )}
          {detail.error && (
            <p role="alert" className="text-muted-foreground text-sm">
              {detail.error.message}
            </p>
          )}
        </article>
      </div>
      {dialog && (
        <PluginActionDialog
          dialog={dialog}
          plugin={plugin}
          detail={detail.data}
          projects={data.projects}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}
