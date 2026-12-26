// The New session dialog's Start options: closed by default, one line of what will apply
// (prefilled with the defaults in Settings, Sessions), changeable for this one session. The
// options and their words come from src/shared/start-options.ts; what it sends is the whole
// record (web/src/lib/start-options.ts), checked again by the server and the daemon. While the
// setting sdkSessions is on, its first row says what the session runs in. The model is a create's
// own field, for this start only: no setting holds a default and a wake names none.
import { SESSION_MODELS } from '@shared/sdk-control';
import { CLAUDE_DEFAULT, FOLDER_PATTERN, START_OPTIONS } from '@shared/start-options';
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
  modelRequest,
  optionRefusal,
  startPart,
  startRequest,
  withStartOption,
} from '@/lib/start-options';
import { cn } from '@/lib/utils';

const FOLDER = new RegExp(FOLDER_PATTERN);
/** 44 px for a finger; a minimum, as the stock trigger's own height is the stronger rule. */
const TOUCH = 'pointer-coarse:min-h-11';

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

export function StartOptionsPart({
  state,
  refusal = null,
  startOpen = false,
  filled = null,
  fieldsOnly = false,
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
  /** Only those fields: the session is opened, not started. */
  fieldsOnly?: boolean;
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
  const { info, chosen, setChosen, runsIn, setBacking, model, setModel } = state;
  // An older server says nothing of start options: the part is not offered.
  if (info === null) return children ?? null;
  const part = startPart(chosen, info, runsIn, model);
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
            className={`size-3.5 shrink-0 transition-transform ${open ? 'rotate-90' : ''}`}
          />
          <span className="shrink-0 font-medium">{TERMINAL.startOptions}</span>
          {/* On a phone two lines: one held the kind and cut the options off. */}
          <span
            className="min-w-0 text-muted-foreground max-sm:line-clamp-2 max-sm:whitespace-normal sm:truncate"
            data-testid="start-options-summary"
          >
            {[filled, fieldsOnly ? null : part.summary].filter(Boolean).join(' · ')}
          </span>
        </Button>
      </CollapsibleTrigger>
      {part.note && !fieldsOnly && (
        <p className="text-muted-foreground text-xs" data-testid="start-options-note">
          {part.note}
        </p>
      )}
      <CollapsibleContent className="grid min-w-0 gap-3 sm:ps-6">
        {children && (
          // Two beside each other from 640 px: one under the other they filled the window.
          <div
            className={cn(
              'grid min-w-0 items-start gap-x-5 gap-y-3',
              !fieldsOnly && 'sm:grid-cols-2',
            )}
          >
            {children}
          </div>
        )}
        {!fieldsOnly && (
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
            <div className="grid min-w-0 gap-1.5" data-testid="start-model">
              <Label htmlFor={`${base}-model`}>{TERMINAL.startModel}</Label>
              <Select value={model} onValueChange={setModel}>
                <SelectTrigger
                  id={`${base}-model`}
                  aria-label={TERMINAL.startModel}
                  className="w-full min-w-0"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SESSION_MODELS.map((m) => (
                    <SelectItem key={m.value} value={m.value}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-muted-foreground text-xs">{TERMINAL.startModelAbout}</p>
            </div>
            {START_OPTIONS.map((option) => {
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
              // What the kind does not take: still listed, disabled, with why beneath the row.
              const refused = option.choices.flatMap(
                (c) => optionRefusal(option, c.value, runsIn) ?? [],
              );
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
                        <SelectItem
                          key={c.value}
                          value={c.value}
                          disabled={optionRefusal(option, c.value, runsIn) !== null}
                          className={TOUCH}
                        >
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
                  {refused.map((why) => (
                    <p
                      key={why}
                      className={`text-xs ${optionRefusal(option, value, runsIn) ? 'text-destructive' : 'text-muted-foreground'}`}
                      data-testid="start-option-refused"
                    >
                      {why}
                    </p>
                  ))}
                </div>
              );
            })}
            <p className="text-muted-foreground text-xs sm:col-span-2">
              {TERMINAL.startOptionsKept}
            </p>
          </div>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
