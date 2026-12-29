// A unified diff of one file as the chat draws it (components/diff-lines.tsx): one column of line
// numbers, a sign, the line. A removed line has its number in the old file, every other in the new.
// Plain data.
import type { Run } from './code';

export type DiffKind = 'add' | 'del' | 'same' | 'gap';

export interface DiffLine {
  kind: DiffKind;
  /** The line's number in its file; null for a gap between two hunks. */
  n: number | null;
  text: string;
}

/** The changed lines a diff shows before "Show 48 more". */
export const DIFF_FOLD = 12;
/** So few lines more are shown at once: the button would take one of them. */
const LEFT_OVER = 3;

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** The diff's lines without what names the file; none for a text that holds no hunk. */
export function diffLines(diff: string): DiffLine[] {
  const out: DiffLine[] = [];
  let was = 0;
  let now = 0;
  let inside = false;
  for (const line of diff.replace(/\n$/, '').split('\n')) {
    const hunk = HUNK.exec(line);
    if (hunk) {
      if (out.length > 0) out.push({ kind: 'gap', n: null, text: '' });
      was = Number(hunk[1]);
      now = Number(hunk[2]);
      inside = true;
      continue;
    }
    // "\ No newline at end of file" is no line of the file.
    if (!inside || line.startsWith('\\')) continue;
    const text = line.slice(1);
    if (line.startsWith('+')) out.push({ kind: 'add', n: now++, text });
    else if (line.startsWith('-')) out.push({ kind: 'del', n: was++, text });
    else {
      out.push({ kind: 'same', n: now++, text });
      was++;
    }
  }
  return out;
}

const changed = (line: DiffLine) => line.kind === 'add' || line.kind === 'del';

/** The lines shown at first, up to the twelfth that changed, and how many stay behind the button. */
export function foldDiff(
  lines: readonly DiffLine[],
  at = DIFF_FOLD,
): { shown: readonly DiffLine[]; more: number } {
  let count = 0;
  const end = lines.findIndex((line) => changed(line) && ++count === at);
  const more = end < 0 ? 0 : lines.slice(end + 1).filter((line) => line.kind !== 'gap').length;
  return more <= LEFT_OVER ? { shown: lines, more: 0 } : { shown: lines.slice(0, end + 1), more };
}

/** The two texts a diff holds, for colouring: each side reads as code by itself. */
export function sidesOf(lines: readonly DiffLine[]): { was: string; now: string } {
  const side = (left: DiffKind) =>
    lines
      .filter((line) => line.kind !== left && line.kind !== 'gap')
      .map((line) => line.text)
      .join('\n');
  return { was: side('add'), now: side('del') };
}

/**
 * Each line's colours, from its side's: a line that stays takes the new side's. Null for a line
 * whose colours do not spell it.
 */
export function runsPerLine(
  lines: readonly DiffLine[],
  was: readonly Run[][] | null,
  now: readonly Run[][] | null,
): (Run[] | null)[] {
  let inWas = 0;
  let inNow = 0;
  return lines.map((line) => {
    if (line.kind === 'gap') return null;
    const runs = line.kind === 'del' ? was?.[inWas] : now?.[inNow];
    if (line.kind !== 'add') inWas++;
    if (line.kind !== 'del') inNow++;
    return runs && runs.map(([text]) => text).join('') === line.text ? runs : null;
  });
}
