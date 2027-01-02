// Which part of a transcript the conversation goes on from. Claude Code never takes a line out of a
// transcript: after its own rewind (/rewind, or Escape twice) the next prompt is written at the end
// and names, as its parent, the line it goes on from, so the file keeps both paths. This follows
// the live one back from the newest line, by `parentUuid`, and tells which stretches it goes round:
// from the first prompt that was left behind to the line that took its place.
//
// Only a prompt off the path makes a stretch count as rewound. Other lines lie beside the path in
// any session (the results of calls made at once, a turn's measured time) and stay shown, as does
// everything before a line whose parent the transcript does not hold: a transcript without these
// fields reads in the order of the file. A compaction is no rewind: its line names what came before
// it in another field (`logicalParentUuid`), and nothing it goes round is left out.
//
// The newest line is the newest one with an id, unless Claude Code's newest `last-prompt` line,
// written after it, names (`leafUuid`) a line of another path. One that names a line the newest
// goes on from changes nothing: a rewind shows once the next prompt is sent.
//
// No file is read here: src/core/conversation.ts hands over the lines, the newest part first, then
// further back as its pages need them.
import { lineOf } from './transcript.ts';

type Obj = Record<string, unknown>;
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** What is kept of a transcript's line to follow the path. */
export interface PathLine {
  uuid: string;
  parent: string | null;
  /** Byte position of the line. */
  offset: number;
  /** Something the owner sent. */
  prompt: boolean;
  /** Something a person reads as a message: a prompt or a reply's words. */
  message: boolean;
  /** A compaction's line: what it goes round was summed up, not rewound. */
  compact: boolean;
}

/** A stretch the conversation was taken back over. */
export interface Rewound {
  /** The line of the first prompt left behind... */
  from: number;
  /** ...and the line that took its place: shown. */
  to: number;
  /** That line's id. */
  by: string;
  /** How many messages are in it. */
  count: number;
}

/** A line of the main conversation as the path sees it; null for one that is not on any path. */
export function pathLine(rec: Obj, offset: number): PathLine | null {
  const uuid = text(rec.uuid);
  if (!uuid || rec.isSidechain === true) return null;
  const parent = text(rec.parentUuid);
  const compact =
    rec.isCompactSummary === true ||
    rec.subtype === 'compact_boundary' ||
    (parent === null && text(rec.logicalParentUuid) !== null);
  let prompt = false;
  let message = false;
  if (rec.type === 'user' || rec.type === 'assistant') {
    const records = lineOf(rec)?.records ?? [];
    prompt =
      rec.type === 'user' && records.some((r) => r.kind === 'prompt' || r.kind === 'command');
    message = prompt || records.some((r) => r.kind === 'text');
    // Images alone have no words to be told by.
    if (rec.type === 'user' && rec.isMeta !== true && records.length === 0 && hasImage(rec)) {
      prompt = true;
      message = true;
    }
  }
  return {
    uuid,
    parent: parent ?? text(rec.logicalParentUuid),
    offset,
    prompt,
    message,
    compact,
  };
}

function hasImage(rec: Obj): boolean {
  const content = (rec.message as Obj | null | undefined)?.content;
  return (
    Array.isArray(content) && content.some((b: unknown) => (b as Obj | null)?.type === 'image')
  );
}

/** The path followed back so far. */
interface Walk {
  /** Every line from here on was seen. */
  at: number;
  /** The path's next line, further back; null when it ends or cannot be followed. */
  want: string | null;
  /** The path's last line found: the one that names `want`. */
  child: PathLine | null;
  /** Lines seen since then, all beside the path. */
  beside: boolean;
  /** The first prompt among them, the messages among them, and those from that prompt on. */
  first: PathLine | null;
  seen: number;
  count: number;
  found: Rewound[];
}

const begin = (at: number, want: string | null): Walk => ({
  at,
  want,
  child: null,
  beside: false,
  first: null,
  seen: 0,
  count: 0,
  found: [],
});

/** One line further back. */
function step(walk: Walk, line: PathLine): void {
  if (walk.want === null) return;
  if (line.uuid !== walk.want) {
    walk.beside = true;
    if (line.message) walk.seen++;
    if (line.prompt) {
      walk.first = line;
      walk.count = walk.seen;
    }
    return;
  }
  const { first, child, count } = walk;
  if (first && child && !child.compact) {
    walk.found.push({ from: first.offset, to: child.offset, by: child.uuid, count });
  }
  walk.child = line;
  walk.want = line.parent;
  walk.beside = false;
  walk.first = null;
  walk.seen = 0;
  walk.count = 0;
}

