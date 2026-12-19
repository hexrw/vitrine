// The owner's Test of a mailbox (docs/mail.md, "The owner's side"): sign in, count the folders,
// read when the newest mail in INBOX arrived, log out. The answer holds no mail's sender, subject
// or text, and no word of the server's: whether it was reached and two numbers, or why not as a
// reason the page words itself.
import type { VaultMailboxTestReason, VaultMailboxTestResponse } from '../../shared/types.ts';
import {
  type ImapAccount,
  type ImapOptions,
  MailError,
  type MailErrorCode,
  type MailReader,
  withMailbox,
} from './imap.ts';

/** The Test's deadline: shorter than a session's read, since the owner waits on it. */
export const CHECK_DEADLINE_MS = 20_000;

const REASONS: Partial<Record<MailErrorCode, VaultMailboxTestReason>> = {
  auth: 'auth',
  connect: 'connect',
  tls: 'tls',
  timeout: 'timeout',
  closed: 'closed',
  protocol: 'protocol',
  'too-big': 'protocol',
  composio: 'composio',
};

/** Why a reader's failure happened, as the Test answers it. */
export const checkReason = (code: MailErrorCode): VaultMailboxTestReason =>
  REASONS[code] ?? 'other';

/** Signs in and out once; never throws a reader's failure, only answers it. */
export function checkMailbox(
  account: ImapAccount,
  options: ImapOptions = {},
): Promise<VaultMailboxTestResponse> {
  return checkReader((work) =>
    withMailbox(account, work, { deadlineMs: CHECK_DEADLINE_MS, ...options }),
  );
}

/**
 * The Test over any transport: `open` runs the work with a reader (IMAP's sign-in, or a mailbox
 * through Composio, src/core/mail/composio.ts); never throws a reader's failure, only answers it.
 */
export async function checkReader(
  open: (
    work: (reader: MailReader) => Promise<VaultMailboxTestResponse>,
  ) => Promise<VaultMailboxTestResponse>,
): Promise<VaultMailboxTestResponse> {
  try {
    return await open(async (reader) => {
      const folders = await reader.folders();
      let newest: number | null = null;
      try {
        // The newest mail's headers are read here and dropped: only its time is kept.
        const [last] = await reader.list({ folder: 'INBOX', limit: 1 });
        newest = last?.date ?? null;
      } catch (error) {
        if (!(error instanceof MailError) || error.code !== 'no-folder') throw error;
      }
      return { reached: true, folders: folders.length, newest, reason: null };
    });
  } catch (error) {
    if (!(error instanceof MailError)) throw error;
    return { reached: false, folders: null, newest: null, reason: checkReason(error.code) };
  }
}
