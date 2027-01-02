# Usage

See what sessions cost and how much of your plan is left, and spend less. How to, step by step, and what to do when it does not work: [Usage and cost](../guide/usage/usage-and-cost.md), [Plan limits and several accounts](../guide/usage/plan-limits.md), [Keep costs down](../guide/usage/keep-costs-down.md).

## How it works

What Vitrine keeps of the owner's Claude usage, how it prices it, how it notices a session (or one subagent) that uses far more than the owner's sessions usually do, and how much of the plan's limits is used. The code: `src/core/prices.ts` (the price table), `extract.ts` (what a transcript says), `history.ts` (what is stored), `spend.ts` (reading it back, priced), `usage-tail.ts` (a working session's unread end), `heavy.ts` (the flag), `src/core/agent/limits.ts` and `src/server/limits.ts` (the plan's limits), `src/shared/plan-forecast.ts` (when they run out), `src/server/usage-routes.ts`, the Usage page in `web/src/features/usage/`.

## What is collected, and from where

Everything comes from Claude Code's transcripts (`<claude dir>/projects/**/<session>.jsonl` and each subagent's `subagents/agent-<id>.jsonl`), read by the indexer as it reads the rest of a session's activity ([data-and-sync.md](data-and-sync.md)). Per reply (an assistant line; the lines of one reply share its message id and count once):

| Field | Kept as |
|---|---|
| `message.model` | the model; `<synthetic>` replies Claude Code wrote itself are left out |
| `usage.input_tokens`, `output_tokens`, `cache_read_input_tokens` | input (neither read from nor written to the cache), output, cache reads |
| `usage.cache_creation.ephemeral_5m_input_tokens`, `ephemeral_1h_input_tokens` | cache writes by lifetime; a line that does not split them counts its `cache_creation_input_tokens` as five-minute writes |
| `usage.server_tool_use.web_search_requests` | web searches (web fetches cost nothing beyond their tokens) |
| `usage.speed` (`fast`), `usage.inference_geo` (`us`) | the rate: fast mode and US-only inference are priced higher |
| the line's time | the local day; the gap since the transcript's previous reply, to tell cache writes made after the cache had expired |
| `tool_use` blocks | tool calls |
| the transcript's timeline | working time (below) |
| `agent-<id>.meta.json` | a subagent's kind (`agentType`; for an agent team's member, whose `agentType` is its name, `spawnedAgentType`), its description (or name) and the Agent call that started it (`toolUseId`) |

