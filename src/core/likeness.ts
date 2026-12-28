// How alike two short texts are by their words, with no model: the improvements' reviewer marks
// similar suggestions with it (src/server/improve/tools.ts) and the prompt audit knows a finding
// it filed before by it (prompt-audit.ts).

const STOP = new Set(
  'the and for with that this from when what into than then them they their your you are was were not but all any can its has have had will would should must also only each every more most less over such like just been being does did done use used using run runs'.split(
    ' ',
  ),
);

/** The words a text is searched by: lower case, three letters or more, common words left out. */
export function wordsOf(text: string): string[] {
  return [
    ...new Set(
      text
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3 && !STOP.has(w)),
    ),
  ];
}

/** Overlap of two texts' words (0 to 1). */
export function likeness(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const set = new Set(b);
  const shared = a.filter((w) => set.has(w)).length;
  return shared / (a.length + b.length - shared);
}
