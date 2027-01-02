// What is asked of the Map from elsewhere (the palette): to tidy up, which then shows the whole of what
// was laid out anew, and to show all screens. Asked before the page is there, it is done as it comes.

/** A page that took longer never came: whoever opens the Map later did not ask. */
const WAITS_MS = 15_000;

function asked() {
  let offered: (() => void) | null = null;
  let askedAt = Number.NEGATIVE_INFINITY;
  const due = () => performance.now() - askedAt < WAITS_MS;
  return {
    /** The page does it from now on, and at once when it was asked already. */
    offer: (run: () => void): (() => void) => {
      offered = run;
      const now = due();
      askedAt = Number.NEGATIVE_INFINITY;
      if (now) run();
      return () => {
        if (offered === run) offered = null;
      };
    },
    ask: (): void => {
      if (offered) offered();
      else askedAt = performance.now();
    },
  };
}

export const { offer: offerTidy, ask: askTidy } = asked();
export const { offer: offerScreens, ask: askScreens } = asked();
