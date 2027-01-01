// A model by the name people use, from its id: on the pages, and in what the server says a session
// waits for.

/** The families a name is made of. */
export const FAMILIES = ['opus', 'sonnet', 'haiku', 'fable', 'mythos'];

/** "claude-opus-5-5" → "Opus 5.5"; "claude-3-5-haiku-20241022" → "Haiku 3.5"; others unchanged. */
export function modelName(model: string): string {
  const [first, ...parts] = model.toLowerCase().split('-');
  if (first !== 'claude') return model;
  const family =
    parts.find((p) => FAMILIES.includes(p)) ?? parts.find((p) => /^[a-z]{3,}$/.test(p));
  if (!family) return model;
  // Version numbers: short digit runs; an eight-digit date is a release stamp, not a version.
  const version = parts.filter((p) => /^\d{1,2}$/.test(p));
  const name = (family[0] ?? '').toUpperCase() + family.slice(1);
  return version.length > 0 ? `${name} ${version.join('.')}` : name;
}
