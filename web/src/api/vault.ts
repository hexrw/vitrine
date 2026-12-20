// The vault's routes (docs/vault.md, "Routes"), all on the terminal bridge, so each call carries
// the terminal token (bridgeApi); fetch sends the page's own Sec-Fetch-Site, which they also need.
// Only answers that hold no value go through the query cache: the status, the vaults, the entries'
// summaries and the record, all under VAULT_OPEN_KEY but the status, and removed on lock. The calls
// that send or answer a secret (setup, unlock, a password change, reveal, a code, an entry's add or
// change) are plain functions, not mutations, so neither what they send nor what they answer is
// kept in react-query's mutation cache: the component that asked holds the answer in its state.
// The bridge's GET answers carry no ETag, so client.ts keeps none of them in memory either.
import type {
  VaultCodeRequest,
  VaultCodeResponse,
  VaultEntriesAddRequest,
  VaultEntriesResponse,
  VaultEntryInput,
  VaultEntryResponse,
  VaultExportRequest,
  VaultExportResponse,
  VaultImportOpenRequest,
  VaultImportOpenResponse,
  VaultMailboxTestRequest,
  VaultMailboxTestResponse,
  VaultPasswordRequest,
  VaultRecoveryRequest,
  VaultRevealRequest,
  VaultRevealResponse,
  VaultSaved,
  VaultSetupResponse,
  VaultStatus,
  VaultStatusResponse,
  VaultsResponse,
  VaultUnlockRequest,
  VaultUsesResponse,
  VaultwardenAccessInput,
  VaultwardenAccessResponse,
  VaultwardenResponse,
  VaultwardenTestResponse,
} from '@shared/types';
import { type QueryClient, queryOptions } from '@tanstack/react-query';
import { ApiError, jsonBody } from './client';
import { bridgeApi } from './hosted';

export const VAULT_KEY = ['vault'] as const;
export const VAULT_STATUS_KEY = [...VAULT_KEY, 'status'] as const;
/** What only an unlocked vault answers (names, counts, the record): dropped on lock. */
export const VAULT_OPEN_KEY = [...VAULT_KEY, 'open'] as const;

export const vaultStatusQuery = queryOptions({
  queryKey: VAULT_STATUS_KEY,
  queryFn: ({ signal }) => bridgeApi<VaultStatusResponse>('/api/vault', { signal }),
  // The server locks an idle vault by itself; asking now and then lets the page follow it.
  refetchInterval: 30_000,
  retry: false,
});

export const vaultsQuery = queryOptions({
  queryKey: [...VAULT_OPEN_KEY, 'vaults'],
  queryFn: ({ signal }) => bridgeApi<VaultsResponse>('/api/vault/vaults', { signal }),
  retry: false,
});

/** Every entry's summary, of every vault: the page filters by vault and search itself. */
export const vaultEntriesQuery = queryOptions({
  queryKey: [...VAULT_OPEN_KEY, 'entries'],
  queryFn: ({ signal }) => bridgeApi<VaultEntriesResponse>('/api/vault/entries', { signal }),
  retry: false,
});

/** The record, newest first: of one entry, or of the whole vault (`null`). */
export const vaultUsesQuery = (entryId: string | null) =>
  queryOptions({
    queryKey: [...VAULT_OPEN_KEY, 'uses', entryId ?? '*'],
    queryFn: ({ signal }) =>
      bridgeApi<VaultUsesResponse>(
        `/api/vault/uses?limit=200${entryId ? `&entry=${encodeURIComponent(entryId)}` : ''}`,
        { signal },
      ),
    retry: false,
  });

/** The Vaultwarden accesses and the `bw` command; names only, dropped on lock like the rest. */
export const vaultwardenQuery = queryOptions({
  queryKey: [...VAULT_OPEN_KEY, 'vaultwarden'],
  queryFn: ({ signal }) => bridgeApi<VaultwardenResponse>('/api/vault/vaultwarden', { signal }),
  retry: false,
});

/** One access's entries, read-only: names, user names, addresses, which fields; never a value. */
export const vaultwardenEntriesQuery = (accessId: string) =>
  queryOptions({
    queryKey: [...VAULT_OPEN_KEY, 'vaultwarden', 'entries', accessId],
    queryFn: ({ signal }) =>
      bridgeApi<VaultEntriesResponse>(
        `/api/vault/vaultwarden/entries?access=${encodeURIComponent(accessId)}`,
        { signal },
      ),
    retry: false,
  });

/** A refusal that means the vault is no longer open to this page: locked (423) or off (403). */
export const closedVault = (error: unknown): boolean =>
  error instanceof ApiError && (error.status === 423 || error.status === 403);

/** A wrong master password or recovery key (401). */
export const wrongKey = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 401;

