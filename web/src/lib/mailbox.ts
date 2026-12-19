// The Vault page's mailbox dialog, as logic (docs/mail.md, "The owner's side"): the address first,
// its domain's preset (src/shared/mail-presets.ts) giving the server, port and the provider's hint,
// the server and port typed for any other domain, the user name and name defaulting to the
// address, a provider not supported yet refused, the entry sent and the Test asked for, and the
// Test's answer in words; for Gmail and Outlook, reading through a connected Composio app instead
// (docs/mail.md, "Through Composio"), offered while Composio is on and the app connected, else what
// to do first in one sentence. No DOM here: the dialog is features/vault/mailbox-dialog.tsx.
import { addressDomain, type MailPreset, presetFor } from '@shared/mail-presets';
import type {
  ComposioApp,
  VaultEntryInput,
  VaultEntrySummary,
  VaultInfo,
  VaultMailboxTestRequest,
  VaultMailboxTestResponse,
} from '@shared/types';
import { VAULT } from './glossary-vault';
import type { ProjectName } from './vault';

export interface MailboxForm {
  address: string;
  /** Empty: the address. */
  name: string;
  /** Typed for a domain without a preset, or when the owner chose another server. */
  host: string;
  port: string;
  /** The preset's server set aside for the typed one. */
  otherServer: boolean;
  /** Empty: the address. */
  username: string;
  /** Empty on an edit: the stored one stays. */
  password: string;
  vaultId: string;
  /** How it is read: IMAP (the default) or a connected Composio app. */
  through?: 'imap' | 'composio';
  /** Through Composio: the connected account read. */
  accountId?: string;
}

export const DEFAULT_PORT = 993;

export const emptyMailboxForm = (vaultId: string): MailboxForm => ({
  address: '',
  name: '',
  host: '',
  port: String(DEFAULT_PORT),
  otherServer: false,
  username: '',
  password: '',
  vaultId,
});

/** An entry's form to edit: its server typed when it is not its preset's. */
export function mailboxFormOf(e: VaultEntrySummary): MailboxForm {
  const box = e.mailbox;
  const address = box?.address ?? '';
  const preset = presetFor(address);
  const own = box ? !preset || preset.host !== box.host || preset.port !== box.port : false;
  return {
    address,
    name: e.name === address ? '' : e.name,
    host: box?.host ?? '',
    port: String(box?.port ?? DEFAULT_PORT),
    otherServer: own && preset !== null,
    username: e.username && e.username !== address ? e.username : '',
    password: '',
    vaultId: e.vaultId,
    through: box?.transport === 'composio' ? 'composio' : 'imap',
    accountId: box?.composio?.accountId ?? '',
  };
}

/** The Composio apps a mailbox may be read through, by the address's provider. */
const COMPOSIO_MAIL: Record<string, 'gmail' | 'outlook'> = {
  Gmail: 'gmail',
  'Outlook.com': 'outlook',
};

/** Whether a mailbox is read through Composio. */
export const throughComposio = (form: MailboxForm): boolean => form.through === 'composio';

/** What Composio offers the address: nothing, what to do first, or its connected accounts. */
export type ComposioChoice =
  | { kind: 'none' }
  | { kind: 'first'; text: string }
  | { kind: 'offer'; toolkit: 'gmail' | 'outlook'; accounts: { id: string; label: string }[] };

/**
 * For a Gmail or Outlook address: the accounts of that app connected through Composio, while it
 * is on (`apps` null: off or not read); else the one sentence saying what to do first.
 */
export function composioChoice(
  address: string,
  apps: readonly ComposioApp[] | null,
): ComposioChoice {
  const choice = serverChoice(address);
  const preset = choice.kind === 'preset' || choice.kind === 'not-yet' ? choice.preset : null;
  const toolkit = preset ? COMPOSIO_MAIL[preset.provider] : undefined;
  if (!preset || !toolkit) return { kind: 'none' };
  if (apps === null) return { kind: 'first', text: VAULT.mailbox.composioOff(preset.provider) };
  const accounts = apps
    .filter((a) => a.toolkit.toLowerCase() === toolkit && a.state === 'active' && a.accountId)
    .map((a) => ({ id: a.accountId ?? '', label: a.label ?? a.alias ?? a.accountId ?? '' }));
  if (accounts.length === 0) {
    return { kind: 'first', text: VAULT.mailbox.composioConnect(preset.provider) };
  }
  return { kind: 'offer', toolkit, accounts };
}

