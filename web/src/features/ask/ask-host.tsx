import { lazy, Suspense } from 'react';
import { loadAskPanel, useAsk } from './ask-store';

const AskPanel = lazy(() => loadAskPanel().then((m) => ({ default: m.AskPanel })));

/** The Ask panel, loaded the first time something opens it. */
export function AskHost() {
  const { target } = useAsk();
  if (!target) return null;
  return (
    <Suspense fallback={null}>
      <AskPanel />
    </Suspense>
  );
}
