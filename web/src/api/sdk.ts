// What only a session through the Agent SDK takes (src/server/sdk-control-routes.ts), and the move
// of a session between the kinds; through the terminal bridge with the terminal token (hostedApi).
import type {
  ChatPromptResponse,
  HostedBacking,
  SdkControlRequest,
  SdkControlResponse,
  SdkSendRequest,
} from '@shared/types';
import { jsonBody } from './client';
import { hostedApi } from './hosted';

const enc = encodeURIComponent;

/** Its permission mode or its model, from now on. */
export const setSdkControl = (
  hostedId: string,
  method: SdkControlRequest['method'],
  value: string,
) =>
  hostedApi<SdkControlResponse>(`/${enc(hostedId)}/sdk/control`, {
    method: 'POST',
    body: jsonBody({ method, value } satisfies SdkControlRequest),
  });

/** A prompt with images, by the names the server gave them; answered as sendPrompt is. */
export const sendWithImages = (
  hostedId: string,
  text: string,
  images: string[],
  sendId?: string,
  now = false,
) =>
  hostedApi<ChatPromptResponse>(`/${enc(hostedId)}/sdk/send`, {
    method: 'POST',
    body: jsonBody({ text, images, sendId, ...(now ? { now } : {}) } satisfies SdkSendRequest),
  });

/** The same Claude session goes on in the other kind; refused in words while it cannot. */
export const switchBacking = (hostedId: string, to: HostedBacking) =>
  hostedApi<unknown>(`/${enc(hostedId)}/backing`, { method: 'POST', body: jsonBody({ to }) });
