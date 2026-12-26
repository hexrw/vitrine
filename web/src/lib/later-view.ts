// Which of two views of a hosted session is the later. Apart from ./hosted, whose words for a
// terminal (./glossary-terminal) come with the pages that show one: api/hosted.ts is in the first
// load, and what it imports is too.
import type { HostedSession } from '@shared/types';

/**
 * The later of two views of one session, which may arrive the other way round: what the terminal's
 * socket says overtakes the answer to Wake when Claude ends as it starts (there is none to run),
 * and that answer still says it runs. A later start is later; of one start, the end is.
 */
export function laterView<T extends Pick<HostedSession, 'id' | 'state' | 'startedAt'>>(
  known: T | null | undefined,
  heard: T,
): T {
  if (known?.id !== heard.id) return heard;
  const [before, now] = [known.startedAt ?? 0, heard.startedAt ?? 0];
  if (now !== before) return now > before ? heard : known;
  return known.state !== 'running' && heard.state === 'running' ? known : heard;
}
