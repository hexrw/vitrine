// Whose draft another page changed, told by the live updates (api/live.ts) to the box that shows it
// (features/conversation/use-kept-draft.ts). Small: the page's shell loads it.
import type { DraftEvent } from '@shared/types';

type Heard = (page: string | null) => void;
const boxes = new Map<Heard, string>();

/** Calls `heard` when the session's draft was saved by a page (its id), or may have been (null). */
export function onDraftNews(hostedId: string, heard: Heard): () => void {
  boxes.set(heard, hostedId);
  return () => {
    boxes.delete(heard);
  };
}

/** A `draft` event's data; null after a gap in the live updates, when any may have changed. */
export function draftsHeard(data: string | null): void {
  let event: Partial<DraftEvent> | null = null;
  if (data !== null) {
    try {
      event = JSON.parse(data) as Partial<DraftEvent> | null;
    } catch {
      return;
    }
  }
  for (const [heard, id] of [...boxes]) {
    if (data === null) heard(null);
    else if (event?.id === id) heard(event.page ?? null);
  }
}
