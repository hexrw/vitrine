---
title: Leave a session to work alone
summary: Let a session go on while you are away, with as much freedom as you choose and limits that hold it.
section: Sessions
order: 256
keywords: [unattended, work alone, overnight, while I sleep, while I am away, autonomous, by itself, without me, keep going, no questions, permission mode, safely, never stop, long task, auto mode, bypass]
---

A session stops when it needs a permission or an answer from you. Before you leave, decide what it may do without asking, see that the computer stays awake, and know what holds the session back.

## Before you leave

1. Say in the prompt what finished means and what to do when unsure, such as "take the safer way, write down why, and go on".
2. Choose how much it may do without asking. In **New session**, press the permissions button under the first prompt (the table below). A session that runs already: change the mode in its terminal with Shift+Tab, or, when it runs [without a terminal](run-without-a-terminal.md), with the button in its bar.
3. Or let Vitrine allow some prompts after a short wait: **Settings**, **Permission prompts**, **Accept by themselves** ([Accept prompts by itself](../chat/accept-prompts-by-itself.md)).
4. Keep the computer awake: **Settings**, **Sessions**, **Keep this Mac awake**, **While a session is working** ([Keep this Mac awake](../remote/keep-this-mac-awake.md)). Leave a laptop plugged in, lid open.
5. To look in from outside, pair your phone ([Use Vitrine away from home](../remote/away-from-home.md)).

| Permissions | What it does without you |
|---|---|
| **Ask first** | Reads. It waits for you before it edits, runs a command or uses the network, unless your own rules allow it |
| **Plan only** | Reads and writes a plan, then waits until you accept it |
| **Accept edits** | Edits files in its folders. It waits before most commands |
| **Auto** | Works without asking; a second model checks each action and blocks those it finds risky. Your plan and model must offer it |
| **Don’t ask** | Never waits: what your rules do not allow is refused, and it goes on without it |
| **Bypass permissions** | Everything, with most safety checks off. Only for a machine that holds nothing you would miss |

For most work, **Auto** or **Accept edits** in a worktree of its own (**Where** in **New session**) is a good choice: what goes wrong then stays in one branch.

## Keep some things for yourself

With **Accept by themselves** on, some prompts always wait for you, such as deleting folders, force-pushing or touching credentials ([the list](../chat/accept-prompts-by-itself.md#always-waits-for-you)). Add words of your own under **Never accept**, such as "deploy" or "production".

This looks at the prompts Claude Code shows. What a session may do without a prompt never comes past it, and in **Bypass permissions** there are no prompts at all. Commands that no session may run in any mode go under **Never run** ([Commands never run](../chat/commands-never-run.md)). That list reads the command line only: a script can get past it.

## What holds it back

| | Limit unless you change it |
|---|---|
| A session you started | No limit on what it spends. Vitrine flags it when it uses far more than usual ([Usage and cost](../usage/usage-and-cost.md)); your plan's own limits stop it |
| A session that [wakes itself](../scheduling/wake-ups.md) | 5 times in a row without a word from you, $5 each time |
| A [routine](../scheduling/routines.md) | 60 minutes and $5 a run, 30 runs a day |
| All scheduled work together | $25 a day |
| All that starts by itself | Waits once 85% of the plan's 5-hour window is used, until the reset ([Plan limits](../usage/plan-limits.md)), and while this machine is critical ([When this machine is under load](../slot/when-the-machine-is-loaded.md)) |

The amounts are at list price. Change them in **Settings**, **Scheduling**.

## When you are back

- **To do** has what waits on you. The **Inbox** has what finished, with its last words.
- The session's **Overview** shows what it did and how it was confirmed ([See what a session made](see-what-a-session-made.md)).

## Stop it

Choose **Stop** in the session's menu, also from the phone. To stop everything Vitrine starts by itself, turn off **Let Vitrine wake and start sessions by itself** in **Settings**, **Scheduling**.

## If it stood still

| Why | What to do |
|---|---|
| It asked for a permission or an answer | Answer it in **To do**. Next time choose freer permissions, or have prompts nobody answers declined so that it goes on without them ([When nobody answers](../chat/when-nobody-answers.md)) |
| The Mac slept | [Carry on after the Mac slept](../scheduling/after-the-mac-slept.md) |
| Your plan's limit was reached | See when it resets under **Plan limits** on **Usage**, then write to the session. To have it go on by itself, turn on **Carry on after a limit** in its menu, under **On its own**, before you leave ([Carry on after a plan limit](../scheduling/after-a-plan-limit.md)) |
| It finished its turn | Sessions do not go on by themselves. Write to it, or have it ask to be woken ([Wake-ups](../scheduling/wake-ups.md)) |

For work that comes back every day, make a [routine](../scheduling/routines.md) in place of a session.
