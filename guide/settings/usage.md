---
title: "Settings: Usage"
summary: Your Claude usage: how long Vitrine keeps it, whether it shows cost at list price, and when it flags a session that uses far more than usual.
section: Settings
order: 1712
keywords: [usage, settings, preferences, options, flag heavy use, never flag below, show cost, keep each session’s usage for, keep daily totals for, read plan limits, refresh plan limits by themselves, warn about a plan limit at, accounts file]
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
- **Accounts file** (`planLimitsAccountsFile`): For people who switch between several Claude accounts with a tool that keeps every account’s limits in a file: that file, read-only, at most once a minute, so the Usage page shows each account. A JSON file with accounts, each with its email, fetchedAt (when it was read) and lastGood, which holds five_hour and seven_day, each a pct (0 to 100) and a resets_at. Example: /Users/me/switcher/usage.json. Empty: off. Default: empty. Only on the Mac. Only you change it.
