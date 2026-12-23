// A file sent to the server with the share sent so far: `fetch` never says how much of a body has
// gone, an XMLHttpRequest does. api() sends through it (api/upload.ts) and keeps all it does with
// an answer: the token, the error's words, the abort. Without DOM types: the request is given.

/** What is used of an XMLHttpRequest. Its handlers' events are `never`, so the browser's own type fits. */
export interface UploadRequest {
  readonly status: number;
  readonly statusText: string;
  readonly responseText: string;
  readonly upload: { onprogress: ((event: never) => void) | null };
  onload: ((event: never) => void) | null;
  onerror: ((event: never) => void) | null;
  ontimeout: ((event: never) => void) | null;
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body: unknown): void;
  abort(): void;
}

export interface UploadProgress {
  lengthComputable: boolean;
  loaded: number;
  total: number;
}

/** What is used of an AbortSignal. */
export interface StopSignal {
  readonly aborted: boolean;
  readonly reason: unknown;
  addEventListener(type: 'abort', then: () => void): void;
  removeEventListener(type: 'abort', then: () => void): void;
}

export interface Upload {
  method: string;
  url: string;
  headers: Iterable<readonly [string, string]>;
  body: unknown;
  signal?: StopSignal | null;
}

export interface UploadAnswer {
  status: number;
  statusText: string;
  text: string;
}

/** The share sent, in whole percent: 100 only once everything went. */
export function percentSent(loaded: number, total: number): number {
  if (total <= 0 || loaded >= total) return 100;
  return Math.min(99, Math.max(0, Math.floor((loaded / total) * 100)));
}

/** Tells only a share larger than any told before: a request sent again (a new token) starts at 0. */
export function onlyRising(onPercent: (percent: number) => void): (percent: number) => void {
  let most = -1;
  return (percent) => {
    if (percent <= most) return;
    most = percent;
    onPercent(percent);
  };
}

/**
 * Sends it and gives the answer, whatever its status. `onPercent`: the share sent, told once per
 * whole percent, 0 as it starts (a request sent again starts again). Rejects as `fetch` does: with
 * the signal's reason when it was stopped, with a TypeError when no answer came.
 */
export function sendUpload(
  request: UploadRequest,
  { method, url, headers, body, signal }: Upload,
  onPercent: (percent: number) => void,
): Promise<UploadAnswer> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    let told = 0;
    const stop = () => {
      request.abort();
      reject(signal?.reason);
    };
    const done = () => signal?.removeEventListener('abort', stop);
    const failed = () => {
      done();
      reject(new TypeError('The upload got no answer.'));
    };
    request.onload = () => {
      done();
      const { status, statusText, responseText } = request;
      resolve({ status, statusText, text: responseText });
    };
    request.onerror = failed;
    request.ontimeout = failed;
    request.upload.onprogress = (event: UploadProgress) => {
      if (!event.lengthComputable) return;
      const percent = percentSent(event.loaded, event.total);
      if (percent === told) return;
      told = percent;
      onPercent(percent);
    };
    signal?.addEventListener('abort', stop);
    request.open(method, url);
    for (const [name, value] of headers) request.setRequestHeader(name, value);
    onPercent(0);
    request.send(body);
  });
}
