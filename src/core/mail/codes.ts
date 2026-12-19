// The convenience over the reader (docs/mail.md, "Codes and links"): the newest verification code
// or sign-in link in the mails of the last few minutes, optionally from one sender, found by
// stage 1's extractor. A password-reset mail's code or link is handed over like any other (the
// owner allows reset links from any mailbox a session may read): the answer names its class.

import { type AuthResult, extract, type MailClass, type MailIn } from './extract.ts';
import { LIMITS, MailError, type MailReader, type MailSummary } from './imap.ts';
import { decodeWords, header, type MimeMail, parseAddresses, type RawHeader } from './mime.ts';
import { parseSenderFilter, registrableDomain, senderAddress, senderMatches } from './sender.ts';

export interface FindOptions {
  want: 'code' | 'link';
  /** How far back, in minutes: 10 by default, 1 to 60. */
  withinMinutes?: number;
  /** A sender as `vitrine mail --from` takes it: an address, a domain, a site's address or name. */
  from?: string | null;
  /** The folders looked in: INBOX and the junk folder (found by its flag) by default. */
  folders?: string[];
  /** The newest this many mails are read: 20 by default, at most 50. */
  limit?: number;
  now?: number;
}

interface Where {
  folder: string;
  uid: number;
  /** The From address and its registrable domain. */
  from: string;
  domain: string | null;
  receivedAt: number | null;
  mailClass: MailClass;
  /** The sender domains of the window's other mails, for a retry with `from`. */
  otherSenders: string[];
}

export type FindAnswer =
  | ({ found: 'one'; value: string } & Where)
  | ({ found: 'ambiguous'; values: string[] } & Where)
  | {
      found: 'none';
      /** How many mails the window held, and their sender domains. */
      looked: number;
      domains: string[];
      /** Mails from the asked sender whose provider's DKIM and DMARC check failed: not read. */
      unverified: number;
    };

/**
 * What the topmost Authentication-Results (the receiving provider's) says of DKIM or DMARC for
 * the From address's registrable domain.
 */
export function authResultOf(headers: readonly RawHeader[], fromAddress: string): AuthResult {
  const results = header(headers, 'authentication-results');
  if (!results) return 'absent';
  const sender = senderAddress(fromAddress);
  const domain = sender ? registrableDomain(sender.domain) : null;
  if (!domain) return 'fail';
  for (const clause of results.toLowerCase().split(';')) {
    const m = /\b(?:dkim|dmarc)=pass\b.*\bheader\.(?:d|from|i)=@?([a-z0-9.-]+)/.exec(clause);
    if (m && registrableDomain(m[1] ?? '') === domain) return 'pass';
  }
  return 'fail';
}

/** A fetched mail as the extractor takes it. */
export function mailInOf(mime: MimeMail, receivedAt: number | null): MailIn {
  const h = mime.headers;
  const from = parseAddresses(header(h, 'from'))[0] ?? { address: '', name: null };
  return {
    from: { address: from.address, name: from.name ?? undefined },
    subject: decodeWords(header(h, 'subject') ?? ''),
    date: receivedAt === null ? null : new Date(receivedAt),
    headers: {
      listId: header(h, 'list-id') ?? undefined,
      precedence: header(h, 'precedence') ?? undefined,
      listUnsubscribe: header(h, 'list-unsubscribe') ?? undefined,
    },
    dkim: authResultOf(h, from.address),
    text: mime.text ?? undefined,
    html: mime.html ?? undefined,
  };
}

const domainOf = (s: MailSummary): string | null => {
  const a = s.from ? senderAddress(s.from.address) : null;
  return a ? (registrableDomain(a.domain) ?? a.domain) : null;
};

/**
 * The newest mail in the window with a code (or link) the extractor picks, newest first across
 * the folders; with `from`, only that sender's mails, and none whose provider failed its DKIM and
 * DMARC check. Reads at most `limit` mails, each up to LIMITS.codeFetchBytes.
 */
export async function findCodeOrLink(
  reader: MailReader,
  options: FindOptions,
): Promise<FindAnswer> {
  const now = options.now ?? Date.now();
  const within = Math.min(Math.max(1, options.withinMinutes ?? 10), 60);
  const limit = Math.min(Math.max(1, Math.floor(options.limit ?? 20)), 50);
  const filter = options.from?.trim() ? parseSenderFilter(options.from) : null;
  if (options.from?.trim() && !filter) {
    throw new MailError(
      'bad-input',
      'The sender is an address, a domain, a site’s address or its name.',
    );
  }
  let folders = options.folders;
  if (!folders) {
    const all = await reader.folders();
    const junk = all.find((f) => f.specialUse === 'junk');
    folders = ['INBOX', ...(junk ? [junk.name] : [])];
  }
  const since = now - within * 60_000;
  const mails: MailSummary[] = [];
  for (const folder of folders) mails.push(...(await reader.list({ folder, since, limit })));
  mails.sort((a, b) => (b.date ?? 0) - (a.date ?? 0) || b.uid - a.uid);
  const window = mails.slice(0, limit);
  const domains = [...new Set(window.map(domainOf).filter((d): d is string => d !== null))];
  let unverified = 0;

  for (const summary of window) {
    if (
      filter &&
      summary.from &&
      senderMatches({ from: summary.from, dkim: 'absent' }, filter) !== 'match'
    ) {
      continue;
    }
    const got = await reader.parsed(summary.uid, {
      folder: summary.folder,
      maxBytes: LIMITS.codeFetchBytes,
    });
    if (!got) continue;
    const mail = mailInOf(got.mime, summary.date);
    if (filter) {
      const verdict = senderMatches(mail, filter);
      if (verdict === 'unverified') unverified++;
      if (verdict !== 'match') continue;
    }
    const found = extract(mail, { allowReset: true });
    const pick = options.want === 'code' ? found.code : found.link;
    if (pick.kind !== 'one' && pick.kind !== 'ambiguous') continue;
    const domain = domainOf(summary);
    const where: Where = {
      folder: summary.folder,
      uid: summary.uid,
      from: mail.from.address,
      domain,
      receivedAt: summary.date,
      mailClass: found.class,
      otherSenders: domains.filter((d) => d !== domain),
    };
    return pick.kind === 'one'
      ? { found: 'one', value: pick.value, ...where }
      : { found: 'ambiguous', values: pick.values, ...where };
  }
  return { found: 'none', looked: window.length, domains, unverified };
}
