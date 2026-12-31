// What a team costs and its two limits, one group on its page (docs/teams.md, "What a team costs,
// and its limits"). Costs are left out where the owner has them switched off (Settings, Usage). The
// limits change on the computer itself alone: a paired device reads them.
import type { NumberSettingDefinition, TeamLimits, TeamResponse } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { type ReactNode, type Ref, useId } from 'react';
import { settingsQuery } from '@/api/queries';
import { GROUP_HEADING, GROUP_NOTE } from '@/components/page-group';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Switch } from '@/components/ui/switch';
import { isPairedDevice } from '@/features/remote/caller';
import { NumberField } from '@/features/settings/controls';
import { Row } from '@/features/settings/settings-group';
import { REMOTE } from '@/lib/glossary-remote';
import { TEAM_COST } from '@/lib/glossary-team';
import {
  BUDGET_MAX,
  budgetWords,
  costRows,
  firstBudget,
  memberCosts,
  RUNNING_MAX,
} from '@/lib/team-page';

/** Whether cost is shown anywhere (Settings, `usageShowCost`). */
export const useShowsCost = (): boolean =>
  useQuery({ ...settingsQuery, select: (r) => r.settings.usageShowCost ?? true }).data ?? true;

/** What a limit's field takes; its label and its words are the row's. */
const field = (of: Pick<NumberSettingDefinition, 'min' | 'max' | 'step' | 'unit' | 'label'>) =>
  ({
    group: 'sessions',
    of: 'computer',
    type: 'number',
    description: '',
    default: 0,
    ...of,
  }) as NumberSettingDefinition;

const BUDGET = field({
  label: TEAM_COST.budget,
  min: 1,
  max: BUDGET_MAX,
  step: 1,
  unit: TEAM_COST.budgetUnit,
});
const RUNNING = field({
  label: TEAM_COST.running,
  min: 1,
  max: RUNNING_MAX,
  step: 1,
  unit: TEAM_COST.runningUnit,
});

export function TeamCostGroup({
  data,
  headingRef,
  onLimits,
}: {
  data: TeamResponse;
  /** Takes the focus from the paused notice's Go to its limits. */
  headingRef: Ref<HTMLHeadingElement>;
  onLimits: (change: TeamLimits) => void;
}): ReactNode {
  const shows = useShowsCost();
  const each =
    useQuery({ ...settingsQuery, select: (r) => r.settings.startedSessionsEach ?? 3 }).data ?? 3;
  const cost = shows ? data.cost : undefined;
  const { limits } = data;
  if (!cost && !limits) return null;
  const members = cost ? memberCosts(cost, data) : [];
  return (
    <section aria-labelledby="team-cost" data-team-section="cost" className="mt-6">
      <h2
        id="team-cost"
        ref={headingRef}
        tabIndex={-1}
        className={`${GROUP_HEADING} w-fit scroll-mt-24 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring`}
      >
        {!cost ? TEAM_COST.limitsOnly : limits ? TEAM_COST.title : TEAM_COST.costOnly}
      </h2>
      <div className="grouped">
        {cost &&
          costRows(cost, limits).map((row) => (
            <Row key={row.key} title={row.label} description={row.about ?? null}>
              <span data-team-cost={row.key} className="text-sm tabular-nums">
                {row.value}
              </span>
            </Row>
          ))}
        {members.length > 0 && (
          <Collapsible className="grouped-row">
            <CollapsibleTrigger className="group/by flex min-h-(--group-row-h) w-full items-center gap-1.5 px-3 text-left text-sm outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
              {TEAM_COST.bySession}
              <ChevronRight
                aria-hidden="true"
                className="size-3.5 text-muted-foreground transition-transform group-data-[state=open]/by:rotate-90 motion-reduce:transition-none"
              />
            </CollapsibleTrigger>
            <CollapsibleContent>
              <ul className="grid gap-2 px-3 pb-2.5 text-sm">
                {members.map((m) => (
                  <li
                    key={m.hostedId}
                    data-team-member-cost={m.hostedId}
                    className="flex flex-wrap items-baseline justify-between gap-x-6"
                  >
                    <span className="min-w-0 break-words">{m.title}</span>
                    <span className="text-muted-foreground tabular-nums">{m.words}</span>
                  </li>
                ))}
              </ul>
            </CollapsibleContent>
          </Collapsible>
        )}
        {limits && (
          <>
            <Limit
              title={TEAM_COST.budget}
              about={TEAM_COST.budgetAbout}
              def={BUDGET}
              value={limits.budgetUsd}
              words={
                limits.budgetUsd === null
                  ? TEAM_COST.budgetNone
                  : TEAM_COST.budgetValue(budgetWords(limits.budgetUsd))
              }
              start={firstBudget(data.cost?.byItselfUsd ?? 0)}
              onChange={(budgetUsd) => onLimits({ budgetUsd })}
            />
            <Limit
              title={TEAM_COST.running}
              about={TEAM_COST.runningAbout(each)}
              def={RUNNING}
              value={limits.maxRunning}
              words={
                limits.maxRunning === null
                  ? TEAM_COST.runningNone
                  : TEAM_COST.runningValue(limits.maxRunning)
              }
              start={Math.min(each, RUNNING_MAX)}
              onChange={(maxRunning) => onLimits({ maxRunning })}
            />
          </>
        )}
      </div>
      {cost && <p className={`${GROUP_NOTE} mt-1.5`}>{TEAM_COST.listPrice}</p>}
    </section>
  );
}

/** One limit: a switch, and its number while it is on; its value in words where it cannot change. */
function Limit({
  title,
  about,
  def,
  value,
  words,
  start,
  onChange,
}: {
  title: string;
  about: string;
  def: NumberSettingDefinition;
  /** Null: no limit of its own. */
  value: number | null;
  words: string;
  /** What it begins with when it is switched on. */
  start: number;
  onChange: (value: number | null) => void;
}) {
  const id = useId();
  if (isPairedDevice()) {
    return (
      <Row title={title} description={about}>
        <span data-only-on-mac="" className="text-muted-foreground text-sm">
          {words} · {REMOTE.onlyOnMac}
        </span>
      </Row>
    );
  }
  return (
    <Row title={title} description={about} htmlFor={id}>
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-sm pointer-coarse:[&_input]:h-11">
        {value === null ? (
          <span className="text-muted-foreground">{words}</span>
        ) : (
          <NumberField id={`${id}-n`} def={def} value={value} label={title} onSave={onChange} />
        )}
        <Switch
          id={id}
          checked={value !== null}
          onCheckedChange={(on) => onChange(on ? start : null)}
        />
      </div>
    </Row>
  );
}
