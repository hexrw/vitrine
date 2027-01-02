// The lines between sessions on the map: which are drawn, and when several become one with a number.
// At rest a few that say something; for the session one points at or chose, all of its own.

/** What a line says of the two sessions it joins. */
export type Relation = 'started' | 'files' | 'branch' | 'folder' | 'ticket';

/** Those a person can switch on for the whole map; the others show for one session at a time. */
export type Switched = Extract<Relation, 'started' | 'files'>;
export const SWITCHED: readonly Switched[] = ['started', 'files'];

export interface MapLine {
  kind: Relation;
  /** The session it starts at: who started, the older branch; for the others, either of the two. */
  from: string;
  to: string;
  /** What it says when pointed at: the files' names, the ticket. */
  says?: string;
  /** When either of the two last changed; and whether either waits for the person. */
  at: number;
  waits: boolean;
}

/** Lines on the map at most while none is chosen. */
export const MOST_LINES = 60;

export interface Drawn {
  lines: MapLine[];
  /** How many more there are of the kinds switched on. */
  more: number;
}

const WHOLE: Readonly<Record<Switched, true>> = { started: true, files: true };

const byWorth = (a: MapLine, b: MapLine): number =>
  Number(b.waits) - Number(a.waits) || b.at - a.at || (a.from + a.to < b.from + b.to ? -1 : 1);

/**
 * The lines to draw: of a chosen session every one it has; else those of the kinds switched on, the
 * ones that wait for the person first, then the newest.
 */
export function linesFor(
  all: readonly MapLine[],
  kinds: ReadonlySet<Relation>,
  chosen: string | null,
  most = MOST_LINES,
): Drawn {
  if (chosen) {
    return { lines: all.filter((l) => l.from === chosen || l.to === chosen), more: 0 };
  }
  const on = all.filter((l) => l.kind in WHOLE && kinds.has(l.kind)).sort(byWorth);
  return { lines: on.slice(0, most), more: Math.max(0, on.length - most) };
}

/** Several lines of one kind between the same two regions, as one. */
export interface Bundle {
  kind: Relation;
  from: string;
  to: string;
  count: number;
  /** One of them joins a session that waits for the person. */
  waits: boolean;
  /** Of a single line its two sessions: it ends at them, and not at whichever is nearest. */
  only: { from: string; to: string } | null;
}

/**
 * Seen from far, the lines between two regions are one line with their number. Lines inside a region
 * are left out: at that size they would only cross its tiles.
 */
export function bundled(
  lines: readonly MapLine[],
  regionOf: (session: string) => string | undefined,
): Bundle[] {
  const found = new Map<string, Bundle>();
  for (const l of lines) {
    const [a, b] = [regionOf(l.from), regionOf(l.to)];
    if (!a || !b || a === b) continue;
    // An arrow has a direction; the others say the same either way.
    const [from, to] = l.kind === 'started' || a < b ? [a, b] : [b, a];
    const key = `${l.kind} ${from} ${to}`;
    const bundle = found.get(key);
    if (bundle) {
      bundle.count += 1;
      bundle.waits ||= l.waits;
      bundle.only = null;
    } else {
      const only = from === a ? { from: l.from, to: l.to } : { from: l.to, to: l.from };
      found.set(key, { kind: l.kind, from, to, count: 1, waits: l.waits, only });
    }
  }
  return [...found.values()];
}
