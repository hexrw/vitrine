// The check as a session asks the owner (docs/access.md, "When a session asks"): `vitrine
// question`, the ask_owner tool (mcp.ts) and `vitrine action --kind provide` (actions.ts) run it
// on what they ask. When the text reads like a missing login or tool, Vitrine runs the search of
// `vitrine access` for the session (the same reach, recorded as made from a question or an action
// item), whatever the vault's state. A thing the ask names that gives what is asked (a vault
// entry or a connection for a login, a command or a skill for a tool), or one that holds every
// word, turns the first ask back, with the best three and the commands to use them; the next ask
// of nearly the same text within 30 minutes, or one after the session's own search (`--looked`),
// goes through with a line for the owner naming them. Anything else found goes through at once,
// named for both. The rules are in src/core/access-ask.ts.
import { and, eq, gte } from 'drizzle-orm';
import { accessQuery } from '../core/access.ts';
import {
  ASK_WINDOW_MS,
  type AskFrom,
  askVaultLine,
  askVerdict,
  lookedNotFound,
  missingKinds,
  nearlySame,
  pastLookup,
  turnedBackHead,
  turnedBackMore,
  turnedBackTail,
} from '../core/access-ask.ts';
import type { Db } from '../core/db.ts';
import { needlessAsk } from '../core/long/facts.ts';
import * as t from '../core/schema.ts';
import { hitLines, lookUp } from './access.ts';
import type { CommandSpec } from './args.ts';

/** The exit status of `vitrine question` and `vitrine action` when the ask is turned back. */
export const ASK_TURNED_BACK = 4;

export interface AskChecked {
  /** Record it; false: turned back, `text` is the whole answer. */
  pass: boolean;
  /** The line the record gains for the owner; null: none. */
  line: string | null;
  /** What the session reads: the answer when turned back, else notes to print before the record's line. */
  text: string;
}

export interface AskCheckOptions {
  from: AskFrom;
  /** How many options a question offers (`--option`, the tool's options): any makes it a decision. */
  options?: number | undefined;
  /** The session says it ran `vitrine access` already (`--looked`, the tool's `looked`). */
  looked?: boolean;
  /** How the session gave `looked`, for the answer: --looked or looked. */
  lookedName?: string;
  now?: number;
  /** The commands searched; Vitrine's own by default. */
  commands?: readonly CommandSpec[];
}

/**
 * The check for one ask by session `sid`. Null when the text does not read like a missing login
 * or tool, or holds no word to search for: nothing is searched and the ask goes on as before.
 */
export async function checkAsk(
  db: Db,
  sid: string,
  text: string,
  o: AskCheckOptions,
): Promise<AskChecked | null> {
  const kinds = missingKinds(text, { asking: o.from === 'action', options: o.options });
  if (kinds.size === 0) return null;
  const q = accessQuery(text);
  if (q.words.length === 0) return null;
  const now = o.now ?? Date.now();
  // Read before searching, so this ask's own search is not taken for an earlier one.
  const past = db
    .select({ at: t.vaultUses.at, detail: t.vaultUses.detail })
    .from(t.vaultUses)
    .where(
      and(
        eq(t.vaultUses.act, 'access'),
        eq(t.vaultUses.sessionId, sid),
        gte(t.vaultUses.at, now - ASK_WINDOW_MS),
      ),
    )
    .all()
    .flatMap((r) => pastLookup(r.detail, r.at) ?? []);
  const again = past.some((p) => p.from !== 'command' && p.found > 0 && nearlySame(p.words, text));
  const searched = past.some((p) => p.from === 'command');
  const commands = o.commands ?? (await import('./commands.ts')).COMMANDS;
  const result = await lookUp(q, commands, { from: o.from, sessionId: sid });
  const verdict = askVerdict(result, { again, looked: o.looked === true && searched }, kinds, text);
  // Of the vault off nothing is said, of it locked one line (askVaultLine); not set up, as told.
  const state = result.vault.state;
  const vaultNote =
    askVaultLine(state) ??
    (state === 'off' || !result.vault.message ? null : `Note: ${result.vault.message}`);
  const notes = [
    result.server
      ? `Note: Vitrine's server did not answer, so nothing was searched (${result.server}).`
      : null,
    vaultNote,
  ].filter((n): n is string => n !== null);
  if (!verdict.pass) {
    needlessAsk(db, sid, text, now);
    return {
      pass: false,
      line: null,
      text: [
        ...notes,
        turnedBackHead(o.from, q.text, verdict.hits.length),
        ...hitLines(verdict.hits),
        ...(verdict.more > 0 ? ['', turnedBackMore(verdict.more)] : []),
        '',
        turnedBackTail(o.from),
        ...(o.looked ? [lookedNotFound(o.lookedName ?? '--looked')] : []),
      ].join('\n'),
    };
  }
  return {
    pass: true,
    line: verdict.line,
    text: [...notes, ...(verdict.said ? [verdict.said] : [])].join('\n'),
  };
}
