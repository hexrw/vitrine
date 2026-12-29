// Remote access's routes (docs/remote.md, "Routes"). The switch's are on the terminals bridge, so
// each meets its checks (Origin, the terminal token) and the gate's check 8 (Mac-only); on top,
// each answers only this board's own page on this machine: Sec-Fetch-Site same-origin, which every
// browser sends and a command does not, and the gate's "local". The bridge has refused a request
// whose process runs below a Claude Code session before, whatever headers it wrote (owner-only.ts),
// and On and every pairing are in the Inbox under a kind only the owner clears. A process that left
// its session, or was started outside one, can still forge a page's request (README, threat model).
import { type Context, Hono } from 'hono';
import type { Db } from '../../core/db.ts';
import {
  createDevice,
  deviceActions,
  deviceExpiresAt,
  deviceOpenings,
  listDevices,
  recordDeviceAction,
  revokeDevice,
} from '../../core/devices.ts';
import { raiseQuietly } from '../../core/inbox.ts';
import { listenPort } from '../../core/paths.ts';
import { sayHere } from '../../core/say.ts';
import { localZone } from '../../shared/repeat.ts';
import type {
  RemoteDevicesResponse,
  RemoteOnRequest,
  RemotePairCodeResponse,
  RemotePairResponse,
  RemoteStatusResponse,
  RemoteWhoamiResponse,
} from '../../shared/types.ts';
import { callerOf, DEVICE_COOKIE, type RemoteSwitch } from '../gate.ts';
import { MAC_ONLY_SETTINGS } from '../mac-only.ts';
import { fromOwnPage } from './own-page.ts';
import { ANSWER_MS, clearedCookie, deviceCookie, deviceName, type Pairing } from './pairing.ts';
import type { RemoteAccess } from './switch.ts';

export const REMOTE_PREFIX = '/api/remote';
/** The routes a remote caller reaches without the bridge: pairing, "who am I", forgetting itself. */
export const OPEN_REMOTE_PATHS = [
  `${REMOTE_PREFIX}/pair`,
  `${REMOTE_PREFIX}/whoami`,
  `${REMOTE_PREFIX}/forget`,
] as const;
export const isOpenRemotePath = (path: string): boolean =>
  (OPEN_REMOTE_PATHS as readonly string[]).includes(path);

const NO_STORE = { 'Cache-Control': 'no-store' };
export const PAGE_ONLY = "Remote access is changed only from Vitrine's own page on this Mac.";

/** The most of a body these routes read. */
export const BODY_MAX = 4096;

