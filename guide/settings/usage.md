---
title: "Settings: Usage"
summary: Your Claude usage: how long Vitrine keeps it, whether it shows cost at list price, and when it flags a session that uses far more than usual.
section: Settings
order: 1712
keywords: [usage, settings, preferences, options, flag heavy use, never flag below, show cost, keep each session’s usage for, keep daily totals for, read plan limits, refresh plan limits by themselves, warn about a plan limit at, show every subscription an account switcher knows, accounts file]
---

Open **Settings** (at the foot of the sidebar), choose **Usage** (Advanced mode), or type a setting's name in **Search settings**. A setting changed from its default shows a way back to it. From a terminal: `vitrine settings set <key> <value>`.

- **Flag heavy use** (`usageFlag`): Marks a session, or one of its subagents, that costs far more than your sessions usually do, and tells the Inbox once per step. Low flags at 5, 10 and 20 times usual; normal at 3, 6 and 12; high at 2, 4 and 8. Default: "Normal". Takes "Off", "Low", "Normal", "High".
- **Never flag below** (`usageFlagFloorUsd`): Nothing that cost less than this so far is flagged, however cheap your usual session is: a quiet week does not make every session look heavy. US dollars at list price. Default: 5 USD. Takes 0 to 1000 USD.
- **Show cost** (`usageShowCost`): Cost at list price (what the Claude API charges per token) beside the tokens. On a Claude plan it is not what you pay; off shows tokens only. Default: on.
- **Keep each session’s usage for** (`usageSessionKeepDays`): Usage per session and subagent goes after this many days; the totals per day stay. Kept even when Claude Code has cleaned up the transcripts. Default: 365 days. Takes 30 to 3650 days. Only you change it.
- **Keep daily totals for** (`usageDayKeepDays`): The usage added up per day, project, model and kind of subagent. Default: keep them for good. Takes 30 to 3650 days. Only you change it.
- **Read plan limits** (`planLimits`): How much of your plan’s 5-hour and weekly limits is used, asked of Claude Code when Vitrine runs the helper, the master agent, the reviewer or a routine anyway. Default: on.
- **Refresh plan limits by themselves** (`planLimitsRefresh`): Also ask every 10 minutes while a Vitrine page is open, by starting Claude Code for a moment without sending it anything. Nothing is asked while no page is open. Default: off.
- **Warn about a plan limit at** (`planLimitsWarnAt`): A window used this much or more shows on the Usage page’s summary and raises an Inbox notification, once per window until it resets. 0: only when Claude Code itself warns. Default: 90 %. Takes 0 to 100 %.
- **Tell sessions when use runs ahead** (`planLimitsTell`): One line with a prompt when the 5-hour window runs out before its reset at this rate, or the week runs ahead of an even pace, so the session spends less. Once per session and period. Default: on. Only you change it.
- **Show every subscription an account switcher knows** (`planLimitsFindAccounts`): When a tool Vitrine knows switches you between several Claude subscriptions, each one’s limits are read from the file that tool keeps them in, at its usual place; Plan limits, under Usage, says which. Names, shares and reset times only, at most once a minute, and nothing is written. Off: only what Claude Code said while it was logged in as each. Default: on. Only on the Mac. Only you change it.
- **Accounts file** (`planLimitsAccountsFile`): The file in which a tool that switches between several Claude accounts keeps every account’s limits, when it is not at its usual place. Example: /Users/me/switcher/usage.json. Read-only, at most once a minute. Work that starts by itself then counts every account’s room too. Empty: the usual place, when the setting above is on. What it must hold: [Plan limits and several accounts](../usage/plan-limits.md). Default: empty. Only on the Mac. Only you change it.
