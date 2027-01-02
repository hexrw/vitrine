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

/** Settings with no row: their keys stay for the settings kept under them, and they do nothing. */
const NO_ROW: ReadonlySet<string> = new Set(['glass']);

/** The settings that have a row on the page. */
export const rowsOf = (defs: readonly SettingDefinition[]): SettingDefinition[] =>
  defs.filter((def) => !NO_ROW.has(def.key));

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
      return value ? (def.names?.on ?? words.on) : (def.names?.off ?? words.off);
    case 'number':
      if (value === null) return def.nullable ?? words.none;
      return def.unit ? `${String(value)} ${def.unit}` : String(value);
    case 'text':
      return value === '' ? (def.empty ?? words.none) : String(value);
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
  const names = def.type === 'boolean' && def.names ? Object.values(def.names) : [];
  return [def.key, def.label, def.description, ...options, ...names].join(' ').toLowerCase();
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

/** The same for several rows, each given as its words: all of the search's words in one of them. */
export function matchesRow(rows: readonly string[], query: string): boolean {
  return rows.some((row) => matchesText(row, query));
}

/**
 * Whether a search is a group's own name ("Remote access"): that group is then drawn whole, as any
 * other shows only the rows the search found.
 */
export function namesGroup(label: string, query: string): boolean {
  return label.trim().toLowerCase() === query.trim().toLowerCase();
}

/** A group as the Settings page shows it and lists it in its index. */
export interface PageGroup {
  /** A group of the registry, or one of the page's own sections ("slot", "providers"). */
  id: string;
  label: string;
}

/**
 * What a search leaves of the groups: those this mode shows, and, by name, those that only Advanced
 * mode has. The page says the second, so that a setting that exists is never "no match".
 */
export function searchedGroups<G extends PageGroup>(
  groups: readonly G[],
  query: string,
  has: {
    /** The search finds something in the group. */
    finds: (id: string) => boolean;
    here: (id: string) => boolean;
    advanced: (id: string) => boolean;
  },
): { shown: G[]; hidden: G[] } {
  const found = groups.filter((g) => has.finds(g.id));
  return {
    shown: found.filter((g) => has.here(g.id)),
    hidden: query ? found.filter((g) => !has.here(g.id) && has.advanced(g.id)) : [],
  };
}

/**
 * The page's groups in order: those it lays out itself (`laidOut`: registry ids and its own
 * sections, whose labels are in `own`), then every other group of the registry in the registry's
 * order, so a group added there shows on the page and in its index with no change to either.
 */
export function pageGroups(
  registry: readonly { id: string; label: string }[],
  laidOut: readonly string[],
  own: Readonly<Record<string, string>>,
): PageGroup[] {
  const labels = new Map(registry.map((g) => [g.id, g.label]));
  const first = laidOut.flatMap((id) => {
    const label = own[id] ?? labels.get(id);
    return label ? [{ id, label }] : [];
  });
  const rest = registry.filter((g) => !laidOut.includes(g.id));
  return [...first, ...rest.map((g) => ({ id: g.id, label: g.label }))];
}

/** The page's entry that is not a group: every setting that differs from its default. */
export const CHANGED_ENTRY = 'changed';

/** The index's headings, in order, and the groups under each. */
export const INDEX_HEADINGS = ['you', 'sessions', 'comes-in', 'connections', 'computer'] as const;
export type IndexHeading = (typeof INDEX_HEADINGS)[number];
const UNDER: Record<IndexHeading, readonly string[]> = {
  you: ['mode', 'appearance', 'layout', 'board', 'helper'],
  sessions: [
    'sessions',
    'terminal',
    'permissions',
    'chat-hooks',
    'compaction',
    'scheduling',
    'slot',
    'load',
    'master',
    'improvements',
  ],
  'comes-in': ['notifications', 'inbox', 'usage'],
  connections: ['remote', 'computers', 'providers', 'composio', 'vault'],
  computer: ['desktop'],
};
/** The page's last group, which ends with Uninstall. */
const LAST_GROUP = 'retention';

/** The heading a group stands under; a group no heading names is this computer's. */
export const headingOf = (id: string): IndexHeading =>
  INDEX_HEADINGS.find((h) => UNDER[h].includes(id)) ?? 'computer';

/** The groups in the index's order, which is the page's: heading by heading. */
export function inIndexOrder<G extends PageGroup>(groups: readonly G[]): G[] {
  const place = (id: string): number => {
    if (id === LAST_GROUP) return Number.MAX_SAFE_INTEGER;
    const heading = headingOf(id);
    const at = UNDER[heading].indexOf(id);
    return INDEX_HEADINGS.indexOf(heading) * 100 + (at === -1 ? 99 : at);
  };
  return [...groups].sort((a, b) => place(a.id) - place(b.id));
}

/** The groups under their headings, for the index; a heading with none is left out. */
export function underHeadings<G extends PageGroup>(
  groups: readonly G[],
): { heading: IndexHeading; groups: G[] }[] {
  return INDEX_HEADINGS.map((heading) => ({
    heading,
    groups: groups.filter((g) => headingOf(g.id) === heading),
  })).filter((h) => h.groups.length > 0);
}

