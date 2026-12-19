// A mailbox through Composio, for the server's routes (docs/mail.md, "Through Composio"): the
// reader of src/core/mail/composio.ts with every tool call through the relay's checks, caps and
// record (src/core/composio/relay.ts, mailToolCall). Used by `vitrine mail`'s routes and by the
// owner's Test on the Vault page.
import { composioOn } from '../core/composio/login.ts';
import { type CallOutcome, mailToolCall, type RelayCaller } from '../core/composio/relay.ts';
import type { Db } from '../core/db.ts';
import { composioReader } from '../core/mail/composio.ts';
import { MailError, type MailReader } from '../core/mail/imap.ts';
import type { ComposioMailbox } from '../core/vault/contents.ts';
import { composioContext } from './composio-agent-routes.ts';
import { NO_COMPOSIO_KEY } from './composio-routes.ts';

export const MAIL_COMPOSIO_OFF =
  'This mailbox is read through Composio, which is off: the owner turns it on in Settings, Composio.';

/**
 * A mailbox through Composio's reader (src/core/mail/composio.ts): each tool call through the
 * relay's checks, caps and record (relay.ts, mailToolCall); `fail` throws what a failure becomes
 * (a refusal for `vitrine mail`, a reader's failure for the owner's Test). Composio off or no key
 * kept: `fail` at the first call, before any request.
 */
export function composioMailReader(
  db: Db,
  caller: RelayCaller,
  box: ComposioMailbox,
  fail: (outcome: CallOutcome | 'off' | 'no-key', error: string) => never,
): MailReader {
  const call = async (tool: string, args: Record<string, unknown>): Promise<string> => {
    if (!composioOn(db)) return fail('off', MAIL_COMPOSIO_OFF);
    const ctx = composioContext(db);
    if (!ctx) return fail('no-key', NO_COMPOSIO_KEY);
    const sent = await mailToolCall(ctx, caller, box, tool, args);
    if (!sent.ok) return fail(sent.outcome, sent.error);
    if (sent.isError)
      throw new MailError('protocol', `The ${box.toolkit} app answered with an error.`);
    return sent.text;
  };
  return composioReader(call, box.toolkit, box.accountId);
}
