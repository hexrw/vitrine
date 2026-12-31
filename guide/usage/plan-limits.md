---
title: Plan limits and several accounts
summary: How much of your Claude plan's 5-hour window and weekly limits is used, when they reset, and figures for more than one account.
section: Usage and limits
order: 1120
keywords: [plan limits, limits, forecast, when does my limit run out, at this rate, even pace, ahead of pace, keep a share, held, vitrine usage, usage limit, 5 hour window, weekly limit, rate limit, quota, reset, max plan, accounts, several accounts, switch account]
---

The **Usage** page shows **Plan limits**: how much of your plan's **5-hour window**, its **Weekly, all models** limit and each model's weekly limit is used, and when each resets. It stands beside what the spend went to, or under it in a narrow window. A reading more than five hours old is one line with its age and the weekly share, unless a limit in it is near: press **Plan limits** to open it.

## When a limit runs out

The mark on each bar shows where an even use would stand by now: a bar past its mark runs ahead. Under it stands what the window comes to at this rate: "At this rate spent at 14:20, 50 min before it resets", or that it lasts to the reset. For the week it also says how many points you are ahead of or behind an even pace. Nothing is said early in a window, or from a reading more than an hour old (a day for the week).

With more than one account, a line on top says the same for all of them together. The mark in the sidebar shows the percent once a window is near its limit, or once half of it is used and it runs out before its reset.

`vitrine usage` prints all of this in a terminal. A session is told in one line when use runs ahead, so that it spends less (**Tell sessions when use runs ahead**, on).

## Work that waits so the rest stays yours

Once 85% of the 5-hour window is used on every account Vitrine knows, work that starts by itself waits for the reset and runs then: routines, wake-ups, sessions that another session starts, and long-living sessions. The Inbox says so once, with the time. What you start yourself never waits, **Run now** and **Wake now** included.

Settings, **Scheduling** has the share (**Keep the rest of the 5-hour window for me from**; 0 turns it off) and, off by default, **Hold it too when the week is ahead by**.

A session that a limit stopped can go on by itself: [Carry on after a plan limit](../scheduling/after-a-plan-limit.md).

## Where the figures come from

Claude Code reports them whenever Vitrine runs the helper, the master or the reviewer anyway (**Read plan limits**, on by default). **Refresh plan limits by themselves** (off) also reads them every 10 minutes while a page is open. **Refresh** reads them now; on a new install, "Not known yet. Press Refresh to ask Claude Code." stands until one of these has.

If it says "Claude Code reports no limits for this plan.", your login has none to report (an API key, for example).

## A warning

When a window reaches **Warn about a plan limit at** (90%), the Inbox raises one notification until it resets.

## Several accounts

Each account's last reading is kept when you switch Claude accounts, the one in use marked **active**. **Forget** drops an account's reading. **Accounts file** (Settings, **Usage**; off) can read every account's figures from the JSON file an account switcher keeps them in; those show "from the accounts file".

The file must hold this, with one entry for each account (the times in seconds since 1970 or as a date, each percentage from 0 to 100):

```json
{
  "accounts": {
    "1": {
      "email": "me@example.com",
      "fetchedAt": 1798440000,
      "lastGood": {
        "five_hour": { "pct": 42, "resets_at": "2026-12-28T15:00:00Z" },
        "seven_day": { "pct": 18, "resets_at": "2026-12-30T09:00:00Z" }
      }
    }
  }
}
```

Give its whole path, such as `/Users/me/switcher/usage.json`.

The helper and the master say "Close to your Claude usage limit." when you near one. Settings: [Settings: Usage](../settings/usage.md).
