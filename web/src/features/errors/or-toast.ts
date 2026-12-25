// A write that draws its change at once must say so when the server refuses it or never answers:
// the change is taken back by the write itself (api/mutations.ts, api/inbox.ts), and this says why.
// It hangs on the write's promise, not on `mutate`'s own callbacks, which are dropped once the
// control that asked is gone (the palette closed, the last notice drawn away). The toast's code is
// loaded when it is needed, so what the first load carries can use this; where that load fails too,
// the page's own note says the server is away.
import type { toastFailure } from './toast-failure';

export function orToast(
  write: Promise<unknown>,
  what: string,
  options?: Parameters<typeof toastFailure>[2],
): void {
  write.catch(async (error: unknown) => {
    const loaded = await import('./toast-failure').catch(() => null);
    loaded?.toastFailure(what, error, options);
  });
}
