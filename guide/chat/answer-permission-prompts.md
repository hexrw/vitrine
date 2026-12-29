---
title: Answer permission prompts
summary: Allow or deny what a session asks permission for, from its chat, To do or the terminal.
section: The chat view
order: 330
keywords: [permission, allow, deny, approve command, permission prompt, wants to run, wants to edit, waiting for permission, blocked, stuck]
---

When Claude Code asks permission (to run a command, edit a file, fetch a page), the session waits on you. Its row shows that it needs you, and To do lists it.

## Answer from the chat

The chat shows a card over the message box, such as "Run a command?" with Claude's reason beside it, and under it what it wants to do. An orange diamond marks it, as it marks the session in the list.

- **Allow once**: this time only.
- The other choices Claude Code offers, such as always allowing it. Point at one to see where it is saved: this session, this project or all your projects.
- **Deny**, or **Deny…** to tell Claude why (**Why you deny it**; Claude reads it).

⌘Enter (Ctrl+Enter off a Mac) presses the card's main button, **Allow once** here. It works from the message box too while nothing is written there, as the box then says; with something written the key sends it, as always. It does nothing in any other text field, nor in the first half second of a card, so a stray key allows nothing. A command or a change longer than its box has **Read on** under it, and the key reads on until the end was in view; only then does it allow. Once a card is answered, the message box has the focus, so the same key answers the next one.

A file edit shows as a diff: the lines that go and the lines that come, among those that stay. An edit whose old and new text are the same says that it changes nothing. A file written whole shows all its lines; the card cannot say what stood there before.

A command that asks to run outside Claude Code's sandbox says **Runs outside the sandbox** over the buttons. No key allows it: click **Allow once**. Under a command the card also says when it runs in the background and how long it may take, such as "in the background · up to 10 min".

The terminal shows the same question at the same time; the first answer counts. The card then reads "Answered here", "Answered in the terminal" or "Allowed once".

If the card says "Vitrine restarted while this waited: answer it in the terminal.", press **Open the terminal** and answer there.

On a phone the card is a sheet you can put away with **Later** and bring back from the line above the message box ([Vitrine on a phone](../remote/vitrine-on-a-phone.md#when-a-session-waits-on-you)).

## From To do

To do lists every permission prompt a session waits on, first on the page, with the same card to answer in place; so does the Sessions page with no session open, under **Needs you**. When Vitrine cannot answer it from there, the item has **Open the session** instead ([To do and questions](../todo/to-do-and-questions.md)).

## Not every time

To let Vitrine allow some prompts for you after a short wait: [Accept prompts by itself](accept-prompts-by-itself.md). What happens to one you do not see: [When nobody answers](when-nobody-answers.md). What no session may run at all: [Commands never run](commands-never-run.md).
