// Fit to this phone, as the page holds it (lib/phone-fit.ts, docs/remote.md): per session, whether
// its terminal is fitted, and how to ask, which the Terminal view registers on a paired device
// while its connection lives. The header's menu, the key row's sheet, the palette and the pill over
// the terminal all run `toggleFit`, the one function, and read `usePhoneFit`.
import { useSyncExternalStore } from 'react';
import { type FitEvent, type FitState, fitAfter, fitAsk, UNFITTED } from '@/lib/phone-fit';

interface Entry {
  state: FitState;
  /** Sends the ask (true: fit, false: back); false when it could not go out. */
  ask: (fit: boolean) => boolean;
}

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The Terminal view on a paired device offers the fit while its connection lives. */
export function offerFit(session: string, ask: (fit: boolean) => boolean): () => void {
  const entry: Entry = { state: UNFITTED, ask };
  entries.set(session, entry);
  emit();
  return () => {
    if (entries.get(session)?.ask !== ask) return;
    entries.delete(session);
    emit();
  };
}

/** What happened to the session's fit (the server's answer, the connection lost). */
export function fitHeard(session: string, event: FitEvent): void {
  const entry = entries.get(session);
  if (!entry) return;
  entries.set(session, { ...entry, state: fitAfter(entry.state, event) });
  emit();
}

/** Fit to this phone, or Back to the Mac's size while fitted. */
export function toggleFit(session: string): void {
  const entry = entries.get(session);
  if (!entry || entry.state.asking) return;
  const fit = fitAsk(entry.state);
  fitHeard(session, { t: 'ask', fit });
  if (!entry.ask(fit)) fitHeard(session, { t: 'unsent' });
}

/** The session's fit: null when this page does not offer one (not a paired device, no terminal). */
export function usePhoneFit(session: string | null | undefined): FitState | null {
  return useSyncExternalStore(subscribe, () =>
    session ? (entries.get(session)?.state ?? null) : null,
  );
}
