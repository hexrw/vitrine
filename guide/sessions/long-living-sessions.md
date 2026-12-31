---
title: Long-living sessions
summary: Give a session work for days or weeks. It keeps what it is for and what it learned, and goes on by itself while something is left to do.
section: Sessions
order: 285
keywords: [long-living, long living, memory, charter, playbook, lessons, state, days, weeks, long session, remembers, forgets, compaction, purpose, bounds, back to normal, next, steps, queue, goes on by itself, keep going, overnight, unattended, nudge, budget, pause, stopped, guard, quiet hours]
since: 2026-12
---

A long-living session keeps a memory of its own beside its conversation. When its context is compacted, or you type `/clear`, that memory comes back to it, so it does not forget what you told it or what it learned.

While it has something left to do, it also goes on by itself when you are not there, within a budget. A look back at its own work, a score of how it does and a daily summary are not built yet.

## Make a session long-living

- A new one: in **New session** open **Start options** and switch on **Long-living**. **What is it for?** starts with your first prompt; write it as the job it keeps doing.
- One that runs: open its menu, choose **Make long-living…** (under **More** in the Sessions list) and say what it is for. The memory reaches it with your next prompt.
- Every new session: Settings, **Sessions**, **New sessions are long-living**.

A small loop after its title in the Sessions list marks it. This is done on the Mac that runs the session; a phone can only make one normal again.

## What it keeps

The **Memory** block on the session's page has three tabs.

- **Charter:** what it is for, your words exactly as you said them, its bounds, and what to do when nothing is left. Only you change it: press **Edit** under a part, or **Add your words**. It holds at most 4,000 characters.
- **Playbook:** the session's notes about how its own work went, one line a lesson, with how often it was seen. A lesson allows it nothing: your words, the charter and the project's rules win over it.
- **State:** its last handoff, and the ones before.

The download button beside **Memory** saves all three as one Markdown file.

## Let it go on by itself

**Next**, over the Memory block, lists the steps it has left. The session keeps the list, and **Add a step** adds one of yours. A step's menu puts it first, edits, closes or drops it.

While a step is left, Vitrine has the session go on two minutes after its turn has ended, at most once in ten minutes. It waits while you write or type, while a draft stands in its box, and while a usage limit is reached. It also waits, and goes on by itself after, while this computer is under load and while little of your plan's 5-hour window is left ([Plan limits](../usage/plan-limits.md)). A step can wait for your answer to a question, or for a teammate to finish its task ([Teams](teams.md)): the others go on meanwhile.

The line under **Next** says how it stands and why, how often it went on today and what that cost.

## When it stops

It stops, and the Inbox tells you once, when:

- every step left waits for you;
- its budget for the day is used, or your plan's use runs well ahead of the week;
- nothing came of its last turns, or the same command keeps failing;
- Claude Code is not logged in, or something else is wrong that only you can put right.

It goes on once that is settled. After a stop you can always write to it, or press **Go on**.

## Pause it

Press **Pause** beside **Next**, or choose **Pause going on by itself** in the session's menu. To pause all of them, open the view menu of the Sessions list or the command palette and choose **Pause all long-living**. A turn that runs ends by itself. This works from your phone too.

## Its budget and what it may do alone

Under Settings, **Sessions**, you set what one long-living session, and all of them together, may spend in a day. Only turns you did not start count. **What it may do alone** on its page has a budget for this session, and a switch for each thing it does not do with nobody there:

- merge pull requests;
- deploy and publish releases (add the commands your project deploys with);
- force-push;
- delete branches, and files outside its folder;
- write to people.

All are off. While you write to the session, and for 30 minutes after, none is held back. Vitrine knows these by their usual commands, and a script can hide one, so its permission mode is what really holds. A session with **Bypass permissions** or **Don’t ask** does not go on by itself until you switch on **Go on with nobody watching** for it.

## When it proposes something

A session can propose words you typed, a purpose or bounds for its charter. The proposal stands on its page and in **To do** with **Keep** and **Drop**. Until you keep it, it is not part of the charter.

## Tidy the playbook

Open a lesson's menu to **Edit** it, **Pin** it so that it always comes back first, **Drop** it, or see its **Versions**. A lesson you edit or write yourself is pinned. One you dropped does not come back by itself: the button under the list shows the dropped ones, and **Keep** in the lesson's menu brings one back.

## Back to normal

Choose **Back to normal** in the session's menu (under **More** in the Sessions list). Everything stays on its page and nothing of it comes back to the session, until you make it long-living again.

A branch of a long-living session is a normal session. A session in your own terminal, which Vitrine does not run, can be long-living too: use `vitrine session mode long <id>` ([Session commands](../commands/session-commands.md)).
