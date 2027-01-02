// The Inbox's side of what Vitrine refused by itself (refusals.ts, docs/chat.md): the never-run
// list's once per session and line, a prompt declined while the person was away once per call, the
// newest replacing the older; and what the session reads of a decline and of the owner's Allow.
import { createHash } from 'node:crypto';
import { neverRunRefusal } from '../shared/never-run.ts';
import { tellBlocked } from './blocked-notices.ts';
import type { Db } from './db.ts';
import { raiseQuietly } from './inbox.ts';
import { clip } from './redact.ts';
import {
  callDigest,
  type DeclinedRow,
  keepDeclined,
  keepNeverRun,
  type Refused,
  targetOf,
} from './refusals.ts';
import { getSession } from './store.ts';

type Notify = (sessions?: readonly string[]) => void;

const about = (db: Db, id: string) =>
  getSession(db, id) ? ({ type: 'session', id } as const) : null;

/** Keeps a command the never-run list refused, and tells the Inbox the first time per line. */
export function tellNeverRun(db: Db, call: Refused, line: string, now = Date.now()): void {
  keepNeverRun(db, call, line, now);
  const of = createHash('sha256').update(line).digest('hex').slice(0, 16);
  raiseQuietly(
    db,
    {
      kind: 'never-run',
      title: 'A command on your never-run list was refused',
      body: `${clip(targetOf(call.tool, call.input) ?? call.tool, 300)}\nOn the list as: ${line}`,
      about: about(db, call.sessionId),
      key: `never-run:${call.sessionId}:${of}`,
    },
    { now, once: true },
  );
  const why = { by: 'vitrine', guard: 'never-run', reason: neverRunRefusal({ line }) } as const;
  tellBlocked(db, { ...call, ...why }, undefined, now);
}

const span = (minutes: number): string => (minutes === 1 ? 'a minute' : `${minutes} minutes`);

/** What the session reads in place of the owner's answer. */
export const declinedText = (minutes: number): string =>
  `Nobody was there to answer within ${span(minutes)}, so Vitrine declined this for now; the owner ` +
  'has not said no. Go on with what needs no permission. If nothing is left without it, say what ' +
  'you wait for and end your turn: the owner may allow it later, and you will be told.';

/** Keeps a prompt declined while the person was away, and tells the Inbox what it was. */
export function tellDeclined(
  db: Db,
  call: Refused,
  minutes: number,
  notify?: Notify,
  now = Date.now(),
): string {
  const id = keepDeclined(db, call, now);
  raiseQuietly(
    db,
    {
      kind: 'auto-declined',
      title: 'A permission prompt was declined while you were away',
      body: `${call.tool}: ${clip(targetOf(call.tool, call.input) ?? '', 300)}\nNobody answered it within ${span(minutes)}.`,
      about: about(db, call.sessionId),
      key: `auto-declined:${call.sessionId}:${callDigest(call.tool, call.input)}`,
    },
    { now },
    notify,
  );
  const why = { by: 'vitrine', guard: 'away', reason: declinedText(minutes) } as const;
  tellBlocked(db, { ...call, ...why }, notify, now);
  return id;
}

/** What the session is told once the owner allows a declined call. */
export const allowedPrompt = (row: DeclinedRow): string =>
  `Vitrine: the owner now allows what was declined while nobody was there to answer (${row.tool}` +
  `${row.target ? `: ${row.target}` : ''}). If it is still needed, make that same call once more: ` +
  'it will not ask again within the next hour.';
