// Anchors for a session's sections, and which one the reader is in.

/**
 * The anchor of the group of exhibits without a section ("not-in-a-section"), kept as links
 * to it were written; its label is the glossary's UNSECTIONED.
 */
const UNSECTIONED_ANCHOR = 'Not in a section';

export { UNSECTIONED } from './glossary';

const MAX = 60;

/** A section name as a URL fragment: "Assignments tab (1440 px)" → "assignments-tab-1440-px". */
export function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX)
    .replace(/^-+|-+$/g, '');
  return slug || 'section';
}

/** One anchor per section, in order; a repeated slug gets a number. Null is the unsectioned group. */
export function sectionAnchors(names: readonly (string | null)[]): string[] {
  const taken = new Set<string>();
  return names.map((name) => {
    const base = slugify(name ?? UNSECTIONED_ANCHOR);
    let anchor = base;
    for (let n = 2; taken.has(anchor); n++) anchor = `${base}-${n}`;
    taken.add(anchor);
    return anchor;
  });
}

/**
 * The section being read: the last one whose top has passed `line` (both in
 * viewport pixels), or the last of all once the page is scrolled to its end.
 * -1 while every section is still below the line.
 */
export function currentSection(tops: readonly number[], line: number, atEnd: boolean): number {
  if (tops.length === 0) return -1;
  if (atEnd) return tops.length - 1;
  let current = -1;
  tops.forEach((top, i) => {
    if (top <= line) current = i;
  });
  return current;
}
