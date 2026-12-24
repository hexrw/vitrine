import { describe, expect, test } from 'bun:test';
import {
  onlyRising,
  percentSent,
  sendUpload,
  type UploadProgress,
  type UploadRequest,
} from './upload';

/** An XMLHttpRequest that a test answers by hand. */
class FakeRequest implements UploadRequest {
  status = 0;
  statusText = '';
  responseText = '';
  upload: { onprogress: ((event: UploadProgress) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  opened: string[] = [];
  headers: Record<string, string> = {};
  sent: unknown[] = [];
  aborted = 0;
  open(method: string, url: string) {
    this.opened.push(`${method} ${url}`);
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: unknown) {
    this.sent.push(body);
  }
  abort() {
    this.aborted++;
  }
  progress(loaded: number, total: number, lengthComputable = true) {
    this.upload.onprogress?.({ loaded, total, lengthComputable });
  }
  answer(status: number, statusText: string, text: string) {
    Object.assign(this, { status, statusText, responseText: text });
    this.onload?.();
  }
}

const file = {
  method: 'POST',
  url: '/api/hosted-sessions/h1/chat/attachments',
  headers: [['X-Vitrine-Name', 'notes.md']] as const,
  body: 'the file',
};

describe('percentSent', () => {
  test('is a whole percent, and 100 only once everything went', () => {
    expect(percentSent(0, 1000)).toBe(0);
    expect(percentSent(455, 1000)).toBe(45);
    expect(percentSent(999, 1000)).toBe(99);
    expect(percentSent(1000, 1000)).toBe(100);
    expect(percentSent(0, 0)).toBe(100);
  });
});

describe('onlyRising', () => {
  test('sent again with a new token, the share waits where it was until more went', async () => {
    const told: number[] = [];
    const rising = onlyRising((percent) => told.push(percent));
    const first = new FakeRequest();
    const refused = sendUpload(first, file, rising);
    first.progress(700, 1000);
    first.answer(403, 'Forbidden', '{"error":"no terminal token"}');
    await refused;
    const second = new FakeRequest();
    const kept = sendUpload(second, file, rising);
    second.progress(300, 1000);
    second.progress(900, 1000);
    second.progress(1000, 1000);
    second.answer(201, 'Created', '{}');
    await kept;
    expect(told).toEqual([0, 70, 90, 100]);
  });
});

describe('sendUpload', () => {
  test('sends the body with its headers and tells each whole percent once', async () => {
    const request = new FakeRequest();
    const told: number[] = [];
    const answer = sendUpload(request, file, (percent) => told.push(percent));
    expect(request.opened).toEqual(['POST /api/hosted-sessions/h1/chat/attachments']);
    expect(request.headers).toEqual({ 'X-Vitrine-Name': 'notes.md' });
    expect(request.sent).toEqual(['the file']);
    request.progress(100, 1000);
    request.progress(104, 1000);
    request.progress(5, 0, false);
    request.progress(600, 1000);
    request.progress(1000, 1000);
    request.answer(200, 'OK', '{"name":"a.md"}');
    expect(await answer).toEqual({ status: 200, statusText: 'OK', text: '{"name":"a.md"}' });
    expect(told).toEqual([0, 10, 60, 100]);
  });

  test('gives a refusal as an answer: its words are read where every answer is', async () => {
    const request = new FakeRequest();
    const answer = sendUpload(request, file, () => {});
    request.answer(413, 'Payload Too Large', '{"error":"Larger than 10 MB."}');
    expect((await answer).status).toBe(413);
  });

  test('rejects as fetch does when no answer came', async () => {
    const request = new FakeRequest();
    const answer = sendUpload(request, file, () => {});
    request.onerror?.();
    await expect(answer).rejects.toBeInstanceOf(TypeError);
  });

  test('a stop aborts the request and rejects with the signal’s reason', async () => {
    const request = new FakeRequest();
    const stop = new AbortController();
    const answer = sendUpload(request, { ...file, signal: stop.signal }, () => {});
    stop.abort();
    expect(request.aborted).toBe(1);
    await expect(answer).rejects.toMatchObject({ name: 'AbortError' });
  });

  test('stopped before it began, nothing is sent', async () => {
    const request = new FakeRequest();
    const stop = new AbortController();
    stop.abort();
    const answer = sendUpload(request, { ...file, signal: stop.signal }, () => {});
    await expect(answer).rejects.toMatchObject({ name: 'AbortError' });
    expect(request.opened).toEqual([]);
  });

  test('a stop after the answer does nothing', async () => {
    const request = new FakeRequest();
    const stop = new AbortController();
    const answer = sendUpload(request, { ...file, signal: stop.signal }, () => {});
    request.answer(200, 'OK', '{}');
    await answer;
    stop.abort();
    expect(request.aborted).toBe(0);
  });
});
