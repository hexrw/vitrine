// What the session daemon's callers send it (src/daemon/client.ts), heard on a socket in its place.
import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { call } from '../src/daemon/client.ts';
import { FRAME_JSON, FrameReader, jsonFrame, parseMessage } from '../src/daemon/protocol.ts';

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** A socket in the daemon's place that keeps what it is asked and answers yes. */
function listener() {
  const folder = mkdtempSync(join(tmpdir(), 'vt-'));
  folders.push(folder);
  const asked: { method: string; params: unknown }[] = [];
  const unix = join(folder, 's');
  const server = Bun.listen<FrameReader>({
    unix,
    socket: {
      binaryType: 'uint8array',
      open: (socket) => {
        socket.data = new FrameReader();
      },
      data: (socket, data) => {
        for (const frame of socket.data.push(data)) {
          if (frame.type !== FRAME_JSON) continue;
          const message = parseMessage(frame.payload) as {
            id: number;
            method: string;
            params: unknown;
          };
          asked.push({ method: message.method, params: message.params });
          socket.write(jsonFrame({ t: 'result', id: message.id, ok: true, value: null } as never));
        }
      },
    },
  });
  return { socket: unix, asked, stop: () => server.stop(true) };
}

test('a prompt reaches the daemon as text, keys the owner presses as they are', async () => {
  const at = listener();
  try {
    await call('prompt', { id: 'a', text: 'Go on\u001b[1;5u\u0003' }, { socket: at.socket });
    await call('send', { id: 'a', data: '\u001b' }, { socket: at.socket });
  } finally {
    at.stop();
  }
  expect(at.asked).toEqual([
    { method: 'prompt', params: { id: 'a', text: 'Go on[1;5u' } },
    { method: 'send', params: { id: 'a', data: '\u001b' } },
  ]);
});
