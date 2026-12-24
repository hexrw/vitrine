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

const isOn = (g: Pick<FilterGroup, 'value' | 'none'>): boolean => g.value !== g.none;

/** How many groups hold another choice than the one they start on. */
export const filtersOn = (groups: readonly Pick<FilterGroup, 'value' | 'none'>[]): number =>
  groups.filter(isOn).length;

/** What is on, in words, for the button's tooltip: "Kind: Question, Group: By project". */
export const filtersText = (
  groups: readonly Pick<FilterGroup, 'label' | 'value' | 'none' | 'options'>[],
): string =>
  groups
    .filter(isOn)
    .map((g) => `${g.label}: ${g.options.find((o) => o.value === g.value)?.label ?? g.value}`)
    .join(', ');
