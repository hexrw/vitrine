// Permission prompts accepted by themselves (docs/chat.md) as lines of a session's Activity, among
// its tool calls and compactions: what was accepted and by which rule, and who switched the
// session's "Accept prompts by itself" on or off, from where. Plain data in and out.
import type { AutoAcceptRecord, AutoAcceptSwitchRecord, RefusalRecord } from '@shared/types';
import { ACCEPTED, REFUSED, SWITCHED, VERB } from './glossary-activity';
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

/** What Vitrine refused the session by itself: by the never-run list, or while the owner was away. */
export function refusalEntries(records: readonly RefusalRecord[] | undefined): CompactEntry[] {
  return (records ?? []).map((r) => {
    const verb = (VERB as Record<string, string>)[r.tool] ?? r.tool;
    return {
      key: `refused:${r.at}:${r.tool}:${r.target}`,
      at: r.at,
      kind: 'refused',
      title: REFUSED.title[r.by] ?? REFUSED.title.away,
      detail: [`${verb}${r.target ? ` ${r.target}` : ''}`, r.line && REFUSED.line(r.line)]
        .filter(Boolean)
        .join(' · '),
      link: null,
      failed: false,
    };
  });
}

export function switchEntries(
  records: readonly AutoAcceptSwitchRecord[] | undefined,
): CompactEntry[] {
  return (records ?? []).map((r) => ({
    key: `switch:${r.at}:${r.on}`,
    at: r.at,
    kind: 'switch',
    title: SWITCHED.title(r.on),
    detail: [
      r.who === 'page' ? ((r.via && SWITCHED.via[r.via]) ?? SWITCHED.page) : SWITCHED.request,
      r.client,
    ]
      .filter(Boolean)
      .join(' · '),
    link: null,
    failed: false,
  }));
}
