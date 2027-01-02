// The system notifications the server offers the open pages, told by the live updates (api/live.ts)
// to the one that may show them (features/terminal/notifier.tsx), and the two things a page asks:
// one it was offered, and a test. The same for the page in the iPhone app, which is told of each and
// takes none (features/terminal/phone-notifier.tsx). Small: the page's shell loads it.
import type { NoticeClaimResponse, NoticeTestResponse, SystemNotice } from '@shared/types';
import { phoneOffer } from '@/lib/phone-shell';
import { offeredId } from '@/lib/system-notice';
import { ApiError, api } from './client';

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

type PhoneOffer = NonNullable<ReturnType<typeof phoneOffer>>;
const phoneListeners = new Set<(one: PhoneOffer) => void>();

export function onPhoneNotice(heard: (one: PhoneOffer) => void): () => void {
  phoneListeners.add(heard);
  return () => {
    phoneListeners.delete(heard);
  };
}

/** The stream's `phone-notice` event. */
export function phoneNoticeTold(data: string): void {
  const one = phoneOffer(data);
  if (one) for (const heard of [...phoneListeners]) heard(one);
}

/** What one says, for the app to show; `over` once it waits for no answer, null without an answer. */
export const readPhoneNotice = (id: string): Promise<SystemNotice | 'over' | null> =>
  api<NoticeClaimResponse>(`/api/phone-notices/${encodeURIComponent(id)}`).then(
    (said) => said.notice,
    (error): 'over' | null => (error instanceof ApiError && error.status === 404 ? 'over' : null),
  );

export const readPhoneTest = (): Promise<SystemNotice> =>
  api<NoticeClaimResponse>('/api/phone-notices/test').then((said) => said.notice);
