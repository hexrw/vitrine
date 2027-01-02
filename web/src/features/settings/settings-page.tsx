// The Settings page: every setting of the registry (src/shared/settings-registry.ts) in its group,
// each saved on change and shown at once on this page and in every open tab, a search over their
// names and descriptions, a way back to the default per setting and per group, and the parts
// that are not settings of the server (this browser's notifications, the heavy slot, the
// providers). A group of the registry this page does not lay out itself follows the others,
// its settings drawn by their type, so a new group shows without a change here.
import type { DesktopProgram } from '@shared/desktop-programs';
import { NEVER_ACCEPT } from '@shared/never-accept';
import { LANGUAGE_PATTERN, SETTINGS as REGISTRY, SETTING_GROUPS } from '@shared/settings-registry';
import { CAPTURE_SHORTCUT, PANEL_SHORTCUT, shortcutWords } from '@shared/shortcut';
import { FOLDER_PATTERN, SDK_ABOUT, START_OPTION_SETTINGS } from '@shared/start-options';
import type {
  AppSettings,
  ChoiceSettingDefinition,
  ProjectsResponse,
  SettingDefinition,
  SettingGroupId,
  SidebarItem,
} from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useRouter } from '@tanstack/react-router';
import { Monitor, Moon, Search, Sun, X } from 'lucide-react';
import {
  Fragment,
  type ReactNode,
  useDeferredValue,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import { startOptionsQuery } from '@/api/hosted';
import { usePatchSettings } from '@/api/mutations';
import { projectsQuery, settingsQuery } from '@/api/queries';
import { keepAwakeQuery, machineQuery, useResetSettings } from '@/api/settings';
import { BarBack } from '@/components/bar-back';
import { Explain, type Explained } from '@/components/explain';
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
import { toastFailure } from '@/features/errors/toast-failure';
import { InboxKindsEditor } from '@/features/inbox/inbox-kinds-editor';
import { LeftWaiting, MutedSessions } from '@/features/inbox/muted-sessions';
import { useRightAwaySwitch } from '@/features/master/right-away-switch';
import { useOfferActions } from '@/features/palette/page-actions';
import { isPairedDevice, macOnlyHere, onlyOnMac } from '@/features/remote/caller';
import { OnMac } from '@/features/remote/on-mac';
import { useProgramsHere } from '@/features/session/use-open-with';
import { useShortcuts } from '@/features/shortcuts/registry';
import { useShellPermission } from '@/features/terminal/notify-store';
import { onPageScroll, pageAtEnd } from '@/hooks/page-scroll';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useMode } from '@/hooks/use-mode';
import { useNow } from '@/hooks/use-now';
import { usePhoneLayout } from '@/hooks/use-phone';
import { COMPOSIO_PALETTE } from '@/lib/composio';
import { GROUP_BY, GROUP_LABEL, LAYOUT_LABEL } from '@/lib/glossary';
import { HOOKS } from '@/lib/glossary-chat';
import { COMPOSIO, COMPOSIO_APPS } from '@/lib/glossary-composio';
import { COMPUTERS, COMPUTERS_WORDS } from '@/lib/glossary-computers';
import { INBOX_KIND_CHOICE } from '@/lib/glossary-inbox';
import { MODE } from '@/lib/glossary-mode';
import { REMOTE, REMOTE_WORDS } from '@/lib/glossary-remote';
import {
  KEEP_MAC_AWAKE,
  SETTINGS,
  SETTINGS_PAGE,
  SHORTCUT_FIELD,
  THIS_COMPUTER,
} from '@/lib/glossary-settings';
import { SLOT } from '@/lib/glossary-terminal';
import { KEEP_MAC_AWAKE_ANCHOR, keepAwakeExplained, keepAwakeLine } from '@/lib/keep-awake';
import { machineLine } from '@/lib/machine';
import { type ModeContext, partShows, settingShows, settingsGroupShows } from '@/lib/modes';
import { optionsHere } from '@/lib/open-with';
import type { SettingsSearch } from '@/lib/route-search';
import { type BoardView, defaultViewWord, parseDefaultView } from '@/lib/search';
import {
  anchorOf,
  CHANGED_ENTRY,
  changedOf,
  currentGroup,
  groupOn,
  inIndexOrder,
  isChanged,
  matches,
  matchesRow,
  matchesText,
  pageGroups,
  rowsOf,
  searchedGroups,
  sectionsOf,
  sectionTitles,
  settingValue,
  stepGroup,
  valueText,
} from '@/lib/settings-page';
import { sidebarOrder } from '@/lib/sidebar';
import { startNote } from '@/lib/start-options';
import { cn } from '@/lib/utils';
import { OWN_MODE_WORDS, OwnModeRow } from '../mode/own-mode-row';
import { onMac } from '../shortcuts/keys-view';
import { CHAT_HOOKS_WORDS, ChatHooksSection } from './chat-hooks-section';
import { ComposioEntry } from './composio-entry';
import { ComputersSection } from './computers-section';
import { type Choice, ChoiceSelect, NumberField, Segmented, TextField } from './controls';
import { DesktopNoticesLine } from './desktop-notices';
import { focusGroup, GroupIndex, GroupList, jumpToGroup, showMatch } from './group-index';
import { HERDR_WORDS, HerdrImportRow, useHerdrInstalled } from './herdr-row';
import { KeepAwakeUntil } from './keep-awake-until';
import { NeverRunEditor } from './never-run-editor';
import {
  BROWSER_NOTIFICATIONS_WORDS,
  BrowserNotificationsRow,
  NoticeKindRows,
  PHONE_NOTIFICATIONS_WORDS,
  PhoneNotificationsRow,
  TEST_NOTIFICATION_WORDS,
  TestNotificationRow,
} from './notifications-section';
import { AppearancePreview, TerminalPreview } from './previews';
import { PROVIDERS_TITLE, PROVIDERS_WORDS, ProvidersSection } from './providers-section';
import { RemoteSection } from './remote-section';
import { SAVED_ACTIONS_WORDS, SavedActions } from './saved-actions';
import { SESSION_DAEMON_WORDS, SessionDaemonRow } from './session-daemon-row';
import {
  Group,
  GroupSections,
  OnlyChanged,
  Row,
  type RowReset,
  SearchedFor,
} from './settings-group';
import { ShortcutField } from './shortcut-field';
import { SidebarEditor } from './sidebar-editor';
import { SLOT_WORDS, SlotSection } from './slot-section';
import { SYSTEM_RULES_WORDS, SystemRules } from './system-rules';
import { UNINSTALL_WORDS, UninstallRow } from './uninstall-row';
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
const defsOf = (id: SettingGroupId) => rowsOf(REGISTRY.filter((s) => s.group === id));

