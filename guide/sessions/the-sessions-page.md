---
title: The Sessions page
summary: The list of the sessions Vitrine runs, how to group, order and filter it, and what each row shows.
section: Sessions
order: 230
keywords: [sessions page, session list, list, rows, group, order, filter, needs you, cache ring, context, menu, right click, keys, terminals page, thread, branch, branches, fork, forked session, sent by, another session, who typed]
---

The Sessions page lists the sessions Vitrine runs on the left and shows the open one beside it. It is the page Vitrine opens on (the setting **Opens on**).

## With no session open

- **Needs you** comes first, one line for each thing that waits on you: a permission, a question, something to do by hand, a session that stopped with an error, a wake-up that is due. **Answer** or **Open** shows the rest under the line, or opens the session.
- Below it, how many sessions work and the pictures and videos made since you last looked. **Mark all seen** empties them.

## The list

- Grouped by project by default. **Group and order** over the list groups by **Project**, by state, by ticket or not at all, and orders by **Needs you first**, **Latest activity**, **Cache: soonest to expire**, **Name**, **Created** or **By hand** (drag the rows).
- **Filter sessions** narrows by title, folder, ticket or project; **Filters** picks projects and states; **Clear filters** resets them.
- **Archived** beside the filter lists the archived ones ([Archive and bring back](archive-and-bring-back.md)).
- Within a project you can make your own groups: **Move to group** in a row's menu, then **New group…**.

## A row

- The title, its ticket first, and a shade for its state: **Working**, **Idle**, needs you, or quiet when it does not run (**Sleeping**).
- A ring for its prompt cache: blue while alive, orange in its last ten minutes, red in its last three, dashed grey once expired. While it is alive the next prompt is cheap; after, the whole conversation is read again at full price. Hover it for the time left.
- How full its context is, and a dot for what happened since you last looked.
- **Running elsewhere: close it there first** when its Claude Code runs in another terminal.
- On a phone, what you can do with a session that is not running here: a message wakes it or brings it back, or you can read and answer it ([by where it runs](resume-a-session.md)).

## Threads: a session and its branches

A branch is a copy of a session's conversation that goes on as a session of its own; the original stays as it was. **Branch** in a session's menu makes one ([Branch a session](branch-a-session.md)); so does Claude Code with `/branch`, or when started with `--fork-session`. A session and its branches together are a thread.

- The branches fold under their session, behind a line that counts them ("2 branches"). Press the line, or Enter or Space on it, to open or fold them. Folded, it also says how many work or need you.
- A thread is folded unless you have one of its sessions open, or a branch was made since you last looked. What you fold or open by hand stays so in this browser. A filter shows every branch it matched.
- After **Rewind to here** the conversation as it was folds under the session too, marked "before rewind" ([Go back to an earlier prompt](rewind-a-session.md)).
- A branch you put in another group stays there, with "branch of" and its session's title under it. Moving a session into a group takes the branches under it along.
- On a branch's page and in its bar, **Branched from** leads to the session it came from; that session lists its **Branches**. A session made on another computer, or removed, shows as "a session Vitrine does not have".

## Actions

Every action is in the row's menu: right-click, the menu key or Shift+F10, a long press, or the row's "more" button. **Wake** or **Stop**, **Compact**, **Keep awake**, **Rename**, **New session here**, **Mark as read**, **Done** or **Bring back**, **Copy** and **Remove**. With several rows chosen (Cmd or Ctrl click, Shift click, or x), the menu acts on all of them. The palette (⌘K) has the same for the open session.

## When one session types into another

When a session sends a prompt or keys to another one with a command, the chat says **Sent by the session** and its title above that prompt, the other session's Activity lists it, and the **Inbox** gets one notice for the two of them with a count (none when it started that session itself). Vitrine shows this and stops nothing: a program that wants to hide who it is still can.

## Keys

| Key | Does |
|---|---|
| j, k | Next, previous session |
| w | The next session that needs you |
| / | Filter |
| o | Fold or unfold a group |
| x | Choose a row |
| e | **Done** |
| r | **Rename** |

The sidebar and the window's title count what needs you.

Related: [A session's three views](a-sessions-views.md), [Start a session](start-a-session.md).
