---
title: Send a message
summary: Write to a session from its chat, attach files, interrupt it, and what happens when its cache has expired.
section: The chat view
order: 310
keywords: [send, message, prompt, write, chat box, type, attach, attachment, image, photo, heic, file, paste, interrupt, esc, stop turn, queue, cache expired, costly send, slash command, @ file, hook notes, notes under prompt, notes for the session]
---

The chat shows the session's conversation and a box that types into the session, as if you typed in its terminal.

## Send

1. Open the session and its **Chat** view (T switches between chat and terminal).
2. Write in the box (**Message Claude…**). Shift+Enter adds a line; the up arrow brings back earlier prompts.
3. Press Enter or **Send**.

- A sleeping session wakes first: the box says "Sleeping: sending wakes it".
- While Claude works, your message waits its turn ("Waits its turn: sent while Claude worked").
- Slash commands go as typed. / lists commands and skills, @ lists files and folders.
- **Interrupt** (or Esc) stops Claude's turn, as Esc does in the terminal. A message interrupted before Claude answered comes back to the box.

What you write and do not send stays in the box when you switch view or session, and is there when you open the session on a paired phone or in another browser.

If the text changes on another device while you write here, the box keeps yours and says **Changed on another device.** Press **Use that text** to take the other one, or **Keep this text**. If you just write on, yours is the one kept.

On a phone the row under the conversation holds three things: **More for this message** (the +), the box and **Send**. The + opens **Attach a file**, **Saved prompts**, **Set aside this prompt** and, when there are some, **Prepared prompts**. While Claude works and the box is empty, the button at the right is **Interrupt**; once you write, it is **Send** again and **Interrupt** sits at the end of the line above the box.

## Attach a file

Press **Attach a file**, or paste or drop it on the box: images, PDFs and text files up to 10 MB each. They go with the next message. While a file is on its way, it shows how much of it was sent. A file that did not get through, because the connection dropped, keeps its place above the box with **Try again**. To stop one that is still on its way, remove it. An iPhone's photo (HEIC) is turned into a JPEG for Claude when Vitrine runs on a Mac.

## The terminal's own box

A session has one input box, Claude Code's. If text was typed in its terminal and not sent (on this Mac or from a phone), the chat says so under the box: "The terminal’s input box already holds unsent text (…). What you send is added to it, and both are sent together." Clear or send that text in the terminal first to keep the two apart.

## When the cache has expired

A session's prompt cache lives a short while. Past it, the next message reads the whole conversation again at full price. When that conversation is large (**Ask from**, 500,000 tokens by default), sending asks first: **Send with the cache expired?** Press **Send anyway** (or Enter again), **Compact first**, or **Back**. **Ask before a costly send** turns this off (Settings, **Sessions**).

## Answers waiting

Answers you gave from To do "with the next prompt" go with your next message; the box lists them above it ([To do and questions](../todo/to-do-and-questions.md)).

## Notes under your prompt

Vitrine's hooks add short notes for the session to some prompts (reminders Claude reads, such as the session's open questions and action items). The chat folds them into one line under your prompt, such as "Vitrine added 2 notes for the session"; press it to read them. Your answers that went with the prompt always show. **Show the notes Vitrine’s hooks add** (Settings, **Sessions**) chooses **Folded**, **Always open** or **Hidden**.

Related: [Prepared and saved prompts](prepared-and-saved-prompts.md), [Answer permission prompts](answer-permission-prompts.md).
