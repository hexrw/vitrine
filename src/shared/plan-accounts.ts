// The accounts of the Claude plan's limits (docs/usage.md, "Plan limits", "Several accounts"):
// the key Vitrine keeps an account's last reading under, its short label on the page and in a
// notification, and a window's share as of now. Shared by the server and the web app.

/** The key of a reading whose login Claude Code did not name. */
export const UNKNOWN_ACCOUNT = 'unknown';

/** What names a login: the Agent SDK's AccountInfo, or an account switcher's entry. */
export interface AccountFields {
  email?: string | null;
  organization?: string | null;
}

const EMAIL = /^[^\s@]+@[^\s@]+$/;
const EMAIL_IN = /[^\s@'’"<>()]+@[^\s@'’"<>()]+\.[^\s@'’"<>()]+/;

const clean = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, 200) : null;

/**
 * An account's key: its e-mail in lower case, else `org:<name>`; null when it has neither. The
 * Agent SDK names a login by these two only (no id), so the e-mail is what both sources share.
 */
export function accountKey(a: AccountFields): string | null {
  const email = clean(a.email);
  if (email && EMAIL.test(email)) return email.toLowerCase();
  const org = clean(a.organization);
  return org ? `org:${org}` : null;
}

/** "ad…@example.com": the first two letters, an ellipsis and the domain. */
export function shortEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return `${email.slice(0, 2)}…`;
  return `${email.slice(0, Math.min(2, at))}…${email.slice(at)}`;
}

/**
 * An account's label: the organization's name when it has one that holds no e-mail, else the
 * e-mail shortened ("ad…@example.com"); null when nothing names it.
 */
export function accountLabel(a: AccountFields): string | null {
  const org = clean(a.organization);
  if (org && !org.includes('@')) return org;
  const email = clean(a.email);
  if (email && EMAIL.test(email)) return shortEmail(email);
  // A personal organization is named after its e-mail ("ada@example.com's Organization").
  const inOrg = org?.match(EMAIL_IN)?.[0];
  return inOrg ? shortEmail(inOrg) : null;
}

/** The share of a window used as of `now`: 0 once its reset has passed. */
export function usedNow(w: { usedPercent: number; resetsAt: number | null }, now: number): number {
  return w.resetsAt !== null && w.resetsAt <= now ? 0 : w.usedPercent;
}

/** Whether a window's reset has passed since it was read. */
export const hasReset = (w: { resetsAt: number | null }, now: number): boolean =>
  w.resetsAt !== null && w.resetsAt <= now;

/**
 * The accounts with their labels told apart: two e-mails that shorten to the same ("ad…@example.com")
 * show the last two letters before the @ as well ("ad…e1@example.com").
 */
export function toldApart<A extends { key: string; label: string | null }>(all: readonly A[]): A[] {
  const count = new Map<string, number>();
  for (const { label } of all) if (label) count.set(label, (count.get(label) ?? 0) + 1);
  return all.map((a) => {
    const at = a.key.lastIndexOf('@');
    if (!a.label || (count.get(a.label) ?? 0) < 2 || at < 5 || !EMAIL.test(a.key)) return a;
    return { ...a, label: `${a.key.slice(0, 2)}…${a.key.slice(at - 2)}` };
  });
}
