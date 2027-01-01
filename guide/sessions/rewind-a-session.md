---
title: Go back to an earlier prompt
summary: Take a session back to just before one of your prompts, change the prompt and send it again, with the conversation as it was kept.
section: Sessions
order: 236
keywords: [rewind, rewind to here, go back, undo, earlier prompt, edit a prompt, change a prompt, resend, restore files, put files back, undo file changes, checkpoint, before rewind]
since: 2026-12
---

When a prompt led the wrong way, you can take the session back to just before it and ask differently. What came after the prompt is no longer sent to Claude, and nothing is lost: the conversation as it was is kept beside the session.

## Rewind to a prompt

1. In the Chat of a session Vitrine runs, right-click your prompt, or press its "more" button (on a phone, always the button). With the keyboard, move to the prompt and press the menu key or Shift+F10.
2. Choose **Rewind to before this**. The dialog says what will happen, and what it costs when the session was idle for more than about an hour.
3. Press **Rewind**.

The session goes on in a copy of the conversation that ends just before the prompt. The prompt's text comes back to the box: change it and send it. Images it had are not brought back; attach them again.

To try another way and keep both going, branch instead ([Branch a session](branch-a-session.md)).

## The conversation as it was

It folds under the session on the Sessions page, with "before rewind" and the time beside its title, together with the session's branches ([Threads](the-sessions-page.md#threads-a-session-and-its-branches)). It opens on its own page, which says when it was rewound and where it continued.

## Restore files too

A rewind changes the conversation only: files are not put back. To put them back as well, choose **Restore files…** in the same menu, then **Open the menu**: Vitrine types `/rewind` in the session's terminal and shows it. Claude Code's own menu there offers to restore the files that Claude's edit tools changed since a prompt; what a command changed is not restored. Vitrine does not change files itself. The entry is there in Advanced mode.

A session [without a terminal](run-without-a-terminal.md) has no such menu, so **Restore files…** on a prompt asks you here:

1. The dialog lists the files that would change and how many lines come back and go. Nothing has changed yet.
2. Press **Restore** to put those files back to how they were at that prompt, or **Cancel**.

What you changed in these files yourself since then goes too, and Vitrine keeps no copy: commit first if you are not sure. When a file changed after the list was shown, nothing is put back and the list is read again.

Do this before **Rewind to before this** if you want both: the copy has no saved files from before it.

## Rewound in the terminal

`/rewind` in the terminal, or Escape twice, takes the same session back without a copy. Once you send the next prompt, the Chat leaves out what was rewound and says how many earlier messages it was.

## If it does not work

- **Rewind to before this** is grey while Claude works or waits on a question: once it has finished, or you have answered, try again.
- **Restore files…** is grey in a session without a terminal and names a restart of the session daemon: the one that runs is older than this. Files can be put back for what Claude changes after the restart.
- "Claude Code kept no copy of the files at this prompt": the prompt is from before that restart, or the session went on in a copy since.
- "The terminal's input box holds unsent text": send it or clear it in the terminal first, since what Vitrine types would be added to it.
- "Nothing comes before the first prompt": start a new session with the prompt instead.
- "Claude Code did not go on in the copy": the session is as it was. Look at its terminal; something may be open there.
