// `fetch` for a file, telling the share sent (lib/upload.ts), which never goes back when the same
// call is sent again with a new token.
import { onlyRising, sendUpload } from '@/lib/upload';
import type { Fetch } from './client';

export const uploadFetch = (onPercent: (percent: number) => void): Fetch => {
  const rising = onlyRising(onPercent);
  return async (path, init) => {
    const answer = await sendUpload(
      new XMLHttpRequest(),
      {
        method: init.method ?? 'POST',
        url: path,
        headers: [...init.headers],
        body: init.body,
        signal: init.signal,
      },
      rising,
    );
    return new Response(answer.text || null, {
      status: answer.status,
      statusText: answer.statusText,
    });
  };
};