/**
 * A group's settings on the page and those the simple mode leaves to More in Advanced mode: none
 * while the page is searched, nor one changed from its default (lib/modes.ts SIMPLE_SETTINGS).
 */
function defsShown(
  id: SettingGroupId,
  settings: AppSettings,
  query: string,
  modes: ModeContext,
): { defs: SettingDefinition[]; more: SettingDefinition[] } {
  const changed = (d: SettingDefinition) => isChanged(d, settingValue(settings, d));
  const stands = (d: SettingDefinition) =>
    query !== '' ||
    settingShows(id, d.key, modes) ||
    changed(d) ||
    // Its row holds the other's, which has none of its own.
    (d.key === 'keepMacAwake' && KEEP_AWAKE_CONDITIONS.some((key) => changed(defOf(key))));
  const all = defsOf(id);
  return { defs: all.filter(stands), more: all.filter((d) => !stands(d)) };
}

/** What every row needs: the settings, how to change and reset them, and the search. */
interface Ctx {
  settings: AppSettings;
  /** `done` is said once it is saved; null where the control shows it by itself. */
  save: (change: Partial<AppSettings>, done: string | null) => void;
  reset: (keys: string[], done: string) => void;
  query: string;
  /** Words of rows that show only on some machines (herdr's import), by group. */
  extra: Partial<Record<string, readonly string[]>>;
  /** herdr is on this machine: its import's row shows; `open`: its dialog opens at once. */
  herdr: { installed: boolean; open: boolean; onOpened: () => void };
  /** The address asked for Connections' Add buttons (the palette's Add a connection). */
  connection: { open: boolean; onOpened: () => void };
  /** The palette's Connect an app: Composio's dialog opens at once. */
  composioConnect: { open: boolean; onOpened: () => void };
  /** The one group shown while nothing is searched; null for a phone's list of groups. */
  group: string | null;
  /** The mode on this screen: which groups show (lib/modes.ts SETTINGS_GROUPS). */
  modes: ModeContext;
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
          className="term-swatch grid h-4 w-6 shrink-0 place-items-center rounded font-mono text-xs leading-none"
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
  here,
}: {
  def: ChoiceSettingDefinition;
  value: string;
  onChange: (value: string) => void;
  decor?: Decor;
  id: string;
  /** The programs on this computer, for a setting that chooses one. */
  here?: readonly DesktopProgram[];
}) {
  const options: Choice<string>[] = optionsHere(def.options, here, value).map((o) => ({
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
  ownReset = false,
  placeholder,
  here,
  explain,
  children,
}: {
  ctx: Ctx;
  setting: keyof AppSettings;
  decor?: Decor;
  disabled?: boolean;
  title?: string;
  description?: ReactNode;
  /** Its control has a reset of its own. */
  ownReset?: boolean;
  /** An example in a text's empty field. */
  placeholder?: string;
  /** The programs on this computer, for a setting that chooses one. */
  here?: readonly DesktopProgram[];
  /** What it does, does not do and costs: over the control and behind an "i" beside it. */
  explain?: Explained;
  children?: (id: string) => ReactNode;
}) {
  const id = useId();
  const def = defOf(setting);
  const value = settingValue(ctx.settings, def);
  const change = (next: unknown) =>
    ctx.save(
      { [def.key]: next } as Partial<AppSettings>,
      // A switch and a choice show what they are now; a number and a text do not say they were kept.
      def.type === 'boolean' || def.type === 'choice'
        ? null
        : SETTINGS.saved(def.label, valueText(def, next, WORDS)),
    );
  const reset: RowReset | null = isChanged(def, value)
    ? {
        setting: def.label,
        to: valueText(def, def.default, WORDS),
        list: def.type === 'list',
        onReset: () => ctx.reset([def.key], SETTINGS.resetDone(def.label)),
      }
    : null;

  // On a paired device a Mac-only setting shows its value, read-only (remote access).
  const macOnly = macOnlyHere(setting);
  let control: ReactNode = macOnly ? null : (children?.(id) ?? null);
  if (macOnly) {
    control = (
      <span className="text-muted-foreground" data-only-on-mac>
        {valueText(def, value, WORDS)} · {REMOTE.onlyOnMac}
      </span>
    );
  } else if (!children) {
    if (def.type === 'choice') {
      control = (
        <ChoiceControl
          id={id}
          def={def}
          value={String(value)}
          onChange={change}
          decor={decor}
          here={here}
        />
      );
    } else if (def.type === 'boolean' && def.names) {
      // Two sides with names of their own: a choice of the two, not a switch.
      control = (
        <Segmented
          label={def.label}
          value={value === true ? 'on' : 'off'}
          options={[
            { value: 'off', label: def.names.off },
            { value: 'on', label: def.names.on },
          ]}
          onChange={(next) => change(next === 'on')}
        />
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
          placeholder={placeholder}
          disabled={disabled}
          onSave={change}
        />
      );
    }
  }
  if (explain) {
    control = (
      <Explain name={title ?? def.label} says={explain}>
        {control}
      </Explain>
    );
  }
  const labelled =
    def.type === 'number' || def.type === 'text' || (def.type === 'boolean' && !def.names);
  return (
    <Row
      settings={def.key}
      title={title ?? def.label}
      description={description ?? def.description}
      htmlFor={labelled && !macOnly ? id : undefined}
      reset={macOnly || ownReset ? null : reset}
      changed={isChanged(def, value)}
      match={ctx.query !== '' && matches(def, ctx.query)}
      query={ctx.query}
      // A list with its editor takes the row's width, under its name.
      wide={def.type === 'list' && !!children && !macOnly}
    >
      {control}
    </Row>
  );
}

/** Keep this Mac awake's conditions, rows under its own. */
const KEEP_AWAKE_CONDITIONS = [
  'keepAwakeOnBattery',
  'keepAwakeBatteryFloor',
  'keepAwakeUntil',
  'keepAwakeLong',
] as const;

/**
 * Keep this Mac awake with its explanation, what it does now and why under it, and its conditions
 * (src/server/awake/, docs/remote.md "While the Mac sleeps"); Remote access's quiet line links here.
 * A condition shows once it counts, or while it is changed or searched for.
 */
function KeepMacAwakeRows({ ctx }: { ctx: Ctx }) {
  const state = useQuery(keepAwakeQuery).data?.keepAwake;
  const now = useNow();
  const choice = settingValue(ctx.settings, defOf('keepMacAwake'));
  const off = choice === 'off';
  const onBattery = ctx.settings.keepAwakeOnBattery === true;
  const withSessions = choice === 'sessions' || choice === 'both';
  const rests = (key: (typeof KEEP_AWAKE_CONDITIONS)[number], counts: boolean) =>
    !counts && ctx.query === '' && !isChanged(defOf(key), settingValue(ctx.settings, defOf(key)));
  return (
    <div id={KEEP_MAC_AWAKE_ANCHOR} className="scroll-mt-32">
      <Setting ctx={ctx} setting="keepMacAwake" explain={keepAwakeExplained(state, now)} />
      <p
        className={cn('px-3 pb-2 text-xs', off ? 'text-muted-foreground' : 'text-foreground')}
        role="status"
        data-keep-awake-state
      >
        {state ? keepAwakeLine(state, now) : KEEP_MAC_AWAKE.reading}
      </p>
      <div hidden={rests('keepAwakeOnBattery', !off)}>
        <Setting ctx={ctx} setting="keepAwakeOnBattery" disabled={off} />
      </div>
      <div hidden={rests('keepAwakeBatteryFloor', !off && onBattery)}>
        <Setting ctx={ctx} setting="keepAwakeBatteryFloor" disabled={off || !onBattery} />
      </div>
      <div hidden={rests('keepAwakeUntil', !off)}>
        <Setting ctx={ctx} setting="keepAwakeUntil">
          {(id) => (
            <KeepAwakeUntil
              id={id}
              label={defOf('keepAwakeUntil').label}
              value={ctx.settings.keepAwakeUntil ?? ''}
              onChange={(next) => ctx.save({ keepAwakeUntil: next }, null)}
            />
          )}
        </Setting>
      </div>
      <div hidden={rests('keepAwakeLong', withSessions)}>
        <Setting ctx={ctx} setting="keepAwakeLong" disabled={!withSessions} />
      </div>
    </div>
  );
}

/** This computer, and under it what was detected and whether you are at it now (docs/machine.md). */
function ThisComputerRow({ ctx }: { ctx: Ctx }) {
  const { data, isError } = useQuery(machineQuery);
  return (
    <div>
      <Setting ctx={ctx} setting="thisComputer" />
      <p className="px-3 pb-2 text-muted-foreground text-xs" data-machine-state>
        {data ? machineLine(data.machine) : isError ? THIS_COMPUTER.failed : THIS_COMPUTER.reading}
      </p>
    </div>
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
  // A paired device resets what it may change: a Mac-only one among them would refuse them all.
  const changed = changedOf(defs, ctx.settings).filter((def) => !macOnlyHere(def.key));
  if (changed.length === 0) return null;
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="w-fit lg:justify-self-end"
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

/** A folder the start options' default folders take (src/shared/start-options.ts). */
const startFolder = new RegExp(FOLDER_PATTERN);
const languageTag = new RegExp(LANGUAGE_PATTERN);

/**
 * The groups `Groups` lays out itself: groups of the registry and the page's own sections (`OWN`).
 * Every other group of the registry is drawn by type. The index lists them all from the same list
 * (`GROUPS`), in its headings' order (`inIndexOrder`).
 */
const LAID_OUT = [
  'mode',
  'appearance',
  'terminal',
  'layout',
  'board',
  'sessions',
  'inbox',
  'remote',
  'computers',
  'compaction',
  'usage',
  'slot',
  'providers',
  'composio',
  'chat-hooks',
  'permissions',
  'retention',
];
/** The page's own sections: their title, and each row's words, which the search finds them by. */
const OWN: Record<string, { label: string; words: readonly string[] }> = {
  slot: { label: SLOT.settingsTitle, words: SLOT_WORDS },
  providers: { label: PROVIDERS_TITLE, words: PROVIDERS_WORDS },
  'chat-hooks': { label: HOOKS.title, words: CHAT_HOOKS_WORDS },
  remote: { label: REMOTE.title, words: REMOTE_WORDS },
  computers: { label: COMPUTERS.title, words: COMPUTERS_WORDS },
};
const GROUPS = inIndexOrder(
  pageGroups(
    SETTING_GROUPS,
    LAID_OUT,
    Object.fromEntries(Object.entries(OWN).map(([id, own]) => [id, own.label])),
  ),
);
/** The page's last group (a registry group drawn by type): Uninstall is its last row. */
const LAST = GROUPS[GROUPS.length - 1]?.id;
/** The words of a registry group's rows that are not settings, row by row, for the search. */
const EXTRA: Partial<Record<string, readonly string[]>> = {
  mode: [OWN_MODE_WORDS],
  layout: [`${SETTINGS.sidebar} ${SETTINGS.sidebarAbout}`],
  board: [GROUP_BY, `${defOf('hiddenProjects').label} ${SETTINGS.projectsAbout}`],
  sessions: [SESSION_DAEMON_WORDS],
  notifications: [BROWSER_NOTIFICATIONS_WORDS, TEST_NOTIFICATION_WORDS],
  composio: [
    `${COMPOSIO.key} ${COMPOSIO.region} ${COMPOSIO_PALETTE.words} ${COMPOSIO_APPS.connectWords}`,
  ],
  desktop: [SAVED_ACTIONS_WORDS, SYSTEM_RULES_WORDS],
  permissions: [
    SETTINGS.autoAcceptWarning,
    `${SETTINGS.neverBuiltIn} ${NEVER_ACCEPT.map((n) => n.label).join(' ')}`,
  ],
};
if (LAST) EXTRA[LAST] = [...(EXTRA[LAST] ?? []), UNINSTALL_WORDS];

/**
 * Whether a search leaves a group, which wants all of its words in one row or in the group's own
 * name and description; `extra`: the words of rows not always shown.
 */
function groupFound(id: string, query: string, extra = EXTRA): boolean {
  const own = OWN[id];
  if (own) return matchesRow(own.words, query);
  const group = groupOf(id as SettingGroupId);
  return (
    matchesText(`${group?.label ?? ''} ${group?.description ?? ''}`, query) ||
    defsOf(id as SettingGroupId).some((d) => matches(d, query)) ||
    matchesRow(extra[id] ?? [], query)
  );
}

/** Whether a group is on the page: the mode shows it, and the search leaves it. */
const groupShown = (id: string, query: string, modes: ModeContext, extra = EXTRA): boolean =>
  settingsGroupShows(id, modes) && groupFound(id, query, extra);

/** A group's settings that differ from their defaults. */
const changedIn = (id: string, settings: AppSettings): number =>
  changedOf(defsOf(id as SettingGroupId), settings).length;

/**
 * Whether a group's section shows: every one the search finds, else the one the page is at, or
 * under Changed each that has a changed setting.
 */
const sectionShown = (ctx: Ctx, id: string): boolean =>
  groupShown(id, ctx.query, ctx.modes, ctx.extra) &&
  (ctx.query !== '' ||
    id === ctx.group ||
    (ctx.group === CHANGED_ENTRY && changedIn(id, ctx.settings) > 0));

/** Rows this page draws itself, by their setting. */
type SettingRows = Partial<Record<keyof AppSettings, ReactNode>>;

/**
 * A group of the registry: its title, description, aside and Reset all, then each of its settings
 * once, in the registry's order: by its type, or as `rows` says. A long group's stand in its
 * sections.
 */
function RegistryGroup({
  ctx,
  id,
  aside,
  rows = {},
  children,
  after,
}: {
  ctx: Ctx;
  id: SettingGroupId;
  aside?: ReactNode;
  /** What stands for a setting's own row; null: another setting's row holds it. */
  rows?: SettingRows;
  /** What stands before the settings. */
  children?: ReactNode;
  /** Rows after the settings. */
  after?: ReactNode;
}) {
  const group = groupOf(id);
  const { defs, more } = defsShown(id, ctx.settings, ctx.query, ctx.modes);
  if (!group) return null;
  const draw = (of: readonly SettingDefinition[]) =>
    of.map((d) => (
      <Fragment key={d.key}>
        {d.key in rows ? rows[d.key] : <Setting ctx={ctx} setting={d.key} />}
      </Fragment>
    ));
  const sections = sectionsOf(defs).map((section) => ({
    title: section.title,
    rows: draw(section.defs),
  }));
  const inSections = sections.length > 0;
  return (
    <Group
      title={group.label}
      description={group.description}
      anchor={anchorOf(id)}
      hidden={!sectionShown(ctx, id)}
      aside={
        <>
          {aside}
          <GroupReset
            ctx={ctx}
            group={group.label}
            defs={defs.filter((d) => !macOnlyHere(d.key))}
          />
        </>
      }
      sections={inSections && <GroupSections group={id} sections={sections} />}
    >
      {children}
      {!inSections && draw(defs)}
      {after}
      {more.length > 0 && <MoreInAdvanced id={id} sections={sectionTitles(more)} />}
    </Group>
  );
}

/** Under a long group in the simple mode: which sections Advanced mode adds to it, and the switch. */
function MoreInAdvanced({ id, sections }: { id: SettingGroupId; sections: readonly string[] }) {
  const { turn } = useMode();
  return (
    <div
      data-more-settings=""
      className="grouped-row flex min-h-(--group-row-h) flex-wrap items-center justify-between gap-x-6 gap-y-2 px-3 py-1.5"
    >
      <div className="min-w-0 flex-[1_1_18rem]">
        <p className="text-sm">{SETTINGS.moreInAdvanced}</p>
        <p className="text-muted-foreground text-xs">{sections.join(', ')}</p>
      </div>
      <Button
        variant="outline"
        size="sm"
        className="pointer-coarse:h-11"
        onClick={() => {
          turn(true);
          // The button goes with the row: the group's heading takes the focus.
          requestAnimationFrame(() => focusGroup(id));
        }}
      >
        {MODE.showAll}
      </Button>
    </div>
  );
}

/**
 * `query`: the search it opens with (a link to one setting); a new one replaces what was typed.
 * `group`: the one group it shows while nothing is searched, `onGroup` to show another (null: a
 * phone's list of groups).
 * `open`: what to open at once (the palette's herdr import; Connections' Add buttons), forgotten
 * by `onOpened`.
 */
export function SettingsPage({
  query: given = '',
  group: asked,
  onGroup,
  open,
  onOpened,
}: {
  query?: string;
  group: string | null;
  onGroup: (id: string | null) => void;
  open?: SettingsSearch['open'];
  onOpened?: () => void;
}) {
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
  const changedId = useId();

  // Every change saves at once and says so where its control does not; one toast at a time (the newest replaces it).
  const store = (change: Partial<AppSettings>, done: string | null) =>
    patch.mutate(change, {
      onSuccess: () => {
        if (done !== null) toast.success(done, { id: 'settings-saved' });
        // One that says an earlier change was not saved goes with the next that is.
        else toast.dismiss('settings-saved');
      },
      onError: (error) =>
        toastFailure(SETTINGS.notSaved, error, {
          id: 'settings-saved',
          retry: () => store(change, done),
        }),
    });
  // Act right away goes through the Master page's own function: on asks first, once a session.
  const rightAway = useRightAwaySwitch();
  const save = (change: Partial<AppSettings>, done: string | null) =>
    change.masterConfirm === undefined
      ? store(change, done)
      : rightAway.turn(change.masterConfirm === 'auto', () => store(change, done));
  const reset = (keys: string[], done: string) =>
    resetting.mutate(
      { keys },
      {
        onSuccess: () => toast.success(done, { id: 'settings-saved' }),
        onError: (error) =>
          toastFailure(SETTINGS.notSaved, error, {
            id: 'settings-saved',
            retry: () => reset(keys, done),
          }),
      },
    );

  // herdr's import shows only where herdr is on the machine; the search finds it there.
  const herdrInstalled = useHerdrInstalled();
  // So is the iPhone app's own row, in the app alone.
  const inPhoneApp = useShellPermission() !== undefined;
  const extra = {
    ...EXTRA,
    ...(herdrInstalled ? { sessions: [...(EXTRA.sessions ?? []), HERDR_WORDS] } : {}),
    ...(inPhoneApp
      ? { notifications: [...(EXTRA.notifications ?? []), PHONE_NOTIFICATIONS_WORDS] }
      : {}),
  };
  const herdr = {
    installed: herdrInstalled,
    open: open === 'herdr',
    onOpened: onOpened ?? (() => {}),
  };
  const connection = { open: open === 'connection', onOpened: onOpened ?? (() => {}) };
  const composioConnect = {
    open: open === 'composio-connect',
    onOpened: onOpened ?? (() => {}),
  };
  // The group index: the groups the search leaves, the one the page is at, a jump to one.
  const modes = useMode();
  const { shown, hidden } = searchedGroups(GROUPS, query, {
    finds: (id) => groupFound(id, query, extra),
    here: (id) => settingsGroupShows(id, modes.ctx),
    advanced: (id) => settingsGroupShows(id, { ...modes.ctx, mode: 'advanced' }),
  });
  const anything = !query || shown.length > 0 || hidden.length > 0;
  // One group at a time; a search shows the rows it finds in every group, and the index follows
  // the scroll.
  const phone = usePhoneLayout();
  const group = asked === CHANGED_ENTRY ? asked : groupOn(shown, asked, phone);
  const changed = settings ? shown.reduce((n, g) => n + changedIn(g.id, settings), 0) : 0;
  const [scrolledTo, choose] = useCurrentGroup(settings !== undefined, query);
  const current = query ? scrolledTo : group;
  // A phone's list of groups and its one group stand alone; else the index is beside or above.
  const indexed = !phone || query !== '';
  // On a phone, the name of the one group the page shows.
  const alone = indexed
    ? null
    : group === CHANGED_ENTRY
      ? SETTINGS.changed
      : (shown.find((g) => g.id === group)?.label ?? null);
  // The group the owner went to or came back from: the focus follows once it has drawn.
  const moved = useRef<{ to: string | null; from: string | null } | null>(null);
  // It was opened from a phone's list of groups, one step back in the history.
  const fromList = useRef(false);
  const go = (id: string | null) => {
    if (query && id !== null) {
      choose(id);
      jumpToGroup(id);
    } else if (id !== null && id === group) {
      focusGroup(id);
    } else {
      moved.current = { to: id, from: group };
      fromList.current = group === null;
      onGroup(id);
    }
  };
  // Back from a phone's group: the step the list took is undone, so the list is where it was left.
  const router = useRouter();
  const back = () => {
    if (!fromList.current) return go(null);
    fromList.current = false;
    moved.current = { to: null, from: group };
    router.history.back();
  };
  useEffect(() => {
    const move = moved.current;
    if (!move || move.to !== group) return;
    moved.current = null;
    if (group !== null) focusGroup(group);
    else document.querySelector<HTMLElement>(`[data-group-link="${move.from}"]`)?.focus();
  }, [group]);
  // A link to one setting: its row comes into view once, when the page has drawn.
  const drawn = settings !== undefined;
  const found = useRef<string | null>(null);
  useEffect(() => {
    const words = given.trim();
    if (!words) found.current = null;
    if (!drawn || !words || query !== words || found.current === words) return;
    const frame = requestAnimationFrame(() => {
      found.current = words;
      showMatch(words);
    });
    return () => cancelAnimationFrame(frame);
  }, [drawn, given, query]);
  const step = (by: number) => {
    const next = stepGroup(
      shown.map((g) => g.id),
      current,
      by,
    );
    if (next) go(next);
  };
  useShortcuts('settings', {
    'settings.nextGroup': () => step(1),
    'settings.prevGroup': () => step(-1),
  });
  useOfferActions({
    title: SETTINGS_PAGE,
    actions: [
      {
        id: 'settings.nextGroup',
        label: SETTINGS.nextGroup,
        hint: ']',
        disabled: null,
        run: () => step(1),
      },
      {
        id: 'settings.prevGroup',
        label: SETTINGS.prevGroup,
        hint: '[',
        disabled: null,
        run: () => step(-1),
      },
      ...shown.map((g) => ({
        id: `settings.group.${g.id}`,
        label: SETTINGS.goToGroup(g.label),
        hint: null,
        disabled: null,
        run: () => go(g.id),
      })),
    ],
  });

  return (
    <PageFrame
      crumb={SETTINGS_PAGE}
      underBoard={false}
      ground="grouped"
      // A phone's one group is a page of its own under Settings: Back by name, its name in the bar.
      back={alone && <BarBack name={SETTINGS_PAGE} onBack={back} />}
    >
      {rightAway.dialog}
      <PageTitle>{alone ?? SETTINGS_PAGE}</PageTitle>
      {/* The search and the index first in the tab order: beside the settings on a wide screen, above
          them on a narrow one, where their box is none, so the chooser sticks to the page. */}
      <div
        data-settings={alone && group !== CHANGED_ENTRY ? 'one' : ''}
        className={cn(indexed && 'xl:grid xl:grid-cols-[12.5rem_minmax(0,1fr)] xl:gap-x-10')}
      >
        <div className="max-xl:contents xl:sticky xl:top-[calc(var(--bar-h)+0.75rem)] xl:flex xl:max-h-[calc(100dvh-var(--bar-h)-1.5rem)] xl:flex-col xl:gap-3 xl:self-start">
          <div className="relative max-xl:sm:max-w-72">
            <Label htmlFor={searchId} className="sr-only">
              {SETTINGS.searchLabel}
            </Label>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id={searchId}
              // A text field in the search role: a browser draws its own clear button on a search
              // field, and this one has its own, with its name: one clear button in every browser.
              type="text"
              role="searchbox"
              enterKeyHint="search"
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
              className="h-8 bg-card pr-9 pl-8 dark:bg-card"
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
          {!indexed ? null : settings && shown.length > 0 ? (
            <GroupIndex
              groups={shown}
              changed={query ? 0 : changed}
              current={current}
              onJump={go}
              // While a search shows several groups, by their rows: the groups alone.
              sections={
                query || !group
                  ? []
                  : sectionTitles(
                      defsShown(group as SettingGroupId, settings, query, modes.ctx).defs,
                    )
              }
            />
          ) : null}
        </div>
        <div className="min-w-0 max-w-[47.5rem]">
          {!settings ? (
            <div role="status" aria-label={SETTINGS.loading} className="grid gap-3 max-xl:mt-4">
              <Skeleton className="h-32" />
              <Skeleton className="h-40" />
            </div>
          ) : (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-8 max-xl:mt-4">
              {!indexed && group === null && (
                <GroupList groups={shown} changed={changed} onJump={go} />
              )}
              {!anything && (
                <p role="status" className="py-6 text-muted-foreground">
                  {SETTINGS.noMatch(query)}
                </p>
              )}
              {hidden.length > 0 && (
                <p
                  role="status"
                  data-hidden-matches=""
                  className="flex flex-wrap items-center gap-x-2 text-muted-foreground"
                >
                  <span>{SETTINGS.inAdvanced(hidden.map((g) => g.label))}</span>
                  {modes.phone ? (
                    <span>{isPairedDevice() ? MODE.device : MODE.phone}</span>
                  ) : (
                    <Button
                      variant="link"
                      className="h-auto p-0 pointer-coarse:h-11"
                      onClick={() => {
                        modes.turn(true);
                        // The button goes with the line: the search keeps the focus.
                        document.getElementById(searchId)?.focus();
                      }}
                    >
                      {MODE.showAll}
                    </Button>
                  )}
                </p>
              )}
              {group === CHANGED_ENTRY && !query && (
                <section
                  id={anchorOf(CHANGED_ENTRY)}
                  aria-labelledby={changedId}
                  className="grouped-head"
                >
                  <h2
                    id={changedId}
                    tabIndex={-1}
                    className="w-fit type-section outline-none focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {SETTINGS.changed}
                  </h2>
                  <p className="text-muted-foreground text-xs">
                    {changed > 0 ? SETTINGS.changedAbout : SETTINGS.changedNone}
                  </p>
                </section>
              )}
              <OnlyChanged.Provider value={group === CHANGED_ENTRY && !query}>
                <SearchedFor.Provider value={query}>
                  <Groups
                    ctx={{
                      settings,
                      save,
                      reset,
                      query,
                      extra,
                      herdr,
                      connection,
                      composioConnect,
                      group,
                      modes: modes.ctx,
                    }}
                    projects={projects}
                  />
                </SearchedFor.Provider>
              </OnlyChanged.Provider>
            </div>
          )}
        </div>
      </div>
    </PageFrame>
  );
}

/** The line under the page's bar that a group's top passes as it becomes the current one. */
const LINE = 140;

/**
 * The group a search's page is at, following the scroll, measured once the settings have drawn; and how
 * to say which group was just jumped to (it stays the current one at the page's end).
 */
function useCurrentGroup(drawn: boolean, query: string): [string | null, (id: string) => void] {
  const [current, setCurrent] = useState<string | null>(null);
  const chosen = useRef<string | null>(null);
  useEffect(() => {
    if (!drawn || !query) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const tops = GROUPS.flatMap(({ id }) => {
        const section = document.getElementById(anchorOf(id));
        if (!section || section.offsetParent === null) return [];
        return [{ id, top: section.getBoundingClientRect().top }];
      });
      setCurrent(currentGroup(tops, LINE, pageAtEnd(), chosen.current));
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    const unscroll = onPageScroll(later);
    window.addEventListener('resize', later);
    return () => {
      cancelAnimationFrame(frame);
      unscroll();
      window.removeEventListener('resize', later);
    };
  }, [drawn, query]);
  return [
    current,
    (id) => {
      chosen.current = id;
      setCurrent(id);
    },
  ];
}

function Groups({
  ctx,
  projects,
}: {
  ctx: Ctx;
  projects: ProjectsResponse['projects'] | undefined;
}) {
  const { settings, query } = ctx;
  // Whether the running daemon applies the start options' defaults; null from an older server.
  const startInfo = useQuery(startOptionsQuery).data;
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
  const quietDef = defOf('inboxQuiet');
  const neverDef = defOf('autoAcceptNever');
  const kindsDef = defOf('notifyKinds');
  const shortcutLabel = defOf('panelShortcut').label;
  const captureLabel = defOf('captureShortcut').label;
  const programs = useProgramsHere();
  const notifies = settings.systemNotifications !== false;
  const checkInTimesDef = defOf('masterCheckInTimes');
  const checkInTime = new RegExp(
    checkInTimesDef.type === 'list' && checkInTimesDef.pattern ? checkInTimesDef.pattern : '.',
  );

  // Until the daemon has been restarted it starts sessions without them: said on each row.
  const note = startNote(startInfo);
  const startRow = (key: keyof AppSettings): ReactNode => {
    const def = defOf(key);
    const description = note ? (
      <>
        {def.description} <span className="text-waiting-ink">{note}</span>
      </>
    ) : undefined;
    if (def.type !== 'list') {
      return <Setting ctx={ctx} setting={key} description={description} />;
    }
    const folders = settingValue(ctx.settings, def);
    return (
      <Setting ctx={ctx} setting={key} description={description}>
        {(id) => (
          <WordsEditor
            id={id}
            label={def.label}
            words={Array.isArray(folders) ? folders : []}
            max={def.maxItems}
            placeholder={SETTINGS.folderPlaceholder}
            check={(word) => (startFolder.test(word) ? null : SETTINGS.folderRefused(word))}
            onChange={(next, word, added) =>
              ctx.save(
                { [key]: next } as Partial<AppSettings>,
                added ? SETTINGS.wordAdded(word) : SETTINGS.wordRemoved(word),
              )
            }
          />
        )}
      </Setting>
    );
  };
  const startRows = Object.fromEntries(
    START_OPTION_SETTINGS.map((key) => [key, startRow(key)]),
  ) as SettingRows;

  const laidOut: Record<string, ReactNode> = {
    // The master's check-in times: times of day added and removed one by one (checked here first,
    // in plain words, and by the server).
    master: (
      <RegistryGroup
        ctx={ctx}
        id="master"
        rows={{
          masterCheckInTimes: (
            <Setting ctx={ctx} setting="masterCheckInTimes">
              {(id) => (
                <WordsEditor
                  id={id}
                  label={checkInTimesDef.label}
                  words={settings.masterCheckInTimes ?? ['09:00']}
                  max={checkInTimesDef.type === 'list' ? checkInTimesDef.maxItems : 6}
                  placeholder={SETTINGS.timePlaceholder}
                  check={(word) => (checkInTime.test(word) ? null : SETTINGS.timeRefused(word))}
                  onChange={(next, word, added) =>
                    ctx.save(
                      { masterCheckInTimes: next },
                      added ? SETTINGS.wordAdded(word) : SETTINGS.wordRemoved(word),
                    )
                  }
                />
              )}
            </Setting>
          ),
        }}
      />
    ),
    // At the top: Advanced mode for the install, and this browser's own choice.
    mode: <RegistryGroup ctx={ctx} id="mode" after={<OwnModeRow query={query} />} />,
    appearance: (
      <RegistryGroup
        ctx={ctx}
        id="appearance"
        aside={<AppearancePreview />}
        rows={{
          theme: <Setting ctx={ctx} setting="theme" decor={THEME_ICONS} />,
          accent: <Setting ctx={ctx} setting="accent" decor={ACCENT_SWATCHES} />,
          textSize: <Setting ctx={ctx} setting="textSize" decor={TEXT_GLYPHS} />,
        }}
      />
    ),
    terminal: (
      <RegistryGroup
        ctx={ctx}
        id="terminal"
        aside={<TerminalPreview settings={settings} />}
        rows={{
          terminalFontName: (
            <Setting
              ctx={ctx}
              setting="terminalFontName"
              disabled={(settings.terminalFont ?? 'system') !== 'custom'}
            />
          ),
          terminalTheme: <Setting ctx={ctx} setting="terminalTheme" decor={TERMINAL_SWATCHES} />,
        }}
      />
    ),
    layout: (
      <RegistryGroup
        ctx={ctx}
        id="layout"
        rows={{
          sidebarHidden: null,
          sidebarOrder: (
            <Row
              title={SETTINGS.sidebar}
              settings="sidebarOrder sidebarHidden"
              description={
                <>
                  {orderDef.description} {SETTINGS.sidebarAbout}
                </>
              }
              wide
              match={
                query !== '' &&
                (matches(orderDef, query) ||
                  matches(hiddenDef, query) ||
                  matchesText(SETTINGS.sidebar, query))
              }
              query={query}
              reset={
                sidebarChanged
                  ? {
                      setting: SETTINGS.sidebar,
                      to: SETTINGS.sidebarUsual,
                      onReset: () =>
                        ctx.reset(
                          [orderDef.key, hiddenDef.key],
                          SETTINGS.resetDone(SETTINGS.sidebar),
                        ),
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
          ),
        }}
      />
    ),
    board: (
      <RegistryGroup
        ctx={ctx}
        id="board"
        rows={{
          defaultView: (
            <>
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
                match={query !== '' && (matches(viewDef, query) || matchesText(GROUP_BY, query))}
                query={query}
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
            </>
          ),
          hiddenProjects: (
            <Row
              title={projectsDef.label}
              settings="hiddenProjects"
              description={SETTINGS.projectsAbout}
              wide
              match={
                query !== '' &&
                (matches(projectsDef, query) || matchesText(SETTINGS.projectsAbout, query))
              }
              query={query}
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
                // Two columns on a wide screen.
                <div className="grid gap-x-8 lg:grid-cols-2">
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
          ),
        }}
      />
    ),
    // Drawn by its sections (the registry's); here only the rows that need more than their type.
    sessions: (
      <RegistryGroup
        ctx={ctx}
        id="sessions"
        rows={{
          longQuiet: (
            <Setting ctx={ctx} setting="longQuiet" placeholder={SETTINGS.quietHoursPlaceholder} />
          ),
          voiceInput: (
            <Setting
              ctx={ctx}
              setting="voiceInput"
              description={
                <>
                  {defOf('voiceInput').description}{' '}
                  <span data-voice-where="" className="text-foreground">
                    {SETTINGS.voiceWhere[ctx.settings.voiceInput ?? 'device']}
                  </span>
                </>
              }
            />
          ),
          voiceLanguages: (
            <Setting ctx={ctx} setting="voiceLanguages">
              {(id) => (
                <WordsEditor
                  id={id}
                  label={defOf('voiceLanguages').label}
                  words={ctx.settings.voiceLanguages ?? []}
                  max={10}
                  placeholder={SETTINGS.languagePlaceholder}
                  check={(word) => (languageTag.test(word) ? null : SETTINGS.languageRefused(word))}
                  onChange={(next, word, added) =>
                    ctx.save(
                      { voiceLanguages: next },
                      added ? SETTINGS.wordAdded(word) : SETTINGS.wordRemoved(word),
                    )
                  }
                />
              )}
            </Setting>
          ),
          ticketStartPrompt: (
            <Setting
              ctx={ctx}
              setting="ticketStartPrompt"
              disabled={settingValue(ctx.settings, defOf('ticketStartsWork')) === false}
            />
          ),
          thisComputer: <ThisComputerRow ctx={ctx} />,
          // Before its setting: the button, and how the daemon stands.
          daemonRestartAnyway: (
            <>
              <SessionDaemonRow query={query} />
              <Setting ctx={ctx} setting="daemonRestartAnyway" />
            </>
          ),
          // All of its settings and the line on what it does now.
          keepMacAwake: <KeepMacAwakeRows ctx={ctx} />,
          keepAwakeOnBattery: null,
          keepAwakeBatteryFloor: null,
          keepAwakeUntil: null,
          keepAwakeLong: null,
          // What it gives and what it takes, a line each, whole: it is a choice between two kinds.
          sdkSessions: (
            <Setting
              ctx={ctx}
              setting="sdkSessions"
              description={SDK_ABOUT.map((line) => <p key={line}>{line}</p>)}
            />
          ),
          // How new sessions run, then sessions brought in from herdr.
          startBacking: (
            <>
              <Setting ctx={ctx} setting="startBacking" />
              {ctx.herdr.installed && partShows('herdr', ctx.modes) && (
                <HerdrImportRow
                  match={query !== '' && matchesText(HERDR_WORDS, query)}
                  query={query}
                  open={ctx.herdr.open}
                  onOpened={ctx.herdr.onOpened}
                />
              )}
            </>
          ),
          ...startRows,
        }}
      />
    ),
    notifications: (
      <RegistryGroup
        ctx={ctx}
        id="notifications"
        rows={{
          systemNotifications: (
            <>
              <Setting ctx={ctx} setting="systemNotifications" />
              <PhoneNotificationsRow
                match={query !== '' && matchesText(PHONE_NOTIFICATIONS_WORDS, query)}
                query={query}
                disabled={!notifies}
              />
              <TestNotificationRow
                match={query !== '' && matchesText(TEST_NOTIFICATION_WORDS, query)}
                query={query}
                disabled={!notifies}
              />
            </>
          ),
          notifyKinds:
            // A paired device reads them in one line.
            macOnlyHere('notifyKinds') ? (
              <Setting ctx={ctx} setting="notifyKinds" />
            ) : (
              <NoticeKindRows
                chosen={settings.notifyKinds ?? []}
                about={kindsDef.description}
                disabled={!notifies}
                match={query !== '' && matches(kindsDef, query)}
                query={query}
                onChange={(next) => ctx.save({ notifyKinds: next }, null)}
              />
            ),
          notificationSound: <Setting ctx={ctx} setting="notificationSound" disabled={!notifies} />,
          desktopNotifications: (
            <>
              <div>
                <Setting ctx={ctx} setting="desktopNotifications" disabled={!notifies} />
                <DesktopNoticesLine />
              </div>
              <BrowserNotificationsRow
                match={query !== '' && matchesText(BROWSER_NOTIFICATIONS_WORDS, query)}
                query={query}
              />
            </>
          ),
          notificationAnswers: (
            <Setting
              ctx={ctx}
              setting="notificationAnswers"
              disabled={
                !notifies ||
                settings.desktopNotifications === false ||
                settings.notificationsHide === true
              }
            />
          ),
          notificationsHide: <Setting ctx={ctx} setting="notificationsHide" disabled={!notifies} />,
        }}
      />
    ),
    inbox: (
      <RegistryGroup
        ctx={ctx}
        id="inbox"
        rows={{
          // One choice of three per kind, in the two lists' one row.
          inboxQuiet: null,
          inboxMutedSessions: (
            <Setting ctx={ctx} setting="inboxMutedSessions">
              {() => (
                <MutedSessions
                  ids={settings.inboxMutedSessions ?? []}
                  onChange={(next, title) =>
                    ctx.save({ inboxMutedSessions: next }, SETTINGS.wordRemoved(title))
                  }
                />
              )}
            </Setting>
          ),
          inboxMuted: (
            <Row
              title={INBOX_KIND_CHOICE.title}
              settings="inboxMuted inboxQuiet"
              description={INBOX_KIND_CHOICE.about}
              wide
              match={query !== '' && (matches(mutedDef, query) || matches(quietDef, query))}
              query={query}
              reset={
                [mutedDef, quietDef].some((def) => isChanged(def, settingValue(settings, def)))
                  ? {
                      setting: INBOX_KIND_CHOICE.title,
                      to: [mutedDef, quietDef]
                        .map((def) => `${def.label}: ${valueText(def, def.default, WORDS)}`)
                        .join('; '),
                      list: true,
                      onReset: () =>
                        ctx.reset(
                          [mutedDef.key, quietDef.key],
                          SETTINGS.resetDone(INBOX_KIND_CHOICE.title),
                        ),
                    }
                  : null
              }
            >
              <InboxKindsEditor
                lists={{
                  inboxMuted: settings.inboxMuted ?? [],
                  inboxQuiet: settings.inboxQuiet ?? [],
                }}
                onChange={(lists, kind, choice) =>
                  ctx.save(
                    lists,
                    SETTINGS.saved(
                      choiceLabel(mutedDef, kind) ?? kind,
                      INBOX_KIND_CHOICE.words[choice],
                    ),
                  )
                }
              />
            </Row>
          ),
        }}
      />
    ),
    usage: (
      <RegistryGroup
        ctx={ctx}
        id="usage"
        rows={{
          planLimitsAccountsFile: (
            <Setting
              ctx={ctx}
              setting="planLimitsAccountsFile"
              placeholder={SETTINGS.accountsFilePlaceholder}
              description={
                <>
                  {defOf('planLimitsAccountsFile').description}{' '}
                  <Link
                    to="/guide"
                    search={{ page: SETTINGS.accountsFilePage }}
                    data-touch=""
                    className="text-link"
                  >
                    {SETTINGS.accountsFileHolds}
                  </Link>
                </>
              }
            />
          ),
        }}
      />
    ),
    remote: (
      <div hidden={!sectionShown(ctx, 'remote')}>
        <RemoteSection anchor={anchorOf('remote')} query={query} />
      </div>
    ),
    computers: (
      <div hidden={!sectionShown(ctx, 'computers')}>
        <ComputersSection anchor={anchorOf('computers')} query={query} />
      </div>
    ),
    slot: (
      <div hidden={!sectionShown(ctx, 'slot')}>
        <SlotSection anchor={anchorOf('slot')} query={query} />
      </div>
    ),
    providers: (
      <div hidden={!sectionShown(ctx, 'providers')}>
        <ProvidersSection
          anchor={anchorOf('providers')}
          query={query}
          addConnection={ctx.connection.open}
          onOpened={ctx.connection.onOpened}
        />
      </div>
    ),
    composio: (
      <RegistryGroup
        ctx={ctx}
        id="composio"
        after={
          // Which accounts Composio holds is read on the Mac alone.
          onlyOnMac() ? (
            <p className="px-3 py-2">
              <OnMac>{null}</OnMac>
            </p>
          ) : (
            <ComposioEntry on={ctx.settings.composio === true} connect={ctx.composioConnect} />
          )
        }
      />
    ),
    'chat-hooks': (
      <div hidden={!sectionShown(ctx, 'chat-hooks')}>
        <ChatHooksSection anchor={anchorOf('chat-hooks')} query={query} />
      </div>
    ),
    permissions: (
      <RegistryGroup
        ctx={ctx}
        id="permissions"
        rows={{
          // Said where it is chosen, over the list it speaks of.
          autoAccept: (
            <>
              <Setting ctx={ctx} setting="autoAccept" />
              <p
                role="note"
                data-auto-accept-warning=""
                className="px-3 py-2 text-waiting-ink text-xs"
              >
                {SETTINGS.autoAcceptWarning}
              </p>
            </>
          ),
          declineExcept: (
            <Setting ctx={ctx} setting="declineExcept">
              {() => (
                <LeftWaiting
                  ids={settings.declineExcept ?? []}
                  onChange={(next, title) =>
                    ctx.save({ declineExcept: next }, SETTINGS.wordRemoved(title))
                  }
                />
              )}
            </Setting>
          ),
          neverRun: (
            <Setting ctx={ctx} setting="neverRun">
              {(id) => (
                <NeverRunEditor
                  id={id}
                  lines={settings.neverRun ?? []}
                  onSave={(next) => ctx.save({ neverRun: next }, SETTINGS.neverRun.saved)}
                />
              )}
            </Setting>
          ),
          autoAcceptNever: (
            <>
              <Row
                title={SETTINGS.neverBuiltIn}
                description={SETTINGS.neverBuiltInAbout}
                wide
                match={
                  query !== '' &&
                  matchesText(
                    `${SETTINGS.neverBuiltIn} ${NEVER_ACCEPT.map((n) => n.label).join(' ')}`,
                    query,
                  )
                }
                query={query}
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
            </>
          ),
        }}
      />
    ),
    desktop: (
      <RegistryGroup
        ctx={ctx}
        id="desktop"
        rows={{
          panelShortcut: (
            <Setting ctx={ctx} setting="panelShortcut" ownReset>
              {(id) => (
                <ShortcutField
                  id={id}
                  usual={PANEL_SHORTCUT}
                  value={settings.panelShortcut ?? ''}
                  onSave={(next) =>
                    ctx.save(
                      { panelShortcut: next },
                      SETTINGS.saved(shortcutLabel, shortcutWords(next, onMac())),
                    )
                  }
                  onReset={() => ctx.reset(['panelShortcut'], SETTINGS.resetDone(shortcutLabel))}
                />
              )}
            </Setting>
          ),
          captureShortcut: (
            <Setting ctx={ctx} setting="captureShortcut" ownReset>
              {(id) => (
                <ShortcutField
                  id={id}
                  usual={CAPTURE_SHORTCUT}
                  opens={SHORTCUT_FIELD.capture}
                  value={settings.captureShortcut ?? ''}
                  onSave={(next) =>
                    ctx.save(
                      { captureShortcut: next },
                      SETTINGS.saved(captureLabel, shortcutWords(next, onMac())),
                    )
                  }
                  onReset={() => ctx.reset(['captureShortcut'], SETTINGS.resetDone(captureLabel))}
                />
              )}
            </Setting>
          ),
          // In the desktop app, those it found here; in a browser, all it knows.
          editorProgram: <Setting ctx={ctx} setting="editorProgram" here={programs?.editors} />,
          terminalProgram: (
            <Setting ctx={ctx} setting="terminalProgram" here={programs?.terminals} />
          ),
        }}
        after={
          <>
            <SavedActions query={query} />
            <SystemRules query={query} />
          </>
        }
      />
    ),
  };

  // In the page's order (GROUPS, which the index lists too); a group of the registry this page
  // does not lay out is drawn by type.
  return (
    <>
      {GROUPS.map((g) => (
        <Fragment key={g.id}>
          {laidOut[g.id] ?? (
            <RegistryGroup
              ctx={ctx}
              id={g.id as SettingGroupId}
              after={g.id === LAST ? <UninstallRow query={ctx.query} /> : undefined}
            />
          )}
        </Fragment>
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
    <div className="flex min-h-11 items-center justify-between gap-4 py-1">
      <div className="min-w-0">
        <Label htmlFor={id} className="font-normal">
          {name}
        </Label>
        <p title={detail} className="line-clamp-2 break-words text-muted-foreground text-xs">
          {detail}
        </p>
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
