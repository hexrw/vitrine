// `vitrine wake`: a session asks to be woken later with a note to itself (docs/scheduling.md).
//   wake (--in DURATION | --at WHEN) [--as same|compacted|fresh|branch] [--focus TEXT]
//        [--remind-owner] NOTE
//   wake (--when-file PATH | --when-session ID [idle|ended|waiting] | --when-run ID |
//         --when-pr N [checks|merged|comment]) [--by WHEN] [--as ...] NOTE
//   wake-check COMMAND NOTE [--every DURATION] [--by WHEN] [--as ...]     (src/cli/wake-when.ts)
//   wake --list [--all] [--json]       wake --cancel ID|all
// It writes its row itself, as `vitrine notify` does; the server's clock (src/server/scheduler.ts)
// delivers it. Only a session Vitrine runs ($VITRINE_TERMINAL) can be woken, and only itself; one
// that is not hosted may have its note passed to the owner instead (--remind-owner). Before it sets
// anything it reads how large the session's context is and how long its prompt cache lives, and
// says what the wake will read again and what to do about it (the context rule, wakePlan).
// Exit codes: 0 set, 2 refused by a cap or the switch, 3 not a session Vitrine runs, 4 nothing set
// since what it waits for has happened already, 1 otherwise.
import { spawn } from 'node:child_process';
import { sessionCaches, transcriptCache } from '../core/cache.ts';
import { checkHandoff, handoffDir, readContext, saveHandoff } from '../core/compact.ts';
import { createRequest, moveRequest, openRequest, updateRequest } from '../core/compact-store.ts';
import { type Db, open } from '../core/db.ts';
import { getHosted, type HostedRow, TERMINAL_ENV } from '../core/hosted.ts';
import { locateTranscript } from '../core/indexer.ts';
import { longLimits } from '../core/long/keep-store.ts';
import { isLong, memoryOf } from '../core/long/memory.ts';
import { modelLabel } from '../core/prices.ts';
import {
  isWakeAs,
  MINUTE,
  newWakeId,
  newWakeRefusal,
  type WakeAs,
  type WakePayload,
  type WakePlan,
  wakeLimits,
  wakePlan,
} from '../core/schedule.ts';
import {
  cancelEntry,
  chainFor,
  cleanNote,
  createWake,
  findWake,
  openWakes,
  openWakesOf,
  pendingInFamily,
  type ScheduleRow,
  setSince,
  wakePayload,
  wakeView,
} from '../core/schedule-store.ts';
import { selfCommand } from '../core/self-command.ts';
import { threadOf } from '../core/session-links.ts';
import { getSettings } from '../core/settings.ts';
import { addItem, ensureSession, getSession } from '../core/store.ts';
import { readWait, saidLine, type WakeWait, waitWords } from '../core/wake-when.ts';
import { parseDuration, parseWhen } from '../shared/when.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { sessionId } from './common.ts';
import { readStdin } from './compact.ts';
import { askedWait, EXIT_ALREADY, lastMoment, waitFor } from './wake-when.ts';

const EXIT_REFUSED = 2;
const EXIT_NOT_HOSTED = 3;

// ------------------------------------------------------------------ words

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');
const clock = (ms: number) => {
  const d = new Date(ms);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};
