// The Settings page: every setting of the registry (src/shared/settings-registry.ts) in its group,
// each saved on change and shown at once on this page and in every open tab, a search over their
// names and descriptions, a way back to the default per setting and per group, and the parts
// that are not settings of the server (this browser's notifications, the heavy slot, the
// providers). A group of the registry this page does not lay out itself follows the others,
// its settings drawn by their type, so a new group shows without a change here.
import { NEVER_ACCEPT } from '@shared/never-accept';
import { SETTINGS as REGISTRY, SETTING_GROUPS } from '@shared/settings-registry';
import type {
  AppSettings,
  ChoiceSettingDefinition,
  ProjectsResponse,
  SettingDefinition,
  SettingGroupId,
  SidebarItem,
} from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Monitor, Moon, Search, Sun, X } from 'lucide-react';
import { type ReactNode, useDeferredValue, useId, useState } from 'react';
import { toast } from 'sonner';
import { usePatchSettings } from '@/api/mutations';
import { projectsQuery, settingsQuery } from '@/api/queries';
import { useResetSettings } from '@/api/settings';
import { PageFrame, PageTitle } from '@/components/page-frame';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { InboxKindsEditor } from '@/features/inbox/inbox-kinds-editor';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { GROUP_BY, GROUP_LABEL, LAYOUT_LABEL } from '@/lib/glossary';
import { SETTINGS, SETTINGS_PAGE } from '@/lib/glossary-settings';
import { SLOT } from '@/lib/glossary-terminal';
import { type BoardView, defaultViewWord, parseDefaultView } from '@/lib/search';
import {
  changedOf,
  isChanged,
  matches,
  matchesText,
  settingValue,
  valueText,
} from '@/lib/settings-page';
import { sidebarOrder } from '@/lib/sidebar';
import { type Choice, ChoiceSelect, NumberField, Segmented, TextField } from './controls';
import { BROWSER_NOTIFICATIONS_WORDS, BrowserNotificationsRow } from './notifications-section';
import { AppearancePreview, TerminalPreview } from './previews';
import { PROVIDERS_WORDS, ProvidersSection } from './providers-section';
import { Group, Row, type RowReset } from './settings-group';
import { SidebarEditor } from './sidebar-editor';
import { SlotSection } from './slot-section';
import { WordsEditor } from './words-editor';

const WORDS = { on: SETTINGS.on, off: SETTINGS.off, none: '—' };

/** A setting's definition by key; every key of AppSettings has one. */
function defOf(key: keyof AppSettings): SettingDefinition {
  const def = REGISTRY.find((s) => s.key === key);
  if (!def) throw new Error(`no setting ${key}`);
  return def;
}

const choiceOf = (key: keyof AppSettings) => defOf(key) as ChoiceSettingDefinition;
const groupOf = (id: SettingGroupId) => SETTING_GROUPS.find((g) => g.id === id);
const defsOf = (id: SettingGroupId) => REGISTRY.filter((s) => s.group === id);

/** What every row needs: the settings, how to change and reset them, and the search. */
interface Ctx {
  settings: AppSettings;
  save: (change: Partial<AppSettings>, done: string) => void;
  reset: (keys: string[], done: string) => void;
  query: string;
}

/** Decorations of a choice's options: an icon before the label, or in its place. */
type Decor = Record<string, { icon: ReactNode; iconOnly?: boolean; iconOnPhone?: boolean }>;

