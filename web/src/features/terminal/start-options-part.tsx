// How a session of the New session dialog starts. The model and the permission mode are rows of
// the group under the first prompt (StartFacts); the rest is the Start options part, a group of its
// own: closed by default, one line of what will apply (prefilled with the defaults in Settings, Sessions),
// changeable for this one session. The
// options and their words come from src/shared/start-options.ts; what it sends is the whole
// record (web/src/lib/start-options.ts), checked again by the server and the daemon. Its first row
// says what the session runs in; while the setting sdkSessions is off it stands at a terminal, with
// the way to Settings under it. The model is a create's own field, for this start only: no setting
// holds a default and a wake names none.
import { SESSION_MODELS } from '@shared/sdk-control';
import { settingOf } from '@shared/settings-registry';
import {
  CLAUDE_DEFAULT,
  FOLDER_PATTERN,
  PERMISSION_OPTION,
  START_OPTIONS,
} from '@shared/start-options';
import type { HostedBacking, HostedStartOptions } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight, ChevronsUpDown } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { folderStartQuery, startOptionsQuery } from '@/api/hosted';
import { settingsQuery } from '@/api/queries';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { isPairedDevice } from '@/features/remote/caller';
import { WordsEditor } from '@/features/settings/words-editor';
import { useSettled } from '@/hooks/use-settled';
import { ONLY_ON_MAC } from '@/lib/glossary';
import { LONG, RUNS_IN, TERMINAL, WAKE_UP } from '@/lib/glossary-terminal';
import { longRequest, purposeOf } from '@/lib/long-start';
import {
  backingRequest,
  backingRow,
  choiceValue,
  folderToAsk,
  modeFact,
  modelFact,
  modelRequest,
  optionRefusal,
  startPart,
  startRequest,
  withStartOption,
} from '@/lib/start-options';
import { cn } from '@/lib/utils';
import { ROW, ROW_VALUE, RowName } from './dialog-parts';

const FOLDER = new RegExp(FOLDER_PATTERN);
/** 44 px for a finger; a minimum, as the stock trigger's own height is the stronger rule. */
export const TOUCH = 'pointer-coarse:min-h-11';
/**
 * A select drawn as a row of the group: no edge and no fill of its own but the group's, and the
 * arrow of the rows beside it (Arrow) in place of the field's.
 */
export const ROW_SELECT = cn(
  ROW,
  'border-0 hover:bg-fill data-[size=sm]:h-(--group-row-h) dark:bg-transparent dark:hover:bg-fill [&>svg:last-child]:hidden',
);
export const Arrow = () => (
  <ChevronsUpDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
);
/** Its list, under what is set and as wide as its words. */
export const ROW_LIST = 'min-w-56 [&_[data-radix-select-viewport]]:min-w-0';

