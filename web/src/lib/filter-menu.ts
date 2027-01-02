// A page's Filters menu as plain data (components/filter-menu.tsx draws it): groups of choices of
// which one holds, each with the choice that filters nothing. The Sessions list's own menu
// (features/terminal/list-controls.tsx) draws its filter by computer from the same.
import { type ComputerFilter, passesComputer } from './computers';
import { COMPUTERS } from './glossary-computers';

export interface FilterChoice {
  value: string;
  label: string;
  /** How many it keeps, when known. */
  count?: number;
}

export interface FilterGroup {
  label: string;
  value: string;
  /** The choice the group starts on; any other counts as on. */
  none: string;
  options: readonly FilterChoice[];
  onChange: (value: string) => void;
}

/** A filter that is on or off, beside the groups. */
export interface FilterSwitch {
  label: string;
  on: boolean;
  /** How many it keeps, when known. */
  count?: number;
  onChange: (on: boolean) => void;
}

/**
 * The filter by computer, each choice with how many sessions it keeps: `here` of this computer, and
 * the linked computers' `rows`. Null while none is linked (no `choices`): no filter is shown then.
 */
export function computerGroup({
  choices,
  value,
  here,
  rows,
  onChange,
}: {
  choices: readonly { value: ComputerFilter; label: string }[];
  value: ComputerFilter;
  here: number;
  rows: readonly { computerId: string }[];
  onChange: (value: ComputerFilter) => void;
}): FilterGroup | null {
  if (choices.length === 0) return null;
  return {
    label: COMPUTERS.filter,
    value,
    none: 'all',
    options: choices.map((c) => ({
      ...c,
      count:
        (passesComputer(c.value, null) ? here : 0) +
        rows.filter((r) => passesComputer(c.value, r.computerId)).length,
    })),
    onChange,
  };
}

const isOn = (g: Pick<FilterGroup, 'value' | 'none'>): boolean => g.value !== g.none;

type SwitchState = Pick<FilterSwitch, 'label' | 'on'>;

/** How many groups hold another choice than the one they start on, and how many switches are on. */
export const filtersOn = (
  groups: readonly Pick<FilterGroup, 'value' | 'none'>[],
  switches: readonly SwitchState[] = [],
): number => groups.filter(isOn).length + switches.filter((s) => s.on).length;

/** What is on, in words, for the button's tooltip: "Kind: Question, Group: By project". */
export const filtersText = (
  groups: readonly Pick<FilterGroup, 'label' | 'value' | 'none' | 'options'>[],
  switches: readonly SwitchState[] = [],
): string =>
  [
    ...groups
      .filter(isOn)
      .map((g) => `${g.label}: ${g.options.find((o) => o.value === g.value)?.label ?? g.value}`),
    ...switches.filter((s) => s.on).map((s) => s.label),
  ].join(', ');
