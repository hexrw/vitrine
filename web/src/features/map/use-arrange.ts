// What a hand or a key puts elsewhere on the map: shown at once, then told to the server, one after the
// other as they were made, and the server's answer is the map from then on. What it refuses goes
// back, with its words. Tidy up lays all out anew and can be undone. docs/map.md, "Arranging".
import type { MapPlaces } from '@shared/map-layout';
import type { MapResponse } from '@shared/types';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { toast } from 'sonner';
import { mapQuery, putPlaces, tidyMap } from '@/api/map';
import { toastFailure } from '@/features/errors/toast-failure';
import { MAP } from '@/lib/glossary-map';
import type { Put } from '@/lib/map/arrange';

/** One has to see all of the map before one knows whether it was better before. */
const UNDO_MS = 10_000;

let changes = 0;
/** How often this page put something elsewhere itself: that is no news to who did it. */
export const ownChanges = (): number => changes;

function take(queryClient: QueryClient, map: MapResponse): void {
  changes++;
  // An answer that is on its way may be from before.
  void queryClient.cancelQueries({ queryKey: mapQuery.queryKey });
  queryClient.setQueryData(mapQuery.queryKey, map);
}

/** Lays the whole map out anew. `after` gets the places then, and null once it is undone. */
export async function tidyUp(
  queryClient: QueryClient,
  after?: (places: MapPlaces | null) => void,
): Promise<void> {
  try {
    const { before, map } = await tidyMap();
    take(queryClient, map);
    after?.(map.places);
    const undo = async () => {
      try {
        take(queryClient, await putPlaces({ places: before }));
        after?.(null);
      } catch (error) {
        toastFailure(MAP.notUndone, error);
      }
    };
    toast(MAP.tidied, {
      duration: UNDO_MS,
      action: { label: MAP.undo, onClick: () => void undo() },
    });
  } catch (error) {
    toastFailure(MAP.notTidied, error);
  }
}

export interface Arrange {
  /** The places as this page just made them, until the server has said the same. */
  mine: MapPlaces | null;
  put: (made: Pick<Put, 'change' | 'places'>) => void;
}

export function useArrange(): Arrange {
  const queryClient = useQueryClient();
  const [mine, setMine] = useState<MapPlaces | null>(null);
  const going = useRef({ count: 0, last: Promise.resolve() });
  const put = useCallback(
    ({ change, places }: Pick<Put, 'change' | 'places'>) => {
      const all = going.current;
      setMine(places);
      all.count++;
      all.last = all.last.then(async () => {
        try {
          take(queryClient, await putPlaces(change));
        } catch (error) {
          toastFailure(MAP.notPut, error);
          void queryClient.invalidateQueries({ queryKey: mapQuery.queryKey });
        }
        all.count--;
        if (all.count === 0) setMine(null);
      });
    },
    [queryClient],
  );
  return { mine, put };
}
