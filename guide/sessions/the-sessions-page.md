---
title: The Sessions page
summary: The list of the sessions Vitrine runs, how to group, order and filter it, and what each row shows.
section: Sessions
order: 230
keywords: [sessions page, session list, list, rows, group, order, filter, needs you, asking now, cache ring, context, menu, right click, keys, terminals page, thread, branch, branches, fork, forked session, sent by, another session, who typed]
---

The Sessions page lists the sessions Vitrine runs on the left and shows the open one beside it. It is the page Vitrine opens on (the setting **Opens on**). Until a first session runs in Vitrine, it offers **New session** and a link to [Start here](../start/start-here.md).

## With no session open

Before your first session, the page says how to begin: **New session**, and `vitrine import-history`, which brings in your last 30 days of sessions ([Install, update or remove Vitrine](../start/install-update-remove.md)).

- **Needs you** comes first, a line for each thing that waits on you: a permission, a question, something to do by hand, work to check, with its session's name under it. **Answer** and **Details** unfold it under the line, **Hide** folds it; **Checks** and **Open** go there. Past eight lines, a button shows them all.
- Under it, **Working now** lists what runs and what it does, and **Stopped or due** the sessions that stopped with an error in the last day and the wake-ups that are due. A line opens its session.
- Last, **New since you last looked**: one row of the pictures and videos made since. **Mark all seen** empties it. A page that is only open, with nobody moving the pointer, typing, scrolling or touching it, does not count as a look.

## The list

- **Needs you** is its first group: the sessions that ask you something now, the longest wait on top, and beside its name how many ("3 asking now"; To do's count holds more, such as open items and work to check). The rest is grouped by project. In Advanced mode, **View** over the list groups by **Project**, by state, by ticket or not at all, and orders by **Asking first**, **Latest activity**, **Cache: soonest to expire**, **Name**, **Created** or **By hand** (drag the rows).
- Your [teams](teams.md) stand right under **Needs you**, a heading each with its sessions, the lead first.
- **Filter sessions** narrows by title, folder, ticket or project; it opens from its icon or with /. **View** beside it shows **All**, **Running**, **Asking now** or **Archived**, and its **Filters** pick projects, states and the **Long-living** ones. What is on stands under them, each with its way off, and **Clear filters** resets them.
- **Archived** in **View** lists the archived ones ([Archive and bring back](archive-and-bring-back.md)).
- In Advanced mode you can make your own groups within a project: **Move to group** in a row's menu, then **New group…**.

## A row

- Its icon at the left, and a background with a little of the icon's colour, so you find a session by its colour. A session without an icon shows its project's, else its first letter.
- A gold edge and a small loop beside the title when it is [long-living](long-living-sessions.md): it goes on by itself while it has steps left. Every other session is short-living and has neither.
- A mark at its right, before its age, for its state: an orange diamond for **Asking now**, an orange stop sign when it is blocked and its second line says by what ([A blocked session](blocked-sessions.md)), a green dot for **Working**, a grey ring for **Idle**, a dash when it does not run (**Sleeping**), a red cross when it stopped with an error in the last day, a ring round a dot when it runs elsewhere.
- The title, its ticket first (until a session has one, the first words of its first prompt); in bold while something happened in it since you last looked on any of your devices. A second line only when there is something to say: what it asks, what it does now, why it stopped, where else it runs, what it waits for or when it wakes. A session that rests shows the first sentence of its last message there. **May have stopped before the end** means that it said what it does next and then did nothing: **Keep going**, in its menu, over its chat and on its page, sends "Continue from where you stopped". Settings, Sessions, turns either off. With **List density** on **Comfortable** (Settings, Sessions) every row has one.
- At its right how long ago it was last active, and before it one warning when there is one: the prompt cache in its last ten minutes, a context that is getting full, use far above your usual.
- Everything else is one step away (why it sleeps, its folder, its cache and context, the heavy slot, answers waiting, the next wake-up): hover the row's right end, move to the row with the keyboard, or on a touch screen open the row's menu, which starts with it. The open session's bar shows it too.
- The ring is the prompt cache: orange in its last ten minutes, red in its last three. While it is alive the next prompt is cheap; after, the whole conversation is read again at full price. Order by **Cache: soonest to expire** to see it on every row: blue while alive, dashed grey once expired.
- On a session that sleeps these numbers are grey, since nothing runs: hover one to read what it means. What waking it costs is said when you are about to send.
- **Running elsewhere: close it there first** when its Claude Code runs in another terminal.
- On a phone, what you can do with a session that is not running here: a message wakes it or brings it back, or you can read and answer it ([by where it runs](resume-a-session.md)).

## Threads: a session and its branches

A branch is a copy of a session's conversation that goes on as a session of its own; the original stays as it was. **Branch** in a session's menu makes one ([Branch a session](branch-a-session.md)); so does Claude Code with `/branch`, or when started with `--fork-session`. A session and its branches together are a thread.

- The branches fold under their session, behind a line that counts them ("2 branches"). Press the line, or Enter or Space on it, to open or fold them. Folded, it also says how many work or ask now.
- A thread is folded unless you have one of its sessions open, or a branch was made since you last looked. What you fold or open by hand stays so in this browser. A filter shows every branch it matched.
- After **Rewind to before this** the conversation as it was folds under the session too, marked "before rewind" ([Go back to an earlier prompt](rewind-a-session.md)).
- A branch you put in another group stays there, with "branch of" and its session's title under it. Moving a session into a group takes the branches under it along.
- On a branch's page and in its bar, **Branched from** leads to the session it came from (**Woken as a branch of**, when that session's own wake-up made it); under it stand that session's other branches (**Also branched from it**); the session itself lists its **Branches**. On a phone they are in the session's menu. A session made on another computer, or removed, shows as "a session Vitrine does not have".

