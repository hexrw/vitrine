// The vault page's Vaultwarden part, its logic (docs/vault.md, "Vaultwarden"): the add form's
// checks (as the server checks them), the scope's words, a failure in plain words and what the
// page says about the bw command. No DOM here: its tests run without one.
import type {
  VaultwardenAccess,
  VaultwardenAccessInput,
  VaultwardenBw,
  VaultwardenFailure,
} from '@shared/types';
import { VAULTWARDEN } from './glossary-vault';

/** The add form as typed; `projectId` '' is every session. */
export interface AccessForm {
  name: string;
  url: string;
  clientId: string;
  clientSecret: string;
  password: string;
  projectId: string;
}

export const EMPTY_ACCESS: AccessForm = {
  name: '',
  url: '',
  clientId: '',
  clientSecret: '',
  password: '',
  projectId: '',
};

/** A server address the server takes: http or https, a host, no user name in it. */
export function serverUrlOk(value: string): boolean {
  const raw = value.trim();
  if (!/^https?:\/\/[^\s/]+/i.test(raw)) return false;
  try {
    const url = new URL(raw);
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.hostname !== '' &&
      url.username === '' &&
      url.password === ''
    );
  } catch {
    return false;
  }
}

/** The form's first problem in plain words, or null when it can be sent. */
export function accessProblem(form: AccessForm): string | null {
  if (form.name.trim() === '') return VAULTWARDEN.problems.name;
  if (!serverUrlOk(form.url)) return VAULTWARDEN.problems.url;
  const clientId = form.clientId.trim();
  if (clientId === '') return VAULTWARDEN.problems.clientId;
  if (clientId.startsWith('organization.')) return VAULTWARDEN.problems.orgKey;
  if (form.clientSecret.trim() === '') return VAULTWARDEN.problems.clientSecret;
  if (form.password === '') return VAULTWARDEN.problems.password;
  return null;
}

/** What is sent: trimmed but the master password, the address without trailing slashes. */
export function accessInput(form: AccessForm): VaultwardenAccessInput {
  return {
    name: form.name.trim(),
    url: form.url.trim().replace(/\/+$/, ''),
    clientId: form.clientId.trim(),
    clientSecret: form.clientSecret.trim(),
    password: form.password,
    projectId: form.projectId === '' ? null : form.projectId,
  };
}

/** Who may use an access, in words. */
export function accessScope(
  access: Pick<VaultwardenAccess, 'global' | 'projectId'>,
  projectName: (id: string) => string,
): string {
  return access.global || !access.projectId
    ? VAULTWARDEN.everySession
    : VAULTWARDEN.projectScope(projectName(access.projectId));
}

/** A failure in plain words; `other` adds bw's own (scrubbed) words when there are any. */
export function failureText(
  failure: VaultwardenFailure | null | undefined,
  message?: string | null,
): string | null {
  if (!failure) return null;
  if (failure === 'other' && message) return message;
  return VAULTWARDEN.failure[failure];
}

/** What the page says about the bw command: null when it is there and new enough. */
export function bwNotice(bw: VaultwardenBw | null | undefined): string | null {
  if (!bw) return null;
  if (!bw.found) return VAULTWARDEN.bwMissing;
  if (bw.tooOld) return VAULTWARDEN.bwTooOld(bw.version ?? '?', bw.minVersion);
  return null;
}

/** The counts an access shows, once it has been listed. */
export function countsText(access: Pick<VaultwardenAccess, 'items' | 'withCode'>): string | null {
  return typeof access.items === 'number'
    ? VAULTWARDEN.counts(access.items, access.withCode ?? 0)
    : null;
}
