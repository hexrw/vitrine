// When a page on screen counts as looked at (docs/remote.md, "What follows you"): it is visible and
// the person did something on it in the last 30 seconds. A page that only loaded, in a window
// nobody sits at or in a browser a check drives, moves no read mark: what is on it waits for the
// person's first sign and is marked then. Pure: features/terminal/looking.ts listens in the browser.

/** How long after the person last did something the page still counts as looked at. */
export const LOOKED_MS = 30_000;

export interface LookingDeps {
  now: () => number;
  /** The page is on screen: its tab in front. */
  visible: () => boolean;
  /** Runs what waited for a look, a moment after the sign when it says so; absent: at once. */
  soon?: (run: () => void) => void;
}

export class Looking {
  private actedAt: number | null = null;
  private place: { x: number; y: number } | null = null;
  private readonly waiting = new Set<() => void>();

  constructor(private readonly deps: LookingDeps) {}

  /** The person pressed, typed, scrolled or touched. What waited for a look runs. */
  acted(): void {
    if (!this.deps.visible()) return;
    this.actedAt = this.deps.now();
    if (this.waiting.size === 0) return;
    if (this.deps.soon) this.deps.soon(() => this.runWaiting());
    else this.runWaiting();
  }

  /** What still waits: a page left meanwhile took its own back (whenLooked). */
  private runWaiting(): void {
    const due = [...this.waiting];
    this.waiting.clear();
    for (const run of due) run();
  }

  /**
   * The pointer is at a place on the screen. A browser also says so by itself, for a pointer that
   * rests while the page changes under it, so only another place than the last one is a move.
   */
  pointerAt(x: number, y: number): void {
    const was = this.place;
    this.place = { x, y };
    if (was && (was.x !== x || was.y !== y)) this.acted();
  }

  /** Whether what is on screen now is looked at. */
  looks(): boolean {
    if (!this.deps.visible() || this.actedAt === null) return false;
    return this.deps.now() - this.actedAt <= LOOKED_MS;
  }

  /** Runs `mark` now while the page is looked at, else at the person's next sign. Returns its end. */
  whenLooked(mark: () => void): () => void {
    if (this.looks()) {
      mark();
      return () => {};
    }
    this.waiting.add(mark);
    return () => {
      this.waiting.delete(mark);
    };
  }
}
