// Where the owner writes from, by what this server can be sure of (docs/sent-from.md): who the
// gate let in first, then what the shell around the page puts in its user agent, and last what the
// page says of itself, which only ever tells apart what the two before leave open.
//
//   a paired device    by its cookie (check 7 of the gate), with the name the owner gave it. The
//                      iPhone app says `VitrineApp/<version>` (ios/, Screens.swift); any other is
//                      its browser. Whatever its page claims, it stays that device.
//   a linked computer  by its key, with its name
//   this computer      a loopback request of no device. The desktop app says
//                      `VitrineDesktop/<version>` (desktop/src-tauri/src/rules.rs); an app from
//                      before that is told by its page, when its user agent names no browser.
//
// Anyone else (a request from outside with the board's token) is nobody this can name: null.

import { eq } from 'drizzle-orm';
import type { Context } from 'hono';
import { linkedComputers } from '../core/computers.ts';
import type { Db } from '../core/db.ts';
import * as t from '../core/schema.ts';
import { sentName } from '../shared/sent-from.ts';
import { FROM_HEADER, FROM_HINTS, FROM_QUERY, type FromHint } from '../shared/sent-hint.ts';
import type { SentForm, SentFrom } from '../shared/types.ts';
import { type Caller, callerOf } from './gate.ts';

const IPHONE_APP = /\bVitrineApp\/\d/;
const DESKTOP_APP = /\bVitrineDesktop\/\d/;
/** A browser by name; a web view of a program's own names none on a Mac. */
const BROWSER = /\b(Safari|Chrome|Chromium|Firefox|CriOS|FxiOS|EdgiOS|Edg)\//;

/** What the page said of itself: known words, a few at most. */
export function readHints(said: string | null | undefined): ReadonlySet<FromHint> {
  const words = (said ?? '').slice(0, 100).split(',');
  return new Set(FROM_HINTS.filter((hint) => words.some((w) => w.trim() === hint)));
}

/** Phone, tablet or computer, by the browser's name for it; undefined when it does not say. */
export function formOf(userAgent: string, touch = false): SentForm | undefined {
  if (/iPhone|iPod/.test(userAgent)) return 'phone';
  if (/iPad/.test(userAgent)) return 'tablet';
  if (/Android/.test(userAgent)) return /\bMobile\b/.test(userAgent) ? 'phone' : 'tablet';
  // An iPad's browser calls itself a Mac; no Mac is used by touch.
  if (/Macintosh/.test(userAgent)) return touch ? 'tablet' : 'computer';
  return /Windows NT|X11|Linux/.test(userAgent) ? 'computer' : undefined;
}

/** The names the owner gave, as the store has them now. */
export interface Names {
  device(id: string): string | null;
  computer(id: string): string | null;
}

/** The decision: who asks, its user agent, and what its page says. */
export function sentFromOf(
  caller: Caller,
  userAgent: string | null | undefined,
  hints: ReadonlySet<FromHint>,
  names: Names,
): SentFrom | null {
  const ua = userAgent ?? '';
  const narrow = hints.has('narrow') ? { narrow: true } : {};
  switch (caller.kind) {
    case 'device': {
      const name = sentName(names.device(caller.device));
      const app = IPHONE_APP.test(ua);
      const form = formOf(ua, hints.has('touch')) ?? (app ? 'phone' : undefined);
      return {
        kind: app ? 'phone-app' : 'device',
        ...(name ? { name } : {}),
        ...(form ? { form } : {}),
        ...narrow,
      };
    }
    case 'computer': {
      const name = sentName(names.computer(caller.computer));
      return { kind: 'computer', ...(name ? { name } : {}), ...narrow };
    }
    case 'local': {
      const browser = BROWSER.test(ua);
      const claims = hints.has('desktop');
      if (DESKTOP_APP.test(ua) || (claims && !browser)) return { kind: 'desktop', ...narrow };
      return { kind: browser && !claims ? 'browser' : 'here', ...narrow };
    }
    default:
      return null;
  }
}

const namesIn = (db: Db): Names => ({
  device: (id) =>
    db.select({ name: t.devices.name }).from(t.devices).where(eq(t.devices.id, id)).get()?.name ??
    null,
  computer: (id) => linkedComputers(db).find((c) => c.id === id)?.name ?? null,
});

/** Where the owner's request to a route came from. Never fails what they asked for. */
export function sentFrom(c: Context, db: Db): SentFrom | null {
  return sentFromRequest(c.req.raw, db, callerOf(c), c.req.header(FROM_HEADER));
}

/** The same of a request that is no route's: a terminal's WebSocket, whose page says it in the address. */
export function sentFromRequest(
  req: Request,
  db: Db,
  caller: Caller,
  said: string | null | undefined = new URL(req.url).searchParams.get(FROM_QUERY),
): SentFrom | null {
  try {
    return sentFromOf(caller, req.headers.get('user-agent'), readHints(said), namesIn(db));
  } catch (error) {
    console.error(error);
    return null;
  }
}
