# Usage

What Vitrine keeps of the owner's Claude usage, how it prices it, and how it notices a session (or one subagent) that uses far more than the owner's sessions usually do. The code: `src/core/prices.ts` (the price table), `extract.ts` (what a transcript says), `history.ts` (what is stored), `spend.ts` (reading it back, priced), `usage-tail.ts` (a working session's unread end), `heavy.ts` (the flag), `src/server/usage-routes.ts`, the Usage page in `web/src/features/usage/`.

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

Claude Code also writes `cost-state` lines (its own cost estimate per process) and, on a reply a limit refused, `quotaLimits` (which window, when it resets). Neither is used: the first is per process and resets with `/clear`, the second says only that a limit was hit.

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

`src/core/prices.ts` holds one row per model: base input and output per million tokens, the cache-hit share (0.1 of input on most models; 0.05 on Claude Opus 5.5 and Sonnet 5.5; 0.025 on Fable and Mythos 5.1 and 5.2), fast mode's prices and long-prompt prices where a model has them. Cache writes are 1.25 times input for five minutes and twice input for an hour; fast mode's prices take the cache multipliers on top; US-only inference is 1.1 times everything; a web search is a cent. Ids from clouds, dated snapshots and context tags (`us.anthropic.…`, `-20251001`, `[1m]`) find their model. A model the table does not know is counted and not priced; the page says how many tokens that is.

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

## Where it shows

- **The Usage page** (`/usage`): today, 7 or 30 days, or from-to (up to 400 days); cost at list price, tokens, sessions and working time against the period as long before it; a chart per day (per week past 45 days) with the subagents' part; what the cost went on; a split by project, model or kind of subagent; the ten most expensive sessions and subagents; `?session=<id>` shows one session's part first. Below, working time and turns per day, project or ticket (a month at most).
- **A flagged session**: a mark with the factor ("4x usual") on its board card and its row in the Sessions list; on its page and its terminal, a notice with the figures and the reasons in words, linking to its part of the Usage page.
- **The Activity panel**, State section, Context group: the session's usage so far and its subagents' part.
- **The Inbox**: kind `heavy-use`, on by default.
- **The helper**: `usage_summary` (a period: today, yesterday, this week, the last 7 days, this month, the last 30 days, or from-to) and `usage_now` (sessions working now against usual).

## Settings (group Usage)

| Key | Default | |
|---|---|---|
| `usageFlag` | `normal` | off, low, normal, high |
| `usageFlagFloorUsd` | 5 | the floor, USD at list price |
| `usageShowCost` | true | cost beside tokens |
| `usageSessionKeepDays` | 365 | per-session and per-subagent rows |
| `usageDayKeepDays` | null (for good) | day totals |

## What cannot be known

- **The account's limits.** Transcripts never hold the five-hour or weekly limit or how much of it is used; a reply refused at a limit carries only `quotaLimits` (which window, when it resets). Claude Code hands `rate_limits.five_hour` and `seven_day` (`used_percentage`, `resets_at`) only to the status line command's input; hooks do not get them, and no local file keeps them. Vitrine would have to be the status line, or wrap the owner's, to read them: it does not.
- What was paid: on a subscription nothing per token; with an API key, discounts and batch prices the transcript does not show.
- Requests the transcripts do not record: the compaction's own summary, the classifier's and the helper's runs outside a session (the helper keeps its own cost), other machines' sessions.
- Cache expiry is told from line times, not the provider's: an entry evicted early, or a lifetime changed between requests, is not seen.
