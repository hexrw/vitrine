// What a long-living session's look backs and its score are made from (docs/long-living.md, "Looking
// back" and "The score"): the commands that count as a deploy, when a look back is due, and the hour of
// the daily digest. The events are src/core/long/facts.ts.

/** Commands known to deploy or publish, as src/core/slot-config.ts writes a command. */
export const DEPLOY_COMMANDS: readonly RegExp[] = [
  /^(npm|pnpm|yarn|bun|cargo|poetry|uv) publish\b/,
  /^(gh|glab) release create\b/,
  /^(wrangler|fly|flyctl|firebase|netlify|serverless|sls|cdk) (pages )?deploy\b/,
  /^vercel\b.* --prod\b/,
  /^(kubectl|terraform|tofu|pulumi) (apply|up)\b/,
  /^helm (install|upgrade)\b/,
];

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Between two look backs, and how many in a day. */
export const LOOK_EVERY_MS = 3 * HOUR;
export const LOOKS_PER_DAY = 4;
/** A working day ends here, in minutes of the computer's own day: 22:00. */
export const DAY_END = 22 * 60;
/** The day's look back is still made this long after its end, once the session is idle. */
export const DAY_LATE_MS = 12 * HOUR;
/** What a look back may teach: lessons written and counted again, together. */
export const LOOK_LESSONS = 3;
/** Events one look back shows; the older ones are only counted. */
export const LOOK_EVENTS = 12;

/** Seen this often, a lesson's words have not been enough: the digest offers it for every session. */
export const SUGGEST_FROM = 3;

/** `08:00` as minutes of the day; null for none, or for what is no time. */
export function minuteOf(text: string | null | undefined): number | null {
  const m = /^\s*([01]?\d|2[0-3]):([0-5]\d)\s*$/.exec(text ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** The last time the clock showed this minute of the day, now included. */
export function lastTimeAt(minute: number, now: number): number {
  const d = new Date(now);
  const at = (day: number) => new Date(d.getFullYear(), d.getMonth(), day, 0, minute).getTime();
  const today = at(d.getDate());
  return today <= now ? today : at(d.getDate() - 1);
}
