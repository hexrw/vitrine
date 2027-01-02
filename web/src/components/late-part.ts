// A part of a page whose code is fetched the first time the part is drawn, and drawn as soon as it
// is in. Not through lazy() and Suspense: React holds a boundary's content back until 300 ms after
// its fallback showed, which a terminal or a card that waits for an answer should not. The place
// that draws it says what stands there until then. A file that does not come is thrown to the
// nearest boundary (features/errors/part-boundary.tsx), whose Try again asks for it once more.
import { useEffect, useState } from 'react';

export interface LatePart<Module extends object> {
  /** Fetches the code, for a caller that knows it will be wanted. */
  ask: () => Promise<Module>;
  /** The code once it is here, null until then; asked for only while `wanted`. */
  usePart: (wanted?: boolean) => Module | null;
}

export function latePart<Module extends object>(load: () => Promise<Module>): LatePart<Module> {
  let here: Module | null = null;
  const ask = async () => {
    here = await load();
    return here;
  };
  return {
    ask,
    usePart: (wanted = true) => {
      const [part, setPart] = useState(() => here);
      const [failure, setFailure] = useState<{ error: unknown } | null>(null);
      useEffect(() => {
        if (!wanted || part) return;
        let drawn = true;
        ask().then(
          (module) => {
            if (drawn) setPart(module);
          },
          (error: unknown) => {
            if (drawn) setFailure({ error });
          },
        );
        return () => {
          drawn = false;
        };
      }, [wanted, part]);
      if (failure) throw failure.error;
      return part;
    },
  };
}
