// What the card of a blocker says of the refusal, and what its button sends (docs/blocked.md, "The
// yes"). A yes is for what stands on the card: every word that is sent, and the refused command as
// the refuser saw it, since the title may be the session's own words. Plain data; no component.
import type { Blocker } from '@shared/types';
import { BLOCKER } from './glossary-blocked';

export interface CardWords {
  /** The refused call, to stand under the title; null when the title says it whole. */
  refused: string | null;
  /** That is not all it would do, so there is nothing ready to send. */
  part: boolean;
  /** The button, and the words it sends as they are. */
  send: { label: string; words: string } | null;
}

/**
 * The button is called by who refused, never by what the session says it needs: that one could call
 * a yes something else.
 */
const labelOf = ({ by, guard }: Pick<Blocker, 'by' | 'guard'>): string => {
  if (by === 'login') return BLOCKER.ready.login;
  if (guard === 'owner-only') return BLOCKER.ready.done;
  return guard === 'away' ? BLOCKER.ready.again : BLOCKER.ready.allow;
};

export function cardWords(
  b: Pick<Blocker, 'what' | 'by' | 'guard' | 'refused' | 'say'>,
): CardWords {
  const { refused, say } = b;
  // What is said of a login lets the session do nothing that was refused.
  const words = refused && (refused.whole || b.by === 'login') ? say : null;
  return {
    refused: refused && !b.what.includes(refused.text) ? refused.text : null,
    part: refused !== null && !refused.whole && !words,
    send: words ? { label: labelOf(b), words } : null,
  };
}