/** A request's body as text, read no further than BODY_MAX bytes; null when it is longer. */
async function smallText(req: Request): Promise<string | null> {
  if (Number(req.headers.get('content-length') ?? 0) > BODY_MAX) return null;
  const reader = req.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString('utf8');
    size += value.byteLength;
    if (size > BODY_MAX) {
      reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
}

/** A small JSON body, or {} when absent or not an object; null when over 4 KiB. */
export async function smallBody(c: Context): Promise<Record<string, unknown> | null> {
  const text = await smallText(c.req.raw).catch(() => '');
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text || '{}');
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export interface RemoteRoutesOptions {
  access: RemoteAccess;
  db: Db;
  /** The gate's switch: whether remote access is on, and what a revoked device holds open. */
  gate: RemoteSwitch;
  pairing: Pairing;
  /** The pages hear of a new device or Inbox line. */
  notify?: () => void;
}

/** The devices, for Settings; `record`: with their latest writes and what they opened. */
export function devicesResponse(
  db: Db,
  { record = true, now = Date.now() }: { record?: boolean; now?: number } = {},
): RemoteDevicesResponse {
  return {
    devices: listDevices(db).map((d) => ({
      ...d,
      expiresAt: deviceExpiresAt(d),
      actions: record
        ? deviceActions(db, d.id, 20).map(({ deviceId: _, ...action }) => action)
        : [],
      opened: record ? deviceOpenings(db, d.id) : [],
    })),
    now,
  };
}

/**
 * The Inbox's warning that this Mac can be reached from elsewhere, or by one device more (kind
 * remote-access): every open page toasts it, and only the owner clears it, in the Inbox here.
 * `page`: the group of Settings where it is undone.
 */
export function warnOwner(
  db: Db,
  title: string,
  body: string,
  notify?: () => void,
  page: 'remote-access' | 'computers' = 'remote-access',
): void {
  raiseQuietly(
    db,
    { kind: 'remote-access', title, body, about: { type: 'page', id: page } },
    {},
    notify ? () => notify() : undefined,
  );
}

/** Where a request on this Mac says it came from: a browser's page, else a command by its name. */
export function askedFrom(userAgent: string | null | undefined): string {
  if (/^Mozilla\//.test(userAgent ?? '')) {
    return sayHere('from the Settings page on this Mac');
  }
  const name = /^[\w.-]{1,40}/.exec(userAgent ?? '')?.[0];
  return `${sayHere('by a command on this Mac')}${name ? ` (${name})` : ''}`;
}

/** The Inbox's line for a device revoked (kind remote-device). */
function tell(db: Db, title: string, body: string, notify?: () => void): void {
  raiseQuietly(db, { kind: 'remote-device', title, body }, {}, notify ? () => notify() : undefined);
}

/** The switch's, the pairing code's and the devices' routes, on the bridge's app (terminals.ts). */
export function remoteRoutes(
  app: Hono,
  { access, db, gate, pairing, notify }: RemoteRoutesOptions,
): void {
  const refused = (c: Context) => c.json({ error: PAGE_ONLY }, 403, NO_STORE);
  /** The paired device that asks for the devices, or to cut one off; null: another caller. */
  const deviceAsking = (c: Context) => {
    const caller = callerOf(c);
    return caller.kind === 'device'
      ? (listDevices(db).find((d) => d.id === caller.device) ?? null)
      : null;
  };

  app.post(`${REMOTE_PREFIX}/pair-code`, (c) => {
    if (!fromOwnPage(c)) return refused(c);
    if (!gate.on) return c.json({ error: 'Turn remote access on first.' }, 409, NO_STORE);
    const { code, expiresAt } = pairing.issue();
    return c.json(
      { code, expiresAt, now: Date.now() } satisfies RemotePairCodeResponse,
      200,
      NO_STORE,
    );
  });

  // To a paired device by name alone: what each of them did is told on this Mac.
  app.get(`${REMOTE_PREFIX}/devices`, (c) => {
    const record = fromOwnPage(c);
    if (!record && deviceAsking(c) === null) return refused(c);
    return c.json(devicesResponse(db, { record }), 200, NO_STORE);
  });

  // Any paired device may cut another off: it only ever takes away, and the one to be cut off may be
  // the laptop somebody would have sat at.
  app.post(`${REMOTE_PREFIX}/devices/:id/revoke`, (c) => {
    const by = deviceAsking(c);
    if (by === null && !fromOwnPage(c)) return refused(c);
    const id = c.req.param('id');
    const device = listDevices(db).find((d) => d.id === id);
    if (!device || !revokeDevice(db, id)) {
      return c.json({ error: 'No such paired device.' }, 404, NO_STORE);
    }
    // Its open answers, streams and WebSockets end now; its cookie lets it in no more.
    gate.endDevice(id);
    tell(
      db,
      'A device was revoked',
      `${device.name}, ${by === null ? sayHere('from Settings on this Mac') : `from ${by.name}, a paired device`}`,
      notify,
    );
    return c.json(devicesResponse(db, { record: by === null }), 200, NO_STORE);
  });

  app.get(REMOTE_PREFIX, async (c) => {
    if (!fromOwnPage(c)) return refused(c);
    const status = { ...(await access.status()), code: pairing.state };
    return c.json(status satisfies RemoteStatusResponse, 200, NO_STORE);
  });

  app.post(`${REMOTE_PREFIX}/on`, async (c) => {
    if (!fromOwnPage(c)) return refused(c);
    const body = await smallBody(c);
    if (body === null) return c.json({ error: 'The request is too large.' }, 413, NO_STORE);
    const ask = body as RemoteOnRequest;
    const was = gate.on !== null;
    const status = await access.turnOn(ask.acknowledged === true);
    // In the Inbox: a process on this Mac can send what the page sends (README, threat model).
    if (!was && status.on) {
      warnOwner(
        db,
        'Remote access was turned on',
        `At ${status.address}, ${askedFrom(c.req.header('user-agent'))}. If that was not you, turn it off in Settings, Remote access.`,
        notify,
      );
    }
    return c.json(status, 200, NO_STORE);
  });

  app.post(`${REMOTE_PREFIX}/off`, async (c) => {
    if (!fromOwnPage(c)) return refused(c);
    return c.json(await access.turnOff(), 200, NO_STORE);
  });
}

export const WRONG_CODE =
  'That code does not work: it is wrong, used, or over 5 minutes old. Ask the Mac for a new one: Settings, Remote access, Pair a device.';
/** A caller's next try comes too soon: how long it waits, in whole seconds. */
export const tooMany = (seconds: number): string =>
  `Too many tries from this device. Wait ${seconds} ${seconds === 1 ? 'second' : 'seconds'}, then try again.`;
const NOT_REMOTE = 'Pairing is for a device that reaches this Mac through remote access.';

export interface OpenRemoteOptions {
  db: Db;
  gate: RemoteSwitch;
  pairing: Pairing;
  notify?: () => void;
  /** What the way in is called, for the Inbox's words. */
  way?: string;
  /** The least time a pairing answer takes (ANSWER_MS); tests make it short. */
  answerMs?: number;
}

/**
 * The routes a remote caller reaches past the bridge (OPEN_REMOTE_PATHS): pairing and "who am I"
 * for an unpaired one (the gate lets it reach these two only), forgetting itself for a device.
 */
export function openRemoteApp({
  db,
  gate,
  pairing,
  notify,
  way = 'the way in',
  answerMs = ANSWER_MS,
}: OpenRemoteOptions): Hono {
  const app = new Hono();

  app.get(`${REMOTE_PREFIX}/whoami`, (c) => {
    const caller = callerOf(c);
    const id = caller.kind === 'device' ? caller.device : null;
    const device = id === null ? undefined : listDevices(db).find((d) => d.id === id);
    const body: RemoteWhoamiResponse = {
      // A linked computer never gets here (computer-may.ts); the type says it might.
      caller: caller.kind === 'computer' ? 'outside' : caller.kind,
      device: device ? { id: device.id, name: device.name, pairedAt: device.pairedAt } : null,
      // An unpaired caller learns that it is unpaired, and nothing more.
      macOnlySettings: caller.kind === 'device' ? [...MAC_ONLY_SETTINGS] : [],
      ...(caller.kind === 'device' ? { port: listenPort(), zone: localZone() } : {}),
    };
    return c.json(body, 200, NO_STORE);
  });

  app.post(`${REMOTE_PREFIX}/pair`, async (c) => {
    const started = Date.now();
    const caller = callerOf(c);
    const on = gate.on;
    if (caller.kind === 'device') {
      return c.json({ error: 'This device is paired already.' }, 409, NO_STORE);
    }
    if (caller.kind !== 'unpaired' || on === null) {
      return c.json({ error: NOT_REMOTE }, 403, NO_STORE);
    }
    // One caller: the address the way in names it by, and the login (both checked by the gate).
    // Only the last address counts: a proxy that adds to the header puts its own there, so what
    // a caller sends before it cannot make each try look like another caller's.
    const forwarded = (c.req.header('x-forwarded-for') ?? '').split(',').at(-1)?.trim() ?? '';
    const who = `${forwarded}|${on.login}`;
    // Each answer stays open for ANSWER_MS or longer: only so many at once, from one caller and in
    // all, and one too many is refused before its body is read.
    const leave = pairing.enter(who);
    if (!leave) {
      return c.json({ error: tooMany(1) }, 429, { ...NO_STORE, 'Retry-After': '1' });
    }
    try {
      return await pairAnswer(c, on.login, who, forwarded, started);
    } finally {
      leave();
    }
  });

  /** The answer to a typed code, no sooner than answerMs after the request began. */
  async function pairAnswer(
    c: Context,
    login: string,
    who: string,
    forwarded: string,
    started: number,
  ): Promise<Response> {
    const body = await smallBody(c);
    let answer: Response;
    const wait = Math.ceil(pairing.waitFor(who) / 1000);
    if (wait > 0) {
      answer = c.json({ error: tooMany(wait) }, 429, { ...NO_STORE, 'Retry-After': `${wait}` });
    } else {
      const code = typeof body?.code === 'string' ? body.code : '';
      const typed = typeof body?.name === 'string' ? body.name.trim() : '';
      // Off may have come while the body did; its code is forgotten only after the way in is read.
      if (gate.on !== null && pairing.redeem(code, who) === 'ok') {
        const name = typed || deviceName(c.req.header('user-agent'));
        const { device, token } = createDevice(db, { name, login });
        // The device's first write: its record starts with the pairing (the gate's own record of
        // a device's writes, serve.ts, starts only once it carries the cookie).
        recordDeviceAction(db, {
          deviceId: device.id,
          at: Date.now(),
          method: 'POST',
          path: `${REMOTE_PREFIX}/pair`,
          sessionId: null,
          status: 200,
        });
        warnOwner(
          db,
          `A device was paired: ${device.name}`,
          `From ${/^[\da-f.:]{2,45}$/i.test(forwarded) ? forwarded : 'an address not given'} through ${way}, ${sayHere('with a code from Settings on this Mac')}. If that was not you, revoke it in Settings, Remote access.`,
          notify,
        );
        const paired: RemotePairResponse = {
          device: { id: device.id, name: device.name, pairedAt: device.pairedAt },
        };
        answer = c.json(paired, 200, {
          ...NO_STORE,
          'Set-Cookie': deviceCookie(DEVICE_COOKIE, token),
        });
      } else {
        answer = c.json({ error: WRONG_CODE }, 403, NO_STORE);
      }
    }
    // Right or wrong, limited or not: the answer comes no sooner than answerMs after the request.
    const rest = started + answerMs - Date.now();
    if (rest > 0) await Bun.sleep(rest);
    return answer;
  }

  app.post(`${REMOTE_PREFIX}/forget`, (c) => {
    const caller = callerOf(c);
    if (caller.kind !== 'device') {
      return c.json({ error: 'Only a paired device forgets itself.' }, 403, NO_STORE);
    }
    const device = listDevices(db).find((d) => d.id === caller.device);
    revokeDevice(db, caller.device);
    gate.endDevice(caller.device);
    tell(
      db,
      'A device was revoked',
      `${device?.name ?? 'A device'}, from the device itself`,
      notify,
    );
    return c.json({ ok: true }, 200, { ...NO_STORE, 'Set-Cookie': clearedCookie(DEVICE_COOKIE) });
  });

  return app;
}
