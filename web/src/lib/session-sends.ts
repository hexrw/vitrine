// What sessions sent to this one by command (docs/sessions.md, "Sent by command"): the line above
// such a prompt in the chat, and the sends as lines of the Activity. Plain data in and out.
import { keysWords } from '@shared/session-sends';
import type { SessionSender, SessionSendRecord } from '@shared/types';
import { SENT } from './glossary-activity';
import { CHAT } from './glossary-chat';
import type { CompactEntry } from './self-compact';

/** The chat's line: its words, then the sender's title and its page, when they are known. */
export function senderLine(from: SessionSender): {
  words: string;
  title: string | null;
  page: string | null;
} {
  if (from.by === 'self') return { words: CHAT.sentBySelf, title: null, page: null };
  if (!from.title) return { words: CHAT.sentByAnother, title: null, page: from.sessionId };
  // Vitrine's master agent has no page, nor has a session that is gone: each goes by its name.
  const words = from.sessionId ? CHAT.sentBy : CHAT.sentByName;
  return { words, title: from.title, page: from.sessionId };
}

function sentTitle(r: SessionSendRecord): string {
  const who = r.from.by === 'self' ? SENT.self : r.from.title ? `“${r.from.title}”` : SENT.another;
  switch (r.via) {
    case 'keys':
      return SENT.keys(who, keysWords(r.keys ?? []));
    case 'new':
      return SENT.first(who);
    case 'start':
      return SENT.started(who);
    case 'answer':
      return SENT.answer(who);
    case 'stop':
      return SENT.stopped(who);
    case 'archive':
      return SENT.archived(who);
    case 'rename':
      return SENT.renamed(who);
    case 'wake':
      return SENT.woke(who);
    case 'unarchive':
      return SENT.broughtBack(who);
    default:
      return SENT.prompt(who);
  }
}

export function sentEntries(records: readonly SessionSendRecord[] | undefined): CompactEntry[] {
  return (records ?? []).map((r) => ({
    key: `sent:${r.id}`,
    at: r.at,
    kind: 'sent',
    title: sentTitle(r),
    detail: SENT.byCommand,
    link: null,
    sender: r.from.by === 'session' ? r.from.sessionId : null,
    failed: false,
  }));
}
