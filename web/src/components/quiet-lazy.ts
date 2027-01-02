// A piece of the shell nothing waits for (a badge, the toasts) in a chunk of its own. One whose file
// does not come, on a connection that broke off, is asked for once more a moment later and then left
// out: the page around it stays. With plain lazy() the failure is thrown where the piece is drawn,
// and in the shell that takes the whole page away. Draw it in a Suspense.
import { type ComponentType, type LazyExoticComponent, lazy } from 'react';

const AGAIN_MS = 5000;

const Nothing = () => null;

export function quietLazy<Props extends object>(
  load: () => Promise<{ default: ComponentType<Props> }>,
): LazyExoticComponent<ComponentType<Props>> {
  return lazy(() =>
    load()
      .catch(async () => {
        await new Promise((done) => window.setTimeout(done, AGAIN_MS));
        return load();
      })
      .catch(() => ({ default: Nothing })),
  );
}
