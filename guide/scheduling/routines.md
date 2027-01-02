---
title: Routines
summary: Saved tasks Vitrine runs by itself at their times: a Claude Code session started with a prompt, or a command.
section: Reminders, routines and wake-ups
order: 720
keywords: [routine, scheduled task, cron, recurring, every day, nightly, automation, run now, schedule a session, check, condition, only if, nothing to do, last day, end date, how many times, memory, remember, remembers, learn, last run, between runs, undo]
---

A routine starts a Claude Code session with a prompt, or runs a command, at its times or when you press **Run now**. The **Routines** page (an icon in the sidebar, or under **More pages**, the three dots, G R, or the palette; Advanced mode) lists them, the ones that need you first: a line each with how the last run ended, what it found and when the next one comes. The chosen one's details stand beside the list, on a phone on a page of their own.

## Make one

1. On the **Routines** page, press **New routine**. **Start from** offers five to begin with: a morning brief, the open pull requests, a dependency check, merged branches, and the docs against the code. Each fills in all but the folder, and none changes anything by itself.
2. Give it a **Name**.
3. Under **What it does**, choose to start a session (give its **Prompt**) or run a **Command**.
4. Pick the **Project** or type the **Folder** it runs in.
5. **When**, in words: "every weekday 9:00", "tomorrow 14:00", or empty for **On demand**. It shows how it read them (**Understood:**) and the first times that gives before you save.
6. For a session, optionally a command that decides whether it starts at all: [Start only if there is something to do](#start-only-if-there-is-something-to-do).
7. For a session, optionally **Keep a memory between runs**: [Let the runs remember](#let-the-runs-remember).
8. For a session, optionally: **Permissions**, **Model** and **Effort**. Left as they are, a run starts as any new session does. A run that asks for permission waits for you on **To do**, so a run at night does more with **Accept edits** or **Auto**. **Bypass permissions** is not offered here.
9. Optionally: **When a time is missed** (**Run late once**, **Skip** or **Ask me**; a new routine runs late once), **Notify me** (**Always**, **When there is something to say**, **Only on failure**, **Never**), **Keep the last runs’ sessions**, its end (**Last day**, such as "15 jan", and **At most, runs**) and its **Limits**.
10. Press **Make routine**. Nothing is saved or run before that.

**Make a routine from this…** in a session's menu (under **More** in the Sessions list) fills the form in with the session's title, first prompt, folder and model. **Duplicate…** in a routine's menu fills it in from that routine.

## Start only if there is something to do

A routine that looks for new things (pull requests, tickets, files) mostly finds none, and a session that finds nothing still costs. Under **Start only if this command says so** give a command line that looks first, such as `gh pr list --search "review:required" | grep .`. No model runs it, so it costs nothing. Its exit decides:

- 0: the session starts, and is given what the command printed.
- 1 to 99: there is nothing to do. No session starts, the run says **Nothing to do**, and it is no failure. With **Exit for nothing to do** only that one means it, and any other is a failure: a search with grep exits 1 when it finds nothing and 2 when something is wrong, so 1 suits it.
- 100 or more, or no end within its **Time limit, seconds** (30 seconds unless you say, at most 300): the run failed.

**Try it now** runs the command alone and shows its exit, how long it took and what it printed. Later it runs by itself, in the routine's folder, with your rights and with nobody there, without your shell's profile. Commands on your list of [commands never run](../chat/commands-never-run.md) are refused when you save, and so is what Vitrine never does by itself, such as deleting a whole folder. Both are asked again before each run: a command you put on the list since then does not run, and the routine pauses and tells you why.

Only you set such a command. A session may propose one with a routine: you see all of it before **Accept**, and nothing runs before that. A file it names can still change after you accept. So it runs as that session's command, and cannot change in Vitrine what only you may.

## Let the runs remember

Each run is a session of its own and knows nothing of the one before. Switch on **Keep a memory between runs** and every run starts with what the earlier ones learned and where the last one left off. Before it ends it writes down what it did and what the next one has to know, and a lesson when something went wrong. It is off unless you switch it on.

The routine's page shows all of it under **Memory**:

- **Playbook:** the lessons its runs wrote. They allow a run nothing: the routine's prompt and the project's rules win. You edit, pin, drop and share them as those of a [long-living session](../sessions/long-living-sessions.md#tidy-the-playbook).
- **State:** what the last run left, and what earlier ones did.
- **Undo** beside **Last change** takes back the last thing a run wrote, then the one before it. A lesson you took back is not written again.

When its runs learned something, the Inbox says so once a day, with **Undo** beside each lesson. Switched off, the memory is kept and no run gets it.

In a terminal: `vitrine routine add … --memory`, and `vitrine routine edit "Daily review" --no-memory`.

## Manage them

A routine's details have **Run now**, **Edit…** and **Pause** (or **Resume**), its prompt or command, how it runs, and its **Runs**: when, how each ended and why, what it found, its session, what it cost. An open run shows **What it said**, the session's whole last reply, or a command's output. **Delete** is in its menu (right-click, or the three dots). **Delete** and **Decline** can be taken back: **Undo** in the message that follows, or Z, for ten seconds. A run under way is left to finish.

By keys: J and K move, Enter goes into the details, O opens the session of the last run, `.` opens the menu, `/` filters the list, C makes a routine.

Its **Next times** are the five that come. **Skip the next one**, there or in the menu, misses one time without pausing: the toast offers **Undo** (Z), and **Put it back** works until that time comes.

When a run fails, what follows depends on why:

- What passes by itself (the network, an overloaded service, a plan limit) is tried once more a little later and does not count. A run whose session [carries on after the limit](after-a-plan-limit.md) by itself is not tried again.
- What cannot pass (its folder or its command is gone, a login expired) pauses the routine at once, and the Inbox says why.
- Anything else counts: a routine that failed three runs in a row pauses itself.

A paused routine waits for you: put right what was wrong, then **Resume**. A run's session can say itself that its task failed, or that there was nothing to do; the run then ends so.

After its **Last day** or its last run a routine is **Finished**, and you are told once. Give it a later end, or none, with **Edit…** to run it again.

With **When there is something to say**, a daily check that found nothing stays quiet: the session ends its last message with a line saying what it found, or that there is nothing to report. A command is told when it printed something. A failure or a limit is always told.

The sessions of older runs are archived by themselves, never removed: a routine keeps those of its last ten runs, or as many as **Keep the last runs’ sessions** says. One you took over, pinned or left a question in stays. An open run says when its session is archived, with **Bring back**.

Its prompt may end with "archive yourself when you are done": the session then [archives itself](../sessions/archive-and-bring-back.md) once its turn has ended.

## Held for your plan's limits

When little of your plan's 5-hour window is left, a routine's session waits for the reset and runs then. Its details say "Held until 15:00: 12% of the 5-hour window is left, kept for you". **Run now** does not wait, nor does a routine that runs a command. How much is kept: [Plan limits](../usage/plan-limits.md).

## Proposed by a session

Sessions and the helper may only propose a routine: it shows **Proposed by a session** with **Accept** and **Decline**. It runs only once you accept it. One that runs a command first shows that command whole above its prompt.

## Limits

Runs a day, the longest run, spend per run and how long a command may take are capped in Settings, **Scheduling**. Routines run only while the Mac is awake.

From a terminal:

```bash
vitrine routine add "Daily review" --at "every weekday 9" --cwd ~/Work/shop --prompt-file review.md
vitrine routine edit "Daily review" --check "gh pr list | grep ." --check-nothing 1 --until "15 jan"
```