/** The part's state: what is chosen for this session, and the record a create sends. */
export function useStartOptions() {
  const settings = useQuery(settingsQuery).data?.settings;
  // Null until the settings are read: no row then, which would say off for a moment.
  const sdkOn = settings ? settings.sdkSessions === true : null;
  const longByDefault = settings?.longDefault === true;
  // With the setting on, asked each time the dialog opens: an answer from before says it is off.
  const staleTime = sdkOn ? 0 : startOptionsQuery.staleTime;
  const info = useQuery({ ...startOptionsQuery, staleTime }).data;
  const [chosen, setChosen] = useState<HostedStartOptions | null>(null);
  const [backing, setBacking] = useState<HostedBacking | null>(null);
  const [model, setModel] = useState<string>(CLAUDE_DEFAULT);
  // Carry on after a limit: null until chosen here, then the session follows the setting.
  const [carryOn, setCarryOn] = useState<boolean | null>(null);
  const [longChosen, setLong] = useState<boolean | null>(null);
  const [purpose, setPurpose] = useState<string | null>(null);
  const runsIn = backingRow(backing, sdkOn, info);
  return {
    info,
    chosen,
    setChosen,
    runsIn,
    setBacking,
    model,
    setModel,
    carryOn,
    setCarryOn,
    /** Long-living (docs/long-living.md): as chosen, else as the setting has it, and what it is for. */
    long: longChosen ?? longByDefault,
    longByDefault,
    setLong,
    purpose,
    setPurpose,
    /**
     * For the create's body: `startOptions` when the server said what the defaults are,
     * `backing`, the kind the Runs in row shows, while there is that row, a model chosen, its own
     * switch Carry on after a limit once set here, and whether it is long-living, its purpose the
     * first prompt unless one was typed.
     */
    request: (
      prompt = '',
    ): {
      startOptions?: HostedStartOptions;
      backing?: HostedBacking;
      model?: string;
      limitCarryOn?: boolean;
      long?: boolean;
      purpose?: string;
    } => {
      const record = startRequest(chosen, info);
      return {
        ...(record === undefined ? {} : { startOptions: record }),
        ...backingRequest(runsIn),
        ...modelRequest(model),
        ...(carryOn === null ? {} : { limitCarryOn: carryOn }),
        ...longRequest(longChosen, longByDefault, purposeOf(purpose, prompt)),
      };
    },
  };
}

/**
 * Why the Agent SDK, while the row stands at it, cannot start in the folder chosen: the refusal
 * Start would get, said before it is pressed. Null while it can, or the answer is not here.
 */
export function useFolderWhy(
  state: ReturnType<typeof useStartOptions>,
  cwd: string | null,
  worktreeOf: string | null = null,
): string | null {
  const folder = folderToAsk(state.runsIn, cwd, worktreeOf);
  // A typed folder is asked about once typing rests.
  const settled = useSettled(folder, 300);
  const asked = useQuery({ ...folderStartQuery(settled ?? ''), enabled: settled !== null }).data;
  return folder !== null && folder === settled ? (asked?.sdk?.folderWhy ?? null) : null;
}

const PERMISSIONS = PERMISSION_OPTION;
/** The setting that offers the Agent SDK, as Settings finds it. */
const SDK_SETTING = settingOf('sdkSessions')?.label ?? '';
/** The options the part holds: those without a button of their own. */
const REST = START_OPTIONS.filter((o) => o.key !== PERMISSIONS.key);

/**
 * The session's type, the model and the permission mode, each a row that says what applies and opens
 * its choices. What the type and a chosen mode mean is under their rows (TypeRow, ModeNote).
 */