/** Wed 16 Dec 14:00 */
export const when = (ms: number) => {
  const d = new Date(ms);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${clock(ms)}`;
};
/** in 2 h, in 45 min, in 1 d 3 h */
export const fromNow = (ms: number) => {
  const m = Math.max(0, Math.round(ms / MINUTE));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
};
const k = (tokens: number) =>
  tokens >= 1_000_000 ? `${(tokens / 1_000_000).toFixed(1)}M` : `${Math.round(tokens / 1000)}k`;
const usd = (n: number) => `$${n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;
const lifetime = (ms: number | null) =>
  ms === null
    ? 'its lifetime unknown, so taken as five minutes'
    : ms >= 3_600_000
      ? '1 h'
      : `${Math.round(ms / MINUTE)} min`;
const AS_WORDS: Record<WakeAs, string> = {
  same: 'as it is',
  compacted: 'compacted first',
  fresh: 'as a fresh session',
  branch: 'as a branch',
  start: 'starts a session',
};

/** The lines that tell the session what the wake will read again, and what it can do about it. */
export function contextLines(
  plan: WakePlan,
  f: {
    tokens: number | null;
    lifetimeMs: number | null;
    model: string | null;
    at: number;
    threshold: number;
    ruleOn: boolean;
    /** For a branch: the place it takes in the session's thread, from 1. */
    place?: number;
    /** It waits for something to happen: `at` is the last moment, and it may come any time before. */
    waits?: boolean;
  },
): string[] {
  const out: string[] = [];
  const model = f.model ? ` (${modelLabel(f.model)})` : '';
  const cost =
    plan.coldUsd === null
      ? ''
      : plan.coldUsd < 0.01
        ? ` less than $0.01 at list price${model}`
        : ` about ${usd(plan.coldUsd)} at list price${model}`;
  const cache = `the cache (${lifetime(f.lifetimeMs)})`;
  if (f.tokens === null) {
    out.push('Context: not known yet (no reply read), so what the wake reads again is not known.');
  } else if (plan.warm) {
    out.push(
      `Context: ${k(f.tokens)} tokens; ${cache} is still alive at ${clock(f.at)}, so ${plan.as === 'branch' ? 'the branch reads it cheaply, as this session would. This session stays up' : 'this session stays up and the wake reads it cheaply'}. Nothing to do.`,
    );
  } else if (f.waits && plan.as === 'same') {
    out.push(
      `Context: ${k(f.tokens)} tokens. This session stays up while ${cache} lives, and a wake till then is cheap; after that it sleeps, and the wake reads it all again${cost ? `, for${cost}` : ''}.`,
    );
  } else {
    const over = plan.over
      ? f.ruleOn && f.tokens > f.threshold
        ? `, over the ${k(f.threshold)} threshold,`
        : ', more than a wake-up may spend to read again,'
      : '';
    out.push(
      `Context: ${k(f.tokens)} tokens${over} and ${cache} will be gone by ${f.waits ? 'its last moment' : 'then'}: reading it all again would cost${cost || ' an unknown amount (no price for its model)'}.`,
    );
  }
  if (plan.as === 'same') {
    if (!plan.warm) {
      if (!f.waits)
        out.push(
          `Woken as it is${plan.by === 'rule' && f.tokens !== null ? ` (${k(f.tokens)} is under the ${k(f.threshold)} threshold)` : ''}. This session sleeps when your turn ends.`,
        );
      if (f.tokens !== null && f.tokens >= 100_000) {
        out.push(
          'Cheaper: --as compacted (compacts once your turn ends, your note kept in the handoff; a handoff on standard input keeps more) or --as fresh (a new session in this folder gets your note and handoff).',
        );
      }
    }
  } else if (plan.as === 'compacted') {
    out.push(
      plan.by === 'rule'
        ? 'So Vitrine compacts this session once your turn ends, your note kept in the handoff, then puts it to sleep: the wake reads little. To keep it whole instead, cancel it and set it again with --as same; to keep more than the note, set it again with a handoff on standard input.'
        : `Vitrine compacts this session once your turn ends, your note kept in the handoff${plan.sleeps ? ', then puts it to sleep' : ''}: the wake reads little.`,
    );
  } else if (plan.as === 'branch') {
    out.push(
      `At the time Vitrine copies this session, up to its last finished reply, into a branch: a session of its own in this folder, which gets your note and does the work. In the Sessions list it joins this session’s thread, as branch ${f.place ?? 1}. This session is not woken and stays as it is${plan.sleeps ? '; it sleeps when your turn ends' : ''}, and does not hear what the branch finds.`,
    );
  } else {
    out.push(
      'At the time a fresh session starts in this folder with your note, your handoff and this session’s card; this one sleeps when your turn ends and stays as it is.',
    );
  }
  return out;
}

const refusalExit = (why: string, setting: string, value: unknown): never =>
  die(
    `refused: ${why} (setting ${setting}, now ${String(value)}; vitrine settings get ${setting}). ` +
      'vitrine wake --list shows this session’s wake-ups; only the owner changes the caps (Settings, Scheduling).',
    EXIT_REFUSED,
  );

// ------------------------------------------------------------------ where it runs

/** The hosted record this Claude session runs in, or why there is none. */
export function hostedOf(db: Db, sid: string): { row: HostedRow } | { why: string } {
  const terminal = process.env[TERMINAL_ENV];
  if (!terminal) return { why: 'it does not run in a terminal of Vitrine’s' };
  const row = getHosted(db, terminal);
  if (!row) return { why: `Vitrine has no terminal ${terminal}` };
  if (row.claudeSessionId && row.claudeSessionId !== sid) {
    return {
      why: 'its Vitrine terminal runs another Claude session (is this a claude inside it?)',
    };
  }
  return { row };
}

const startOfDay = (now: number) => {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** The place a branch made now takes among its thread's, from 1; a rewind's copy is no branch. */
const branchPlace = (db: Db, sid: string): number =>
  (threadOf(db, sid)?.branches.filter((link) => link.kind !== 'rewind').length ?? 0) + 1;

// ------------------------------------------------------------------ set

function dueAt(input: Input, now: number): number {
  const inText = input.str('in');
  const atText = input.str('at');
  if ((inText === undefined) === (atText === undefined)) {
    die(
      'give one of --in DURATION (45m, 2h, 1h30m), --at WHEN (14:00, "tomorrow 9:00"), --when-pr, --when-run, --when-file or --when-session',
      1,
    );
  }
  if (inText !== undefined) {
    const ms = parseDuration(inText);
    if (ms === null) die(`--in ${inText}: not a duration (45m, 2h, 1d, 1h30m)`, 1);
    return now + ms;
  }
  const parsed = parseWhen(atText ?? '', now);
  if ('error' in parsed) die(`--at: ${parsed.error}`, 1);
  if (parsed.at <= now) die(`--at ${atText}: that time has passed`, 1);
  return parsed.at;
}

/** The handoff for compacted: the one given on standard input with the note added, or the note alone. */
function handoffBody(given: Uint8Array | null, id: string, at: string, note: string): Uint8Array {
  const wake = `## Wake-up ${id}\n\nThis session asked to be woken ${at} with this note:\n\n> ${note}\n`;
  if (given) return Buffer.from(`${Buffer.from(given).toString('utf8').trimEnd()}\n\n${wake}`);
  return Buffer.from(
    `# Handoff: waiting for a wake-up\n\n${wake}\nThe conversation's own summary follows the compaction; this handoff only keeps the note.\n`,
  );
}

async function set(input: Input, command: string | null = null): Promise<void> {
  const sid = sessionId(input);
  const now = Date.now();
  const asks = askedWait(input, command);
  if (asks.when && (input.str('in') !== undefined || input.str('at') !== undefined)) {
    die('--in and --at are times: with something to wait for, its last moment is --by', 1);
  }
  if (!asks.when && input.str('by') !== undefined) {
    die('--by is the last moment of a wait for something: give a time with --in or --at', 1);
  }
  const at = asks.when ? lastMoment(input.str('by'), now) : dueAt(input, now);
  const note = cleanNote(asks.note);
  if (!note) die('give the note: what to do when woken, as a sentence for yourself', 1);
  const askedRaw = input.str('as');
  const asked = askedRaw === undefined ? null : isWakeAs(askedRaw) ? askedRaw : null;
  const db = open();
  try {
    ensureSession(db, sid, { cwd: process.cwd() });
    const settings = getSettings(db);
    // A long-living session has a day's number of its own and no end to a row of them: its budget
    // and its owner's pause bound it (docs/long-living.md).
    const long = isLong(memoryOf(db, sid));
    const limits = wakeLimits(settings);
    if (long) {
      limits.perSessionDay = longLimits(settings).wakesPerDay;
      limits.perDay = Number.POSITIVE_INFINITY;
      limits.chainMax = Number.POSITIVE_INFINITY;
    }
    const where = hostedOf(db, sid);
    const hosted = 'row' in where ? where.row : null;
    if (!hosted && !input.flag('remind-owner')) {
      die(
        `this session cannot be woken: ${'why' in where ? where.why : ''}, so once its turn ends nothing runs here until someone types. ` +
          'Add --remind-owner and at that time the owner gets your note in their Inbox to pass on; or ask the owner now (vitrine question).',
        EXIT_NOT_HOSTED,
      );
    }
    const mine = { hostedId: hosted?.id ?? null, sessionId: sid };
    const pending = pendingInFamily(db, mine);
    const today = setSince(db, startOfDay(now), mine);
    const chain = chainFor(db, hosted?.id ?? null);
    const refused = newWakeRefusal(
      {
        now,
        at,
        pending,
        sessionToday: today.mine,
        allToday: today.all,
        shared: today.shared,
        chain,
      },
      limits,
    );
    if (refused) {
      const setting =
        long && refused.setting === 'wakePerSessionDay' ? 'longWakesPerDay' : refused.setting;
      refusalExit(refused.why, setting, settings[setting]);
    }
    let wait: WakeWait | null = null;
    if (asks.when) {
      const every = command === null ? undefined : input.str('every');
      const found = await waitFor(asks.when, { db, sid, hosted, settings, now, by: at, every });
      if ('already' in found) {
        console.log(
          `Nothing set, for it has happened already: ${saidLine(found.already.said)}. Go on now.`,
        );
        process.exitCode = EXIT_ALREADY;
        return;
      }
      wait = found.wait;
    }
    if (long && today.mine + 1 >= limits.perSessionDay / 2) {
      console.log(
        `This is wake-up ${today.mine + 1} of ${limits.perSessionDay} today. For a wait that a command can watch, use a background command instead.`,
      );
    }
    const id = newWakeId();
    if (!hosted) {
      createWake(
        db,
        {
          id,
          action: 'notify',
          hostedId: null,
          sessionId: sid,
          at,
          note,
          chain: 1,
          payload: null,
          wait,
        },
        now,
      );
      console.log(
        `Set: ${wait ? `once it happens (it waits for ${waitWords(wait.on)}), else at ` : 'at '}${when(at)} (in ${fromNow(at - now)}) the owner gets your note in their Inbox, from this session; ` +
          'this session is not woken, since Vitrine does not run it. End your turn saying what you wait for and that the owner will pass it on. ' +
          `vitrine wake --cancel ${id} takes it back.`,
      );
      return;
    }
    // What the wake will read again: the context now, the cache's lifetime, the model.
    const cwd = getSession(db, sid)?.cwd ?? hosted.cwd;
    const transcript = locateTranscript(sid, cwd);
    const context = readContext(transcript);
    // The transcript's own end first: the indexer may not have read this turn yet.
    const cache =
      transcriptCache(transcript) ?? sessionCaches(db, [sid], [sid], now).get(sid) ?? null;
    const lifetimeMs = cache && cache.lifetimeMs > 0 ? cache.lifetimeMs : null;
    const threshold = settings.coldSendAt ?? 500_000;
    const ruleOn = settings.coldSendWarn ?? true;
    const plan = wakePlan({
      delayMs: at - now,
      tokens: context?.tokens ?? null,
      lifetimeMs,
      cold: { on: ruleOn, overTokens: threshold },
      asked,
      model: context?.model ?? null,
      spendUsd: limits.spendUsd,
    });
    if (plan.as === 'branch' && !transcript) {
      die(
        'refused: this session cannot be woken as a branch: its transcript is gone from this machine, so there is nothing to copy. Use --as same or --as fresh.',
        1,
      );
    }
    if (
      (plan.as === 'same' || plan.as === 'branch') &&
      !plan.warm &&
      plan.coldUsd !== null &&
      plan.coldUsd > limits.spendUsd
    ) {
      refusalExit(
        `${plan.as === 'branch' ? 'a branch of' : 'woken as it is,'} this session would read ${k(context?.tokens ?? 0)} tokens again, about ${usd(plan.coldUsd)} at list price, more than the ${usd(limits.spendUsd)} a wake-up may spend: use --as compacted or --as fresh`,
        'wakeSpendUsd',
        limits.spendUsd,
      );
    }
    const payload: WakePayload = {
      as: plan.as,
      by: plan.by,
      sleeps: plan.sleeps,
      tokens: context?.tokens ?? null,
      lifetimeMs,
      model: context?.model ?? null,
    };
    const lines: string[] = [];
    // When it is woken, in words, for the handoff.
    const due = wait
      ? `once this has happened: ${waitWords(wait.on)}; else on ${when(at)},`
      : `on ${when(at)}`;
    if (plan.as === 'compacted' || plan.as === 'fresh') {
      const given = await readStdin();
      if (given) {
        const wrong = checkHandoff(given);
        if (wrong) die(wrong, 1);
      }
      const dir = handoffDir(process.cwd(), settings.compactHandoffDir ?? '');
      if (plan.as === 'fresh') {
        if (given) payload.handoff = saveHandoff(dir, sid, given);
      } else {
        const focus = cleanNote(input.str('focus') ?? note).slice(0, 500);
        const already = openRequest(db, sid);
        if (already) {
          payload.compactRequest = already.id;
          payload.focus = already.focus;
          lines.push(
            `A compaction of this session is already scheduled (focus "${already.focus}"): the wake-up waits for it.`,
          );
        } else {
          const path = saveHandoff(dir, sid, handoffBody(given, id, due, note));
          const request = createRequest(db, sid, {
            focus,
            continueAfter: false,
            handoff: path,
            itemId: null,
            host: 'vitrine',
            target: hosted.id,
            tokens: context?.tokens ?? null,
            cwd: process.cwd(),
          });
          if (!request) die('a compaction of this session was scheduled meanwhile; try again', 1);
          const item = await addItem(db, sid, {
            kind: 'text',
            title: 'Handoff before compaction',
            caption: focus,
            section: 'Handoffs',
            src: path,
            meta: { source: path },
          });
          updateRequest(db, request.id, { itemId: item });
          payload.compactRequest = request.id;
          payload.focus = focus;
          payload.handoff = path;
          const args = [...selfCommand(), 'compact', '--run', request.id];
          const child = spawn(args[0] ?? 'vitrine', args.slice(1), {
            detached: true,
            stdio: 'ignore',
            env: process.env,
            cwd: process.cwd(),
          });
          child.unref();
          lines.push(`Handoff saved: ${path}${given ? '' : ' (your note alone)'}`);
        }
      }
    }
    createWake(
      db,
      { id, action: 'wake', hostedId: hosted.id, sessionId: sid, at, note, chain, payload, wait },
      now,
    );
    const whose = plan.as === 'branch' ? 'The branch gets' : 'You get';
    console.log(
      [
        ...(wait
          ? [
              `Wake-up ${id} waits for ${waitWords(wait.on)}, until ${when(at)} (${fromNow(at - now)} at most), ${AS_WORDS[plan.as]}. Now: ${saidLine(wait.said ?? '')}.`,
              `Vitrine looks by itself, no model running. ${whose} your note once it has happened, with what was seen, or at that last moment, told that it did not.`,
              'End your turn now, saying in one line what you wait for.',
            ]
          : [
              `Wake-up ${id} set for ${when(at)} (in ${fromNow(at - now)}), ${AS_WORDS[plan.as]}. ${whose} your note then, marked as your own wake-up.`,
              'End your turn now, saying in one line what you wait for and when you will be back.',
            ]),
        ...contextLines(plan, {
          tokens: context?.tokens ?? null,
          lifetimeMs,
          model: context?.model ?? null,
          at,
          threshold,
          ruleOn,
          waits: wait !== null,
          ...(plan.as === 'branch' ? { place: branchPlace(db, sid) } : {}),
        }),
        ...lines,
        `Pending for this session${today.shared ? ' and those joined to it by a wake-up in a branch' : ''}: ${pending + 1} of ${limits.pendingPerSession}. Chain: ${chain} of ${limits.chainMax}. vitrine wake --cancel ${id} takes it back.`,
      ].join('\n'),
    );
  } finally {
    db.sqlite.close();
  }
}

// ------------------------------------------------------------------ list, cancel

function line(row: ScheduleRow, now: number, title?: string | null): string {
  const p = wakePayload(row);
  const at = row.nextAt ?? Number(row.rule);
  const state =
    row.state === 'held'
      ? `held: ${row.why ?? ''}`
      : row.state === 'queued'
        ? `due, rides on the next prompt (${row.why ?? ''})`
        : at <= now
          ? `due${row.why ? `, waiting: ${row.why}` : ''}`
          : `in ${fromNow(at - now)}`;
  const how =
    row.action === 'notify' ? 'to the owner' : `${AS_WORDS[p.as]}${p.sleeps ? ', sleeps' : ''}`;
  const wait = readWait(row);
  const time = !wait
    ? when(at)
    : wait.result
      ? `waited for ${waitWords(wait.on)}: ${saidLine(wait.result.said, 200)}`
      : `waits for ${waitWords(wait.on)}, until ${when(wait.by)}; ${wait.trouble ? 'the last look failed' : 'last look'}: ${saidLine(wait.said ?? '', 200)}`;
  return `${row.id}  ${time} (${state})  ${how}  chain ${row.chain}${title ? `  [${title}]` : ''}  "${row.note ?? ''}"`;
}

function list(input: Input): void {
  const db = open();
  try {
    const now = Date.now();
    let rows: ScheduleRow[];
    // Every session's, the owner's notes for sessions not hosted included.
    if (input.flag('all')) rows = openWakes(db, null);
    else {
      const sid = sessionId(input, 'wake --list');
      const where = hostedOf(db, sid);
      rows = 'row' in where ? openWakes(db, [where.row.id]) : openWakesOf(db, sid);
    }
    if (input.flag('json')) {
      console.log(
        JSON.stringify(
          rows.map((r) => ({ ...wakeView(r), hostedId: r.targetId, sessionId: r.sessionId })),
          null,
          2,
        ),
      );
      return;
    }
    if (rows.length === 0) {
      console.log(
        input.flag('all') ? 'no wake-ups pending' : 'no wake-ups pending for this session',
      );
      return;
    }
    for (const r of rows) {
      const title =
        input.flag('all') && r.targetId ? (getHosted(db, r.targetId)?.title ?? r.targetId) : null;
      console.log(line(r, now, title));
    }
  } finally {
    db.sqlite.close();
  }
}

/** What a cancelled wake-up was to come for. */
function was(row: ScheduleRow): string {
  const wait = readWait(row);
  return wait
    ? `waited for ${waitWords(wait.on)}`
    : `was due ${when(row.nextAt ?? Number(row.rule))}`;
}

function cancel(input: Input): void {
  const sid = sessionId(input);
  const ref = input.str('cancel') ?? '';
  const db = open();
  try {
    const where = hostedOf(db, sid);
    const mine = 'row' in where ? openWakes(db, [where.row.id]) : openWakesOf(db, sid);
    const chosen = ref === 'all' ? mine : [findWake(mine, ref)];
    if (chosen.length === 0) {
      console.log('nothing to cancel: no wake-up pending for this session');
      return;
    }
    for (const row of chosen) {
      if (row === 'none')
        die(`no wake-up ${ref} pending for this session (vitrine wake --list)`, 1);
      if (row === 'many') die(`${ref} names more than one wake-up: give more of its id`, 1);
      if (!cancelEntry(db, row.id, 'session', 'session')) continue;
      // Its compaction, when it has not started, goes with it.
      const p = wakePayload(row);
      if (
        p.compactRequest &&
        moveRequest(db, p.compactRequest, 'waiting', { state: 'cancelled', reason: 'cancelled' })
      ) {
        console.log('its compaction, not started yet, is cancelled too');
      }
      console.log(`cancelled ${row.id} (${was(row)}): "${row.note ?? ''}"`);
    }
  } finally {
    db.sqlite.close();
  }
}

async function wake(input: Input): Promise<void> {
  if (input.str('cancel') !== undefined) return cancel(input);
  if (input.flag('list')) return list(input);
  if (input.str('when-exit') !== undefined) {
    die(
      'a check command has a command of its own, since vitrine wake never stops at a permission prompt: ' +
        'vitrine wake-check "<command>" "<note>" [--every 2m] [--by 6h]',
      1,
    );
  }
  return set(input);
}

const wakeCheck = (input: Input): Promise<void> => set(input, input.str('command') ?? '');

/** The options both commands share: the last moment, how to wake, what the summary keeps. */
const SHARED: NonNullable<CommandSpec['options']> = [
  {
    name: 'as',
    type: 'string',
    choices: ['same', 'compacted', 'fresh', 'branch'],
    help: 'how to wake: as it is, compacted first, as a fresh session, or as a branch of this one (default: by the context)',
  },
  {
    name: 'focus',
    type: 'string',
    help: 'with --as compacted: what the summary should keep (default: the note)',
  },
  {
    name: 'remind-owner',
    type: 'boolean',
    help: 'in a session Vitrine does not run: the note goes to the owner’s Inbox at the time',
  },
  {
    name: 'by',
    type: 'string',
    metavar: 'WHEN',
    help: 'the last moment of a wait for something (6h, "tomorrow 9:00"; default 12h, at most 7 days): you are woken then anyway, told it did not happen',
  },
];

export const WAKE: CommandSpec[] = [
  {
    name: 'wake',
    group: 'run',
    summary: 'Be woken later with a note to yourself: at a time, or when something has happened',
    details: [
      'For a wait of more than about ten minutes: a CI run or deploy, a review, another session, ' +
        'a limit that resets at a known time, a later check the owner asked for. Wait for the ' +
        'thing itself where you can (--when-pr, --when-run, --when-file, --when-session, or a ' +
        'check command with vitrine wake-check): Vitrine looks, no model runs meanwhile, and ' +
        'you are woken when it has happened, or at the last moment (--by) and told it did not. ' +
        'A time (--in, --at) is for what nothing can look at. Not for polling, waiting on the owner, waits under ten minutes or repeating jobs; ' +
        'not from a subagent. After setting it, end your turn saying what you wait for.',
      'At the time Vitrine types your note into this session, marked as your own wake-up (never ' +
        'as the owner’s, and carrying no approval of theirs), waking it first if it sleeps. A ' +
        'session working, waiting on the owner or holding their draft is not interrupted: the ' +
        'note waits for it, or rides on its next prompt.',
      'The answer says how large your context is, whether the prompt cache will still be alive ' +
        'then and what the wake reads again. --as chooses how it wakes: same (as it is), ' +
        'compacted (compacted once this turn ends, your note kept in the handoff, a handoff on ' +
        'standard input keeping more), fresh (a new session in this folder gets the note, the ' +
        'handoff and the card), branch (a copy of this session made at the time, a session of its ' +
        'own, gets the note and does the work; this one is not woken and does not grow, whatever ' +
        'it does then). Without --as: as it is, unless the context is over the ' +
        'costly-send threshold (Settings, Sessions) and the cache will be gone by then, when it ' +
        'is compacted first. A wake inside the cache’s life keeps the session up; a later one ' +
        'puts it to sleep when the turn ends.',
      'Caps (Settings, Scheduling; only the owner changes them): pending per session, per ' +
        'session and per day, wake-ups in a row with no word from the owner, the shortest delay, ' +
        'the furthest date, spend per wake-up and per day at list price. A wait counts once, ' +
        'however long. A session Vitrine does ' +
        'not run cannot be woken: --remind-owner passes the note to the owner’s Inbox at the time.',
      'Exit status: 0 set, 2 refused by a cap or the switch (the answer names the setting), 3 not ' +
        'a session Vitrine runs, 4 nothing set since it has happened already (go on), 1 ' +
        'anything else.',
    ],
    session: true,
    args: [{ name: 'note', count: '*', help: 'what to do when woken, as a sentence for yourself' }],
    options: [
      {
        name: 'in',
        type: 'string',
        metavar: 'DURATION',
        help: 'how long from now: 45m, 2h, 1d, 1h30m',
      },
      {
        name: 'at',
        type: 'string',
        metavar: 'WHEN',
        help: 'a time: 14:00, "tomorrow 9:00", "fri 14:30", "17 dec 10:00", "2026-12-17 09:00"',
      },
      {
        name: 'when-pr',
        type: 'string',
        metavar: 'N',
        help: 'when the pull request’s checks have ended; with a word before the note: checks, merged, comment. A branch’s name for its checks',
      },
      {
        name: 'when-run',
        type: 'string',
        metavar: 'ID',
        help: 'when this CI run (a GitLab pipeline) has ended',
      },
      {
        name: 'when-file',
        type: 'string',
        metavar: 'PATH',
        help: 'when the file appears, or changes if it is there: in this session’s folder or worktree',
      },
      {
        name: 'when-session',
        type: 'string',
        metavar: 'ID',
        help: 'when another session rests; with a word before the note: idle, ended, waiting (it asks a question)',
      },
      {
        name: 'when-exit',
        type: 'string',
        metavar: 'COMMAND',
        help: 'when a command exits 0: that is vitrine wake-check',
      },
      ...SHARED,
      { name: 'list', type: 'boolean', help: 'this session’s wake-ups pending' },
      { name: 'all', type: 'boolean', help: 'with --list: every session’s' },
      { name: 'json', type: 'boolean', help: 'with --list: as JSON' },
      {
        name: 'cancel',
        type: 'string',
        metavar: 'ID',
        help: 'take back a wake-up (its id, or all)',
      },
    ],
    examples: [
      'vitrine wake --in 2h "Check whether the deploy of PR 412 finished; if green, run the smoke check"',
      'vitrine wake --at "tomorrow 9:00" "The API limit has reset: rerun the import"',
      'vitrine wake --when-pr 412 "Read the failed checks and fix them; if green, ask for a review"',
      'vitrine wake --when-pr 412 merged --by 2d "Deploy it and run the smoke check"',
      'vitrine wake --when-session 3f2a9c1d "Read what it found and go on with the import"',
      `vitrine wake --in 3h --as compacted "Review comments on PR 412" <<'END_HANDOFF'\n# Handoff ...\nEND_HANDOFF`,
      'vitrine wake --at 18:00 --as branch "Check the nightly import and write down what failed"',
      'vitrine wake --list',
      'vitrine wake --cancel w-3f2a9c1d',
    ],
    run: wake,
  },
  {
    name: 'wake-check',
    group: 'run',
    summary: 'Be woken with a note to yourself once a command exits 0',
    details: [
      'Vitrine runs the command by itself in this session’s folder, with /bin/sh, no profile, a ' +
        'short environment and this session’s PATH, at most 20 seconds at a time: about every ' +
        'minute (--every, at least 30s), less often the longer it takes, down to every five ' +
        'minutes. It exits 0 once what you wait for is there, and its last lines come with your ' +
        'note. It should look and change nothing. No model runs meanwhile.',
      'The first run is now: a command that cannot run is refused, one that exits 0 already sets ' +
        'nothing. Refused too: what Vitrine never runs by itself (Settings, Sessions), Claude, ' +
        'and heavy work, which waits for the heavy slot.',
      'It asks for permission as any command you run does. Everything else, --list and --cancel ' +
        'too, is vitrine wake’s.',
    ],
    session: true,
    args: [
      { name: 'command', help: 'the check, in quotes: one line for /bin/sh' },
      { name: 'note', count: '*', help: 'what to do when woken, as a sentence for yourself' },
    ],
    options: [
      {
        name: 'every',
        type: 'string',
        metavar: 'DURATION',
        help: 'how often to run it at first: 30s, 2m (default 1m)',
      },
      ...SHARED,
    ],
    examples: [
      'vitrine wake-check "curl -fsS https://staging.example.com/health" "Run the smoke check"',
      'vitrine wake-check "test -s out/report.csv" --every 2m --by 6h "Read the report and post it"',
    ],
    run: wakeCheck,
  },
];
