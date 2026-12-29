---
title: Routines
summary: Saved tasks Vitrine runs by itself at their times: a Claude Code session started with a prompt, or a command.
section: Reminders, routines and wake-ups
order: 720
keywords: [routine, scheduled task, cron, recurring, every day, nightly, automation, run now, schedule a session]
---

A routine starts a Claude Code session with a prompt, or runs a command, at its times or when you press **Run now**. The **Routines** page (an icon in the sidebar, or under **More pages**, the three dots, G R, or the palette; Advanced mode) lists them, the ones that need you first: a line each with how the last run ended, what it found and when the next one comes. The chosen one's details stand beside the list, on a phone on a page of their own.

## Make one

1. On the **Routines** page, press **New routine**. **Start from** offers five to begin with: a morning brief, the open pull requests, a dependency check, merged branches, and the docs against the code. Each fills in all but the folder, and none changes anything by itself.
2. Give it a **Name**.
3. Under **What it does**, choose to start a session (give its **Prompt**) or run a **Command**.
4. Pick the **Project** or type the **Folder** it runs in.
5. **When**, in words: "every weekday 9:00", "tomorrow 14:00", or empty for **On demand**. It shows how it read them (**Understood:**) and the first times that gives before you save.
6. For a session, optionally: **Permissions**, **Model** and **Effort**. Left as they are, a run starts as any new session does. A run that asks for permission waits for you on **To do**, so a run at night does more with **Accept edits** or **Auto**. **Bypass permissions** is not offered here.
7. Optionally: **When a time is missed** (**Run late once**, **Skip** or **Ask me**; a new routine runs late once), **Notify me** (**Always**, **When there is something to say**, **Only on failure**, **Never**), **Keep the last runs’ sessions** and its **Limits**.
8. Press **Make routine**. Nothing is saved or run before that.

**Make a routine from this…** in a session's menu (under **More** in the Sessions list) fills the form in with the session's title, first prompt, folder and model. **Duplicate…** in a routine's menu fills it in from that routine.

## Manage them

A routine's details have **Run now**, **Edit…** and **Pause** (or **Resume**), its prompt or command, how it runs, and its **Runs**: when, how each ended and why, what it found, its session, what it cost. An open run shows **What it said**, the session's whole last reply, or a command's output. **Delete** is in its menu (right-click, or the three dots). **Delete** and **Decline** can be taken back: **Undo** in the message that follows, or Z, for ten seconds. A run under way is left to finish.

By keys: J and K move, Enter goes into the details, O opens the session of the last run, `.` opens the menu, `/` filters the list, C makes a routine.

Its **Next times** are the five that come. **Skip the next one**, there or in the menu, misses one time without pausing: the toast offers **Undo** (Z), and **Put it back** works until that time comes.

A routine that failed three runs in a row pauses itself and waits for you.

With **When there is something to say**, a daily check that found nothing stays quiet: the session ends its last message with a line saying what it found, or that there is nothing to report. A command is told when it printed something. A failure or a limit is always told.

The sessions of older runs are archived by themselves, never removed: a routine keeps those of its last ten runs, or as many as **Keep the last runs’ sessions** says. One you took over, pinned or left a question in stays. An open run says when its session is archived, with **Bring back**.

Its prompt may end with "archive yourself when you are done": the session then [archives itself](../sessions/archive-and-bring-back.md) once its turn has ended.

## Held for your plan's limits

When little of your plan's 5-hour window is left, a routine's session waits for the reset and runs then. Its details say "Held until 15:00: 12% of the 5-hour window is left, kept for you". **Run now** does not wait, nor does a routine that runs a command. How much is kept: [Plan limits](../usage/plan-limits.md).

## Proposed by a session

Sessions and the helper may only propose a routine: it shows **Proposed by a session** with **Accept** and **Decline**. It runs only once you accept it.

## Limits

Runs a day, the longest run, spend per run and how long a command may take are capped in Settings, **Scheduling**. Routines run only while the Mac is awake.

From a terminal:

```bash
vitrine routine add "Daily review" --at "every weekday 9" --cwd ~/Work/shop --prompt-file review.md
```
