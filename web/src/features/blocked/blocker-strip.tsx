// The band at the top of a session's page, over its chat and its terminal, while something blocks it
// (docs/blocked.md); the same card stands under its line on To do and the home pane. What draws it
// (blocker-card.tsx) is loaded only then, so a session nothing blocks costs nothing.
import type { Blocker, SessionBlocker } from '@shared/types';
import { Suspense } from 'react';
import { quietLazy } from '@/components/quiet-lazy';

const BlockerCard = quietLazy(() => import('./blocker-card'));

export function BlockerStrip({
  blocker,
  hostedId,
  className,
}: {
  blocker: Blocker | SessionBlocker | null;
  /** The session Vitrine runs; null when it runs elsewhere and cannot be told from here. */
  hostedId: string | null;
  className?: string;
}) {
  if (!blocker) return null;
  return (
    <Suspense fallback={null}>
      {/* The margins on a box of their own: on a phone a card is as wide as what holds it. */}
      <div className={className}>
        <BlockerCard key={blocker.id} blocker={blocker} hostedId={hostedId} />
      </div>
    </Suspense>
  );
}
