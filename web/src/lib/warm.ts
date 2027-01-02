// What the page fetches ahead once it rests, so that what a person most likely opens next is there
// at the click (docs/web.md, "Lazy chunks and the first-load budget"). The list stands here alone;
// hooks/use-warm.ts knows each part's file and runs it.

/** In this order: a session's chat and terminal, a new session, then the pages opened most. */
export const WARM = [
  'chat',
  'terminal',
  'newSession',
  'home',
  'todo',
  'request',
  'session',
] as const;

export type WarmPart = (typeof WARM)[number];

export function warmOrder({
  saveData,
  phone,
}: {
  /** The person asked their browser to save data. */
  saveData: boolean;
  /** The phone layout, which opens a session in its chat. */
  phone: boolean;
}): readonly WarmPart[] {
  if (saveData) return [];
  return phone ? WARM.filter((part) => part !== 'terminal') : WARM;
}

/** Loads one part after the other, each once `idle` says so; the first that fails ends it. */
export async function warmUp<Part>(
  parts: readonly Part[],
  {
    idle,
    load,
    stopped,
  }: {
    idle: () => Promise<void>;
    load: (part: Part) => Promise<unknown>;
    stopped: () => boolean;
  },
): Promise<void> {
  for (const part of parts) {
    await idle();
    if (stopped()) return;
    try {
      await load(part);
    } catch {
      return;
    }
  }
}