const THEME_ICONS: Decor = {
  light: { icon: <Sun aria-hidden="true" /> },
  system: { icon: <Monitor aria-hidden="true" /> },
  dark: { icon: <Moon aria-hidden="true" /> },
};
const swatch = (value: string) => (
  <span
    aria-hidden="true"
    data-swatch={value}
    className="accent-swatch size-3 shrink-0 rounded-full"
  />
);
const ACCENT_SWATCHES: Decor = Object.fromEntries(
  choiceOf('accent').options.map((o) => [o.value, { icon: swatch(o.value), iconOnPhone: true }]),
);
/** Text size as a letter at each size (rem, so each grows with the setting itself). */
const TEXT_GLYPHS: Decor = Object.fromEntries(
  (['0.75rem', '0.875rem', '1rem', '1.125rem', '1.3125rem'] as const).map((size, i) => [
    choiceOf('textSize').options[i]?.value ?? '',
    {
      icon: (
        <span aria-hidden="true" className="font-semibold leading-none" style={{ fontSize: size }}>
          A
        </span>
      ),
      iconOnly: true,
    },
  ]),
);
const TERMINAL_SWATCHES: Decor = Object.fromEntries(
  choiceOf('terminalTheme').options.map((o) => [
    o.value,
    {
      icon: (
        <span
          aria-hidden="true"
          data-swatch={o.value}
          className="term-swatch grid h-4 w-6 shrink-0 place-items-center rounded font-mono text-[0.5625rem] leading-none"
        >
          A
        </span>
      ),
    },
  ]),
);

/** How a choice shows: a segmented control for a few short options, else a select. */
function ChoiceControl({
  def,
  value,
  onChange,
  decor,
  id,
}: {
  def: ChoiceSettingDefinition;
  value: string;
  onChange: (value: string) => void;
  decor?: Decor;
  id: string;
}) {
  const options: Choice<string>[] = def.options.map((o) => ({
    value: o.value,
    label: o.label,
    icon: decor?.[o.value]?.icon,
    iconOnly: decor?.[o.value]?.iconOnly,
    iconOnPhone: decor?.[o.value]?.iconOnPhone,
  }));
  const short =
    options.length <= 5 &&
    (options.every((o) => o.iconOnly) ||
      (options.length <= 4 && options.reduce((n, o) => n + o.label.length, 0) <= 32));
  return short ? (
    <Segmented label={def.label} value={value} options={options} onChange={onChange} />
  ) : (
    <ChoiceSelect id={id} label={def.label} value={value} options={options} onChange={onChange} />
  );
}

/**
 * One setting of the registry as a row: its control by type (or `children`), saved on change,
 * with its way back to the default while it differs, left out when the search does not find it.
 */
function Setting({
  ctx,
  setting,
  decor,
  disabled,
  title,
  description,
  children,
}: {
  ctx: Ctx;
  setting: keyof AppSettings;
  decor?: Decor;
  disabled?: boolean;
  title?: string;
  description?: ReactNode;
  children?: (id: string) => ReactNode;
}) {
  const id = useId();
  const def = defOf(setting);
  const value = settingValue(ctx.settings, def);
  const change = (next: unknown) =>
    ctx.save(
      { [def.key]: next } as Partial<AppSettings>,
      SETTINGS.saved(def.label, valueText(def, next, WORDS)),
    );
  const reset: RowReset | null = isChanged(def, value)
    ? {
        setting: def.label,
        to: valueText(def, def.default, WORDS),
        onReset: () => ctx.reset([def.key], SETTINGS.resetDone(def.label)),
      }
    : null;

  let control: ReactNode = children?.(id) ?? null;
  if (!children) {
    if (def.type === 'choice') {
      control = (
        <ChoiceControl id={id} def={def} value={String(value)} onChange={change} decor={decor} />
      );
    } else if (def.type === 'boolean') {
      control = (
        <Switch id={id} checked={value === true} disabled={disabled} onCheckedChange={change} />
      );
    } else if (def.type === 'number' && def.nullable !== undefined) {
      const on = value !== null;
      control = (
        <div className="flex items-center gap-4">
          <Switch
            aria-label={def.label}
            checked={on}
            onCheckedChange={(next) => change(next ? 30 : null)}
          />
          <NumberField
            id={id}
            def={def}
            label={def.label}
            value={typeof value === 'number' ? value : 30}
            disabled={!on}
            onSave={change}
          />
        </div>
      );
    } else if (def.type === 'number') {
      control = (
        <NumberField
          id={id}
          def={def}
          value={typeof value === 'number' ? value : Number(def.default)}
          disabled={disabled}
          onSave={change}
        />
      );
    } else if (def.type === 'list') {
      control = <span className="text-muted-foreground">{valueText(def, value, WORDS)}</span>;
    } else if (def.type === 'text') {
      control = (
        <TextField
          id={id}
          def={def}
          value={String(value ?? '')}
          disabled={disabled}
          onSave={change}
        />
      );
    }
  }
  const labelled = def.type === 'number' || def.type === 'text' || def.type === 'boolean';
  return (
    <Row
      title={title ?? def.label}
      description={description ?? def.description}
      htmlFor={labelled ? id : undefined}
      reset={reset}
      hidden={!matches(def, ctx.query)}
    >
      {control}
    </Row>
  );
}

