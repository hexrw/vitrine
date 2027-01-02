---
title: Plan limits and several accounts
summary: See whether each of your Claude subscriptions can be used now, how much of its 5-hour window and week is used, and when they reset.
section: Usage and limits
order: 1120
keywords: [plan limits, limits, limits screen, limits page, subscriptions, which subscription can i use, how much is left, subscription status, usable now, spent until, nearly spent, old reading, never read, read now, vitrine limits, forecast, when does my limit run out, at this rate, even pace, ahead of pace, keep a share, held, vitrine usage, usage limit, 5 hour window, weekly limit, rate limit, quota, reset, max plan, accounts, several accounts, switch account]
---

**Plan limits**, a page under **Usage**, shows every Claude subscription of yours on one screen: whether you can use it now, how much of its **5-hour window** and its week is used, and when each resets.

Open it from **Usage** (the line **Plan limits** under the spend), from the palette ("Plan limits", "subscriptions"), from the percent in the sidebar when it shows, or from the Inbox's warning. On a phone: **More**, **Usage**, **Plan limits**.

The page begins with the subscription Claude Code uses and how it stands: "Claude Code uses an…@example.com", "Fine: 5-hour window 42%, week 31%". While one of several cannot be used, the next lines name those you can use now, the one with the most room first, and the one that comes back first: "Usable now: st…@shop.example (26% used)", "an…@example.com again from 15:00". The line under them takes them all together: "week 43% together · next reset 15:00". Under it is a card for each in a colour of its own, the one Claude Code is logged in as first, marked **active now** and with an edge in its colour.

A bar is green while there is room, gold when it runs out before its reset or is ahead of pace, red when it is nearly spent or used up, and grey when the reading is too old to say. The word beside it says the same.

## What the word on a card means

| It says | When |
|---|---|
| **Fine** | Nothing is near its limit or ahead of pace |
| **Ahead of pace** | At this rate the 5-hour window or the week runs out before it resets, or the week is 5 points or more ahead of an even pace |
| **Nearly spent** | A window is at 90% or more (**Warn about a plan limit at**), or Claude Code warned. A model's own week that is used up says this too: the other models go on |
| **Spent** until 15:00 | The 5-hour window or the week is used up. Claude Code refuses work on this subscription until then |
| **Reset** | A window has reset since it was read, so it begins again at 0% |
| **Old reading** | The figures are more than an hour old (a day for the week) and say nothing certain about now. Press **Read now** |
| **Never read** | Vitrine knows of it and has no figures yet. Log in to Claude Code as it once and press **Read now**, or let your account switcher read it |

When two windows disagree, the worse one counts, and its bar has the colour of the word.

"Active when last read" in place of **active now**: Claude Code told Vitrine more than an hour ago who it is logged in as, so it may be another by now.

## When a limit runs out

The mark on each bar shows where an even use would stand by now: a bar past its mark runs ahead, and the part past it is striped. Under it stands what the window comes to at this rate: "At this rate spent at 14:20, 50 min before it resets", or that it lasts to the reset. For the week it also says how many points you are ahead of or behind an even pace. Nothing is said early in a window, or from a reading more than an hour old (a day for the week).

With more than one subscription, a line under the cards says the same for all of them together. The percent in the sidebar shows the percent once a window is near its limit, or once half of it is used and it runs out before its reset.

In a terminal, `vitrine limits` prints a line for each subscription with its word, its shares and its resets, and `vitrine usage` when each window runs out at this rate. A session is told in one line when use runs ahead, so that it spends less (**Tell sessions when use runs ahead**, on).

## Work that waits so the rest stays yours

Once 85% of the 5-hour window is used on every account Claude Code was logged in as, work that starts by itself waits for the reset and runs then: routines, wake-ups, sessions that another session starts, and long-living sessions. The Inbox says so once, with the time. What you start yourself never waits, **Run now** and **Wake now** included. Accounts Vitrine only knows from your account switcher do not count here, unless you set its file yourself in **Accounts file**.

Settings, **Scheduling** has the share (**Keep the rest of the 5-hour window for me from**; 0 turns it off) and, off by default, **Hold it too when the week is ahead by**.

A session that a limit stopped can go on by itself: [Carry on after a plan limit](../scheduling/after-a-plan-limit.md).

## Where the figures come from

Claude Code reports them whenever Vitrine runs the helper, the master or the reviewer anyway (**Read plan limits**, on by default). **Refresh plan limits by themselves** (off) also reads them every 10 minutes while a page is open. **Read now** on the page asks at once, at most every 5 minutes, and sends Claude nothing; on a new install, "Not known yet. Press Read now to ask Claude Code." stands until one of these has. Each card says where its figures come from and how old they are.

If it says "Claude Code reports no limits for this plan.", your login has none to report (an API key, for example).

## A warning

When a window reaches **Warn about a plan limit at** (90%), the Inbox raises one notification until it resets. With several subscriptions it names the one it is about, and it opens this page.

## Several accounts

Claude Code tells only about the account it is logged in as. Each account's last reading is kept when you log in as another.

Do you switch between subscriptions with an account switcher Vitrine knows? Then you need to set nothing: Vitrine finds the file the switcher keeps every account's figures in and shows them all. The note at the foot of the page says which file. Vitrine reads names, shares and reset times there, never a login, and writes nothing. To turn it off: Settings, **Usage**, **Show every subscription an account switcher knows**.

If yours keeps the file somewhere else, give its path in **Accounts file** (Settings, **Usage**); that file is then read and no other.

**Forget** on a card drops an account's reading. The active one has no such button.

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
