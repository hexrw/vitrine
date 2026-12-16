// Icons for projects and sessions: a name from one of the Iconify sets Vitrine offers (`set:name`,
// such as `lucide:bug`; the sets and the check of a name are in icon-sets.ts, which the board's
// first load leaves out) and a colour of the palette, stored by its name. The server fetches a
// set's data once and keeps it (src/core/icon-source.ts); pages draw it through the server only
// (components/icon-mark.tsx). Until one is chosen, a default: the first letter on a colour derived
// from what is stable about it. For the server, the command and the web app; plain data only.
// docs/icons.md has the sources, the cache and the licences.

/**
 * The palette, by name: what is stored and what the command takes. The values are tokens in
 * web/src/styles/app.css (`--icon-<name>`, light and dark), each 3:1 on every row shade
 * (web/src/lib/icons.test.ts). No orange: it means "waiting on you" and nothing else.
 */
export const ICON_COLORS = [
  'red',
  'pink',
  'magenta',
  'violet',
  'indigo',
  'blue',
  'cyan',
  'teal',
  'green',
  'olive',
  'gold',
  'brown',
  'slate',
] as const;

export type IconColor = (typeof ICON_COLORS)[number];

export const isIconColor = (value: unknown): value is IconColor =>
  typeof value === 'string' && (ICON_COLORS as readonly string[]).includes(value);

/** Who chose an icon: the session itself or the owner. The owner's choice is never overwritten. */
export type IconSetter = 'agent' | 'owner';

/** A stable number for a text (FNV-1a), for defaults that never move. */
export function stableHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The default's colour: derived from what does not change (a ticket, an id, a project's name). */
export const defaultColor = (seed: string): IconColor =>
  ICON_COLORS[stableHash(seed) % ICON_COLORS.length] ?? 'slate';

/** The default's letter: the label's first letter or digit, upper case; '·' when it has none. */
export function defaultGlyph(label: string | null | undefined): string {
  const found = (label ?? '').match(/[\p{L}\p{N}]/u)?.[0];
  return found ? found.toLocaleUpperCase() : '·';
}

/** What a mark draws: a chosen icon, or the default's letter, on a colour of the palette. */
export type MarkLook =
  | { kind: 'icon'; name: string; color: IconColor; by: IconSetter }
  | { kind: 'default'; glyph: string; color: IconColor };

/**
 * What a session's or project's mark shows: its icon when one was chosen (and is still a valid
 * name and colour), else the default from `label` (the letter) and `seed` (the colour).
 */
export function markLook(
  icon: { name: string; color: string; by: IconSetter } | null | undefined,
  label: string | null | undefined,
  seed: string,
): MarkLook {
  // The server checked the name; the colour goes into a style, so it is checked here too.
  if (icon && isIconColor(icon.color)) {
    return { kind: 'icon', name: icon.name, color: icon.color, by: icon.by };
  }
  return { kind: 'default', glyph: defaultGlyph(label), color: defaultColor(seed) };
}
