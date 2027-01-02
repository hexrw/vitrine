// The card of what a session asks is over with its request: answered here or elsewhere, it is gone at
// once, while the list says for a moment longer that the session waits. Without this the card said
// meanwhile that it asks in its terminal, with the way out of the map where the answers had been.
import { useEffect, useRef } from 'react';

/** `standing`: the request the card shows, null for none. `over` is called once it went. */
export function useOnceAnswered(standing: string | null, over: () => void): void {
  const stood = useRef(false);
  const then = useRef(over);
  useEffect(() => {
    then.current = over;
  });
  useEffect(() => {
    if (standing !== null) stood.current = true;
    else if (stood.current) {
      stood.current = false;
      then.current();
    }
  }, [standing]);
}
