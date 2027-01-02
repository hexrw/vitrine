// The words of the Usage page, the heavy-use mark on sessions and its notice, and the usage line of
// the Activity panel (docs/usage.md). Cost is always "at list price": what the Claude API charges
// per token, which on a Claude plan is not what anyone pays. A setting's own name and description
// are in src/shared/settings-registry.ts.
import { modelName } from './usage';

export const USAGE = {
  title: 'Usage',
  listPrice: 'at list price',
  listPriceNote: (checked: string) =>
    `List price is what the Claude API charges per token (prices of ${checked}). On a Claude plan it is a measure of use, not what you pay.`,
  tokensOnly: 'Tokens only: cost is turned off in Settings.',
  range: 'Range',
  ranges: { today: 'Today', '7d': '7 days', '30d': '30 days', custom: 'Custom' },
  from: 'From',
  to: 'To',
  apply: 'Show',
  tokens: (n: string) => `${n} tokens`,
  // The headline figures.
  cost: 'Cost at list price',
  tokensTotal: 'Tokens',
  workNote: 'Working time, sessions and subagents added up',
  vsBefore: (days: number) => (days === 1 ? 'than the day before' : `than the ${days} days before`),
  more: (pct: number) => `${pct}% more`,
  /** From ten times on, where a percent would have four figures. */
  times: (n: number) => `${n}x more`,
  less: (pct: number) => `${pct}% less`,
  same: 'about the same',
  nothingBefore: 'nothing before',
  // The chart.
  perDay: 'Per day',
  perWeek: 'Per week',
  /** The chart's heading, which its choices finish: "Cost at list price per day, split by Model". */
  chartLabel: (what: string) => `${what}, split by`,
  average: (figure: string) => `${figure} a day on average`,
  /** The chart's key, which is its list too: a press draws only what is pressed. */
  onlyThis: 'Show only this in the chart',
  showAll: 'Show all',
  others: 'All others',
  moreParts: (n: number) => `${n} more`,
  openPart: (name: string) => `Open ${name}`,
  today: 'Today',
  rangeDays: (from: string, to: string) => (from === to ? from : `${from} to ${to}`),
  byModel: 'By model',
  sessionsTotal: 'Sessions',
  workTotal: 'Working time',
  subagentsPart: 'Subagents',
  weekOf: (day: string) => `Week of ${day}`,
  nothing: 'Nothing used in these days.',
  /** In place of every figure while no session has used anything yet. */
  nothingYet: 'What your sessions use shows here after the first one works.',
  loading: 'Loading the usage',
  // The calendar of a longer range.
  calendarTitle: 'Day by day',
  calendarDay: (day: string, figure: string, sessions: number | null) =>
    `${day}: ${figure}${sessions ? `, ${sessions === 1 ? '1 session' : `${sessions} sessions`}` : ''}`,
  calendarMost: (day: string, figure: string) => `Busiest: ${day}, ${figure}`,
  calendarLess: 'Less',
  calendarMore: 'More',
  // What drives cost.
  driversTitle: 'What the cost went on',
  drivers: {
    output: 'Output',
    cacheWrite: 'Cache writes',
    cacheRead: 'Cache reads',
    input: 'Input',
    webSearch: 'Web searches',
    subagents: 'Of all of it, subagents',
    rewriteNote: (pct: string) => `${pct} of them after the cache had expired`,
  },
  // The columns of what it went to.
  // Splits.
  splitTitle: 'Split by',
  splits: { project: 'Project', model: 'Model', kind: 'Kind' },
  noProject: 'No project',
  ownKind: 'Sessions themselves',
  // Top lists.
  topSessions: 'Most expensive sessions',
  topSessionsTokens: 'Sessions using the most',
  topAgents: 'Most expensive subagents',
  topAgentsTokens: 'Subagents using the most',
  agents: (n: number) => (n === 1 ? '1 subagent' : `${n} subagents`),
  ofSession: (name: string) => `in ${name}`,
  /**
   * A session removed for good (docs/sessions.md, "Removing for good"): named by its short id,
   * with no link, as it has no page; its usage still counts in every total.
   */
  removedSession: (shortId: string) => `Removed session ${shortId}`,
  removedNote: 'Removed for good; its usage is kept in the totals.',
  noSessions:
    'No session kept for these days: per-session usage goes after the retention set in Settings.',
  keptFrom: (day: string) =>
    `Sessions and subagents are kept from ${day}; earlier days are totals only.`,
  /** In place of a cost, where no model it is of has a price. */
  noPrice: 'no price known',
  /** Under a cost that leaves some models out (features/usage/unpriced-note.tsx). */
  noPriceFor: (models: readonly string[]) =>
    models.length === 1
      ? `No price known for ${models[0]}: its cost is not counted.`
      : `No price known for ${models.slice(0, -1).join(', ')} and ${models.at(-1)}: their cost is not counted.`,
  // One session's part of the page (?session=).
  sessionPart: 'This session',
  sessionBack: 'All sessions',
  sessionOwn: 'Its own conversation',
  sessionAgents: 'Its subagents',
  sessionModels: 'Models',
  sessionUsualMark: 'usual',
  sessionWhy: 'Why it costs this',
  sessionUsual: (usual: string, n: number, of: 'project' | 'all') =>
    `Usual: up to ${usual}. Three in four of the last ${n} sessions ${of === 'project' ? 'of its project' : 'of all projects'} cost less.`,
  sessionNoUsual: 'Too few earlier sessions to say what is usual.',
  sessionRate: (own: string, usual: string) =>
    `It has cost ${own} per working hour; usual is ${usual}.`,
  openSession: 'Open the session',
  // The heavy-use notice (the mark's words are HEAVY in glossary.ts).
  notice: {
    title: (factor: string) => `This session uses ${factor}`,
    agentTitle: (factor: string, kind: string) => `One of its subagents (${kind}) uses ${factor}`,
    figures: (cost: string, usual: string | null, n: number, of: 'project' | 'all') =>
      usual
        ? `${cost} at list price so far; usual is ${usual} (from ${n} earlier sessions ${of === 'project' ? 'of its project' : 'of all projects'}).`
        : `${cost} at list price so far.`,
    tokenFigures: (tokens: string) => `${tokens} tokens so far.`,
    link: 'See its usage',
    why: 'Why',
    label: 'Heavy use',
  },
  reasons: {
    subagent: (kind: string, label: string | null, share: string) =>
      `One ${kind} subagent${label ? ` (“${label}”)` : ''} used ${share} of it.`,
    rewrite: (share: string, tokens: string) =>
      `${share} went on writing its context to the cache again after the cache expired (${tokens} tokens): it waited longer than the cache lives.`,
    context: (tokens: string) =>
      `It works with a huge context: ${tokens} tokens read on each reply on average.`,
    loop: (replies: number, calls: number, hours: string) =>
      `It kept going: ${replies.toLocaleString('en-US')} replies and ${calls.toLocaleString('en-US')} tool calls over ${hours} of work.`,
    model: (share: string, model: string) =>
      `${share} of it ran on ${modelName(model)}, a dearer model.`,
    output: (share: string, tokens: string, cost: boolean) =>
      cost
        ? `${share} of the cost is output (${tokens} tokens).`
        : `Much of it is output (${tokens} tokens).`,
  },
  // The time table below (GET /api/usage).
  timeTitle: 'Working time and turns',
  timeGroup: 'Group',
  timeTooLong: (days: number) => `This table covers ${days} days at most: pick a shorter range.`,
  timeCaption: (by: string) => `Working time and turns ${by}; the column headers sort it`,
  timeAll: 'All',
  timePages: 'Pages of the table',
  /** Over why (features/errors/error-box.tsx), with Try again. */
  failed: 'The usage could not be loaded',
  // The Activity panel's Context group.
  soFar: 'Usage so far',
  soFarValue: (figure: string, tokens: string) => `${figure} · ${tokens} tokens`,
  subagentsValue: (n: number, figure: string) =>
    `${n} ${n === 1 ? 'subagent' : 'subagents'}, ${figure}`,
  // The plan's limits (GET /api/usage/limits; lib/plan-limits.ts): the Usage page's block, the
  // sidebar entry's mark and the heavy-use notice's line.
  limits: {
    /** The screen with every subscription, under Usage (/usage/limits), and the line to it. */
    title: 'Plan limits',
    intro:
      'How much of your Claude plan’s limits is used and when each resets, as Claude Code reports it.',
    windows: {
      fiveHour: '5-hour window',
      weekly: 'Weekly, all models',
      weeklyModel: (model: string) => `Weekly, ${model}`,
    },
    used: (pct: number) => `${pct}% used`,
    resetsIn: (left: string, at: string) => `resets in ${left} (${at})`,
    resetPassed: 'has reset since it was read',
    underMinute: 'under a minute',
    readNow: 'Read now',
    reading: 'Reading…',
    /** Under the summary: the last time Claude Code was asked, and the next it may be. */
    asked: (at: string, again: string | null) =>
      `Asked Claude Code at ${at}${again ? `; again from ${again}` : ''}`,
    loading: 'Reading the limits',
    failed: 'The limits could not be loaded',
    /** Where the other subscriptions come from. */
    from: {
      found: (path: string) =>
        `The other subscriptions are read from ${path}, which your account switcher keeps. Vitrine only reads it.`,
      named: (path: string) =>
        `The other subscriptions are read from ${path}, the accounts file set in Settings.`,
      problem: (path: string, why: string) => `${path} gave no other subscription: ${why}.`,
      none: 'This is the subscription Claude Code is logged in as. Others appear once their limits were read while it was logged in as them, or from the file of an account switcher Vitrine knows.',
      kept: 'Each was read while Claude Code was logged in as it, and keeps its last figures.',
      settings: 'Settings',
      guide: 'How it works',
    },
    /** Cards from a switcher's file only: no read has said which account is in use. */
    activeUnknown: 'Which one Claude Code is logged in as is not known yet. Press Read now to ask.',
    lastFailed: 'The last read failed; these are the figures from before it.',
    tones: { normal: 'normal', warning: 'near the limit', critical: 'limit reached' },
    state: {
      notYet: 'Not known yet. Press Read now to ask Claude Code.',
      notSubscription:
        'This login is not a Claude subscription (an API key or a cloud provider): there are no plan limits to show.',
      noLogin: 'Claude Code is not logged in on this machine, so it cannot read the plan’s limits.',
      unsupported: 'This version of Claude Code does not report the plan’s limits.',
      unavailable:
        'Claude Code could not read the plan’s limits just now. Try Read now in a few minutes.',
      none: 'Claude Code reports no limits for this plan.',
      off: 'Reading plan limits is turned off in Settings, Usage.',
    },
    /** The mark on a window's bar. */
    even: (pct: number) => `an even use would stand at ${pct}%`,
    /** What the mark is, said once over the cards. */
    evenKey: 'Where an even use would stand now',
    /** Over everything: the subscription Claude Code is logged in as, and how it stands. */
    inUse: {
      now: (name: string) => `Claude Code uses ${name}`,
      before: (name: string) => `Claude Code last used ${name}`,
      fiveHour: (pct: number) => `5-hour window ${pct}%`,
      week: (pct: number) => `week ${pct}%`,
    },
    /** A window's name where there is little room. */
    short: { fiveHour: '5 hours', week: 'Week' },
    held: (until: string | null) =>
      `Routines, wake-ups and sessions that other sessions start wait ${until ? `until ${until}` : 'until the plan has room'}, so that the rest stays yours. How much is in Settings, Scheduling.`,
    summary: (label: string, pct: number) => `Your plan: ${label} at ${pct}%`,
    accounts: {
      unknown: 'Unknown account',
      fromClaude: (ago: string) => `Read ${ago} by Claude Code`,
      fromFile: (ago: string) => `From the account switcher’s file, ${ago}`,
      forget: 'Forget',
      forgetLabel: (name: string) => `Forget the limits of ${name}`,
      forgetFailed: 'Could not forget this account. Try again.',
      // The confirmation before Forget drops another account's reading.
      forgetTitle: (name: string) => `Forget the limits of ${name}?`,
      forgetQuestion: (name: string) =>
        `Its last reading is dropped now. It comes back the next time ${name} is the active account.`,
      forgetCancel: 'Cancel',
    },
  },
} as const;
