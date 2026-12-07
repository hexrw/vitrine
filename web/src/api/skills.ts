// What the Skills page reads: every skill, one skill, one file of its folder, and a search of
// their text. Loaded with the page. Skill folders change outside Vitrine with no event to say so,
// so these answers go stale after a short while and are read again when the window gets focus.
import type {
  SkillFileResponse,
  SkillResponse,
  SkillSearchResponse,
  SkillsResponse,
} from '@shared/types';
import { queryOptions } from '@tanstack/react-query';
import { api } from './client';

const FRESH_MS = 15_000;
const skillPath = (id: string) => `/api/skills/${encodeURIComponent(id)}`;

export const skillsQuery = queryOptions({
  queryKey: ['skills'],
  queryFn: ({ signal }) => api<SkillsResponse>('/api/skills', { signal }),
  staleTime: FRESH_MS,
  refetchOnWindowFocus: true,
});

export const skillQuery = (id: string) =>
  queryOptions({
    queryKey: ['skill', id],
    queryFn: ({ signal }) => api<SkillResponse>(skillPath(id), { signal }),
    staleTime: FRESH_MS,
    refetchOnWindowFocus: true,
  });

/** The skills whose text holds every word: asked once the query has settled. */
export const skillSearchQuery = (query: string) =>
  queryOptions({
    queryKey: ['skill-search', query],
    queryFn: ({ signal }) =>
      api<SkillSearchResponse>(`/api/skills/search?q=${encodeURIComponent(query)}`, { signal }),
    staleTime: FRESH_MS,
  });

export const skillFileQuery = (id: string, path: string) =>
  queryOptions({
    queryKey: ['skill-file', id, path],
    queryFn: ({ signal }) =>
      api<SkillFileResponse>(`${skillPath(id)}/file?path=${encodeURIComponent(path)}`, { signal }),
    staleTime: FRESH_MS,
  });
