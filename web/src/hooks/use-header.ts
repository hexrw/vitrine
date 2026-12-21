// Whether a part of the header's row shows at this window's width (lib/header.ts), for the parts
// that change what a page offers (an action that folds into its "more" menu), not only their look.
import { useEffect, useState } from 'react';
import { BREAKPOINTS, FOLDS_BELOW, type HeaderPart } from '@/lib/header';

export function useHeaderShows(part: HeaderPart): boolean {
  const below = FOLDS_BELOW[part];
  const query = below ? `(min-width: ${BREAKPOINTS[below]}px)` : null;
  const [shows, setShows] = useState(() => query === null || window.matchMedia(query).matches);
  useEffect(() => {
    if (query === null) return;
    const media = window.matchMedia(query);
    const change = () => setShows(media.matches);
    change();
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, [query]);
  return shows;
}
