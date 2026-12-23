// `fetch` for a file, telling the share sent (lib/upload.ts).
import { sendUpload } from '@/lib/upload';
import type { Fetch } from './client';

export const uploadFetch =
  (onPercent: (percent: number) => void): Fetch =>
  async (path, init) => {
    const answer = await sendUpload(
      new XMLHttpRequest(),
      {
        method: init.method ?? 'POST',
        url: path,
        headers: [...init.headers],
        body: init.body,
        signal: init.signal,
      },
      onPercent,
    );
    return new Response(answer.text || null, {
      status: answer.status,
      statusText: answer.statusText,
    });
  };