export function StartFacts({
  state,
  prompt = '',
}: {
  state: ReturnType<typeof useStartOptions>;
  /** The first prompt as it stands: what a long-living session is for, until that is typed. */
  prompt?: string;
}) {
  const { info, chosen, setChosen, runsIn, model, setModel } = state;
  // An older server says nothing of start options: none is offered.
  if (info === null) return null;
  const { value } = startPart(chosen, info, runsIn);
  return (
    <>
      <TypeRow state={state} prompt={prompt} />
      <div className="min-w-0">
        <Select value={model} onValueChange={setModel}>
          <SelectTrigger
            size="sm"
            aria-label={TERMINAL.startModel}
            title={TERMINAL.startModelAbout}
            data-testid="start-model"
            className={ROW_SELECT}
          >
            <RowName>{TERMINAL.startModel}</RowName>
            <span className={ROW_VALUE}>
              <span className="min-w-0 truncate">
                <SelectValue>{modelFact(model)}</SelectValue>
              </span>
            </span>
            <Arrow />
          </SelectTrigger>
          <SelectContent position="popper" align="end" className={ROW_LIST}>
            {SESSION_MODELS.map((m) => (
              <SelectItem key={m.value} value={m.value} className={TOUCH}>
                {m.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="min-w-0">
        <Select
          value={choiceValue(value, PERMISSIONS)}
          onValueChange={(next) => setChosen(withStartOption(value, PERMISSIONS, next))}
        >
          <SelectTrigger
            size="sm"
            aria-label={PERMISSIONS.label}
            title={PERMISSIONS.description}
            className={ROW_SELECT}
          >
            <RowName>{PERMISSIONS.label}</RowName>
            <span className={ROW_VALUE}>
              <span className="min-w-0 truncate">
                <SelectValue>{modeFact(value, runsIn)}</SelectValue>
              </span>
            </span>
            <Arrow />
          </SelectTrigger>
          <SelectContent position="popper" align="end" className={ROW_LIST}>
            <SelectItem value={CLAUDE_DEFAULT} className={TOUCH}>
              {PERMISSIONS.defaultLabel}
            </SelectItem>
            {PERMISSIONS.choices.map((c) => (
              <SelectItem
                key={c.value}
                value={c.value}
                disabled={optionRefusal(PERMISSIONS, c.value, runsIn) !== null}
                className={TOUCH}
              >
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ModeNote state={state} />
      </div>
    </>
  );
}

/** What the permission mode chosen for this session means, under its row. */
function ModeNote({ state }: { state: ReturnType<typeof useStartOptions> }) {
  const { value } = startPart(state.chosen, state.info, state.runsIn);
  const mode = PERMISSIONS.choices.find((c) => c.value === value.permissionMode);
  if (!state.info || !mode) return null;
  const refused = optionRefusal(PERMISSIONS, mode.value, state.runsIn);
  return (
    <p
      data-mode-note=""
      className={cn(
        'px-(--group-pad) pb-2.5 text-xs',
        mode.warn || refused ? 'text-destructive' : 'text-muted-foreground',
      )}
    >
      {mode.label}: {refused ?? mode.description}
    </p>
  );
}

/** The two types, each with what it means: a long-living one is made at the computer that runs it. */
const TYPES = [
  { value: 'short', name: LONG.short, about: LONG.shortAbout },
  { value: 'long', name: LONG.name, about: LONG.longAbout },
] as const;

/** Its type, short-living or long-living, and for a long-living one what it is for. */
function TypeRow({ state, prompt }: { state: ReturnType<typeof useStartOptions>; prompt: string }) {
  const id = useId();
  // There the setting may be on for every new session.
  const away = isPairedDevice() && !state.longByDefault;
  const chosen = state.long ? TYPES[1] : TYPES[0];
  return (
    <div className="min-w-0" data-testid="start-type">
      <Select value={chosen.value} onValueChange={(next) => state.setLong(next === 'long')}>
        <SelectTrigger
          size="sm"
          aria-label={LONG.type}
          aria-describedby={state.long ? `${id}-about` : undefined}
          className={ROW_SELECT}
        >
          <RowName>{LONG.type}</RowName>
          <span className={ROW_VALUE}>
            <span className="min-w-0 truncate">
              <SelectValue>{chosen.name}</SelectValue>
            </span>
          </span>
          <Arrow />
        </SelectTrigger>
        <SelectContent position="popper" align="end" className={cn(ROW_LIST, 'max-w-80')}>
          {TYPES.map((t) => (
            <SelectItem
              key={t.value}
              value={t.value}
              textValue={t.name}
              disabled={away && t.value === 'long'}
              className={TOUCH}
            >
              <span className="grid min-w-0">
                <span>{t.name}</span>
                <span className="whitespace-normal text-muted-foreground text-xs leading-4">
                  {away && t.value === 'long' ? ONLY_ON_MAC : t.about}
                </span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {/* The usual one needs no words: the list has them. */}
      {state.long && (
        <p id={`${id}-about`} className="px-(--group-pad) pb-2.5 text-muted-foreground text-xs">
          {chosen.about}
        </p>
      )}
      {state.long && (
        <div className="grid gap-1.5 px-(--group-pad) pb-3">
          <Label htmlFor={`${id}-purpose`}>{LONG.purpose}</Label>
          <Textarea
            id={`${id}-purpose`}
            rows={2}
            value={purposeOf(state.purpose, prompt)}
            placeholder={LONG.purposeAbout}
            onChange={(event) => state.setPurpose(event.target.value)}
          />
        </div>
      )}
    </div>
  );
}

export function StartOptionsPart({
  state,
  refusal = null,
  startOpen = false,
  filled = null,
  children,
}: {
  state: ReturnType<typeof useStartOptions>;
  /**
   * Why the server refused what the Runs in row chose, in its words (kindRefusal), or would
   * (useFolderWhy).
   */
  refusal?: string | null;
  /** Open from the start: what stands in it was filled in for the person. */
  startOpen?: boolean;
  /** What the fields before the options hold, for the closed part's line. */
  filled?: string | null;
  /** The dialog's own fields, before the options. */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(startOpen);
  // Refused for the row: the part opens on it, and can be closed again.
  const [refusedFor, setRefusedFor] = useState<string | null>(null);
  if (refusal !== refusedFor) {
    setRefusedFor(refusal);
    if (refusal) setOpen(true);
  }
  const base = useId();
  const { info, chosen, setChosen, runsIn, setBacking, carryOn, setCarryOn } = state;
  const carriesOn = useQuery(settingsQuery).data?.settings.limitCarryOn === true;
  // An older server says nothing of start options: the part is not offered.
  if (info === null) return children ?? null;
  const part = startPart(chosen, info, runsIn);
  const change = (next: HostedStartOptions) => setChosen(next);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="grouped grouped-rows min-w-0">
      <CollapsibleTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={TERMINAL.startOptions}
          title={TERMINAL.startOptionsAbout}
          className={cn(ROW, 'h-auto min-h-(--group-row-h) py-1.5 text-left')}
          data-testid="start-options"
        >
          <span className="shrink-0">{TERMINAL.startOptions}</span>
          {/* On a phone two lines: one held the kind and cut the options off. */}
          <span
            className="ml-auto min-w-0 text-right text-muted-foreground max-sm:line-clamp-2 max-sm:whitespace-normal sm:truncate"
            data-testid="start-options-summary"
          >
            {[filled, part.summary].filter(Boolean).join(' · ')}
          </span>
          <ChevronRight
            aria-hidden="true"
            className={cn('size-3.5 shrink-0 text-muted-foreground', open && 'rotate-90')}
          />
        </Button>
      </CollapsibleTrigger>
      {part.note && (
        <p
          className="px-(--group-pad) py-2 text-muted-foreground text-xs"
          data-testid="start-options-note"
        >
          {part.note}
        </p>
      )}
      <CollapsibleContent className="grid min-w-0 gap-3.5 p-(--group-pad)">
        {children && (
          // Two beside each other from 640 px: one under the other they filled the window.
          <div className={cn('grid min-w-0 items-start gap-x-5 gap-y-3', 'sm:grid-cols-2')}>
            {children}
          </div>
        )}
        <div
          className="grid min-w-0 items-start gap-x-5 gap-y-3 sm:grid-cols-2"
          data-testid="start-options-fields"
        >
          {runsIn && (
            <div className="grid min-w-0 gap-1.5" data-testid="start-runs-in">
              <Label htmlFor={`${base}-backing`}>{TERMINAL.startRunsIn}</Label>
              <Select
                value={runsIn.value}
                onValueChange={(next) =>
                  setBacking(runsIn.choices.find((c) => c.value === next)?.value ?? null)
                }
              >
                <SelectTrigger
                  id={`${base}-backing`}
                  aria-label={TERMINAL.startRunsIn}
                  className={`w-full min-w-0 ${TOUCH}`}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {runsIn.choices.map((c) => (
                    <SelectItem
                      key={c.value}
                      value={c.value}
                      disabled={c.disabled}
                      className={TOUCH}
                    >
                      {c.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {runsIn.off && (
                <p className="text-muted-foreground text-xs" data-testid="start-runs-in-off">
                  {RUNS_IN.isOff}{' '}
                  <Link
                    to="/settings"
                    search={{ q: SDK_SETTING }}
                    className="rounded-sm text-link underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
                  >
                    {RUNS_IN.turnOn}
                  </Link>
                </p>
              )}
              {runsIn.note && (
                <p className="text-muted-foreground text-xs" data-testid="start-runs-in-note">
                  {runsIn.note}
                </p>
              )}
              {/* A permission mode this kind does not take: listed over there, disabled. */}
              {PERMISSIONS.choices.flatMap((c) => {
                const why = optionRefusal(PERMISSIONS, c.value, runsIn);
                return why
                  ? [
                      <p
                        key={c.value}
                        className="text-muted-foreground text-xs"
                        data-testid="start-option-refused"
                      >
                        {why}
                      </p>,
                    ]
                  : [];
              })}
              {refusal && runsIn.value === 'chat' && (
                <p
                  role="alert"
                  className="text-destructive text-sm"
                  data-testid="start-runs-in-refused"
                >
                  {refusal}
                </p>
              )}
            </div>
          )}
          {REST.map((option) => {
            const id = `${base}-${option.key}`;
            if (option.kind === 'folders') {
              const folders = part.value.addDirs ?? [];
              return (
                <div key={option.key} className="grid min-w-0 gap-1.5 sm:col-span-2">
                  <Label htmlFor={id}>{option.label}</Label>
                  <WordsEditor
                    id={id}
                    label={option.label}
                    words={folders}
                    max={option.max}
                    placeholder={TERMINAL.startOptionsFolder}
                    check={(word) =>
                      FOLDER.test(word) ? null : TERMINAL.startOptionsFolderRefused(word)
                    }
                    onChange={(next) => change(withStartOption(part.value, option, next))}
                  />
                  <p className="text-muted-foreground text-xs">{option.description}</p>
                </div>
              );
            }
            const value = choiceValue(part.value, option);
            const picked = option.choices.find((c) => c.value === value);
            return (
              <div key={option.key} className="grid min-w-0 gap-1.5">
                <Label htmlFor={id}>{option.label}</Label>
                <Select
                  value={value}
                  onValueChange={(next) => change(withStartOption(part.value, option, next))}
                >
                  <SelectTrigger
                    id={id}
                    aria-label={option.label}
                    className={`w-full min-w-0 ${TOUCH}`}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={CLAUDE_DEFAULT} className={TOUCH}>
                      {option.defaultLabel}
                    </SelectItem>
                    {option.choices.map((c) => (
                      <SelectItem key={c.value} value={c.value} className={TOUCH}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p
                  className={`text-xs ${picked?.warn ? 'text-destructive' : 'text-muted-foreground'}`}
                >
                  {picked ? picked.description : option.defaultDescription}
                </p>
              </div>
            );
          })}
          <div className="grid min-w-0 gap-1 sm:col-span-2" data-testid="start-carry-on">
            <div className="flex items-center gap-3">
              <Checkbox
                id={`${base}-carry-on`}
                checked={carryOn ?? carriesOn}
                aria-describedby={`${base}-carry-on-about`}
                onCheckedChange={(next) => setCarryOn(next === true)}
                className="relative pointer-coarse:after:absolute pointer-coarse:after:-inset-3.5"
              />
              <Label htmlFor={`${base}-carry-on`}>{WAKE_UP.carryOnSwitch}</Label>
            </div>
            <p id={`${base}-carry-on-about`} className="pl-7 text-muted-foreground text-xs">
              {WAKE_UP.carryOnSwitchAbout}
            </p>
          </div>
          <p className="text-muted-foreground text-xs sm:col-span-2">{TERMINAL.startOptionsKept}</p>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
