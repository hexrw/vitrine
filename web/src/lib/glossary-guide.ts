// The Guide page's words (docs/guide.md); its name, Guide, is COLUMN's in glossary.ts, since the
// column shows it. Loaded with the page only.

export const GUIDE = {
  search: 'Search the guide',
  placeholder: 'What do you want to do?',
  results: 'Pages found',
  /** A result's part that matches best: "Under “From an earlier message”". */
  part: (heading: string) => `Under “${heading}”`,
  none: (words: string) => `No page matches “${words}”`,
  noneNote: 'Try other words, or clear the search to see every page.',
  /** The checkout has no guide/ folder, or an empty one. */
  missing: 'The guide is not installed',
  missingNote: 'Vitrine found no guide pages beside it. Installing Vitrine again puts them back.',
  noPage: 'The guide has no such page',
  noPageNote: 'It may have been renamed. The guide lists every page it has.',
  all: 'Show every page',
  failed: 'The guide could not be read',
} as const;