/** Lines kept of a session that is read as it grows; the older half goes past this many. */
const MAX_LINES = 20_000;

export class LivePath {
  /** The lines read as the session is followed, by position, and where the first of them starts. */
  #lines: PathLine[] = [];
  #start: number;
  /** The line the newest `last-prompt` line names, and that line's position. */
  #named: { uuid: string; offset: number } | null = null;
  #changed = false;
  /** The path through those lines... */
  #near: Walk;
  /** ...and on through the older ones, from where it left them. */
  #far: Walk;
  #ranges: Rewound[] = [];

  constructor(start: number) {
    this.#start = start;
    this.#near = begin(start, null);
    this.#far = begin(start, null);
  }

  /** A line of the transcript, in the order of the file. */
  see(line: PathLine): void {
    this.#lines.push(line);
    this.#changed = true;
    if (this.#lines.length <= MAX_LINES) return;
    this.#lines = this.#lines.slice(MAX_LINES / 2);
    this.#start = this.#lines[0]?.offset ?? this.#start;
  }

  /** A `last-prompt` line: the line it says the conversation goes on from. */
  name(uuid: string, offset: number): void {
    this.#named = { uuid, offset };
    this.#changed = true;
  }

  /** Follows the path through the lines seen since the last turn. */
  turn(): void {
    if (!this.#changed) return;
    this.#changed = false;
    const near = begin(this.#start, this.#leaf());
    for (let i = this.#lines.length - 1; i >= 0; i--) step(near, this.#lines[i] as PathLine);
    const was = this.#near;
    this.#near = near;
    // It goes on into the older lines where it did: what was found there still holds.
    const same =
      was.at === near.at && was.want === near.want && was.child?.offset === near.child?.offset;
    if (!same) this.#far = { ...near, found: [] };
    this.#ranges = [...near.found, ...this.#far.found];
  }

  #leaf(): string | null {
    const newest = this.#lines.at(-1);
    if (!newest) return null;
    const named = this.#named;
    if (!named || named.offset < newest.offset || named.uuid === newest.uuid) return newest.uuid;
    const known = this.#lines.some((line) => line.uuid === named.uuid);
    if (!known) return newest.uuid;
    let want: string | null = newest.uuid;
    for (let i = this.#lines.length - 1; i >= 0 && want !== null; i--) {
      const line = this.#lines[i] as PathLine;
      if (line.uuid !== want) continue;
      if (line.uuid === named.uuid) return newest.uuid;
      want = line.parent;
    }
    return named.uuid;
  }

  /** Lines further back, by position, that end where the path was followed to and start at `at`. */
  back(lines: readonly PathLine[], at: number): void {
    const found = this.#far.found.length;
    for (let i = lines.length - 1; i >= 0; i--) step(this.#far, lines[i] as PathLine);
    this.#far.at = at;
    if (this.#far.found.length > found) this.#ranges = [...this.#near.found, ...this.#far.found];
  }

  /** The path cannot be followed further: what is older reads in the order of the file. */
  stop(): void {
    this.#far.want = null;
  }

  /** Where the path was followed to; the transcript's start when there is nothing to follow. */
  get at(): number {
    return this.#far.want === null ? 0 : this.#far.at;
  }

  /**
   * The line to be found further back before it can be said whether the oldest lines seen were
   * rewound; null when nothing hangs on it.
   */
  get owed(): string | null {
    return this.#far.beside ? this.#far.want : null;
  }

  /**
   * Prompts lie beside the path in the oldest lines seen: `parent` is the line that tells. Where it
   * stands further back, every line seen before `before` was rewound. Null when nothing does.
   */
  get doubt(): { parent: string; before: number } | null {
    const { first, child, want } = this.#far;
    return first && child && !child.compact && want ? { parent: want, before: child.offset } : null;
  }

  /** The stretches found so far, the newest first. */
  get ranges(): readonly Rewound[] {
    return this.#ranges;
  }

  /** The stretch a line at `offset` is in, when it was rewound. */
  over(offset: number): Rewound | null {
    return this.#ranges.find((r) => offset >= r.from && offset < r.to) ?? null;
  }
}
