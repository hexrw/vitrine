// The Settings page's logic on the registry: which settings a search finds, which differ from
// their defaults, and a value in words. Plain data in and out.
import type { AppSettings, SettingDefinition } from '@shared/types';

/** A setting's value in the settings (an older server's missing field reads as the default). */
export function settingValue(settings: AppSettings, def: SettingDefinition): unknown {
  const value = (settings as unknown as Record<string, unknown>)[def.key];
  return value === undefined ? def.default : value;
}

const same = (a: unknown, b: unknown): boolean => {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => x === b[i]);
  }
  return a === b;
};

/** Whether a setting differs from its default. An unordered list compares its items only. */
export function isChanged(def: SettingDefinition, value: unknown): boolean {
  if (def.type === 'list' && !def.ordered && Array.isArray(value) && Array.isArray(def.default)) {
    return !same([...value].sort(), [...def.default].sort());
  }
  return !same(value, def.default);
}

/** The settings of a list that differ from their defaults, in order. */
export function changedOf(defs: readonly SettingDefinition[], settings: AppSettings) {
  return defs.filter((def) => isChanged(def, settingValue(settings, def)));
}

/** A value in words: a choice's label, a number with its unit, on or off. */
export function valueText(
  def: SettingDefinition,
  value: unknown,
  words: { on: string; off: string; none: string },
): string {
  switch (def.type) {
    case 'choice':
      return def.options.find((o) => o.value === value)?.label ?? String(value);
    case 'boolean':
      return value ? words.on : words.off;
    case 'number':
      if (value === null) return def.nullable ?? words.none;
      return def.unit ? `${String(value)} ${def.unit}` : String(value);
    case 'text':
      return value === '' ? words.none : String(value);
    case 'list': {
      const items = Array.isArray(value) ? value : [];
      if (items.length === 0) return words.none;
      const label = (v: unknown) => def.options?.find((o) => o.value === v)?.label ?? String(v);
      return items.map(label).join(', ');
    }
  }
}

/** Every word a setting answers to: its key, label, description and choices. */
function wordsOf(def: SettingDefinition): string {
  const options = 'options' in def && def.options ? def.options.map((o) => o.label) : [];
  return [def.key, def.label, def.description, ...options].join(' ').toLowerCase();
}

/** Whether a search finds a setting: every word of it in the setting's words. */
export function matches(def: SettingDefinition, query: string): boolean {
  return matchesText(wordsOf(def), query);
}

/** The same for a part of the page that is not a setting (a section's title and description). */
export function matchesText(text: string, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = text.toLowerCase();
  return words.every((w) => haystack.includes(w));
}
