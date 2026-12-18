// Who a mail is from, for the extractor's link host rule and for `vitrine mail --from` (a later
// stage): the From address alone (a display name never counts, since a mail can carry any name),
// its registrable domain, and the filter given as an address, a domain, a site's address or a
// site name. No network: the registrable domain comes from the small suffix list in formats.ts.
// docs/mail.md, "The sender".

import type { AuthResult } from './extract.ts';
import { MULTI_PART_SUFFIXES } from './formats.ts';

/** `--from` read: an exact address, a domain (it and its subdomains), or a site name. */
export type SenderFilter =
  | { kind: 'address'; address: string }
  | { kind: 'domain'; domain: string }
  | { kind: 'site'; name: string };

/** 'unverified': the sender matches, but the provider's check of DKIM and DMARC failed. */
export type SenderVerdict = 'match' | 'other-sender' | 'unverified';

/** A host name lowercased and in ASCII (punycode), or null when it is not one. */
export function asciiHost(raw: string): string | null {
  if (raw.length > 300) return null;
  let h = raw.trim().toLowerCase();
  while (h.endsWith('.')) h = h.slice(0, -1);
  if (h === '' || /[\s/@:?#\\[\]%<>"]/.test(h)) return null;
  let host: string;
  try {
    host = new URL(`https://${h}/`).hostname;
  } catch {
    return null;
  }
  return host.includes('.') && !host.startsWith('.') && !host.includes('..') ? host : null;
}

/**
 * The registrable domain: the last two labels of the host, or the last three when the last two
 * are a multi-part suffix in MULTI_PART_SUFFIXES ("login.example.co.uk" is "example.co.uk").
 * Null for an IP address, a bare suffix or what is not a host.
 */
export function registrableDomain(host: string): string | null {
  const h = asciiHost(host);
  if (!h || /^[0-9.]+$/.test(h)) return null;
  const labels = h.split('.');
  if (labels.length < 2) return null;
  const lastTwo = labels.slice(-2).join('.');
  if (MULTI_PART_SUFFIXES.has(lastTwo)) {
    return labels.length >= 3 ? labels.slice(-3).join('.') : null;
  }
  return lastTwo;
}

/** The host is one of these domains or a subdomain of one. */
export function hostIn(host: string, domains: readonly string[]): boolean {
  return domains.some((d) => host === d || host.endsWith(`.${d}`));
}

/** The From address split, lowercased, its domain in ASCII; null when it is not one address. */
export function senderAddress(address: string): { local: string; domain: string } | null {
  if (address.length > 320) return null;
  let a = address.trim().toLowerCase();
  if (a.startsWith('<') && a.endsWith('>')) a = a.slice(1, -1).trim();
  const at = a.indexOf('@');
  if (at < 1 || at !== a.lastIndexOf('@') || /[\s<>"]/.test(a)) return null;
  const domain = asciiHost(a.slice(at + 1));
  return domain ? { local: a.slice(0, at), domain } : null;
}

/** The site name of a domain: its registrable domain's first label ("mail.example.co.uk": "example"). */
export function siteName(domain: string): string | null {
  return registrableDomain(domain)?.split('.')[0] ?? null;
}

function domainFilter(raw: string): SenderFilter | null {
  let s = raw;
  if (s.startsWith('.')) s = s.slice(1);
  if (s.startsWith('www.')) s = s.slice(4);
  const domain = asciiHost(s);
  // A bare public suffix ("co.uk") would match every site under it.
  return domain && registrableDomain(domain) ? { kind: 'domain', domain } : null;
}

/**
 * Reads `--from`: with "@" an address ("noreply@example.com"; a leading "@" makes it a domain);
 * with "://" a site's address, read as its host; with a dot a domain ("www." dropped); otherwise
 * a site name ("example"). Null when it is none of these.
 */
export function parseSenderFilter(input: string): SenderFilter | null {
  const s = input.trim().toLowerCase();
  if (s === '' || s.length > 300) return null;
  if (s.includes('://')) {
    try {
      const url = new URL(s);
      return url.protocol === 'https:' || url.protocol === 'http:'
        ? domainFilter(url.hostname)
        : null;
    } catch {
      return null;
    }
  }
  if (s.startsWith('@')) return domainFilter(s.slice(1));
  if (s.includes('@')) {
    const a = senderAddress(s);
    return a ? { kind: 'address', address: `${a.local}@${a.domain}` } : null;
  }
  if (s.includes('.')) return domainFilter(s);
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(s) ? { kind: 'site', name: s } : null;
}

/**
 * Whether a mail is from the filter's sender, by its From address alone: the same address; the
 * domain or one of its subdomains ("example.com" matches "mail.example.com", never
 * "notexample.com" nor "example.com.evil.test"); or a registrable domain whose first label is
 * the site name ("example" matches "example.com" and "mail.example.co.uk"). A match whose
 * provider wrote a failed DKIM and DMARC check (`dkim: 'fail'`) is unverified; with no such
 * header (`absent`) it stands.
 */
export function senderMatches(
  mail: { from: { address: string }; dkim: AuthResult },
  filter: SenderFilter,
): SenderVerdict {
  const a = senderAddress(mail.from.address);
  if (!a) return 'other-sender';
  let ok = false;
  switch (filter.kind) {
    case 'address':
      ok = `${a.local}@${a.domain}` === filter.address;
      break;
    case 'domain':
      ok = a.domain === filter.domain || a.domain.endsWith(`.${filter.domain}`);
      break;
    case 'site':
      ok = siteName(a.domain) === filter.name;
      break;
  }
  if (!ok) return 'other-sender';
  return mail.dkim === 'fail' ? 'unverified' : 'match';
}
