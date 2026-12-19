// Moving entries out of the vault and in (docs/vault.md, "Import and export"): every entry with its
// values for the page's CSV, an encrypted file in the vault's own format sealed with a password of
// its own, and such a file opened again (on another install) for the page's import preview. Each
// export asks the master password again and is recorded (the kind and how many, never a value);
// nothing here writes a file: the page downloads what it is answered.
import type { VaultEntryKind, VaultExportEntry, VaultMailbox } from '../../shared/types.ts';
import { KEY_BYTES, newKdf, passwordKey, randomKey, seal, unseal } from './crypto.ts';
import { VaultError } from './errors.ts';
import { formatVaultFile, parseVaultFile, type SealedRecord, type VaultFile } from './file.ts';
import type { Totp } from './totp.ts';
import {
  checkPassword,
  entryAd,
  KEY_AD,
  openRecord,
  PAGE,
  sealRecord,
  type Vault,
  type VaultCaller,
  type VaultData,
  vaultAd,
} from './vault.ts';

/** The entry fields an export reads (contents.ts's EntryData, without who and when). */
interface ExportedData {
  vaultId: string;
  name: string;
  site: string | null;
  username: string | null;
  password: string | null;
  totp: Totp | null;
  notes: string | null;
  fields: { name: string; value: string }[];
  kind?: VaultEntryKind;
  mailbox?: VaultMailbox;
}

/** A 2FA secret as an otpauth://totp/ address with every parameter, so nothing is guessed back. */
export function totpAddress(label: string, totp: Totp): string {
  const params = new URLSearchParams({
    secret: totp.secret,
    algorithm: totp.algorithm,
    digits: String(totp.digits),
    period: String(totp.period),
  });
  return `otpauth://totp/${encodeURIComponent(label)}?${params.toString()}`;
}

/** Every entry of a file with its values, vault names first, in name order. */
function plainEntries(key: Buffer, file: VaultFile): VaultExportEntry[] {
  const names = new Map(
    file.vaults.map((r) => [r.id, openRecord<VaultData>(key, r, vaultAd).name] as const),
  );
  return file.entries
    .map((r) => {
      const d = openRecord<ExportedData>(key, r, entryAd);
      return {
        vault: names.get(d.vaultId) ?? 'Global',
        name: d.name,
        site: d.site,
        username: d.username,
        password: d.password,
        totp: d.totp ? totpAddress(d.name, d.totp) : null,
        notes: d.notes,
        fields: d.fields.length > 0 ? d.fields : null,
        ...(d.kind === 'mailbox' && d.mailbox ? { kind: d.kind, mailbox: d.mailbox } : {}),
      };
    })
    .sort((a, b) => a.vault.localeCompare(b.vault) || a.name.localeCompare(b.name));
}

/** Every entry with its values, for the page to write as a CSV; the master password again. */
export async function exportPlain(
  vault: Vault,
  password: string,
  by: VaultCaller = PAGE,
): Promise<VaultExportEntry[]> {
  const { key, file } = await vault.prove(password, by, 'export');
  try {
    const entries = plainEntries(key, file);
    vault.record(by, { act: 'export', detail: `csv; ${entries.length} entries` });
    return entries;
  } finally {
    key.fill(0);
  }
}

/**
 * The vault in its own format under a fresh data key, sealed with `filePassword` (its own scrypt
 * salt) and a recovery key nobody is given: the file opens only with that password, as the import
 * of another install or as a `vault.json` put in place. Answers the file's text and how many
 * entries it holds.
 */
export async function exportSealed(
  vault: Vault,
  password: string,
  filePassword: string,
  by: VaultCaller = PAGE,
): Promise<{ file: string; count: number }> {
  checkPassword(filePassword);
  const kdf = newKdf(vault.cost);
  const wrap = await passwordKey(filePassword, kdf);
  const { key, file } = await vault.prove(password, by, 'export').catch((error: unknown) => {
    wrap.fill(0);
    throw error;
  });
  const data = randomKey();
  const rescue = randomKey();
  try {
    const reseal = (r: SealedRecord, ad: (r: { id: string; v: number }) => string) =>
      sealRecord(data, ad, r.id, r.v, openRecord<unknown>(key, r, ad));
    const out: VaultFile = {
      version: file.version,
      kdf,
      keys: {
        password: seal(wrap, data, KEY_AD.password),
        recovery: seal(rescue, data, KEY_AD.recovery),
      },
      vaults: file.vaults.map((r) => reseal(r, vaultAd)),
      entries: file.entries.map((r) => reseal(r, entryAd)),
    };
    vault.record(by, { act: 'export', detail: `vitrine; ${out.entries.length} entries` });
    return { file: formatVaultFile(out), count: out.entries.length };
  } finally {
    key.fill(0);
    wrap.fill(0);
    data.fill(0);
    rescue.fill(0);
  }
}

/**
 * An exported file's entries with their values, for the import preview (nothing is added here):
 * the file is checked as the vault's own is, then opened with its password. The open vault takes
 * the entries, so it must be unlocked; the opening is recorded with how many it held.
 */
export async function openExport(
  vault: Vault,
  text: string,
  password: string,
  by: VaultCaller = PAGE,
): Promise<VaultExportEntry[]> {
  vault.use();
  const file = parseVaultFile(text);
  if (password.length > 1024)
    throw new VaultError('bad-input', 'That file’s password is too long.');
  const wrap = await passwordKey(password, file.kdf);
  const key = unseal(wrap, file.keys.password, KEY_AD.password);
  wrap.fill(0);
  if (!key || key.length !== KEY_BYTES) {
    throw new VaultError('wrong-password', 'That password does not open the file.');
  }
  try {
    const entries = plainEntries(key, file);
    vault.record(by, { act: 'import', detail: `vitrine file; ${entries.length} entries` });
    return entries;
  } finally {
    key.fill(0);
  }
}
