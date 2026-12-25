// A request of a paired device, let in by the gate, for tests that call an app with no server in
// front of it: the routes read who is asking from what the gate decided (callerOf, gate.ts).
import { allowedNames } from '../src/core/host-names.ts';
import { DEVICE_COOKIE, gate, RemoteSwitch } from '../src/server/gate.ts';

const NAME = 'mac.tail0000.ts.net';
const LOGIN = 'owner@example.com';

/** The connection's far end, as Bun's server tells it: the way in runs on this machine. */
export const LOOPBACK = { requestIP: () => ({ address: '127.0.0.1', port: 50123 }) };

/** `path` asked by a paired phone; throws where the gate would refuse it. */
export function deviceRequest(
  path: string,
  { method = 'GET', body, headers = {} }: DeviceInit = {},
): Request {
  const req = new Request(`http://${NAME}${path}`, {
    method,
    headers: {
      Host: NAME,
      'X-Forwarded-For': '100.64.0.9',
      'X-Forwarded-Host': NAME,
      'X-Forwarded-Proto': 'https',
      'Tailscale-User-Login': LOGIN,
      Cookie: `${DEVICE_COOKIE}=paired-token`,
      ...(method === 'GET' ? {} : { Origin: `https://${NAME}` }),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const refused = gate(
    req,
    {
      names: allowedNames({ listen: '127.0.0.1' }),
      remote: new RemoteSwitch({ name: NAME, login: LOGIN }),
      devices: {
        find: (token) => (token === 'paired-token' ? { id: 'phone-1', login: LOGIN } : null),
        seen: () => {},
      },
    },
    '127.0.0.1',
  );
  if (refused) throw new Error(`the gate refused ${method} ${path}: ${refused.status}`);
  return req;
}

export interface DeviceInit {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
}
