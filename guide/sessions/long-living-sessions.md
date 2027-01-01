---
title: Long-living sessions
summary: A session is short-living or long-living. Give a long-living one work for days or weeks. It keeps what it is for and what it learned, goes on by itself while something is left to do, and looks back on its work.
section: Sessions
order: 285
keywords: [long-living, long living, short-living, short living, session type, type of session, gold border, gold edge, memory, charter, playbook, lessons, state, days, weeks, long session, remembers, forgets, compaction, purpose, bounds, make short-living, back to normal, normal session, next, steps, queue, goes on by itself, keep going, overnight, unattended, nudge, budget, pause, stopped, guard, quiet hours, look back, improve, getting better, score, digest, daily summary, undo a lesson, helped, share a lesson, shared lessons, lessons for the project, other sessions, does not hold]
since: 2026-12
---

A long-living session keeps a memory of its own beside its conversation. When its context is compacted, or you type `/clear`, that memory comes back to it, so it does not forget what you told it or what it learned.

While it has something left to do, it also goes on by itself when you are not there, within a budget. It looks back on its work when something went wrong, and Vitrine counts whether it gets better.

## The two types

| Type | What it is for |
|---|---|
| **Short-living** | One piece of work: it stops when its turn ends and waits for you. Every session is this unless you say otherwise |
| **Long-living** | Days or weeks: it keeps a memory of its own and goes on by itself while it has steps left |

Only you make a session long-living, at the Mac that runs it. A session cannot do it to itself or to another one. A phone can make one short-living again.

## Make a session long-living

- A new one: in **New session** set **Session type** to **Long-living**. **What is it for?** starts with your first prompt; write it as the job it keeps doing.
- One that runs: at the top of its page press its type and choose **Long-living**, or open its menu and choose **Make long-living…** (in the list's menu under **On its own**). Say what it is for; the memory reaches it with your next prompt.
- Every new session: Settings, **Sessions**, **Type of new sessions**.

## See which are long-living

A long-living session has a gold edge round its card, in the Sessions list, the switcher and the palette, on Everything, on the Map and on the page with no session open, and a small loop beside its title that says **Long-living**. Nothing else is gold. To list them alone, open **View** over the Sessions list and tick **Long-living** under **Session type**; in a terminal, `vitrine session list --long` (or `--short` for the others).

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

## How it learns

Vitrine writes down what a session can learn from: that you corrected it or refused a command, a check that failed or had passed before, a command that kept failing, helpers that were lost. When there is something, the session is asked to look back, at most four times a day and only while that is cheap. It may write or count again three lessons, and each has to name one of these events. New lessons are in use at once.

A lesson whose problem comes again is counted again by Vitrine itself. One whose moment stops coming is no longer given to the session; it stays in the list, marked as faded. Once enough is known, a lesson says whether it helped: "helped: 5 before, 0 since".

## See whether it gets better

**Getting better?**, under the Memory block, holds eight numbers against the week before: your corrections, checks that passed and were wrong, time idle with work left, the same mistake again, the cost of a finished thing, wasted calls, helpers lost and needless questions. Vitrine counts them from what it recorded; the session does not grade itself. Fewer is better in all of them.

Press **more numbers** for the other five, and a number's name for what it is made from. With less than five hours of work in one of the two weeks it says that it is too little to tell.

## The daily digest

Every morning at 08:00 the Inbox has one line for each long-living session that worked since the last one: what it did, what it learned, where it is stuck, what it spent, and which way its numbers go. Open it to read all of it.

- **Undo** beside a lesson takes it back. The session cannot write it again, and hears at its next look back that you did not want it. **Keep it after all** brings it back.
- **Suggest for every session** stands beside a lesson that was seen three times. It goes to [Improvements](../improvements/improvements.md), where you accept or reject it. It is also in a lesson's menu.

Settings, **Sessions**, **Daily digest at** has the hour; empty, there is none.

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

## Share a lesson with the project

What one long-living session learned can spare the next one the same mistake. In a lesson's menu choose **Share with the project**. The project's other long-living sessions get it at their next start or compaction, as another session's note: with whose it is, how often it was seen and what shows it. At most eight come, the most often seen first.

What they make of it comes back to the lesson:

- "Showed itself in “Shop release” too": it happened there as well, so the lesson is counted once more.
- "Does not hold in “Shop docs”: …": that session says why, and no longer gets it. The lesson stays as it is for you to judge.

**Stop sharing** in the same menu ends it. On the page of a session that got some, **From the project’s other sessions** under its playbook lists them, each with a way to where it is changed.

Only you share. A session may ask to share a lesson it saw twice or more, and Vitrine asks by itself once when one came up a third time: "keep it as a lesson for the whole project?" Both wait on the page and in **To do** with **Share** and **Do not share**. What you turn down is not asked again.

## When its context fills up

A session is reminded to compact itself at the share you set ([Compaction and handoffs](compaction-and-handoffs.md)). When a long-living one has not done it and you are not there, Vitrine asks it once for its handoff in place of the next step, and compacts it a few minutes later. With the reminders off, Vitrine leaves that to Claude Code.

If Claude Code compacts by itself first, Vitrine has the summary keep what the session is for, your words, the steps left and where its last handoff is.

## Make it short-living again

Press its type at the top of its page and choose **Short-living**, or choose **Make short-living** in its menu (under **On its own** in the Sessions list). Everything stays on its page and nothing of it comes back to the session, until you make it long-living again.

A branch of a long-living session is short-living. A session in your own terminal, which Vitrine does not run, can be long-living too: use `vitrine session mode long <id>` ([Session commands](../commands/session-commands.md)).
