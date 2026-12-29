---
title: Archive and bring back
summary: Put finished sessions away with Done, find them again, and bring one back.
section: Sessions
order: 260
keywords: [archive, wrap up and archive, archive itself, done, finish session, close session, hide session, clean up, bring back, unarchive, restore session, archived, old sessions]
---

Archiving takes a session out of the list, the board and the counts. Nothing is deleted.

## Archive with Done

1. Choose **Done** in its menu, or press e on its row. Several rows chosen (Cmd or Ctrl click, Shift click) archive together.
2. The dialog shows what each one leaves open: a pull request not merged, uncommitted changes, open questions and action items, a prompt cache still alive, that it is working. These are warnings; nothing blocks. With nothing open it says "Nothing is left open."
3. Press **Archive**.

A running session is put to sleep first, and its pending wake-ups are cancelled. The toast has **Undo** and **Show archived**.

## Tell a session to archive itself

Tell it so in the chat: "wrap up and archive". It finishes and records its work, and Vitrine archives it once its turn has ended. Until then its row says "Archives after this turn", and its page says it under **Scheduled**. To keep it, send it another prompt, press **Cancel** beside those words, or choose **Cancel archiving itself** in its menu or on its page. When Vitrine cannot do it within an hour of the turn's end, because the Mac slept or text waits in its box, it drops it and the session stays.

The [Inbox](../todo/the-inbox.md) then tells you which session archived itself and what it finished; **Bring back** is on its page. A session does not archive itself while it has a question open for you, a wake-up pending or a compaction scheduled, and it does it only when you tell it to. **Sessions may put themselves to sleep and archive themselves** (`sessionSelfControl`) turns it off. A routine's prompt may tell its session to archive itself when it is done.

## Find archived sessions

On the Sessions page, open **View** over the list and choose **Archived**: each archived session shows with why and when ("Archived by you", "Archived itself", "Archived after 30 days untouched", "Archived: its temporary folder is gone"). One that another session archived by a command says which: "Archived by the session “Fix the cart”".

## Bring one back

- Choose **Bring back** in its menu, on its page, or in its bar on the Sessions page.
- Or send it a prompt: its chat box says "Archived: sending brings it back", and sending brings it back and wakes it.

Opening an archived session, on the Sessions page or as its own page, leaves it archived: it shows its last screen, says why and since when it was archived, and offers **Bring back**. Nothing starts until you bring it back.

## Archived by itself

A session nobody touched for **Archive when untouched for** (`sessionArchiveAfterDays`, 30 days) is archived by itself, unless it is running or has an open question or action item for you. One whose temporary folder is gone is archived at once.

To delete an archived session for good: [Remove a session for good](remove-a-session.md).
