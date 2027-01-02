// The heavy-use notice at the top of a flagged session's page and its terminal. The session's
// spending, and the code that words it (heavy-body.tsx), are asked for only when the session is
// flagged, so a calm session costs nothing.
import type { HeavyMark } from '@shared/types';
import { Suspense } from 'react';
import { quietLazy } from '@/components/quiet-lazy';

const HeavyBody = quietLazy(() => import('./heavy-body'));

/** The notice for a session the store knows, by its Claude session id; nothing when not flagged. */
export function HeavyNotice({
  sessionId,
  heavy,
  compact = false,
  className,
}: {
  sessionId: string | null | undefined;
  heavy: HeavyMark | null | undefined;
  /** Its reasons behind a Why toggle (the terminal's bar). */
  compact?: boolean;
  className?: string;
}) {
  if (!sessionId || !heavy || heavy.step < 1) return null;
  return (
    <Suspense fallback={null}>
      <HeavyBody sessionId={sessionId} heavy={heavy} compact={compact} className={className} />
    </Suspense>
  );
}