/** The account a form reads through Composio: the chosen one, else the only one offered. */
export function composioAccount(form: MailboxForm, choice: ComposioChoice): string | null {
  if (choice.kind !== 'offer') return null;
  const chosen = choice.accounts.find((a) => a.id === form.accountId);
  if (chosen) return chosen.id;
  return choice.accounts.length === 1 ? (choice.accounts[0]?.id ?? null) : null;
}

/** What the address's domain gives the dialog. */
export type ServerChoice =
  /** Not an address yet: nothing below it is decided. */
  | { kind: 'none' }
  /** A preset: its server, its hint and its help link. */
  | { kind: 'preset'; preset: MailPreset }
  /** A preset marked not yet: said plainly, cannot be saved or tested. */
  | { kind: 'not-yet'; preset: MailPreset }
  /** No preset: the server and port are typed. */
  | { kind: 'other'; domain: string };

export function serverChoice(address: string): ServerChoice {
  const trimmed = address.trim();
  const domain = addressDomain(trimmed);
  if (!domain || !ADDRESS.test(trimmed)) return { kind: 'none' };
  const preset = presetFor(trimmed);
  if (!preset) return { kind: 'other', domain };
  return preset.notYet ? { kind: 'not-yet', preset } : { kind: 'preset', preset };
}

/** As the server checks it (src/core/vault/contents.ts). */
const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HOST_NAME =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IP_ADDRESS = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f]*:[0-9a-f:.]+)$/;

/** Whether the server and port are typed rather than the preset's. */
export const typesServer = (form: MailboxForm, choice = serverChoice(form.address)): boolean =>
  choice.kind === 'other' || (choice.kind === 'preset' && form.otherServer);

/** The server the mailbox is reached at, or null while it cannot be told. */
export function mailboxServer(form: MailboxForm): { host: string; port: number } | null {
  const choice = serverChoice(form.address);
  if (choice.kind === 'none' || choice.kind === 'not-yet') return null;
  if (!typesServer(form, choice) && choice.kind === 'preset') {
    return { host: choice.preset.host, port: choice.preset.port };
  }
  const host = form.host.trim().toLowerCase();
  const port = Number(form.port.trim());
  if (!HOST_NAME.test(host) && !IP_ADDRESS.test(host)) return null;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port };
}

export interface MailboxProblems {
  address?: string;
  notYet?: string;
  host?: string;
  port?: string;
  password?: string;
  /** Through Composio: no account chosen, or the app not connected. */
  composio?: string;
}

/** What keeps the form from being saved; `editing` keeps its stored password when none is typed. */
export function mailboxProblems(
  form: MailboxForm,
  editing: Pick<VaultEntrySummary, 'hasPassword'> | null,
  composio: ComposioChoice = { kind: 'none' },
): MailboxProblems {
  const out: MailboxProblems = {};
  const choice = serverChoice(form.address);
  if (form.address.trim() === '') out.address = VAULT.mailboxCheck.address;
  else if (choice.kind === 'none') out.address = VAULT.mailboxCheck.notAddress;
  if (throughComposio(form)) {
    // No server, no password: the app's account is read; a provider not yet over IMAP is fine.
    if (composio.kind === 'first') out.composio = composio.text;
    else if (composioAccount(form, composio) === null) out.composio = VAULT.mailboxCheck.account;
    return out;
  }
  if (choice.kind === 'not-yet') {
    out.notYet = VAULT.mailbox.notYet(choice.preset.provider, choice.preset.notYet ?? '');
  }
  if (typesServer(form, choice)) {
    const host = form.host.trim().toLowerCase();
    if (host === '') out.host = VAULT.mailboxCheck.host;
    else if (!HOST_NAME.test(host) && !IP_ADDRESS.test(host)) out.host = VAULT.mailboxCheck.badHost;
    const port = Number(form.port.trim());
    if (!Number.isInteger(port) || port < 1 || port > 65535) out.port = VAULT.mailboxCheck.port;
  }
  if (form.password === '' && !editing?.hasPassword) out.password = VAULT.mailboxCheck.password;
  return out;
}

