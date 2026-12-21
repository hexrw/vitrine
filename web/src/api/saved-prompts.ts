// Saved prompts (docs/chat.md, "Prepared and saved prompts"): the owner's own texts, on the terminal
// bridge with the terminal token (hostedApi). Loaded only with the picker and the save dialog.
import type {
  SavedPromptInput,
  SavedPromptPatch,
  SavedPromptResponse,
  SavedPromptsResponse,
} from '@shared/types';
import { jsonBody } from './client';
import { hostedApi } from './hosted';

const BASE = '/chat/saved-prompts';
const enc = encodeURIComponent;

/** Every saved prompt's list is under this key; a project's own under it with the project. */
export const savedKey = (project: string | null) => ['saved-prompts', project ?? ''] as const;

/** Everywhere's and the project's (none: Everywhere's and every project's). */
export const savedQuery = (project: string | null) => ({
  queryKey: savedKey(project),
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    hostedApi<SavedPromptsResponse>(project ? `${BASE}?project=${enc(project)}` : BASE, {
      signal,
    }),
});

export const createSaved = (input: SavedPromptInput) =>
  hostedApi<SavedPromptResponse>(BASE, { method: 'POST', body: jsonBody(input) });

export const changeSaved = (id: string, patch: SavedPromptPatch) =>
  hostedApi<SavedPromptResponse>(`${BASE}/${enc(id)}`, {
    method: 'PATCH',
    body: jsonBody(patch),
  });

export const deleteSaved = (id: string) =>
  hostedApi<{ ok: true }>(`${BASE}/${enc(id)}`, { method: 'DELETE' });

/** Counted once each time one is put into a box. */
export const usedSaved = (id: string) =>
  hostedApi<SavedPromptResponse>(`${BASE}/${enc(id)}/used`, { method: 'POST' });
