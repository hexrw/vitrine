// The Iconify sets Vitrine offers and the one check of an icon's name (docs/icons.md). Apart from
// icons.ts so the board's first load, which draws marks but never checks names, leaves it out.
/** A set Vitrine offers, with what its licence asks to be said of it. */
export interface IconSet {
  prefix: string;
  name: string;
  author: string;
  /** SPDX id. */
  license: string;
  licenseUrl: string;
  /** About how many icons it holds. */
  total: number;
}

/**
 * The sets offered, in the order search ranks them: monochrome sets (they take the palette's
 * colour) under licences that allow drawing them in an app. CC-BY sets want their author named:
 * the picker names every set's author and licence, and so does docs/icons.md.
 */
export const ICON_SETS: readonly IconSet[] = [
  {
    prefix: 'lucide',
    name: 'Lucide',
    author: 'Lucide Contributors',
    license: 'ISC',
    licenseUrl: 'https://github.com/lucide-icons/lucide/blob/main/LICENSE',
    total: 2198,
  },
  {
    prefix: 'tabler',
    name: 'Tabler Icons',
    author: 'Paweł Kuna',
    license: 'MIT',
    licenseUrl: 'https://github.com/tabler/tabler-icons/blob/master/LICENSE',
    total: 6991,
  },
  {
    prefix: 'ph',
    name: 'Phosphor',
    author: 'Phosphor Icons',
    license: 'MIT',
    licenseUrl: 'https://github.com/phosphor-icons/core/blob/main/LICENSE',
    total: 9072,
  },
  {
    prefix: 'mdi',
    name: 'Material Design Icons',
    author: 'Pictogrammers',
    license: 'Apache-2.0',
    licenseUrl: 'https://github.com/Templarian/MaterialDesign/blob/master/LICENSE',
    total: 7447,
  },
  {
    prefix: 'carbon',
    name: 'Carbon',
    author: 'IBM',
    license: 'Apache-2.0',
    licenseUrl: 'https://github.com/carbon-design-system/carbon/blob/main/LICENSE',
    total: 2644,
  },
  {
    prefix: 'ri',
    name: 'Remix Icon',
    author: 'Remix Design',
    license: 'Apache-2.0',
    licenseUrl: 'https://github.com/Remix-Design/RemixIcon/blob/master/License',
    total: 3188,
  },
  {
    prefix: 'heroicons',
    name: 'Heroicons',
    author: 'Refactoring UI Inc',
    license: 'MIT',
    licenseUrl: 'https://github.com/tailwindlabs/heroicons/blob/master/LICENSE',
    total: 1288,
  },
  {
    prefix: 'octicon',
    name: 'Octicons',
    author: 'GitHub',
    license: 'MIT',
    licenseUrl: 'https://github.com/primer/octicons/blob/main/LICENSE',
    total: 782,
  },
  {
    prefix: 'simple-icons',
    name: 'Simple Icons (brands)',
    author: 'Simple Icons Collaborators',
    license: 'CC0-1.0',
    licenseUrl: 'https://github.com/simple-icons/simple-icons/blob/develop/LICENSE.md',
    total: 3478,
  },
  {
    prefix: 'game-icons',
    name: 'Game Icons',
    author: 'Game-icons.net contributors',
    license: 'CC-BY-3.0',
    licenseUrl: 'https://github.com/game-icons/icons/blob/master/license.txt',
    total: 4133,
  },
];

export const ICON_NAME_MAX = 80;
/** `set:name`, both parts in Iconify's form: lowercase letters, digits and single hyphens. */
const NAME_FORM = /^([a-z0-9]+(?:-[a-z0-9]+)*):([a-z0-9]+(?:-[a-z0-9]+)*)$/;

/**
 * The one check of an icon's name: `set:name` in Iconify's form, from a set Vitrine offers. Null
 * when it is not one.
 */
export function iconName(text: unknown): { prefix: string; name: string } | null {
  if (typeof text !== 'string' || text.length > ICON_NAME_MAX) return null;
  const m = NAME_FORM.exec(text);
  if (!m?.[1] || !m[2] || !ICON_SETS.some((s) => s.prefix === m[1])) return null;
  return { prefix: m[1], name: m[2] };
}