/**
 * The group the page is at: the last one whose top has passed `line` (px from the top of the
 * window), the first while none has. Scrolled to its end, the page is at the last group, or at
 * `chosen` (the group just jumped to) while its top is still on screen, since a group near the end
 * cannot be scrolled up to the line.
 */
export function currentGroup(
  tops: readonly { id: string; top: number }[],
  line: number,
  atEnd = false,
  chosen: string | null = null,
): string | null {
  if (tops.length === 0) return null;
  if (atEnd) {
    const picked = chosen ? tops.find((t) => t.id === chosen) : undefined;
    if (picked && picked.top >= 0) return picked.id;
    return tops[tops.length - 1]?.id ?? null;
  }
  let at = tops[0]?.id ?? null;
  for (const { id, top } of tops) if (top <= line) at = id;
  return at;
}

/** A titled section of a long group; `title` null: what no section names, last. */
export interface PageSection {
  title: string | null;
  defs: SettingDefinition[];
}

/**
 * A group's settings in its sections, each section where the registry first names it and its
 * settings in the registry's order. None for a group with no sections: one card holds it. What the
 * registry names first and in no section, such as a switch for all of the others, stands over them.
 */
export function sectionsOf(defs: readonly SettingDefinition[]): PageSection[] {
  const named = new Map<string, SettingDefinition[]>();
  const rest: SettingDefinition[] = [];
  for (const def of defs) {
    if (!def.section) rest.push(def);
    else named.set(def.section, [...(named.get(def.section) ?? []), def]);
  }
  if (named.size === 0) return [];
  const sections: PageSection[] = [...named].map(([title, of]) => ({ title, defs: of }));
  if (rest.length === 0) return sections;
  const untitled = { title: null, defs: rest };
  return defs[0]?.section ? [...sections, untitled] : [untitled, ...sections];
}

/** The names of a group's sections, in order, for the index; none for a group with one card. */
export const sectionTitles = (defs: readonly SettingDefinition[]): string[] =>
  sectionsOf(defs).flatMap((s) => (s.title === null ? [] : [s.title]));

/** A section's id in the page: "section-sessions-sleep-and-archive". */
export const sectionAnchor = (group: string, title: string): string =>
  `section-${group}-${title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')}`;

/** A group's id in the page, and the hash of a link to it (`/settings#settings-providers`). */
export const anchorOf = (id: string): string => `settings-${id}`;

/** The address of one group. */
export const groupHref = (id: string): string => `/settings?group=${encodeURIComponent(id)}`;

/** The group an address asks for: `?group=<id>`, or the hash of a link made before that. */
export function groupAsked(search: string | undefined, hash: string): string | null {
  if (search) return search;
  const id = hash.replace(/^#/, '');
  const prefix = anchorOf('');
  return id.startsWith(prefix) && id.length > prefix.length ? id.slice(prefix.length) : null;
}

/**
 * The one group the page shows while nothing is searched: the one asked for while the page has it,
 * else the first; on a phone none, which is the list of groups.
 */
export function groupOn(
  groups: readonly PageGroup[],
  asked: string | null,
  phone: boolean,
): string | null {
  if (asked !== null && groups.some((g) => g.id === asked)) return asked;
  return phone ? null : (groups[0]?.id ?? null);
}

/** The group `step` places after `id` (before, when negative), staying at the ends. */
export function stepGroup(ids: readonly string[], id: string | null, step: number): string | null {
  if (ids.length === 0) return null;
  const at = id === null ? -1 : ids.indexOf(id);
  const next = at === -1 ? (step > 0 ? 0 : ids.length - 1) : at + step;
  return ids[Math.min(ids.length - 1, Math.max(0, next))] ?? null;
}

/** Text cut where a search's words are in it (case ignored), for marking them on the page. */
export function markWords(text: string, query: string): { text: string; hit: boolean }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const lower = text.toLowerCase();
  const hits: [number, number][] = [];
  for (const word of words) {
    for (let at = lower.indexOf(word); at >= 0; at = lower.indexOf(word, at + word.length)) {
      hits.push([at, at + word.length]);
    }
  }
  if (hits.length === 0) return text ? [{ text, hit: false }] : [];
  hits.sort((a, b) => a[0] - b[0]);
  const parts: { text: string; hit: boolean }[] = [];
  let end = 0;
  for (const [from, to] of hits) {
    if (from > end) parts.push({ text: text.slice(end, from), hit: false });
    if (to > end) parts.push({ text: text.slice(Math.max(from, end), to), hit: true });
    end = Math.max(end, to);
  }
  if (end < text.length) parts.push({ text: text.slice(end), hit: false });
  // Neighbouring marked pieces (overlapping words) read as one mark.
  return parts.reduce<{ text: string; hit: boolean }[]>((out, part) => {
    const last = out.at(-1);
    if (last && last.hit === part.hit) last.text += part.text;
    else out.push({ ...part });
    return out;
  }, []);
}
