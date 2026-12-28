// Two texts compared line by line: which lines go, which come and which stay, for the card of a
// file edit (askedEdit in conversation.ts). Pure.

/** A line of the comparison; `at`: its place in the new text for one that comes, else in the old. */
export interface DiffRow {
  sign: ' ' | '-' | '+';
  at: number;
}

/** Pairs of lines compared at most; a longer change is all its old lines, then all its new ones. */
const MAX_PAIRS = 1_000_000;

/** The rows from `old` to `now`, with as many lines kept as there can be; what goes comes first. */
export function lineDiff(old: readonly string[], now: readonly string[]): DiffRow[] {
  let start = 0;
  while (start < old.length && start < now.length && old[start] === now[start]) start += 1;
  let [oldEnd, nowEnd] = [old.length, now.length];
  while (oldEnd > start && nowEnd > start && old[oldEnd - 1] === now[nowEnd - 1]) {
    oldEnd -= 1;
    nowEnd -= 1;
  }
  const rows: DiffRow[] = [];
  for (let at = 0; at < start; at += 1) rows.push({ sign: ' ', at });
  const [gone, come] = [oldEnd - start, nowEnd - start];
  let [i, j] = [0, 0];
  if (gone > 0 && come > 0 && gone * come <= MAX_PAIRS) {
    // kept[i][j]: how many lines the two rests have in common, from the i-th and the j-th on.
    const width = come + 1;
    const kept = new Uint32Array((gone + 1) * width);
    const at = (a: number, b: number) => kept[a * width + b] ?? 0;
    const same = (a: number, b: number) => old[start + a] === now[start + b];
    for (let a = gone - 1; a >= 0; a -= 1) {
      for (let b = come - 1; b >= 0; b -= 1) {
        kept[a * width + b] = same(a, b)
          ? at(a + 1, b + 1) + 1
          : Math.max(at(a + 1, b), at(a, b + 1));
      }
    }
    while (i < gone && j < come) {
      if (same(i, j)) {
        rows.push({ sign: ' ', at: start + i });
        i += 1;
        j += 1;
      } else if (at(i + 1, j) >= at(i, j + 1)) {
        rows.push({ sign: '-', at: start + i });
        i += 1;
      } else {
        rows.push({ sign: '+', at: start + j });
        j += 1;
      }
    }
  }
  for (; i < gone; i += 1) rows.push({ sign: '-', at: start + i });
  for (; j < come; j += 1) rows.push({ sign: '+', at: start + j });
  for (let at = oldEnd; at < old.length; at += 1) rows.push({ sign: ' ', at });
  return rows;
}
