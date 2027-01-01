// The system notifications the server offers the open pages, told by the live updates (api/live.ts)
// to the one that may show them (features/terminal/notifier.tsx), and the two things a page asks:
// one it was offered, and a test. Small: the page's shell loads it.
import type { NoticeClaimResponse, NoticeTestResponse, SystemNotice } from '@shared/types';
import { offeredId } from '@/lib/system-notice';
import { api } from './client';

const listeners = new Set<(id: string) => void>();

export function onNoticeOffer(heard: (id: string) => void): () => void {
  listeners.add(heard);
  return () => {
    listeners.delete(heard);
  };
}

/** The stream's `notice` event. */
export function noticeOffered(data: string): void {
  const id = offeredId(data);
  if (id) for (const heard of [...listeners]) heard(id);
}

/** Takes it, to show it here; null when another page or another way has. */
export const claimNotice = (id: string): Promise<SystemNotice | null> =>
  api<NoticeClaimResponse>(`/api/notices/${encodeURIComponent(id)}/claim`, { method: 'POST' }).then(
    (said) => said.notice,
    () => null,
  );

export const sendTestNotice = (): Promise<NoticeTestResponse> =>
  api<NoticeTestResponse>('/api/notices/test', { method: 'POST' });
