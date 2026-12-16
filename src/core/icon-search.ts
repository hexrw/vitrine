// Finding icons by words, over the names of the sets the server keeps (icon-source.ts): every word
// must match a part of the name (`bug` in `bug-off`), whole parts first, plain names before their
// variants (outline, fill, ...), shorter names first, then the sets in ICON_SETS' order. A few
// words people use for the same thing count as each other (db and database). Plain data.

/** Words that find the same icons. */
const SAME: Record<string, readonly string[]> = {
  db: ['database'],
  database: ['db'],
  sql: ['database'],
  doc: ['file', 'book'],
  docs: ['book', 'file'],
  documentation: ['book'],
  test: ['flask', 'beaker', 'test-tube'],
  tests: ['flask', 'beaker'],
  deploy: ['rocket'],
  release: ['rocket', 'package'],
  ship: ['rocket'],
  fix: ['wrench', 'bug'],
  bugfix: ['bug'],
  error: ['alert', 'bug'],
  ui: ['layout', 'palette'],
  design: ['palette', 'pen'],
  auth: ['key', 'lock'],
  login: ['key', 'lock'],
  security: ['shield', 'lock'],
  speed: ['gauge', 'zap'],
  performance: ['gauge'],
  chart: ['chart', 'graph'],
  metrics: ['chart', 'gauge'],
  mail: ['mail', 'envelope'],
  email: ['mail', 'envelope'],
  chat: ['message', 'chat'],
  settings: ['settings', 'gear', 'cog'],
  config: ['settings', 'gear', 'cog'],
  cli: ['terminal'],
  shell: ['terminal'],
  search: ['search', 'magnifying'],
  find: ['search'],
  ai: ['sparkles', 'brain', 'robot'],
  bot: ['robot', 'bot'],
  money: ['coins', 'dollar', 'wallet'],
  payment: ['credit-card', 'wallet'],
  cart: ['cart', 'shopping'],
  shop: ['shopping', 'store'],
  calendar: ['calendar'],
  date: ['calendar'],
  time: ['clock'],
  video: ['video', 'film'],
  image: ['image', 'photo'],
  screenshot: ['camera', 'image'],
  icon: ['shapes', 'icons'],
  icons: ['shapes'],
};

/** Parts that make a name a variant of a plainer one. */
const VARIANT = new Set([
  'outline',
  'outlined',
  'fill',
  'filled',
  'bold',
  'light',
  'thin',
  'duotone',
  'sharp',
  'rounded',
  'round',
  'solid',
  'twotone',
  'mini',
  'micro',
  'off',
  'alt',
  'line',
  '16',
  '20',
  '24',
  '32',
]);

/** The words of a query: lowercase letters and digits, each with the words that mean the same. */
export function queryWords(query: string): string[][] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 0)
    .slice(0, 6)
    .map((w) => [w, ...(SAME[w] ?? [])]);
}

/** How well one of a word's forms matches a name's parts: 0 when none does. */
function wordScore(parts: readonly string[], name: string, forms: readonly string[]): number {
  let best = 0;
  forms.forEach((form, n) => {
    // The word as typed counts a little more than the words that mean the same.
    const own = n === 0 ? 1 : 0;
    const multi = form.includes('-');
    if (multi ? name.includes(form) : parts.includes(form)) best = Math.max(best, 10 + own);
    else if (parts.some((p) => p.startsWith(form))) best = Math.max(best, 6 + own);
    else if (form.length >= 3 && name.includes(form)) best = Math.max(best, 3 + own);
  });
  return best;
}

/** A name's score for the query's words; 0 when a word matches nothing. */
export function scoreName(name: string, words: readonly (readonly string[])[]): number {
  if (words.length === 0) return 0;
  // Every way a word matches has it inside the name: most names go here, before any split.
  if (!words.every((forms) => forms.some((form) => name.includes(form)))) return 0;
  const parts = name.split('-');
  let score = 0;
  for (const forms of words) {
    const s = wordScore(parts, name, forms);
    if (s === 0) return 0;
    score += s;
  }
  const variants = parts.filter((p) => VARIANT.has(p)).length;
  return score - variants * 1.5 - (parts.length - variants - words.length) * 0.5;
}

/** The best names over sets given in their rank, each `set:name`, at most `limit`. */
export function rankNames(
  sets: readonly { prefix: string; names: readonly string[] }[],
  query: string,
  limit: number,
): string[] {
  const words = queryWords(query);
  if (words.length === 0) return [];
  const found: { full: string; score: number; rank: number }[] = [];
  sets.forEach((set, rank) => {
    for (const name of set.names) {
      const score = scoreName(name, words);
      if (score > 0) found.push({ full: `${set.prefix}:${name}`, score, rank });
    }
  });
  found.sort((a, b) => b.score - a.score || a.rank - b.rank || a.full.length - b.full.length);
  return found.slice(0, limit).map((f) => f.full);
}
