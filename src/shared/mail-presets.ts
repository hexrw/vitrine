// A mailbox's server by its address's domain, for the common providers (docs/mail.md, "The
// mailbox entry"), for the server (src/core/mail/providers.ts) and the Vault page's mailbox
// dialog alike. An address at any other domain needs its host and port given. Each fact names
// its source as the design does (S-numbers: the private design's source list, read 18 Dec 2026);
// "assumed" marks what no source fetched for the design confirmed.

export interface MailPreset {
  provider: string;
  /** Address domains, lower case; a subdomain of one does not match. */
  domains: readonly string[];
  host: string;
  /** TLS from the first byte (IMAPS). */
  port: number;
  /** Null when an app password or the account's own works; otherwise why it does not yet. */
  notYet: string | null;
  /** The provider's own page on passwords for mail apps. */
  help: string;
  /** Which password a mail app signs in with, as the Vault page's dialog says it. */
  password: string;
}

export const MAIL_PRESETS: readonly MailPreset[] = [
  {
    provider: 'Gmail',
    domains: ['gmail.com', 'googlemail.com'],
    // IMAP is always on since January 2025 (S2: support.google.com/mail/answer/7126229, which
    // also lists this server). App passwords need 2-Step Verification, are "not recommended", and
    // are missing for security-key-only, Advanced Protection and work or school accounts (S1).
    host: 'imap.gmail.com',
    port: 993,
    notYet: null,
    help: 'https://support.google.com/accounts/answer/185833',
    password:
      'An app password: it needs 2-Step Verification, and work or school, security-key-only and Advanced Protection accounts have none.',
  },
  {
    provider: 'iCloud Mail',
    domains: ['icloud.com', 'me.com', 'mac.com'],
    // imap.mail.me.com, port 993, SSL required, an app-specific password (S4:
    // support.apple.com/en-us/102525). Needs two-factor; up to 25 active; every one is revoked
    // when the Apple password changes (S3: support.apple.com/en-us/102654).
    host: 'imap.mail.me.com',
    port: 993,
    notYet: null,
    help: 'https://support.apple.com/en-us/102654',
    password:
      'An app-specific password: it needs two-factor authentication, and all of them are revoked when the Apple Account password changes.',
  },
  {
    provider: 'Fastmail',
    domains: ['fastmail.com', 'fastmail.fm'],
    // An app password per app, can be limited to mail; Basic plans lack IMAP (S5:
    // fastmail.com/help/articles/360058752854). The host is assumed (Fastmail's usual server,
    // not on a page the design fetched).
    host: 'imap.fastmail.com',
    port: 993,
    notYet: null,
    help: 'https://www.fastmail.com/help/articles/360058752854',
    password: 'An app password, which can be limited to mail; Basic plans have no IMAP.',
  },
  {
    provider: 'Proton Mail',
    domains: ['proton.me', 'protonmail.com', 'protonmail.ch', 'pm.me'],
    // Only through Proton Mail Bridge, paid plans only, running on the computer (S6:
    // proton.me/support/imap-smtp-and-pop3-setup); the client talks to 127.0.0.1:1143 with a
    // password Bridge makes (read in search summaries of Proton's pages, not on a fetched page).
    host: '127.0.0.1',
    port: 1143,
    notYet:
      'Proton Mail Bridge offers its own certificate (and STARTTLS by default), which the reader does not accept yet.',
    help: 'https://proton.me/support/imap-smtp-and-pop3-setup',
    password: 'The password Proton Mail Bridge makes, on a paid plan.',
  },
  {
    provider: 'Outlook.com',
    domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com'],
    // Basic sign-in fails for Outlook accounts in other mail apps since 16 Sep 2024 (S7); IMAP
    // needs OAuth 2.0 (S8, S14). The host is assumed (Microsoft's usual server).
    host: 'outlook.office365.com',
    port: 993,
    notYet:
      'Microsoft no longer accepts a password for IMAP: it needs a sign-in Vitrine lacks yet.',
    help: 'https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth',
    password: 'None: Microsoft takes no password for IMAP, only its own sign-in.',
  },
];

/** The address's domain, lower case, or null when it is not an address. */
export function addressDomain(address: string): string | null {
  const at = address.lastIndexOf('@');
  if (at < 1 || at === address.length - 1) return null;
  const domain = address.slice(at + 1).toLowerCase();
  return /^[a-z0-9.-]+$/.test(domain) && domain.includes('.') ? domain : null;
}

/** The preset for an address's domain, or null when there is none. */
export function presetFor(address: string): MailPreset | null {
  const domain = addressDomain(address);
  if (!domain) return null;
  return MAIL_PRESETS.find((p) => p.domains.includes(domain)) ?? null;
}
