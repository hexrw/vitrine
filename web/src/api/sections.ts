// A project's sections (src/shared/types.ts, project sections): the read the project page's
// Sections part makes, and its changes, each carrying the per-install terminal token as the
// Skills page's changes do. Loaded with the project page.
import type {
  ProjectSectionInput,
  ProjectSectionPatch,
  ProjectSectionsResponse,
} from '@shared/types';
import { queryOptions } from '@tanstack/react-query';
import { ApiError, api, jsonBody } from './client';
import { terminalToken } from './hosted';

const base = (project: string) => `/api/projects/${encodeURIComponent(project)}/sections`;

export const projectSectionsQuery = (project: string) =>
  queryOptions({
    queryKey: ['project-sections', project],
    queryFn: ({ signal }) => api<ProjectSectionsResponse>(base(project), { signal }),
  });

const wrongToken = (error: unknown) =>
  error instanceof ApiError && error.status === 403 && /terminal token/.test(error.message);

/** A change, with the terminal token; a token the server no longer takes is asked for again once. */
async function change(
  path: string,
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  body?: unknown,
): Promise<ProjectSectionsResponse> {
  const call = async (fresh: boolean) =>
    api<ProjectSectionsResponse>(path, {
      method,
      headers: { 'X-Vitrine-Token': await terminalToken(fresh) },
      body: body === undefined ? undefined : jsonBody(body),
    });
  try {
    return await call(false);
  } catch (error) {
    if (wrongToken(error)) return call(true);
    throw error;
  }
}

export const addSection = (project: string, input: ProjectSectionInput) =>
  change(base(project), 'POST', input);

export const changeSection = (project: string, id: string, patch: ProjectSectionPatch) =>
  change(`${base(project)}/${encodeURIComponent(id)}`, 'PATCH', patch);

export const orderSections = (project: string, ids: readonly string[]) =>
  change(`${base(project)}/order`, 'PUT', { ids });

export const removeSection = (project: string, id: string) =>
  change(`${base(project)}/${encodeURIComponent(id)}`, 'DELETE');