export const canSaveMailbox = (problems: MailboxProblems): boolean =>
  Object.keys(problems).length === 0;

/** The entry to add or the change to send; the server checks it again. */
export function mailboxInput(
  form: MailboxForm,
  composio: ComposioChoice = { kind: 'none' },
): VaultEntryInput {
  const address = form.address.trim();
  const account = throughComposio(form) ? composioAccount(form, composio) : null;
  if (account !== null && composio.kind === 'offer') {
    return {
      kind: 'mailbox',
      name: form.name.trim() || address,
      username: address,
      vaultId: form.vaultId,
      mailbox: {
        address,
        transport: 'composio',
        composio: { toolkit: composio.toolkit, accountId: account },
      },
    };
  }
  const server = mailboxServer(form);
  const input: VaultEntryInput = {
    kind: 'mailbox',
    name: form.name.trim() || address,
    username: form.username.trim() || address,
    vaultId: form.vaultId,
    mailbox: {
      address,
      host: server?.host ?? null,
      port: server?.port ?? null,
      security: 'tls',
    },
  };
  if (form.password !== '') input.password = form.password;
  return input;
}

/** Which Test to ask for: the typed sign-in, or a stored entry's with the typed server over it. */
export type MailboxTestCall =
  | { route: 'typed'; request: VaultMailboxTestRequest }
  | { route: 'entry'; id: string; request: VaultMailboxTestRequest };

/** Null while Test cannot run: no server yet, a provider not supported yet, no password. */
export function mailboxTestCall(
  form: MailboxForm,
  editing: Pick<VaultEntrySummary, 'id' | 'hasPassword' | 'mailbox'> | null,
  composio: ComposioChoice = { kind: 'none' },
): MailboxTestCall | null {
  if (throughComposio(form)) {
    const account = composioAccount(form, composio);
    if (account !== null && composio.kind === 'offer') {
      const address = form.address.trim();
      return {
        route: 'typed',
        request: { address, composio: { toolkit: composio.toolkit, accountId: account } },
      };
    }
    // Stored and unchanged: the entry's own Test.
    if (editing?.mailbox?.transport === 'composio')
      return { route: 'entry', id: editing.id, request: {} };
    return null;
  }
  const server = mailboxServer(form);
  if (!server) return null;
  const address = form.address.trim();
  const username = form.username.trim() || address;
  if (form.password !== '') {
    return {
      route: 'typed',
      request: { address, ...server, username, password: form.password },
    };
  }
  if (editing?.hasPassword) {
    return { route: 'entry', id: editing.id, request: { ...server, username } };
  }
  return null;
}

/** A Test's answer as one sentence; `when` words the newest mail's time. */
export function testText(
  answer: VaultMailboxTestResponse,
  server: { host: string; port: number } | null,
  when: (ms: number) => string,
): string {
  if (answer.reached) {
    return VAULT.mailbox.reached(
      answer.folders ?? 0,
      answer.newest !== null ? when(answer.newest) : null,
    );
  }
  const where = server?.host ? `${server.host}:${server.port}` : VAULT.mailbox.server;
  return VAULT.mailbox.reason[answer.reason ?? 'other'](where);
}

/** The sentence under the vault picker: who may read this mailbox's mail. */
export function mailboxScope(
  v: Pick<VaultInfo, 'global' | 'projectId'> | undefined,
  project: ProjectName,
): string {
  if (!v || v.global || !v.projectId) return VAULT.mailbox.scopeGlobal;
  return VAULT.mailbox.scopeProject(project(v.projectId) ?? VAULT.vaults.unknownProject);
}

export const isMailbox = (e: Pick<VaultEntrySummary, 'kind'>): boolean => e.kind === 'mailbox';
