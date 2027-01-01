// Tidy up asked for from elsewhere (the palette): the Map does it, which then shows the whole of what
// was laid out anew. Asked before the page is there, it is done as the page comes.

let offered: (() => void) | null = null;
let askedAt = Number.NEGATIVE_INFINITY;
/** A page that took longer never came: whoever opens the Map later did not ask. */
const WAITS_MS = 15_000;

export function offerTidy(run: () => void): () => void {
  offered = run;
  const due = performance.now() - askedAt < WAITS_MS;
  askedAt = Number.NEGATIVE_INFINITY;
  if (due) run();
  return () => {
    if (offered === run) offered = null;
  };
}

export function askTidy(): void {
  if (offered) offered();
  else askedAt = performance.now();
}