**Working time** is the time Claude was busy, not wall time: between two lines of a transcript the time counts when the later line is something Claude produced (a reply, a tool's result), never while it waited for the owner (a new prompt, a question, a permission prompt). Each transcript counts its own, so a session's figure with its subagents (`workMs` in `SpendTotals`) adds parallel subagents up. Each stretch counts on the local day it falls in, split at midnight, and on the model of the transcript's latest reply.

**Cache writes after the cache expired** (`cache_rewrite`): the cache writes of a reply that came longer after the transcript's previous reply than the lifetime that reply's writes had (an hour when it wrote one-hour entries, else five minutes). That is the context written again because the cache had gone: a session left waiting past its cache's life, or a subagent whose tools ran longer than five minutes. It is measured from line times, so it is close, not exact.

Claude Code also writes `cost-state` lines (its own cost estimate per process) and, on a reply a limit refused, `quotaLimits` (which window, when it resets). The first is not used: it is per process and resets with `/clear`. The second is how a session a limit stopped is known ([scheduling.md](scheduling.md#after-a-plan-limit)).

## What is stored

| Table | Holds | Kept |
|---|---|---|
| `usage_history` | per session, subagent (`''` for the session's own conversation), local day, model and rate: replies, tokens by kind, cache writes after expiry, web searches, tool calls, working time | `usageSessionKeepDays` (365) |
| `usage_agents` | each subagent: kind, label, starting call, start | with its session's rows |
| `usage_daily` | the same added up per day, project, kind (`''` or the subagent kind) and model and rate, with the sessions counted | `usageDayKeepDays` (for good) |
| `usage_flags` | the heavy-use flags: the highest step told, and the last check's factor, cost and usual | with its session's rows |

Tokens only, never dollars: the price table prices them when they are read, so a corrected table reprices all of history.

- **Filled by the indexer.** Each piece of a transcript it reads adds its spending in the same transaction as the rest of the activity, so a piece counts once or not at all; reading a transcript again changes nothing. A transcript read again from the start (a parser version bump, a file replaced) first takes its session's rows away and fills them again.
- **Survives the transcripts.** When the transcript of a session is gone (Claude Code removes them after `cleanupPeriodDays`, 30 by default), a parser bump leaves its history alone: there is nothing to read it again from. The activity tables are cleared as before.
- **The day totals** of every day a write touched are worked out again from the per-session rows. Once per-session rows are past `usageSessionKeepDays` they go (hourly), and their days keep the totals they had.
- **Backfill.** Migration 21 (user_version 21) seeded `usage_history` from what `activity_usage` and `activity_days` held: subagents together as agent `'*'`, cache writes as five-minute ones, working time in rows of no model. `PARSER_VERSION` 5 then has the indexer read every transcript again, in the background, a bounded step at a time (4 MB or 40 ms, then a pause), only while a page is open; sessions whose transcripts are gone keep the seeded rows.

## Prices

`src/core/prices.ts` holds one row per model: base input and output per million tokens, the cache-hit share (0.1 of input on most models; 0.05 on Claude Opus and Sonnet 5.5 and 5.6; 0.025 on Fable and Mythos 5.1 and 5.2), fast mode's prices and long-prompt prices where a model has them. Cache writes are 1.25 times input for five minutes and twice input for an hour; fast mode's prices take the cache multipliers on top; US-only inference is 1.1 times everything; a web search is a cent. Ids from clouds, dated snapshots and context tags (`us.anthropic.…`, `-20251001`, `[1m]`) find their model. A model the table does not know is counted and not priced (`unpriced`, in tokens): wherever a cost is shown, one line names it (`web/src/features/usage/unpriced-note.tsx`), and a figure of such models alone says "no price known", never $0.00. `tests/prices.test.ts` fails when `src/` names a model without a row.

Source: <https://platform.claude.com/docs/en/about-claude/pricing>, checked on the date in `PRICES_CHECKED`. To update: read the page, change or add the rows, move `PRICES_CHECKED`, and run `tests/prices.test.ts`, which checks each row's figures against the page's.

Cost is **at list price**: what the Claude API would charge for the tokens. On a Claude subscription it is a measure of use, not what was paid, and every screen says so. `usageShowCost` off shows tokens only. Not priced: batch discounts, partner clouds' own prices, code execution hours, data residency on clouds that price it themselves.

## The heavy-use flag

| | |
|---|---|
| Usual | the upper quartile of the costs it is compared with: three in four cost less |
| A session | its cost so far against the usual of the last 50 sessions of its project that started before it, within 60 days (all projects while its project has fewer than 10) |
| A subagent | its cost against the usual of the last 100 subagents of its kind before it, within 60 days |
| Minimum | nothing is compared with fewer than 10 earlier sessions or subagents |
| Floor | usual never counts as less than `usageFlagFloorUsd` (twice that for a subagent), so after a quiet stretch an ordinary session is not heavy |
| Steps | `usageFlag`: low 5, 10, 20 times usual; normal 3, 6, 12; high 2, 4, 8; off |

The check runs every minute while a page is open (`src/server/inbox-events.ts`), on sessions that run or did something in the last 15 minutes, from their stored history plus their transcripts' unread ends (`usage-tail.ts`, which follows each file from where the indexer stopped, at most its last 4 MB). The comparisons are worked out once per project and kind and hour and kept ten minutes. Reaching a step flags the session (or the subagent) in `usage_flags`. A sweep in which the session or any of its subagents reached a higher step raises the session's one Inbox notification (kind `heavy-use`, key `heavy-use:<session>:<day>`, so later steps the same day fold into it), built afresh from every flag of the session (`heavyNotice`): the session's own factor first when it is flagged, then how many of its subagents are, up to which factor, with the heaviest named in the body. Its severity is the highest step's (a notice at the first step, a warning above), so a subagent's lower step never lowers it and never hides the session's own. A sweep that finds the same steps raises nothing. A flag never goes back down.

| Flagged | Title |
|---|---|
| the session | Used 16x what your sessions usually do |
| the session and one subagent | Used 16x what your sessions usually do, and a subagent 4x usual |
| the session and ten subagents | Used 16x what your sessions usually do, and 10 of its subagents up to 6x usual |
| one subagent | A subagent used 6x what one like it usually does |
| three subagents | 3 subagents used up to 6x what ones like them usually do |

Why it costs what it does (`spendReasons`), most telling first: a subagent that spent a quarter or more of it; cache writes after the cache expired at 15% or more; a context of over 150,000 tokens per reply on average; a long run (400 replies, 300 tool calls or three hours of work); a model priced $40 or more per million output tokens for half of it; output as 60% or more of it.

Why the upper quartile and not the median: what sessions cost spreads widely (many short ones, a few that run for hours with dozens of subagents), so against the median every long session is several times usual and the flag fires on a fifth of them. Against the upper quartile it fires on the few that stand out from the long ones too. Replayed on a real history of a few hundred sessions, normal flagged about one session in twenty, every one among the ten most expensive of its hundred; the median at the same steps flagged one in five, some outside the twenty most expensive. Subagents get twice the floor because there are many, mostly small: with the session's floor, sessions that run many long subagents had most of them flagged.

To check the rule on an install's own history, `heavy.ts` exports `baselineOf` and `stepOf`; replay them over `usage_history` session by session, in the order sessions started.

## Plan limits

How much of the Claude plan's 5-hour window, its weekly limit and each model's weekly limit is used, and when each resets: what Claude Code's own `/usage` screen shows.

**Where they come from.** Claude Code's Agent SDK, which Vitrine already runs for the helper, the master agent, the reviewer and the routine form's reader (`src/core/agent/driver.ts`), has two sources, both read by `src/core/agent/limits.ts`:

| Source | Gives | When |
|---|---|---|
| The Query's usage method (`usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`, asked with `skipBehaviors: true`) | every window: `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet`, the per-model `model_scoped` rows (Fable...), each with `utilization` (0 to 100) and `resets_at`; `subscription_type`; whether limits apply at all (`rate_limits_available`) | when asked, while a Query's claude runs |
| A turn's `rate_limit_event` | one window (`rateLimitType`), its `status` (allowed, allowed_warning, rejected), `utilization` and `resetsAt` | when the figures change during a turn; `allowed_warning` is Claude Code's own warning before a limit |

Claude Code reads the usage endpoint with its own login. Vitrine never reads a token, the Keychain or a credential file, and never calls an Anthropic endpoint itself. The login's description (`accountInfo()`: an email or organization, the plan) labels the read; nothing secret is kept.

**The SDK method is experimental.** The SDK says its shape may change and its name will change once it is stable. Its name and every field name live in `src/core/agent/limits.ts` and are read defensively: a field may be absent, an unknown window is kept as `other` with its key, and nothing throws into a caller. An SDK without the method gives `unsupported`; Vitrine does not send `/usage` as a model turn in its place.

**When they are read** (`src/server/limits.ts`):

- **After a turn Vitrine runs anyway.** The driver's watcher hears of each turn's open Query once its claude starts, and the service asks it, at most once per 5 minutes (the usage endpoint is itself rate-limited). A turn on an API key is not asked: it has no plan, and its answer would hide the login's.
- **Every rate-limit event** of any turn updates its window at once. So does one of a session through the Agent SDK (`PlanLimitsService.heard`), unless it names no reset to come, another period than the known one (another account's) or is older than what is known.
- **By itself**, with `planLimitsRefresh` on and only while a page is connected to the event stream (one hidden for over 30 s is not): every 10 minutes, a Query of its own that sends no prompt, with no tools, no MCP servers, no setting sources and no transcript kept, closed as soon as it answers. It is off by default until a real run confirms it costs no model turn.
- **The owner's Read now** on the Plan limits page: the same Query of its own, which sends no prompt and so starts no model turn, at most once per 5 minutes.

The latest read of each account is kept in memory and in one row of `settings` (`planLimitsSeen`, not a setting), so a restart shows the last figures with their age. A failed read keeps the figures it had and says the last read failed.

**Why they may not be known:** `not-a-subscription` (an API key, Bedrock, Vertex), `no-login` (Claude Code is not logged in), `unavailable` (the read failed, the usage endpoint answered nothing, or the login lacks the profile scope, as a setup token does), `unsupported` (the installed SDK has no such method).

**Several accounts.** Claude Code reads the limits of the account it is logged in as, so a person who switches accounts would lose the other account's figures at each switch. Each read names its login (`accountInfo()`), and the last reading of every account is kept:

- **The key** (`src/shared/plan-accounts.ts`): the login's e-mail in lower case, else `org:<organization>`. The Agent SDK names a login by these two only, with no id, so the e-mail is what both sources share. Never a token.
- **The label** on the page and in a notification: the organization's name when the account has one (and it holds no e-mail), else the e-mail shortened: the first two letters, an ellipsis and the domain (`ad…@example.com`).
- **The active account** is the one the latest read named. A read that names none updates the active account when exactly one is known, else is kept as `unknown` ("Unknown account"). A rate-limit event updates the active account's window.
- **A change of login** keeps the other accounts' readings, shown with their age. A window whose reset time has passed shows as reset (0%, "has reset since it was read"), never its old share.
- **Forget** on the group of an account that is not the active one asks first (naming the account, and saying its reading comes back the next time it is active), then removes its reading (`POST /api/usage/limits/forget`, from this machine only). The file's readings of it from before stay out; a newer one brings it back.
- **The row** (`planLimitsSeen`) holds `accounts` (key, label, reading), `active` and `forgotten`, and still `limits`, the active account's reading, for a build that knows one account. A row without `accounts` (that build's) loads as the first account, its notifications kept under the account's key; the row is rewritten in the new shape at the next read.

**The accounts file** (`src/core/agent/limits-file.ts`). For people who run an account switcher that keeps every account's numbers in a cache file. One adapter: the published tool claude-swap (command `cswap`), whose file is `cache/usage.json` in its folder: per account an `email`, an `organizationUuid`, `fetchedAt` (seconds) and `lastGood` with `five_hour`, `seven_day` and `scoped[]`, each a `pct` (0 to 100) and a `resets_at`. Only those fields are read; the file holds no credential, and its other fields (claims, back-off, fingerprints) are never looked at.

- **Which file.** The one `planLimitsAccountsFile` names. Without one, and with `planLimitsFindAccounts` on (the default), the one at the tool's own default places (`knownPlaces`) and no other: `~/.claude-swap-backup`; on Linux `$XDG_DATA_HOME/claude-swap` (`~/.local/share/claude-swap`) first. None there is nothing wrong. The answer says which it is (`accountsFrom`), and the page says it under the cards.
- **A found file only shows.** Its accounts are on the page, in `vitrine limits` and `vitrine usage`, in what a session is told and in the Inbox's warnings. What holds back work that starts by itself counts the accounts of a file the owner named and never those of one that was found (`countedAccounts`).
- Read-only, looked at at most once a minute (when a page asks for the limits, or the timer runs) and read only when its modification time changed; at most 2 MB; every field checked; at most 50 accounts.
- Its readings merge in by account key with `source: 'file'`; for one account the newer reading wins. The file never makes an account active. One e-mail in two organizations is two accounts, told apart by the organization. Two e-mails that shorten to the same label show two more letters (`toldApart`).
- An account it knows without a reading is in the answer's `unread`, until something reads it or it is forgotten.
- A file that cannot be read or is not one Vitrine knows gives no accounts and one plain `vitrine doctor` line, and the page says so under the cards.
- **In tests** `VITRINE_SWITCHER_HOME` is the home it is looked for under, so that no test reads the file of whoever runs it: `tests/heavy-preload.ts` sets it for every test file, `tests/run-cli.ts`, `tests/sessions-env.ts` and the specs' servers for what they start.

**Warnings.** A window at `planLimitsWarnAt` or past it, or one Claude Code warned or refused on, raises one Inbox notification (kind `plan-limit`, key `plan-limit:<account>:<window>:<reset>`), "Plan limit: the 5-hour window is at 92%, resets at 14:00"; with more than one account known it names the account: "Plan limit, ad…@example.com: …". It opens the Plan limits page. A refusal after the warning folds into it as "is used up". Once per account, window and reset period. An account that is not active raises none from an old reading; only a fresh one (under 15 minutes) from the accounts file can.

### The state

How a subscription stands, in one word: `limitStateOf` in `src/shared/limit-state.ts`, a plain function of a reading and the clock, shared by the server, the command and the page; `tests/limit-state.test.ts` has the edges. Each window has a state; the worst one is the subscription's, and names the window. The worst first:

| State | Word | A window is so when |
|---|---|---|
| `spent` | Spent until 15:00 | 100% used, or Claude Code refused on it, and its reset is to come. Of two, the later reset counts |
| `nearly` | Nearly spent | `planLimitsWarnAt` or more, or Claude Code warned. Also a model's own week that is spent: the other models go on |
| `old` | Old reading | It was read more than an hour ago (the week: a day), as long as the forecast draws a rate |
| `ahead` | Ahead of pace | The 5-hour window runs out before its reset at this rate; the week does, or is `AHEAD_FROM` points ahead of an even pace: what a session is told of |
| `reset` | Reset | Its reset has passed since it was read |
| `fine` | Fine | None of these |
| `never` | Never read | There is no reading at all |

`spent` and `nearly` hold at any age, since a share only grows until its reset; with no reset known, only while the reading is fresh. A model's own week counts only for `nearly`. Usable now (`usableNow`): all but `spent`; `old` and `never` are "not known now". `limitsOverviewOf` counts them, with the mean of the weeks and the next reset of a window with anything used.

Which account is the active one is known from the last read that named it (`activeReadAt`). An hour later the page says "active when last read" in place of "active now", since a switcher changes the login by itself.

### The screen

`/usage/limits`, Plan limits (`web/src/features/usage/limits-page.tsx`, its cards and words in `web/src/lib/plan-limits.ts`). On top the one Claude Code uses and how it stands, whenever that is known (`activeLine`); then, with several of them, which can be used now, the one with the most room first, and which comes back first, by name (`usableWords` in `src/shared/limit-state.ts`; nothing when all can be used), the overview in one line, without the count those lines give, and Read now. Then a card per subscription, the active one first, those without a reading last: its letter and its edge in its own colour, label, plan, the state with its mark in the colour of its step ("The colours"), the 5-hour window and the week each with its share over a thick meter (`meter.tsx`), its even mark (what is used past it is striped), its reset and its forecast, each model's week in one line, and where the figures come from and how old they are; Forget on one that is not active. Under them what all accounts together come to, what waits for the plan, when Claude Code was last asked, and which file the others come from. What is the matter is said in words over the bars only where no bar says it (an old reading, a model's own week). One column until two cards fit (38rem), three in a row from 60rem when their number fills the rows; an odd last one takes its row whole, its two windows side by side. Its clock moves on between two answers, so a state changes by itself; the answer is asked again every minute, which reads nothing from Claude Code.

`vitrine limits` (`src/cli/limits.ts`) prints the same: the overview, then a line per subscription; `--json` names accounts by their label, never by the key (the whole e-mail).

### The forecast

`src/shared/plan-forecast.ts`, plain functions shared by the server, the command, the hooks and the page; `tests/plan-forecast.test.ts` has the table.

- **The readings.** Beside each window's latest figure the kept row holds a few of its readings (`series`, by account and window: `addReading`), the last hour's for the 5-hour window and the last day's for a week, thinned to about 30. A reset (its time moved by more than 15 minutes) or a figure that went down begins them anew.
- **The pace.** The share of the window's time gone against the share used, as of the reading: `even` and `ahead`, in points.
- **The rate.** From the readings once they span 15 minutes (5-hour window) or 20 hours (a week: an afternoon alone would say a week is gone by Wednesday); else the window's average since it began. None with under 5% of the window gone and under 10% used, and none from a last reading older than an hour (a day for a week).
- **What it says** (`says`): `spent`; `runs-out` with `emptyAt`; `lasts`; `early` when there is no rate.
- **Several accounts together** (`forecastTogether`, 5-hour windows and weeks): what all of them have left, at the highest rate known (one account is used at a time, so never the sum), against the first reset that gives any of it back.

`GET /api/usage/limits` carries it as `accounts[].windows[].forecast` and `together`; `limits` stays as read.

### What a session is told

The prompt hook adds one line when use runs ahead (`src/hooks/limits.ts`): the 5-hour window runs out before its reset, or the week does or is 5 points or more ahead of an even pace; with several accounts, the same of all of them together. Once per session, window and period (a claim in the session's hook state). `planLimitsTell` off: never. It reads what is kept and asks nobody.

**The routes.** `GET /api/usage/limits` returns `PlanLimitsResponse`: the active account's latest limits however old (`limits`), every account's (`accounts`: key, label, active, readAt, plan, windows, source), why none, when the last read was tried and when the next may run; `?refresh=1` is the owner's Read now; which file the others come from (`accountsFrom`), the accounts without a reading (`unread`) and when the active one was named (`activeReadAt`). Without it nothing is read from Claude Code; the accounts file is looked at when a minute has passed. `POST /api/usage/limits/forget` with `{account}` forgets an account that is not the active one (403 from another machine, 409 for the active one, 404 for one not known).

## Where it shows

- **The Usage page** (`/usage`; `web/src/features/usage/`, what it draws worked out in `web/src/lib/usage-view.ts`), first the answer: what today, 7 or 30 days, or from-to (up to 400 days) cost at list price, the page's one large figure, against the period as long before it, with the models it ran on as one bar; tokens, sessions and working time in tiles of their own, each with its change and its days as small columns (`tiles.tsx`). One line leads to the Plan limits page, with the active subscription's two windows as meters. Then the days (weeks past 45 days) as columns split by project, model or kind of subagent, with a list of the same parts that is the chart's key and its filter (`report-card.tsx`; today alone is one split bar); the ten most expensive sessions and subagents, a line each, with their project's or kind's colour; what the cost went on; from 14 days on a calendar (`calendar-card.tsx`); `?session=<id>` shows one session's part first. Below, working time and turns per day, project or ticket (a month at most). The split of each day comes with the range's answer (`SpendDay.parts`); with an older server, which does not send it, the columns are one grey part.
- **A flagged session**: a mark with the factor ("4x usual") on its board card and its row in the Sessions list; on its page and its terminal, a notice with the figures and the reasons in words, linking to its part of the Usage page.
- **The Activity panel**, State section, Context group: the session's usage so far and its subagents' part.
- **The Inbox**: kinds `heavy-use` and `plan-limit`, on by default.
- **The Plan limits page** (`/usage/limits`): "The screen", above. The line on the Usage page, the sidebar's percent, the palette ("Plan limits", "subscriptions"), the Inbox's warning and the helper's `open_page` lead there.
- **The sidebar's Usage entry and the heavy-use notice**: the active account's highest window's percent once it is at `planLimitsWarnAt` or past it. The sidebar's also once half of a window is used and it runs out before its reset (`limitsMark`).
- **`vitrine limits`** (`src/cli/limits.ts`): each subscription's state, shares and resets, a line each.
- **`vitrine usage`** (`src/cli/usage.ts`): each account's windows with their forecast, all together, and whether work that starts by itself waits; `--json` names accounts by their label, never by the key (the whole e-mail).
- **`vitrine doctor`**: a `limits` line, read when and the highest window, or why they are not known; with several accounts, how many and a line per account (label, age, highest window); a line when the accounts file is not used and why.
- **The helper**: `usage_summary` (a period: today, yesterday, this week, the last 7 days, this month, the last 30 days, or from-to) and `usage_now` (sessions working now against usual, and the plan's limits as `vitrine usage` prints them).

### The colours

Three sets of tokens in `web/src/styles/app.css`, named by what they say; no Usage page uses another colour for its data, and none is orange, which waits on the owner.

- **Who**: `--series-1` to `--series-6`, and `--series-other` for the rest. `web/src/lib/usage-colour.ts` alone decides which one a model, a project, a kind, a subscription or a part of the cost has: a model's family has a fixed one, anything else the first that is free, and what has one keeps it (in the browser's storage, `vitrine.usageColours`), so a longer range or another page repaints nothing. Past six known ones, the one not seen for longest gives its colour up. A component asks through `inksOf` (`features/usage/colours.ts`).
- **How much**: `--amount-1` to `--amount-4`, the calendar's days. `--measure-*` gives each tile's columns their colour, `--measure-*-ink` its name.
- **How a limit stands**: `--level-ok`, `--level-near`, `--level-spent`, each with an ink for its word. The step comes from the state's word (`Level` in `web/src/lib/plan-limits.ts`): fine and reset; ahead of pace; nearly spent and spent. An old reading has none.

`web/src/lib/usage-colour.test.ts` holds them in both themes: 3:1 for a mark on a card, 4.5:1 for a word, and any two of the six (and of the three steps) far enough apart to stand side by side, for a person who sees red and green alike too. Each colour also stands beside its name, its word or its figure.

## Settings (group Usage)

| Key | Default | |
|---|---|---|
| `usageFlag` | `normal` | off, low, normal, high |
| `usageFlagFloorUsd` | 5 | the floor, USD at list price |
| `usageShowCost` | true | cost beside tokens |
| `usageSessionKeepDays` | 365 | per-session and per-subagent rows |
| `usageDayKeepDays` | null (for good) | day totals |
| `planLimits` | true | read the plan's limits on turns Vitrine runs anyway |
| `planLimitsRefresh` | false | also read them by themselves every 10 minutes while a page is open |
| `planLimitsWarnAt` | 90 | percent from which a window is near its limit; 0 only Claude Code's own warning |
| `planLimitsTell` | true | sessions are told in a line when use runs ahead, once per period |
| `planLimitsFindAccounts` | true | with no file named, the file of an account switcher Vitrine knows is looked for at its usual place |
| `planLimitsAccountsFile` | empty | an account switcher's cache file with every account's limits, an absolute path or one starting with `~`; it wins over a found one, and its accounts count for what holds work back |

## What cannot be known

- **The plan's limits from transcripts or hooks.** Transcripts never hold the share used (a reply refused at a limit carries only `quotaLimits`: which window, when it resets; the reading is then set to spent, `PlanLimitsService.stopped`) and hooks do not get them; they come from the Agent SDK (Plan limits, above). Only the login Claude Code uses on this machine is read: other accounts (but for a switcher's file), and use on other machines between two reads, show only in the next read's figures.
- What was paid: on a subscription nothing per token; with an API key, discounts and batch prices the transcript does not show.
- Requests the transcripts do not record: the compaction's own summary, the classifier's and the helper's runs outside a session (the helper keeps its own cost), other machines' sessions.
- Cache expiry is told from line times, not the provider's: an entry evicted early, or a lifetime changed between requests, is not seen.
