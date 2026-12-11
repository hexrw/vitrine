// Permission prompts accepted by themselves (docs/chat.md) as lines of a session's Activity, among
// its tool calls and compactions: what was accepted and by which rule. Plain data in and out.
import type { AutoAcceptRecord } from '@shared/types';
import { ACCEPTED, VERB } from './glossary-activity';
import type { CompactEntry } from './self-compact';

export function acceptedEntries(records: readonly AutoAcceptRecord[] | undefined): CompactEntry[] {
  return (records ?? []).map((r) => {
    const verb = (VERB as Record<string, string>)[r.tool] ?? r.tool;
    return {
      key: `accepted:${r.at}:${r.tool}`,
      at: r.at,
      kind: 'accepted',
      title: ACCEPTED.title,
      detail: [`${verb}${r.target ? ` ${r.target}` : ''}`, ACCEPTED.rule[r.rule] ?? r.rule].join(
        ' · ',
      ),
      link: null,
      failed: false,
    };
  });
}
