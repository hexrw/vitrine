// What Vitrine recorded of a long-living session's work, as events a look back can name
// (docs/long-living.md, "Looking back"): the owner's corrections, what was refused, checks that failed
// or passed and were wrong, commands that kept failing, helpers lost, prompts nothing came of. Each is a
// row of `long_events` with a short name of its own (e5), written once however often it is read, from
// rows the store holds already and from the session's calls. Nothing here asks a model, and nothing
// here takes the session's word for how its work went.
//
// Two things follow from an event without the session saying so: a lesson it speaks of is counted once
// more (raiseCovered), and how often a lesson's moment came is counted (countMoments), which is what it
// fades by. Whether a lesson helped is read from the same events (helpedOf).
import { createHash } from 'node:crypto';
import { and, desc, eq, gte, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import { DEPLOY_COMMANDS } from '../../shared/long-facts.ts';
import type { LongHelped, WorkRecord } from '../../shared/types.ts';
import type { SessionDoings } from '../calls.ts';
import { atomic, type Db } from '../db.ts';
import { likeness, wordsOf } from '../likeness.ts';
import { listRecords, listVersions } from '../records.ts';
import { redact } from '../redact.ts';
import * as t from '../schema.ts';
import { commandForms } from '../slot-config.ts';
import {
  addEvent,
  commandKey,
  EVENTS_KEPT_MS,
  type EventKind,
  type EventRow,
  eventData,
  eventsOf,
  type FactKind,
  failuresOf,
  noteEvent,
  noteFailure,
  optionsOf,
} from './keep-store.ts';
import { againLesson, dropLesson, proofOf } from './lessons.ts';
import { isLong, type MemoryRow, memoryOf } from './memory.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** What an event says, at most. */
export const FACT_MAX = 160;
/** One command failing this often is an event. */
export const FAILS = 3;

const said = (text: string, max = FACT_MAX): string => {
  const line = redact(text.replace(/\s+/g, ' ').trim());
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

const quoted = (text: string) => `"${text.replace(/"/g, '”')}"`;

// ------------------------------------------------------------------ writing one

export interface NewFact {
  /** What it is made from: the same thing read twice is one event. */
  key: string;
  at: number;
  /** In one line, as a look back shows it. */
  text: string;
  /**
   * What it is about, without Vitrine's own words around it, which every event of its kind shares;
   * '' when it says nothing of that. Lessons are held against this.
   */
  about: string;
  /** The moment it belongs to, as a lesson names one (lessonMoment); null for none. */
  moment?: string | null;
  data?: Record<string, unknown>;
}

const factId = (memoryId: string, kind: string, key: string): string =>
  `f-${createHash('sha256').update(`${memoryId}\n${kind}\n${key}`).digest('hex').slice(0, 20)}`;

/** Writes an event with a name, once; null when it is there already. */
export function addFact(
  db: Db,
  memoryId: string,
  kind: FactKind | 'merged',
  fact: NewFact,
): EventRow | null {
  const x = t.longEvents;
  return atomic(db, () => {
    const last = db
      .select({ n: sql<number>`coalesce(max(${x.n}), 0)` })
      .from(x)
      .where(eq(x.memoryId, memoryId))
      .get();
    const row: EventRow = {
      id: factId(memoryId, kind, fact.key),
      memoryId,
      kind,
      at: fact.at,
      item: null,
      why: null,
      data: JSON.stringify({
        text: said(fact.text),
        about: said(fact.about),
        ...(fact.moment ? { moment: fact.moment } : {}),
        ...fact.data,
      }),
      // A merge is counted and teaches nothing.
      n: kind === 'merged' ? null : Number(last?.n ?? 0) + 1,
    };
    const done = db.insert(x).values(row).onConflictDoNothing().run();
    if (done.changes === 0) return null;
    db.delete(x)
      .where(and(eq(x.memoryId, memoryId), eq(x.kind, kind), lt(x.at, fact.at - EVENTS_KEPT_MS)))
      .run();
    return row;
  });
}

/** An event as a look back, a lesson's proof and the score read it. */
export interface Fact {
  row: EventRow;
  ref: string;
  kind: EventKind;
  at: number;
  text: string;
  about: string;
  moment: string | null;
  /** The lesson it was counted for; null: none covers it; undefined: not looked at yet. */
  raised: string | null | undefined;
}

export function toFact(row: EventRow): Fact {
  const data = eventData(row);
  return {
    row,
    ref: `e${row.n ?? 0}`,
    kind: row.kind as EventKind,
    at: row.at,
    text: typeof data.text === 'string' ? data.text : '',
    about: typeof data.about === 'string' ? data.about : '',
    moment: typeof data.moment === 'string' ? data.moment : null,
    raised: data.raised === null || typeof data.raised === 'string' ? data.raised : undefined,
  };
}

/** The events with a name: those after number `after`, or since a time; oldest first. */
export function factsOf(
  db: Db,
  memoryId: string,
  { after = 0, since = 0, last = 1000 }: { after?: number; since?: number; last?: number } = {},
): Fact[] {
  const x = t.longEvents;
  return db
    .select()
    .from(x)
    .where(and(eq(x.memoryId, memoryId), isNotNull(x.n), sql`${x.n} > ${after}`, gte(x.at, since)))
    .orderBy(desc(x.n))
    .limit(last)
    .all()
    .reverse()
    .map(toFact);
}

/** The event a short name such as e5 stands for in this memory, or null. */
export function findFact(db: Db, memoryId: string, ref: string): Fact | null {
  const n = /^e(\d{1,7})$/i.exec(ref.trim())?.[1];
  if (!n) return null;
  const x = t.longEvents;
  const row = db
    .select()
    .from(x)
    .where(and(eq(x.memoryId, memoryId), eq(x.n, Number(n))))
    .get();
  return row ? toFact(row) : null;
}

// ------------------------------------------------------------------ the hooks' own

/** The owner's prompt reads as a correction (CORRECTION in src/hooks/improve.ts). */
export const noteCorrection = (db: Db, memoryId: string, prompt: string, now = Date.now()) =>
  addFact(db, memoryId, 'correction', {
    key: String(now),
    at: now,
    text: `the owner corrected you: ${quoted(said(prompt, 120))}`,
    about: prompt,
  });

/** What a command runs, without what only surrounds it: `cd x && bun test` is `bun`. */
const AROUND = new Set(['cd', 'echo', 'export', 'set', 'source', 'true', 'sleep', 'printf', '.']);
export function headsOf(command: string): string[] {
  const heads = commandForms(command)
    .map((form) => form.split(/\s/, 1)[0]?.split('/').at(-1) ?? '')
    .filter((head) => /^[\w.+-]{1,60}$/.test(head));
  const own = [...new Set(heads)].filter((head) => !AROUND.has(head));
  return own.length > 0 ? own : [...new Set(heads)];
}

const commandMoment = (command: string): string | null => {
  const [head] = headsOf(command);
  return head ? `command:${head}` : null;
};

/** A Bash command failed: an event the third time since it last went through. */
export function failedCommand(db: Db, memoryId: string, command: string, now = Date.now()): void {
  noteFailure(db, memoryId, command, now);
  if (failuresOf(db, memoryId, command) !== FAILS) return;
  addFact(db, memoryId, 'failing', {
    key: `${commandKey(command)}:${now}`,
    at: now,
    text: `one command failed ${FAILS} times: ${said(command, 110)}`,
    about: command,
    moment: commandMoment(command),
  });
}

/** A session's ask was turned back because Vitrine has what it asks for (src/cli/ask-check.ts). */
export function needlessAsk(db: Db, sessionId: string, text: string, now = Date.now()): void {
  const memory = memoryOf(db, sessionId);
  if (!memory || !isLong(memory)) return;
  addFact(db, memory.id, 'needless-question', {
    key: `ask:${now}`,
    at: now,
    text: `you asked the owner for what Vitrine has: ${said(text, 110)}`,
    about: text,
  });
}

/**
 * The owner drops a lesson: Undo, for one the session wrote. That they rejected it is an event of its
 * own, which the next look back shows; the lesson does not come back from the session.
 */
export function ownerDrops(
  db: Db,
  lesson: typeof t.longLessons.$inferSelect,
  why: string | null,
  now = Date.now(),
): void {
  if (lesson.state === 'dropped') return;
  dropLesson(db, lesson, 'owner', why, now);
  if (lesson.by === 'owner') return;
  addFact(db, lesson.memoryId, 'lesson-undone', {
    key: `${lesson.id}:${now}`,
    at: now,
    text: `the owner took your lesson l${lesson.n} back${why ? ` (${said(why, 60)})` : ''}: ${lesson.rule}`,
    about: lesson.rule,
  });
}

// ------------------------------------------------------------------ from the store's rows

/** What the owner decided at Claude Code's prompts: refused calls and plans, and interrupts. */
function decided(db: Db, sessionId: string, since: number): [FactKind, NewFact][] {
  const d = t.activityDecisions;
  return db
    .select()
    .from(d)
    .where(
      and(
        eq(d.sessionId, sessionId),
        gte(d.at, since),
        inArray(d.kind, ['permission', 'plan', 'interrupt']),
        inArray(d.outcome, ['rejected', 'interrupted']),
      ),
    )
    .orderBy(d.at)
    .all()
    .map((row): [FactKind, NewFact] => {
      const at = row.at ?? row.askedAt ?? since;
      if (row.outcome === 'interrupted') {
        return [
          'interrupted',
          { key: row.key, at, text: 'the owner stopped your response', about: '' },
        ];
      }
      let feedback = '';
      try {
        const detail = JSON.parse(row.detail ?? '{}') as { feedback?: unknown };
        if (typeof detail.feedback === 'string') feedback = detail.feedback;
      } catch {
        // Shown without what they said.
      }
      const what =
        row.kind === 'plan'
          ? 'your plan'
          : `${row.tool ?? 'a call'}${row.text ? ` (${said(row.text, 60)})` : ''}`;
      return [
        'refused',
        {
          key: row.key,
          at,
          text: `the owner refused ${what}${feedback ? `: ${quoted(said(feedback, 80))}` : ''}`,
          about: `${row.text ?? ''} ${feedback}`,
          moment: row.tool === 'Bash' && row.text ? commandMoment(row.text) : null,
        },
      ];
    });
}

/** Two checks share this much of their words: the later one is about the same thing. */
const SAME_CHECK = 0.6;

/**
 * The card: a check that failed, one that failed although it had passed (its own record, or an
 * earlier one that says the same), a criterion met and then open or failed again, and the owner's
 * "Not right".
 */
function carded(db: Db, records: readonly WorkRecord[], since: number): [FactKind, NewFact][] {
  const found: [FactKind, NewFact][] = [];
  const passed: { words: string[]; ref: string; at: number }[] = [];
  const changes = records
    .filter((r) => r.kind === 'verification' || r.kind === 'criterion')
    .flatMap((r) =>
      (listVersions(db, r.id) ?? [])
        .map(({ n, at, record }) => ({ n, at, state: record.state, text: record.text }))
        .toSorted((a, b) => a.n - b.n)
        .map((v, i, all) => ({ r, v, before: all[i - 1]?.state ?? null })),
    )
    .sort((a, b) => a.v.at - b.v.at);
  for (const { r, v, before } of changes) {
    const check = r.kind === 'verification';
    const ref = `${check ? 'v' : 'c'}${r.position}`;
    const words = wordsOf(v.text);
    if (v.state === before) continue;
    const key = `${r.id}:${v.n}`;
    if (check && v.state === 'passed') {
      passed.push({ words, ref, at: v.at });
    } else if (check && v.state === 'failed') {
      const earlier =
        before === 'passed'
          ? { ref }
          : passed.findLast((p) => likeness(p.words, words) >= SAME_CHECK);
      if (v.at >= since) {
        found.push(
          earlier
            ? [
                'passed-wrong',
                {
                  key,
                  at: v.at,
                  text: `check ${ref} failed after ${earlier.ref === ref ? 'it' : earlier.ref} had passed: ${v.text}`,
                  about: v.text,
                },
              ]
            : [
                'check-failed',
                { key, at: v.at, text: `check ${ref} failed: ${v.text}`, about: v.text },
              ],
        );
      }
    } else if (
      !check &&
      before === 'met' &&
      (v.state === 'open' || v.state === 'failed') &&
      v.at >= since
    ) {
      found.push([
        'passed-wrong',
        {
          key,
          at: v.at,
          text: `criterion ${ref} was met and is ${v.state} again: ${v.text}`,
          about: v.text,
        },
      ]);
    }
  }
  for (const r of records) {
    if (r.kind !== 'human') continue;
    const at = r.ownerWord?.word === 'disputed' ? r.ownerWord.at : r.createdAt;
    const disputed = r.ownerWord?.word === 'disputed';
    if (!disputed && !(r.createdBy === 'owner' && r.category === 'rejected' && r.state === 'done'))
      continue;
    if (at < since) continue;
    found.push([
      'not-right',
      {
        key: r.id,
        at,
        text: `the owner said it is not right: ${r.text}`,
        about: r.text,
        // Of something that had passed: counted among what passed and was wrong too.
        data: { passed: passed.some((p) => p.at < at) },
      },
    ]);
  }
  return found;
}

/** Questions the session took back itself: it did not need the answer. */
const withdrawn = (records: readonly WorkRecord[], since: number): [FactKind, NewFact][] =>
  records
    .filter((r) => r.kind === 'question' && r.state === 'dropped' && (r.closedAt ?? 0) >= since)
    .filter((r) => r.updatedBy === 'agent')
    .map((r) => [
      'needless-question',
      {
        key: r.id,
        at: r.closedAt ?? since,
        text: `you took your question q${r.position} back: ${r.text}`,
        about: r.text,
      },
    ]);

function compactions(db: Db, sessionId: string, since: number): [FactKind, NewFact][] {
  const c = t.compactRequests;
  return db
    .select({ id: c.id, reason: c.reason, at: c.updatedAt })
    .from(c)
    .where(and(eq(c.sessionId, sessionId), eq(c.state, 'failed'), gte(c.updatedAt, since)))
    .all()
    .map((r) => [
      'compact-failed',
      {
        key: r.id,
        at: r.at,
        text: `your compaction did not happen: ${r.reason ?? 'no reason kept'}`,
        about: r.reason ?? '',
      },
    ]);
}

/** The pull requests it opened, on the day they were first seen merged. */
function merges(db: Db, sessionId: string, since: number, now: number): NewFact[] {
  const [l, p] = [t.sessionPullRequests, t.pullRequests];
  return db
    .select({ id: p.id, url: p.url })
    .from(l)
    .innerJoin(p, eq(p.id, l.pullRequestId))
    .where(
      and(
        eq(l.sessionId, sessionId),
        eq(l.created, true),
        eq(p.state, 'merged'),
        gte(l.createdAt, since),
      ),
    )
    .all()
    .map((r) => ({ key: r.id, at: now, text: r.url, about: '' }));
}

const HELPER = /^(?:Agent|Task)$/;

/** The calls made since they were counted last: all, failed or refused, and helpers started. */
function countCalls(db: Db, memory: MemoryRow, doings: SessionDoings, now: number) {
  const [before] = eventsOf(db, memory.id, ['calls'], { last: 1 });
  const from = Number(before ? eventData(before).upTo : 0) || memory.modeAt;
  const fresh = doings.calls.filter((c) => c.at !== null && c.at > from);
  const last = fresh.at(-1)?.at;
  if (last == null) return [];
  addEvent(db, memory.id, 'calls', {
    at: now,
    data: {
      upTo: last,
      calls: fresh.length,
      wasted: fresh.filter((c) => c.failed || c.refused).length,
      helpers: fresh.filter((c) => HELPER.test(c.name)).length,
    },
  });
  return fresh;
}

const dayKey = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

/**
 * Writes what is new since the last time, from the store's rows and the calls `doings` holds. `lost`:
 * its helpers that ended without finishing. Called when a turn has ended (src/server/long/keeper.ts);
 * done twice it adds nothing.
 */
export function gatherFacts(
  db: Db,
  memory: MemoryRow,
  {
    doings,
    lost = [],
    now = Date.now(),
  }: {
    doings: SessionDoings | null;
    lost?: readonly { id: string; label: string }[];
    now?: number;
  },
): EventRow[] {
  const sessionId = memory.sessionId;
  if (!sessionId) return [];
  const since = Math.max(memory.modeAt, now - EVENTS_KEPT_MS);
  const records = listRecords(db, sessionId);
  const found: [FactKind, NewFact][] = [
    ...decided(db, sessionId, since),
    ...carded(db, records, since),
    ...withdrawn(records, since),
    ...compactions(db, sessionId, since),
  ];
  for (const e of eventsOf(db, memory.id, ['nudge'], { since, last: 50 })) {
    if (eventData(e).worked !== false) continue;
    found.push([
      'idle-nudge',
      {
        key: e.id,
        at: e.at,
        text: `nothing came of a turn that was to go on${e.item ? ` with ${e.item}` : ''}`,
        about: '',
        moment: 'waiting',
      },
    ]);
  }
  for (const c of doings ? countCalls(db, memory, doings, now) : []) {
    if (!c.refused || !c.target || c.at === null) continue;
    const bash = c.name === 'Bash';
    found.push([
      'blocked',
      {
        // One command refused all day is one event.
        key: `${dayKey(c.at)}:${commandKey(`${c.name} ${c.target}`)}`,
        at: c.at,
        text: `a rule or a hook refused ${bash ? '' : `${c.name} `}${said(c.target, 110)}`,
        about: c.target,
        moment: bash ? commandMoment(c.target) : null,
      },
    ]);
  }
  const told = new Set(
    eventsOf(db, memory.id, ['helpers-lost'], { last: 200 }).flatMap((e) => {
      const { ids } = eventData(e);
      return Array.isArray(ids) ? ids : [];
    }),
  );
  const gone = lost.filter((b) => !told.has(b.id));
  if (gone.length > 0) {
    found.push([
      'helpers-lost',
      {
        key: gone.map((b) => b.id).join(','),
        at: now,
        text: `${gone.length === 1 ? 'a helper' : `${gone.length} helpers`} ended without finishing: ${gone.map((b) => said(b.label, 40)).join('; ')}`,
        about: gone.map((b) => b.label).join('; '),
        moment: 'helpers',
        data: { ids: gone.map((b) => b.id), count: gone.length },
      },
    ]);
  }
  for (const merge of merges(db, sessionId, since, now)) addFact(db, memory.id, 'merged', merge);
  return found
    .sort((a, b) => a[1].at - b[1].at)
    .flatMap(([kind, fact]) => addFact(db, memory.id, kind, fact) ?? []);
}

// ------------------------------------------------------------------ what a lesson speaks of

type Lesson = typeof t.longLessons.$inferSelect;

/** An event is a lesson's from this much of its words. */
export const COVERS_FROM = 0.5;

/** A lesson as events are held against it: its moment, and the texts it is known by. */
export interface Known {
  moment: string | null;
  texts: readonly string[][];
}

export function knownBy(lesson: Lesson, facts: readonly Fact[]): Known {
  const proof = proofOf(lesson.proof);
  return {
    moment: lesson.moment,
    texts: [
      lesson.rule,
      lesson.happened,
      ...facts.filter((f) => proof.includes(f.ref)).map((f) => f.about),
    ].map(wordsOf),
  };
}

/**
 * How surely an event is what a lesson is about, 0 to 1: its moment is the lesson's (the same command,
 * starting helpers, waiting), or it shares its words with the rule, with what happened, or with an
 * event the lesson was made from.
 */
export function covers(lesson: Known, fact: Pick<Fact, 'moment' | 'about'>): number {
  if (lesson.moment !== null && lesson.moment === fact.moment) return 1;
  const words = wordsOf(fact.about);
  return Math.max(0, ...lesson.texts.map((text) => likeness(text, words)));
}

/** What goes wrong in a burst is one time, so that an hour's trouble does not make a hard rule. */
export const RAISE_EVERY_MS = HOUR;
/** What teaches no lesson again: the owner took one back, or Vitrine stopped the session. */
const NO_REPEAT: readonly EventKind[] = ['lesson-undone', 'held-up'];

/**
 * Counts a lesson once more for each new event it speaks of, though the session said nothing: a bad
 * count cannot be kept low by silence. One event counts for one lesson, the one that fits it best.
 */
export function raiseCovered(db: Db, memory: MemoryRow): Fact[] {
  const facts = factsOf(db, memory.id);
  const l = t.longLessons;
  const raised: Fact[] = [];
  for (const fact of facts) {
    if (fact.raised !== undefined) continue;
    const best = NO_REPEAT.includes(fact.kind)
      ? undefined
      : db
          .select()
          .from(l)
          .where(and(eq(l.memoryId, memory.id), eq(l.state, 'kept'), lt(l.createdAt, fact.at)))
          .all()
          .map((lesson) => ({ lesson, score: covers(knownBy(lesson, facts), fact) }))
          .filter((x) => x.score >= COVERS_FROM)
          .sort((a, b) => b.score - a.score || b.lesson.count - a.lesson.count)[0]?.lesson;
    noteEvent(db, fact.row, { raised: best ? `l${best.n}` : null });
    if (!best || fact.at - (best.seenAt ?? best.createdAt) < RAISE_EVERY_MS) continue;
    againLesson(db, best, [fact.ref], fact.at, 'vitrine');
    raised.push({ ...fact, raised: `l${best.n}` });
  }
  return raised;
}

// ------------------------------------------------------------------ how often a moment came

const PULL_REQUEST = /^(?:gh pr (?:create|ready)|glab mr create)\b/;

/** When a lesson's moment came, from what was done and what was recorded. */
function cameTimes(
  db: Db,
  memory: MemoryRow,
  moment: string,
  doings: SessionDoings | null,
  since: number,
): number[] {
  const calls = (doings?.calls ?? []).filter((c) => c.at !== null && c.at > since);
  const at = (list: typeof calls) => list.flatMap((c) => (c.at === null ? [] : [c.at]));
  const bash = calls.filter((c) => c.name === 'Bash' && c.target);
  const [kind, what] = [moment.split(':', 1)[0], moment.slice(moment.indexOf(':') + 1)];
  switch (kind) {
    case 'helpers':
      return at(calls.filter((c) => HELPER.test(c.name)));
    case 'command':
      return at(bash.filter((c) => headsOf(c.target ?? '').includes(what)));
    case 'files': {
      const glob = new Bun.Glob(what.includes('/') ? `**/${what}` : what);
      const edits = /^(?:Edit|Write|MultiEdit|NotebookEdit)$/;
      return at(
        calls.filter(
          (c) =>
            edits.test(c.name) &&
            c.target !== null &&
            glob.match(what.includes('/') ? c.target : (c.target.split('/').at(-1) ?? '')),
        ),
      );
    }
    case 'pull-request':
      return at(bash.filter((c) => commandForms(c.target ?? '').some((f) => PULL_REQUEST.test(f))));
    case 'deploy': {
      const own = optionsOf(memory).deploy;
      return at(
        bash.filter((c) =>
          commandForms(c.target ?? '').some(
            (f) => DEPLOY_COMMANDS.some((rule) => rule.test(f)) || own.some((o) => f.startsWith(o)),
          ),
        ),
      );
    }
    case 'waiting':
      return eventsOf(db, memory.id, ['turn-end'], { since: since + 1 })
        .filter((e) => Number(eventData(e).background) > 0)
        .map((e) => e.at);
    case 'owner':
      return eventsOf(db, memory.id, ['owner'], { since: since + 1 }).map((e) => e.at);
    case 'start':
      return db
        .select({ at: t.longQueue.startedAt })
        .from(t.longQueue)
        .where(and(eq(t.longQueue.memoryId, memory.id), gte(t.longQueue.startedAt, since + 1)))
        .all()
        .flatMap((r) => (r.at === null ? [] : [r.at]));
    default:
      return [];
  }
}

/**
 * Counts how often each kept lesson's moment came since it was counted last. `came_at` is where the
 * count stands, so it goes on after a restart. A lesson without a moment always holds and is not
 * counted.
 */
export function countMoments(db: Db, memory: MemoryRow, doings: SessionDoings | null): void {
  const l = t.longLessons;
  const kept = db
    .select()
    .from(l)
    .where(and(eq(l.memoryId, memory.id), eq(l.state, 'kept'), isNotNull(l.moment)))
    .all();
  for (const lesson of kept) {
    const since = lesson.cameAt ?? lesson.seenAt ?? lesson.createdAt;
    const times = cameTimes(db, memory, lesson.moment ?? '', doings, since);
    if (times.length === 0 && lesson.cameAt !== null) continue;
    db.update(l)
      .set({ came: lesson.came + times.length, cameAt: Math.max(since, ...times) })
      .where(eq(l.id, lesson.id))
      .run();
  }
}

// ------------------------------------------------------------------ whether a lesson helped

/** The days before a lesson was written, and the last days since, that are held against each other. */
export const HELPED_DAYS = 14;
/** Nothing is said of a lesson younger than this. */
const HELPED_FROM_MS = 3 * DAY;

/**
 * How often what a lesson is about came in the 14 days before it was written, and since (at most the
 * last 14 days). "early": too young, or its moment has not come, so nothing is known yet. No model is
 * asked, and not the session either.
 */
export function helpedOf(lesson: Lesson, facts: readonly Fact[], now: number): LongHelped {
  const known = knownBy(lesson, facts);
  const own = proofOf(lesson.proof);
  const about = facts.filter(
    (f) =>
      !NO_REPEAT.includes(f.kind) &&
      (own.includes(f.ref) || f.raised === `l${lesson.n}` || covers(known, f) >= COVERS_FROM),
  );
  const born = lesson.createdAt;
  const span = HELPED_DAYS * DAY;
  const before = about.filter((f) => f.at <= born && f.at > born - span).length;
  const from = Math.max(born, now - span);
  const since = about.filter((f) => f.at > from).length;
  const days = Math.max(1, Math.round((now - from) / DAY));
  const age = now - born;
  const untried = lesson.moment !== null && lesson.came === 0 && since === 0;
  const verdict =
    age < HELPED_FROM_MS || untried || before === 0
      ? 'early'
      : since / days <= (0.8 * before) / HELPED_DAYS
        ? 'helped'
        : 'not-yet';
  return { before, since, days, verdict };
}

/** The same for every lesson of a memory, by its id. */
export function helpedLessons(db: Db, memoryId: string, now = Date.now()): Map<string, LongHelped> {
  const facts = factsOf(db, memoryId, { since: now - EVENTS_KEPT_MS });
  const l = t.longLessons;
  return new Map(
    db
      .select()
      .from(l)
      .where(and(eq(l.memoryId, memoryId), eq(l.state, 'kept')))
      .all()
      .map((lesson) => [lesson.id, helpedOf(lesson, facts, now)]),
  );
}
