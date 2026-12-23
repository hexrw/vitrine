// Reminders and events from the pages (docs/scheduling.md, "Reminders and events"): the agenda,
// making one (the quick entry, the form, "Remind me" on a session), Edit, Done, Snooze and Cancel.
// The scheduler's tick fires them (src/core/reminders.ts); To do reads the due ones with its list.
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { getHosted } from '../core/hosted.ts';
import {
  type ActionResult,
  agenda,
  cancelReminder,
  createReminder,
  doneReminder,
  editReminder,
  getReminder,
  type NewReminder,
  reminderRefusal,
  reminderView,
  snoozeReminder,
} from '../core/reminders.ts';
import { getSchedule } from '../core/schedule-store.ts';
import { localZone, parseTimePhrase, readRepeat, snoozeUntil } from '../shared/repeat.ts';
import type {
  ReminderCreate,
  ReminderEdit,
  ReminderSaved,
  ReminderSnooze,
  RemindersResponse,
} from '../shared/types.ts';
import { testClock } from './scheduler.ts';

const ID = /^m-[0-9a-f]{4,32}(:\d{1,16})?$/;
const VIA = new Set(['page', 'palette', 'menu', 'api']);

async function body<T>(c: Context): Promise<T | null> {
  try {
    const value = (await c.req.json()) as unknown;
    return value && typeof value === 'object' ? (value as T) : null;
  } catch {
    return null;
  }
}

const str = (v: unknown, max: number): string | null =>
  typeof v === 'string' ? v.slice(0, max) : null;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function reminderRoutes(
  app: Hono,
  db: Db,
  { notify, now: clock = testClock() }: { notify: () => void; now?: () => number },
): void {
  const saved = (c: Context, result: ActionResult) => {
    if ('error' in result) return c.json({ error: result.error }, result.status);
    notify();
    const entry = result.entry;
    const r = entry?.targetId ? getReminder(db, entry.targetId) : null;
    return c.json({
      reminder: entry && r ? reminderView(db, entry, r) : null,
    } satisfies ReminderSaved);
  };

  app.get('/api/reminders', (c) => {
    const now = clock();
    return c.json({ items: agenda(db, now), now } satisfies RemindersResponse);
  });

  app.post('/api/reminders', async (c) => {
    const b = await body<ReminderCreate>(c);
    if (!b) return c.json({ error: 'send a JSON body' }, 400);
    const now = clock();
    const kind = b.kind === 'event' ? 'event' : 'reminder';
    let at = num(b.at);
    let repeat =
      b.repeat === undefined || b.repeat === null ? null : readRepeat(JSON.stringify(b.repeat));
    if (b.repeat && !repeat) return c.json({ error: 'repeat: not one' }, 400);
    if (at === null && typeof b.when === 'string') {
      const parsed = parseTimePhrase(b.when.slice(0, 120), now);
      if ('error' in parsed) return c.json({ error: parsed.error }, 400);
      at = parsed.at;
      repeat = repeat ?? parsed.repeat;
    }
    if (at === null) return c.json({ error: 'give a time: at (epoch ms) or when' }, 400);
    let end = num(b.end);
    if (end === null && typeof b.until === 'string') {
      const parsed = parseTimePhrase(b.until.slice(0, 120), at - 1);
      if ('error' in parsed) return c.json({ error: `until: ${parsed.error}` }, 400);
      end = parsed.at;
    }
    const hostedId = str(b.hostedId, 100);
    const hosted = hostedId ? getHosted(db, hostedId) : null;
    if (hostedId && !hosted) return c.json({ error: `no session ${hostedId}` }, 404);
    const r: NewReminder = {
      kind,
      title: str(b.title, 1000) ?? '',
      notes: str(b.notes, 4000),
      at,
      end,
      allDay: b.allDay === true,
      repeat,
      // A page in another zone than the Mac's says its own: "every day at 9" is its nine.
      tz: str(b.tz, 64) ?? localZone(),
      notifyBeforeMs: num(b.notifyBeforeMs),
      hostedId: hosted?.id ?? null,
      sessionId: hosted?.claudeSessionId ?? str(b.sessionId, 100),
      projectId: str(b.projectId, 100),
      url: str(b.url, 2000)?.trim() || null,
      createdBy: 'owner',
      createdVia: VIA.has(b.via ?? '') ? (b.via as string) : 'page',
    };
    const refused = reminderRefusal(r, now);
    if (refused) return c.json({ error: refused }, 400);
    const row = createReminder(db, r, now);
    notify();
    const entry = getSchedule(db, `${row.id}:${row.startAt}`);
    return c.json({
      reminder: entry ? reminderView(db, entry, row) : null,
    } satisfies ReminderSaved);
  });

  app.patch('/api/reminders/:id', async (c) => {
    const id = c.req.param('id');
    if (!ID.test(id)) return c.json({ error: 'not a reminder id' }, 400);
    const b = await body<ReminderEdit>(c);
    if (!b) return c.json({ error: 'send a JSON body' }, 400);
    const repeat =
      b.repeat === undefined
        ? undefined
        : b.repeat === null
          ? null
          : readRepeat(JSON.stringify(b.repeat));
    if (b.repeat && !repeat) return c.json({ error: 'repeat: not one' }, 400);
    return saved(
      c,
      editReminder(
        db,
        id,
        {
          ...(b.title !== undefined ? { title: str(b.title, 1000) ?? '' } : {}),
          ...(b.notes !== undefined ? { notes: str(b.notes, 4000) } : {}),
          ...(num(b.at) !== null ? { at: num(b.at) as number } : {}),
          ...(b.end !== undefined ? { end: num(b.end) } : {}),
          ...(b.allDay !== undefined ? { allDay: b.allDay === true } : {}),
          ...(repeat !== undefined ? { repeat } : {}),
          ...(b.notifyBeforeMs !== undefined ? { notifyBeforeMs: num(b.notifyBeforeMs) } : {}),
          ...(b.url !== undefined ? { url: str(b.url, 2000)?.trim() || null } : {}),
        },
        clock(),
      ),
    );
  });

  app.post('/api/reminders/:id/done', (c) => {
    const id = c.req.param('id');
    if (!ID.test(id)) return c.json({ error: 'not a reminder id' }, 400);
    return saved(c, doneReminder(db, id, clock()));
  });

  app.post('/api/reminders/:id/snooze', async (c) => {
    const id = c.req.param('id');
    if (!ID.test(id)) return c.json({ error: 'not a reminder id' }, 400);
    const b = await body<ReminderSnooze>(c);
    const now = clock();
    const until =
      b?.choice === 'pick'
        ? num(b.until)
        : b?.choice && ['10m', '1h', 'evening', 'morning'].includes(b.choice)
          ? snoozeUntil(b.choice, now)
          : null;
    if (until === null) {
      return c.json(
        {
          error:
            'choice: 10m, 1h, evening (not within 10 minutes of it), morning, or pick with until',
        },
        400,
      );
    }
    return saved(c, snoozeReminder(db, id, until, now));
  });

  app.post('/api/reminders/:id/cancel', (c) => {
    const id = c.req.param('id');
    if (!ID.test(id)) return c.json({ error: 'not a reminder id' }, 400);
    return saved(c, cancelReminder(db, id, 'owner', clock()));
  });
}
