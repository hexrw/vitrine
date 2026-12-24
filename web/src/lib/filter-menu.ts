// A page's Filters menu as plain data (components/filter-menu.tsx draws it): groups of choices of
// which one holds, each with the choice that filters nothing.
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