/** A try refused before the wait after wrong ones ended (429): the server's words, with the seconds. */
export const waitSaid = (error: unknown): string | null =>
  error instanceof ApiError && error.status === 429 ? (error.said ?? error.message) : null;

/**
 * Forgets everything the open vault answered (names, counts, the record) and, when given, sets
 * the status the server answered: on lock, on an idle lock noticed, on leaving the page.
 */
export function forgetOpenVault(queryClient: QueryClient, status?: VaultStatus): void {
  void queryClient.cancelQueries({ queryKey: VAULT_OPEN_KEY });
  queryClient.removeQueries({ queryKey: VAULT_OPEN_KEY });
  if (status) queryClient.setQueryData<VaultStatusResponse>(VAULT_STATUS_KEY, { status });
}

/** After a change: the vaults' counts, the entries and the record are read again. */
export const refreshOpenVault = (queryClient: QueryClient): Promise<void> =>
  queryClient.invalidateQueries({ queryKey: VAULT_OPEN_KEY });

const post = <T>(path: string, body: unknown = {}) =>
  bridgeApi<T>(path, { method: 'POST', body: jsonBody(body) });

const entryPath = (id: string, action = '') =>
  `/api/vault/entries/${encodeURIComponent(id)}${action ? `/${action}` : ''}`;

export const vaultCalls = {
  setup: (password: string) => post<VaultSetupResponse>('/api/vault/setup', { password }),
  unlock: (request: VaultUnlockRequest) => post<VaultStatusResponse>('/api/vault/unlock', request),
  lock: () => post<VaultStatusResponse>('/api/vault/lock'),
  changePassword: (request: VaultPasswordRequest) =>
    post<VaultStatusResponse>('/api/vault/password', request),
  reveal: (id: string, request: VaultRevealRequest) =>
    post<VaultRevealResponse>(entryPath(id, 'reveal'), request),
  /** `refresh`: asked again by the open sheet as a step ends, which does not keep the vault open. */
  code: (id: string, refresh = false) =>
    post<VaultCodeResponse>(entryPath(id, 'code'), { refresh } satisfies VaultCodeRequest),
  addEntry: (input: VaultEntryInput) => post<VaultEntryResponse>('/api/vault/entries', input),
  /** An import's batch: all or none. */
  addEntries: (entries: VaultEntryInput[]) =>
    post<VaultEntriesResponse>('/api/vault/entries', {
      entries,
      note: 'import',
    } satisfies VaultEntriesAddRequest),
  /** Answers values (csv) or the sealed file (vitrine): the dialog holds it only to download it. */
  exportVault: (request: VaultExportRequest) =>
    post<VaultExportResponse>('/api/vault/export', request),
  openExport: (request: VaultImportOpenRequest) =>
    post<VaultImportOpenResponse>('/api/vault/import/open', request),
  newRecoveryKey: (password: string) =>
    post<VaultSetupResponse>('/api/vault/recovery', { password } satisfies VaultRecoveryRequest),
  /** A mailbox's Test with the dialog's typed sign-in: nothing stored, nothing recorded. */
  testMailbox: (request: VaultMailboxTestRequest) =>
    post<VaultMailboxTestResponse>('/api/vault/mailbox-test', request),
  /** A stored mailbox's Test, the typed server and user name over its own; recorded. */
  testEntry: (id: string, request: VaultMailboxTestRequest = {}) =>
    post<VaultMailboxTestResponse>(entryPath(id, 'test'), request),
  changeEntry: (id: string, input: VaultEntryInput) =>
    bridgeApi<VaultEntryResponse>(entryPath(id), { method: 'PATCH', body: jsonBody(input) }),
  deleteEntry: (id: string) => bridgeApi<{ ok: true }>(entryPath(id), { method: 'DELETE' }),
  addVault: (body: { name: string; projectId: string }) =>
    post<VaultSaved>('/api/vault/vaults', body),
  deleteVault: (id: string) =>
    bridgeApi<{ ok: true }>(`/api/vault/vaults/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /** A new Vaultwarden access: its API key and master password go once, in this call's body. */
  addAccess: (input: VaultwardenAccessInput) =>
    post<VaultwardenAccessResponse>('/api/vault/vaultwarden', input),
  /** Test (logs in, unlocks, syncs) or Sync now: counts, or the failure; never a value. */
  checkAccess: (id: string, what: 'test' | 'sync') =>
    post<VaultwardenTestResponse>(`/api/vault/vaultwarden/${encodeURIComponent(id)}/${what}`),
  removeAccess: (id: string) =>
    bridgeApi<{ ok: true }>(`/api/vault/vaultwarden/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
};

/** Lock now, from anywhere (the palette): the open vault's answers go with it. */
export async function lockVault(queryClient: QueryClient): Promise<void> {
  const answer = await vaultCalls.lock();
  forgetOpenVault(queryClient, answer.status);
}