/** Every setting of a group back to its default, after a confirmation that lists them. */
function GroupReset({
  ctx,
  group,
  defs,
}: {
  ctx: Ctx;
  group: string;
  defs: readonly SettingDefinition[];
}) {
  const changed = changedOf(defs, ctx.settings);
  if (changed.length === 0) return null;
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="w-fit"
          aria-label={SETTINGS.resetAllLabel(group)}
        >
          {SETTINGS.resetAll}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{SETTINGS.resetAllTitle(group)}</AlertDialogTitle>
          <AlertDialogDescription>{SETTINGS.resetAllBody}</AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="grid gap-1 text-sm">
          {changed.map((def) => (
            <li key={def.key} className="flex flex-wrap justify-between gap-x-4">
              <span className="font-medium">{def.label}</span>
              <span className="text-muted-foreground">{valueText(def, def.default, WORDS)}</span>
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel>{SETTINGS.keep}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() =>
              ctx.reset(
                changed.map((d) => d.key),
                SETTINGS.resetAllDone(group),
              )
            }
          >
            {SETTINGS.resetAll}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * The settings this page places by hand, with their own decorations or controls. Any other
 * setting of a group (one added to the registry later) follows them, drawn by its type.
 */
const PLACED = new Set<string>([
  'theme',
  'accent',
  'glass',
  'uiDensity',
  'textSize',
  'reduceMotion',
  'terminalFont',
  'terminalFontName',
  'terminalFontSize',
  'terminalLineHeight',
  'terminalCursor',
  'terminalCursorBlink',
  'terminalScrollback',
  'terminalTheme',
  'startPage',
  'sidebarOrder',
  'sidebarHidden',
  'defaultView',
  'boardSort',
  'density',
  'hiddenProjects',
  'sessionsGroup',
  'sessionsOrder',
  'sessionDefaultView',
  'autoAccept',
  'autoAcceptWaitSeconds',
  'autoAcceptSessions',
  'autoAcceptNever',
  'sessionNotifications',
  'sessionEagerResume',
  'sessionSleepAfterHours',
  'sessionRestartWithinHours',
  'sessionContinueAfterRestart',
  'sessionArchiveAfterDays',
  'trashRetentionDays',
  'videoRetentionDays',
  'todoExpiryDays',
  'skillsTrashDays',
  'inboxMuted',
  'inboxToasts',
  'inboxKeepDays',
  'compactReminders',
  'compactRemindAt',
  'compactRemindEvery',
  'compactContinue',
  'compactHandoffDir',
]);

/**
 * The groups `Groups` lays out itself; every other group of the registry follows them, drawn by
 * type. A group laid out by hand and missing here shows twice, which the settings e2e spec catches.
 */
const LAID_OUT = new Set<SettingGroupId>([
  'appearance',
  'terminal',
  'layout',
  'board',
  'sessions',
  'inbox',
  'compaction',
  'usage',
  'retention',
  'permissions',
]);

/** A group of the registry: its title, description, aside and Reset all; hidden when nothing in it matches. */
function RegistryGroup({
  ctx,
  id,
  aside,
  extra = '',
  children,
}: {
  ctx: Ctx;
  id: SettingGroupId;
  aside?: ReactNode;
  /** Words of the rows in it that are not settings, for the search. */
  extra?: string;
  children?: ReactNode;
}) {
  const group = groupOf(id);
  const defs = defsOf(id);
  if (!group) return null;
  const found = defs.some((d) => matches(d, ctx.query)) || matchesText(extra, ctx.query);
  return (
    <Group
      title={group.label}
      description={group.description}
      hidden={!found}
      aside={
        <>
          {aside}
          <GroupReset ctx={ctx} group={group.label} defs={defs} />
        </>
      }
    >
      {children}
      {defs
        .filter((d) => !PLACED.has(d.key))
        .map((d) => (
          <Setting key={d.key} ctx={ctx} setting={d.key} />
        ))}
    </Group>
  );
}

/** `query`: the search it opens with (a link to one setting); a new one replaces what was typed. */
export function SettingsPage({ query: given = '' }: { query?: string }) {
  useDocumentTitle(SETTINGS_PAGE);
  const settings = useQuery(settingsQuery).data?.settings;
  const projects = useQuery(projectsQuery).data?.projects;
  const patch = usePatchSettings();
  const resetting = useResetSettings();
  const [search, setSearch] = useState(given);
  const [givenSeen, setGivenSeen] = useState(given);
  if (givenSeen !== given) {
    setGivenSeen(given);
    setSearch(given);
  }
  const query = useDeferredValue(search.trim());
  const searchId = useId();

  // Every change saves at once and says so; one toast at a time (the newest replaces it).
  const save = (change: Partial<AppSettings>, done: string) =>
    patch.mutate(change, {
      onSuccess: () => toast.success(done, { id: 'settings-saved' }),
      onError: (error) =>
        toast.error(SETTINGS.notSaved, { id: 'settings-saved', description: error.message }),
    });
  const reset = (keys: string[], done: string) =>
    resetting.mutate(
      { keys },
      {
        onSuccess: () => toast.success(done, { id: 'settings-saved' }),
        onError: (error) =>
          toast.error(SETTINGS.notSaved, { id: 'settings-saved', description: error.message }),
      },
    );

  const anything =
    !query ||
    REGISTRY.some((d) => matches(d, query)) ||
    [BROWSER_NOTIFICATIONS_WORDS, SLOT_WORDS, PROVIDERS_WORDS].some((w) => matchesText(w, query));

  return (
    <PageFrame crumb={SETTINGS_PAGE} underBoard={false}>
      <PageTitle>{SETTINGS_PAGE}</PageTitle>
      <p className="mt-1 text-muted-foreground">{SETTINGS.lead}</p>
      <div className="relative mt-5 max-w-md">
        <Label htmlFor={searchId} className="sr-only">
          {SETTINGS.searchLabel}
        </Label>
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          id={searchId}
          type="search"
          value={search}
          placeholder={SETTINGS.search}
          autoComplete="off"
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && search) {
              event.stopPropagation();
              setSearch('');
            }
          }}
          className="h-9 bg-card pr-9 pl-9"
        />
        {search && (
          <Button
            variant="ghost"
            size="icon"
            aria-label={SETTINGS.clearSearch}
            onClick={() => setSearch('')}
            className="absolute top-1/2 right-1 size-7 -translate-y-1/2"
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </div>
      {!settings ? (
        <div role="status" aria-label={SETTINGS.loading} className="mt-6 grid max-w-6xl gap-3">
          <Skeleton className="h-32 rounded-2xl" />
          <Skeleton className="h-40 rounded-2xl" />
        </div>
      ) : (
        <div className="mt-6 max-w-6xl">
          {!anything && (
            <p role="status" className="px-1 py-6 text-muted-foreground">
              {SETTINGS.noMatch(query)}
            </p>
          )}
          <Groups ctx={{ settings, save, reset, query }} projects={projects} />
        </div>
      )}
    </PageFrame>
  );
}

const SLOT_WORDS = `${SLOT.settingsTitle} ${SLOT.settingsAbout} ${SLOT.countSetting}`;

function Groups({
  ctx,
  projects,
}: {
  ctx: Ctx;
  projects: ProjectsResponse['projects'] | undefined;
}) {
  const { settings, query } = ctx;
  const sidebarLabel = (item: SidebarItem) => choiceLabel(defOf('sidebarOrder'), item) ?? item;
  const order = sidebarOrder(settings.sidebarOrder);
  const hidden = settings.sidebarHidden ?? [];
  const orderDef = defOf('sidebarOrder');
  const hiddenDef = defOf('sidebarHidden');
  const sidebarChanged =
    isChanged(orderDef, settingValue(settings, orderDef)) ||
    isChanged(hiddenDef, settingValue(settings, hiddenDef));

  const view = parseDefaultView(settings.defaultView);
  const setView = (next: Partial<BoardView>) => {
    const word = defaultViewWord({ ...view, ...next });
    ctx.save(
      { defaultView: word },
      SETTINGS.saved(defOf('defaultView').label, valueText(defOf('defaultView'), word, WORDS)),
    );
  };
  const viewDef = defOf('defaultView');
  const shownProjects = new Set(settings.hiddenProjects);
  const projectsDef = defOf('hiddenProjects');
  const mutedDef = defOf('inboxMuted');
  const neverDef = defOf('autoAcceptNever');

  return (
    <>
      <RegistryGroup ctx={ctx} id="appearance" aside={<AppearancePreview />}>
        <Setting ctx={ctx} setting="theme" decor={THEME_ICONS} />
        <Setting ctx={ctx} setting="accent" decor={ACCENT_SWATCHES} />
        <Setting ctx={ctx} setting="glass" />
        <Setting ctx={ctx} setting="uiDensity" />
        <Setting ctx={ctx} setting="textSize" decor={TEXT_GLYPHS} />
        <Setting ctx={ctx} setting="reduceMotion" />
      </RegistryGroup>

      <RegistryGroup ctx={ctx} id="terminal" aside={<TerminalPreview settings={settings} />}>
        <Setting ctx={ctx} setting="terminalFont" />
        <Setting
          ctx={ctx}
          setting="terminalFontName"
          disabled={(settings.terminalFont ?? 'system') !== 'custom'}
        />
        <Setting ctx={ctx} setting="terminalFontSize" />
        <Setting ctx={ctx} setting="terminalLineHeight" />
        <Setting ctx={ctx} setting="terminalCursor" />
        <Setting ctx={ctx} setting="terminalCursorBlink" />
        <Setting ctx={ctx} setting="terminalScrollback" />
        <Setting ctx={ctx} setting="terminalTheme" decor={TERMINAL_SWATCHES} />
      </RegistryGroup>

      <RegistryGroup ctx={ctx} id="layout" extra={`${SETTINGS.sidebar} ${SETTINGS.sidebarAbout}`}>
        <Setting ctx={ctx} setting="startPage" />
        <Row
          title={SETTINGS.sidebar}
          description={
            <>
              {orderDef.description} {SETTINGS.sidebarAbout}
            </>
          }
          wide
          hidden={
            !(
              matches(orderDef, query) ||
              matches(hiddenDef, query) ||
              matchesText(SETTINGS.sidebar, query)
            )
          }
          reset={
            sidebarChanged
              ? {
                  setting: SETTINGS.sidebar,
                  to: SETTINGS.sidebarUsual,
                  onReset: () =>
                    ctx.reset([orderDef.key, hiddenDef.key], SETTINGS.resetDone(SETTINGS.sidebar)),
                }
              : null
          }
        >
          <SidebarEditor
            order={order}
            hidden={hidden}
            labelOf={sidebarLabel}
            onOrder={(next, moved, place, of) =>
              ctx.save(
                { sidebarOrder: next },
                SETTINGS.sidebarMoved(sidebarLabel(moved), place, of),
              )
            }
            onHidden={(item, shown) => {
              const next = shown ? hidden.filter((h) => h !== item) : [...hidden, item];
              ctx.save(
                { sidebarHidden: next },
                SETTINGS.saved(sidebarLabel(item), shown ? SETTINGS.on : SETTINGS.off),
              );
            }}
          />
        </Row>
      </RegistryGroup>

      <RegistryGroup ctx={ctx} id="board" extra={`${GROUP_BY} ${projectsDef.label}`}>
        <Setting ctx={ctx} setting="defaultView">
          {() => (
            <Segmented
              label={viewDef.label}
              value={view.layout}
              onChange={(layout) => setView({ layout })}
              options={(['board', 'columns', 'list'] as const).map((value) => ({
                value,
                label: LAYOUT_LABEL[value],
              }))}
            />
          )}
        </Setting>
        <Row
          title={GROUP_BY}
          description={SETTINGS.groupByAbout}
          hidden={!(matches(viewDef, query) || matchesText(GROUP_BY, query))}
        >
          <Segmented
            label={GROUP_BY}
            value={view.group}
            onChange={(group) => setView({ group })}
            options={(['tickets', 'sessions'] as const).map((value) => ({
              value,
              label: GROUP_LABEL[value],
            }))}
          />
        </Row>
        <Setting ctx={ctx} setting="boardSort" />
        <Setting ctx={ctx} setting="density" />
        <Row
          title={projectsDef.label}
          description={SETTINGS.projectsAbout}
          wide
          hidden={!(matches(projectsDef, query) || matchesText(SETTINGS.projectsAbout, query))}
          reset={
            shownProjects.size > 0
              ? {
                  setting: projectsDef.label,
                  to: SETTINGS.everyProject,
                  onReset: () =>
                    ctx.reset([projectsDef.key], SETTINGS.resetDone(projectsDef.label)),
                }
              : null
          }
        >
          {!projects ? (
            <Skeleton className="h-5 w-48" />
          ) : projects.length === 0 ? (
            <p className="text-muted-foreground">{SETTINGS.projectsNone}</p>
          ) : (
            // Two columns on a wide screen; the lines between are the gaps over the border colour.
            <div className="grid gap-px overflow-hidden rounded-xl border bg-border xl:grid-cols-2 xl:[&>*:last-child:nth-child(odd)]:col-span-2">
              {projects.map((p) => (
                <ProjectRow
                  key={p.id}
                  name={p.name}
                  detail={`${SETTINGS.sessionsCount(p.sessions)}${p.repoPath ? ` · ${p.repoPath}` : ''}`}
                  shown={!shownProjects.has(p.id)}
                  onChange={(shown) => {
                    const next = new Set(shownProjects);
                    if (shown) next.delete(p.id);
                    else next.add(p.id);
                    ctx.save(
                      { hiddenProjects: [...next] },
                      shown ? SETTINGS.projectShown(p.name) : SETTINGS.projectHidden(p.name),
                    );
                  }}
                />
              ))}
            </div>
          )}
        </Row>
      </RegistryGroup>

      <RegistryGroup ctx={ctx} id="sessions" extra={BROWSER_NOTIFICATIONS_WORDS}>
        <Setting ctx={ctx} setting="sessionsGroup" />
        <Setting ctx={ctx} setting="sessionsOrder" />
        <Setting ctx={ctx} setting="sessionDefaultView" />
        <Setting ctx={ctx} setting="sessionNotifications" />
        <BrowserNotificationsRow hidden={!matchesText(BROWSER_NOTIFICATIONS_WORDS, query)} />
        <Setting ctx={ctx} setting="sessionSleepAfterHours" />
        <Setting ctx={ctx} setting="sessionArchiveAfterDays" />
        <Setting ctx={ctx} setting="sessionEagerResume" />
        <Setting ctx={ctx} setting="sessionRestartWithinHours" />
        <Setting ctx={ctx} setting="sessionContinueAfterRestart" />
      </RegistryGroup>

      <RegistryGroup ctx={ctx} id="inbox">
        <Row
          title={mutedDef.label}
          description={mutedDef.description}
          wide
          hidden={!matches(mutedDef, query)}
          reset={
            isChanged(mutedDef, settingValue(settings, mutedDef))
              ? {
                  setting: mutedDef.label,
                  to: valueText(mutedDef, mutedDef.default, WORDS),
                  onReset: () => ctx.reset([mutedDef.key], SETTINGS.resetDone(mutedDef.label)),
                }
              : null
          }
        >
          <InboxKindsEditor
            muted={settings.inboxMuted ?? []}
            onChange={(next, kind, on) =>
              ctx.save(
                { inboxMuted: next },
                SETTINGS.saved(
                  choiceLabel(mutedDef, kind) ?? kind,
                  on ? SETTINGS.on : SETTINGS.off,
                ),
              )
            }
          />
        </Row>
        <Setting ctx={ctx} setting="inboxToasts" />
        <Setting ctx={ctx} setting="inboxKeepDays" />
      </RegistryGroup>

      <RegistryGroup ctx={ctx} id="compaction">
        <Setting ctx={ctx} setting="compactReminders" />
        <Setting ctx={ctx} setting="compactRemindAt" />
        <Setting ctx={ctx} setting="compactRemindEvery" />
        <Setting ctx={ctx} setting="compactContinue" />
        <Setting ctx={ctx} setting="compactHandoffDir" />
      </RegistryGroup>

      <RegistryGroup ctx={ctx} id="usage">
        <Setting ctx={ctx} setting="usageFlag" />
        <Setting ctx={ctx} setting="usageFlagFloorUsd" />
        <Setting ctx={ctx} setting="usageShowCost" />
        <Setting ctx={ctx} setting="usageSessionKeepDays" />
        <Setting ctx={ctx} setting="usageDayKeepDays" />
      </RegistryGroup>

      <div hidden={!matchesText(SLOT_WORDS, query)}>
        <SlotSection />
      </div>

      <div hidden={!matchesText(PROVIDERS_WORDS, query)}>
        <ProvidersSection />
      </div>

      <RegistryGroup
        ctx={ctx}
        id="permissions"
        extra={`${SETTINGS.autoAcceptWarning} ${SETTINGS.neverBuiltIn} ${NEVER_ACCEPT.map((n) => n.label).join(' ')}`}
      >
        <p
          role="note"
          data-auto-accept-warning=""
          className="mx-5 mt-4 rounded-xl bg-waiting-wash px-3.5 py-2.5 text-sm text-waiting-ink"
        >
          {SETTINGS.autoAcceptWarning}
        </p>
        <Setting ctx={ctx} setting="autoAccept" />
        <Setting ctx={ctx} setting="autoAcceptWaitSeconds" />
        <Setting ctx={ctx} setting="autoAcceptSessions" />
        <Row
          title={SETTINGS.neverBuiltIn}
          description={SETTINGS.neverBuiltInAbout}
          wide
          hidden={
            !matchesText(
              `${SETTINGS.neverBuiltIn} ${NEVER_ACCEPT.map((n) => n.label).join(' ')}`,
              query,
            )
          }
        >
          <ul className="grid list-disc gap-1 pl-5 text-sm">
            {NEVER_ACCEPT.map((n) => (
              <li key={n.id}>{n.label}</li>
            ))}
          </ul>
        </Row>
        <Setting ctx={ctx} setting="autoAcceptNever">
          {(id) => (
            <WordsEditor
              id={id}
              label={neverDef.label}
              words={settings.autoAcceptNever ?? []}
              max={neverDef.type === 'list' ? neverDef.maxItems : 50}
              onChange={(next, word, added) =>
                ctx.save(
                  { autoAcceptNever: next },
                  added ? SETTINGS.wordAdded(word) : SETTINGS.wordRemoved(word),
                )
              }
            />
          )}
        </Setting>
      </RegistryGroup>

      <RegistryGroup ctx={ctx} id="retention">
        <Setting ctx={ctx} setting="trashRetentionDays" />
        <Setting ctx={ctx} setting="videoRetentionDays" />
        <Setting ctx={ctx} setting="todoExpiryDays" />
        <Setting ctx={ctx} setting="skillsTrashDays" />
      </RegistryGroup>

      {SETTING_GROUPS.filter((g) => !LAID_OUT.has(g.id)).map((g) => (
        <RegistryGroup key={g.id} ctx={ctx} id={g.id} />
      ))}
    </>
  );
}

const choiceLabel = (def: SettingDefinition, value: string): string | undefined =>
  'options' in def ? def.options?.find((o) => o.value === value)?.label : undefined;

function ProjectRow({
  name,
  detail,
  shown,
  onChange,
}: {
  name: string;
  detail: string;
  shown: boolean;
  onChange: (shown: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4 bg-card px-4 py-3">
      <div className="min-w-0">
        <Label htmlFor={id} className="font-medium">
          {name}
        </Label>
        <p className="truncate text-muted-foreground text-xs">{detail}</p>
      </div>
      <Switch
        id={id}
        checked={shown}
        onCheckedChange={onChange}
        aria-label={SETTINGS.showProject(name)}
      />
    </div>
  );
}