## Actions

Every action is in the row's menu: right-click, the menu key or Shift+F10, a long press, or the row's "more" button. **Wake** or **Stop**, **Keep awake**, **Rename**, **Branch**, **Mark as read**, **Done** or **Bring back**, **Copy**, **Open elsewhere** and **Remove terminal**. Under **On its own**, how it goes on with nobody there: **Carry on after a limit** and **Make long-living…**. Under **More** is what you need now and then: **Change icon…**, **New session here** and **Choose**. Advanced mode adds **Activity**, **Compact**, **Ask**, **Move to group**, **Accept prompts by itself** and, while that setting is on, **Decline prompts while I am away** under **On its own** and, under **More**, **Remind me…** and **Make a routine from this…**; a phone has **Ask** too. With several rows chosen (Cmd or Ctrl click, Shift click, or x), the menu acts on all of them. The palette (⌘K) has the same for the open session.

## When one session types into another

When a session sends a prompt or keys to another one with a command, the chat says **Sent by the session** and its title above that prompt, the other session's Activity lists it, and the **Inbox** gets one notice for the two of them with a count (none when it started that session itself). Vitrine shows this and stops nothing: a program that wants to hide who it is still can.

## Keys

| Key | Does |
|---|---|
| j, k | Next, previous session |
| w | The next session that asks now, from any page (in the Calendar w is the week) |
| . | The menu of the line in focus, else the open session's |
| f | Full window; with no session open, **View** |
| / | Filter |
| n | **New session** |
| l | Hide or show the sidebar |
| o | Fold or unfold a group |
| x | Choose a row |
| e | **Done** |
| r | **Rename** |

Two counts, two meanings. **Asking now** is a session that stopped to ask you something (a question, a permission, the folder's trust): the first group of the list and the window's title. **Needs you** is all that waits on you: those, the open questions and action items, and the sessions to check. The count on **To do** and the page with no session open show that one.

Related: [The Map](the-map.md) (the same sessions as one picture), [A session's three views](a-sessions-views.md), [Start a session](start-a-session.md).
