// How a session of the New session dialog starts. The model and the permission mode are buttons of
// the line under the first prompt (StartFacts); the rest is the Start options part: closed by
// default, one line of what will apply (prefilled with the defaults in Settings, Sessions),
// changeable for this one session. The
// options and their words come from src/shared/start-options.ts; what it sends is the whole
// record (web/src/lib/start-options.ts), checked again by the server and the daemon. While the
// setting sdkSessions is on, its first row says what the session runs in. The model is a create's
// own field, for this start only: no setting holds a default and a wake names none.
import { SESSION_MODELS } from '@shared/sdk-control';
import {
  CLAUDE_DEFAULT,
  FOLDER_PATTERN,
  PERMISSION_OPTION,
  START_OPTIONS,
} from '@shared/start-options';
import type { HostedBacking, HostedStartOptions } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { folderStartQuery, startOptionsQuery } from '@/api/hosted';
import { settingsQuery } from '@/api/queries';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { WordsEditor } from '@/features/settings/words-editor';
import { useSettled } from '@/hooks/use-settled';
import { TERMINAL } from '@/lib/glossary-terminal';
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
import { FACT } from './dialog-parts';

const FOLDER = new RegExp(FOLDER_PATTERN);
/** 44 px for a finger; a minimum, as the stock trigger's own height is the stronger rule. */
const TOUCH = 'pointer-coarse:min-h-11';
/** A select drawn as one of the line's buttons. */
// The edge of the buttons beside it, not a field's.
const FACT_SELECT = cn(FACT, 'border-border! data-[size=sm]:h-7', TOUCH);

/** The part's state: what is chosen for this session, and the record a create sends. */
export function useStartOptions() {
  const sdkOn = useQuery(settingsQuery).data?.settings.sdkSessions === true;
  // With the setting on, asked each time the dialog opens: an answer from before says it is off.
  const staleTime = sdkOn ? 0 : startOptionsQuery.staleTime;
  const info = useQuery({ ...startOptionsQuery, staleTime }).data;
  const [chosen, setChosen] = useState<HostedStartOptions | null>(null);
  const [backing, setBacking] = useState<HostedBacking | null>(null);
  const [model, setModel] = useState<string>(CLAUDE_DEFAULT);
  const runsIn = backingRow(backing, sdkOn, info);
  return {
    info,
    chosen,
    setChosen,
    runsIn,
    setBacking,
    model,
    setModel,
    /**
     * For the create's body: `startOptions` when the server said what the defaults are,
     * `backing`, the kind the Runs in row shows, while there is that row, and a model chosen.
     */
    request: (): {
      startOptions?: HostedStartOptions;
      backing?: HostedBacking;
      model?: string;
    } => {
      const record = startRequest(chosen, info);
      return {
        ...(record === undefined ? {} : { startOptions: record }),
        ...backingRequest(runsIn),
        ...modelRequest(model),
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
/** The options the part holds: those without a button of their own. */
const REST = START_OPTIONS.filter((o) => o.key !== PERMISSIONS.key);

/**
 * The model and the permission mode, each a button that says what applies and opens its choices.
 * What a chosen mode means is under the line (ModeNote).
 */
export function StartFacts({ state }: { state: ReturnType<typeof useStartOptions> }) {
  const { info, chosen, setChosen, runsIn, model, setModel } = state;
  // An older server says nothing of start options: none is offered.
  if (info === null) return null;
  const { value } = startPart(chosen, info, runsIn);
  return (
    <>
      <Select value={model} onValueChange={setModel}>
        <SelectTrigger
          size="sm"
          aria-label={TERMINAL.startModel}
          title={TERMINAL.startModelAbout}
          data-testid="start-model"
          className={FACT_SELECT}
        >
          <SelectValue>{modelFact(model)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {SESSION_MODELS.map((m) => (
            <SelectItem key={m.value} value={m.value} className={TOUCH}>
              {m.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={choiceValue(value, PERMISSIONS)}
        onValueChange={(next) => setChosen(withStartOption(value, PERMISSIONS, next))}
      >
        <SelectTrigger
          size="sm"
          aria-label={PERMISSIONS.label}
          title={PERMISSIONS.description}
          className={FACT_SELECT}
        >
          <SelectValue>{modeFact(value)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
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
    </>
  );
}

/** What the permission mode chosen for this session means, under the line of buttons. */
export function ModeNote({ state }: { state: ReturnType<typeof useStartOptions> }) {
  const { value } = startPart(state.chosen, state.info, state.runsIn);
  const mode = PERMISSIONS.choices.find((c) => c.value === value.permissionMode);
  if (!state.info || !mode) return null;
  const refused = optionRefusal(PERMISSIONS, mode.value, state.runsIn);
  return (
    <p
      data-mode-note=""
      className={cn('text-xs', mode.warn || refused ? 'text-destructive' : 'text-muted-foreground')}
    >
      {mode.label}: {refused ?? mode.description}
    </p>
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
  const { info, chosen, setChosen, runsIn, setBacking } = state;
  // An older server says nothing of start options: the part is not offered.
  if (info === null) return children ?? null;
  const part = startPart(chosen, info, runsIn);
  const change = (next: HostedStartOptions) => setChosen(next);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="grid min-w-0 gap-2">
      <CollapsibleTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={TERMINAL.startOptions}
          title={TERMINAL.startOptionsAbout}
          className={`h-auto min-w-0 justify-start gap-1.5 px-1 py-1 text-left font-normal ${TOUCH}`}
          data-testid="start-options"
        >
          <ChevronRight
            aria-hidden="true"
            className={`size-3.5 shrink-0 ${open ? 'rotate-90' : ''}`}
          />
          <span className="shrink-0 font-medium">{TERMINAL.startOptions}</span>
          {/* On a phone two lines: one held the kind and cut the options off. */}
          <span
            className="min-w-0 text-muted-foreground max-sm:line-clamp-2 max-sm:whitespace-normal sm:truncate"
            data-testid="start-options-summary"
          >
            {[filled, part.summary].filter(Boolean).join(' · ')}
          </span>
        </Button>
      </CollapsibleTrigger>
      {part.note && (
        <p className="text-muted-foreground text-xs" data-testid="start-options-note">
          {part.note}
        </p>
      )}
      <CollapsibleContent className="grid min-w-0 gap-3 sm:ps-6">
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
          <p className="text-muted-foreground text-xs sm:col-span-2">{TERMINAL.startOptionsKept}</p>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
