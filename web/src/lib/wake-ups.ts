// A session's wake-ups as the pages say them (docs/scheduling.md): the mark on its row and bar
// ("Wakes 14:00", what the wake will re-read and cost), its state when due and not delivered, the
// Scheduled block's lines, the menus' entries. Plain data, no DOM. Words: WAKE_UP in
// glossary-terminal.ts.
import type { HostedSession, WakeUpView } from '@shared/types';
import { ago, clockTime, stamp, tokensWords } from './format';
import { WAKE_UP } from './glossary-terminal';

/** The wake-ups a session has pending, soonest first; none when the server sends none. */
export const wakeUpsOf = (s: Pick<HostedSession, 'wakeUps'>): WakeUpView[] =>
  [...(s.wakeUps ?? [])].sort((a, b) => a.at - b.at);

/** The next one: what its row, bar and menus speak of. */
export const nextWakeUp = (s: Pick<HostedSession, 'wakeUps'>): WakeUpView | null =>
  wakeUpsOf(s)[0] ?? null;

/** $0.42, $3.30; under a cent "<$0.01". */
export const usd = (n: number): string => (n > 0 && n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`);

/** In 2 h, in 45 min, in 3 d; "now" once due. */
export function inWords(at: number, now: number): string {
  const m = Math.round((at - now) / 60_000);
  if (m <= 0) return 'now';
  if (m < 60) return `in ${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `in ${h} h`;
  return `in ${Math.round(h / 24)} d`;
}

/** The time, with its day when not today: "14:00", "Dec 17, 9:00 AM". */
export const whenWords = (at: number, now: number, locale?: string): string =>
  new Date(at).toDateString() === new Date(now).toDateString()
    ? clockTime(at, locale)
    : stamp(at, now, locale);

/** What the wake will read again, short ("re-reads 420k ($1.70)", "compacts first"); null when unknown. */
export function costShort(w: WakeUpView): string | null {
  if (w.as === 'fresh') return WAKE_UP.fresh;
  if (w.as === 'start') return WAKE_UP.as.start ?? null;
  const f = w.forecast;
  if (w.as === 'compacted' && (!f || f.tokens === null)) return WAKE_UP.compactsFirst;
  if (!f || f.tokens === null) return null;
  if (f.warm) return WAKE_UP.warm;
  const tokens = tokensWords(f.tokens);
  return f.usd !== null ? WAKE_UP.rereadsCost(tokens, usd(f.usd)) : WAKE_UP.rereads(tokens);
}

/** The same in a sentence, for the tooltip and the page. */
export function costSentence(w: WakeUpView): string | null {
  if (w.as === 'fresh') return WAKE_UP.freshCost;
  if (w.as === 'start') return WAKE_UP.startCost;
  if (w.as === 'branch') {
    return [WAKE_UP.branchCost, rereadSentence(w)].filter(Boolean).join(' ');
  }
  return rereadSentence(w);
}

function rereadSentence(w: WakeUpView): string | null {
  const f = w.forecast;
  if (w.as === 'compacted' && (!f || f.tokens === null)) return WAKE_UP.compactCost;
  if (!f || f.tokens === null) return null;
  if (f.warm) return WAKE_UP.warmCost;
  const cost = f.usd === null ? null : f.usd < 0.01 ? WAKE_UP.underCent : WAKE_UP.about(usd(f.usd));
  return WAKE_UP.coldCost(tokensWords(f.tokens), cost);
}

/** Its state when it is not simply pending: due and waiting, riding on the next prompt, held. */
export function stateWords(w: WakeUpView, now: number, schedulerOn = true): string | null {
  const why =
    w.as === 'branch' && w.why === 'failed'
      ? WAKE_UP.branchFailed
      : (w.why && WAKE_UP.why[w.why]) || w.why || '';
  if (w.state === 'held') return WAKE_UP.held(why);
  if (w.why === 'plan-share') {
    return WAKE_UP.dueHeld(w.heldUntil ? whenWords(w.heldUntil, now) : null);
  }
  if (w.state === 'queued') return w.why === 'working' ? WAKE_UP.dueWorking : WAKE_UP.dueWaiting;
  if (w.at <= now) return w.why ? WAKE_UP.dueWaits(why) : WAKE_UP.due;
  if (!schedulerOn) return WAKE_UP.paused;
  return null;
}

/**
 * A wake-up of the session's that is due or held, in words with its note, as its row's second line
 * says it; null while none is.
 */
export function dueWakeUp(s: Pick<HostedSession, 'wakeUps'>, now: number): string | null {
  const due = wakeUpsOf(s).find((w) => w.state === 'held' || w.at <= now || w.limit);
  // One after a plan limit says so all the while: it stopped, and when it goes on.
  if (due?.limit) {
    return [
      due.at > now ? null : WAKE_UP.limit.stopped,
      stateWords(due, now) ?? WAKE_UP.limit.row(whenWords(due.at, now)),
    ]
      .filter(Boolean)
      .join('. ');
  }
  return due ? [stateWords(due, now), due.note].filter(Boolean).join(': ') : null;
}

/** "Stopped by the plan limit; carries on at 15:01", where there is room for it. */
export const limitWords = (w: Pick<WakeUpView, 'at'>, now: number): string =>
  WAKE_UP.limit.carriesOn(whenWords(w.at, now));

/** What its buttons and menu entries are called: Wake now and Cancel, by what the wake-up does. */
export function wakeUpActs(
  w: WakeUpView,
  now: number,
): { now: string; note: string; cancel: string } {
  if (w.limit) {
    const { limit } = WAKE_UP;
    return { now: limit.now, note: limit.nowNote, cancel: limit.cancel };
  }
  if (w.as === 'start') {
    return { now: WAKE_UP.startNow, note: WAKE_UP.startNowNote, cancel: WAKE_UP.startCancel };
  }
  return {
    now: WAKE_UP.wakeNow,
    note: w.as === 'branch' ? WAKE_UP.wakeBranchNote : WAKE_UP.wakeNowNote,
    cancel: stillWaits(w, now) ? WAKE_UP.cancelWait : WAKE_UP.cancel(whenWords(w.at, now)),
  };
}

/** Whether it still waits for something to happen, and is not due yet. */
export const stillWaits = (w: WakeUpView, now: number): boolean =>
  !!w.waits && !w.waits.result && w.state === 'active' && w.at > now;

/** "Waits for the checks of pull request 12, until 03:00"; null for one with a time, or due. */
export const waitWords = (w: WakeUpView, now: number, locale?: string): string | null =>
  w.waits && stillWaits(w, now)
    ? WAKE_UP.waitsFor(w.waits.for, whenWords(w.waits.until, now, locale))
    : null;

/**
 * What a session waits for, as its row's second line says it: the first of its waits, else when it
 * wakes. A session it asked to have started is not its own to wait for.
 */
export function waitsLine(s: Pick<HostedSession, 'wakeUps'>, now: number): string | null {
  const all = wakeUpsOf(s);
  const waits = all.find((w) => stillWaits(w, now));
  if (waits) return waitWords(waits, now);
  const next = all.find((w) => w.state === 'active' && w.at > now && w.as !== 'start' && !w.limit);
  return next ? WAKE_UP.wakes(whenWords(next.at, now)) : null;
}

/** What the last look saw, with when; a command's last lines stay on lines of their own. */
export function lastLook(w: WakeUpView, now: number): string | null {
  const { waits } = w;
  if (!waits?.said || waits.lookedAt === null) return null;
  const words = waits.trouble ? WAKE_UP.lookFailed : WAKE_UP.lastLook;
  return words(ago(waits.lookedAt, now), waits.said);
}

/** What Wake now did. */
export const wokenWords = (w: Pick<WakeUpView, 'as'>): string =>
  w.as === 'branch' ? WAKE_UP.wokenBranch : w.as === 'start' ? WAKE_UP.started : WAKE_UP.woken;

export interface WakeUpMark {
  /** Shown on the row: the time, short. */
  short: string;
  /** Its tooltip and accessible name: when, how, the note, what it re-reads, its state. */
  label: string;
  /** Shown beside it in the bar: what it re-reads, short. */
  cost: string | null;
  /** Due and not delivered, or held: drawn with the warning tone. */
  attention: boolean;
}

/** The mark of a session's next wake-up; null when it has none. */
export function wakeUpMark(
  s: Pick<HostedSession, 'wakeUps'>,
  now: number,
  locale?: string,
): WakeUpMark | null {
  const w = nextWakeUp(s);
  if (!w) return null;
  const when = whenWords(w.at, now, locale);
  const state = stateWords(w, now);
  const more = wakeUpsOf(s).length - 1;
  const waits = stillWaits(w, now);
  const how = WAKE_UP.as[w.as] ?? WAKE_UP.as.same ?? '';
  const label = [
    state,
    w.limit
      ? WAKE_UP.limit.detail({
          stopped: whenWords(w.limit.stoppedAt, now, locale),
          when,
          in: inWords(w.at, now),
          cost: costSentence(w),
        })
      : w.waits && waits
        ? WAKE_UP.waitDetail({ what: w.waits.for, when, note: w.note, how, cost: costSentence(w) })
        : WAKE_UP.detail({
            when,
            in: inWords(w.at, now),
            note: w.note,
            how,
            cost: costSentence(w),
          }),
    more > 0 ? WAKE_UP.more(more) : null,
  ]
    .filter(Boolean)
    .join(' ');
  return {
    short: state && w.at <= now ? WAKE_UP.due : waits ? WAKE_UP.waitShort(when) : when,
    label,
    cost: costShort(w),
    attention: state !== null && (w.state !== 'active' || w.at <= now),
  };
}

/**
 * A prompt that is a wake-up's, as the chat draws it: its words without the marker, and when it
 * was asked for and due; null for any other prompt. The marker: src/core/schedule.ts, wakeMarker.
 */
export function wakeUpPrompt(
  text: string,
): { asked: string; due: string; note: string; limit: boolean } | null {
  const found =
    /^\s*\[Vitrine wake-up w-[0-9a-f]{8} · ([^\]]*?) at (\d{2}:\d{2}) · due (\d{2}:\d{2})\]\s*/.exec(
      text,
    );
  if (!found) return null;
  return {
    asked: found[2] ?? '',
    due: found[3] ?? '',
    note: text.slice(found[0].length),
    // Made by Vitrine after a plan limit: `asked` is then when the limit stopped it.
    limit: (found[1] ?? '').startsWith('made by Vitrine'),
  };
}
