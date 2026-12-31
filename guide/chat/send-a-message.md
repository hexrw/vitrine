---
title: Send a message
summary: Write to a session from its chat, attach files, interrupt it, and what happens when its cache has expired.
section: The chat view
order: 310
keywords: [send, message, prompt, write, chat box, type, attach, attachment, drag, drop, drag a file to another session, image, photo, heic, file, paste, interrupt, esc, stop turn, queue, cache expired, costly send, slash command, @ file, hook notes, notes under prompt, notes for the session, speak, voice, dictate, dictation, microphone]
---

The chat shows the session's conversation and a box that types into the session, as if you typed in its terminal.

## Send

1. Open the session and its **Chat** view (T switches between chat and terminal).
2. Write in the box at the bottom (**Message Claude**). Shift+Enter adds a line; the up arrow brings back earlier prompts. At its right edge the box says which model the session runs on, and its mode when it is not the usual one.
3. Press Enter or **Send**.

In a chat with nothing said yet, the lines over the box are what the project's last three sessions were started with: press one to put it in the box.

- A sleeping session wakes first: the box says "Sleeping: sending wakes it".
- While Claude works, your message waits its turn ("Waits its turn: sent while Claude worked").
- Slash commands go as typed. / lists commands and skills, @ lists files and folders.
- **Interrupt** (or Esc) stops Claude's turn, as Esc does in the terminal. The button stands in Send's place while Claude works and the box is empty, and before it once you write. A message interrupted before Claude answered comes back to the box.
- Esc in the empty box, while Claude does not work, leaves it: the page's own keys then work, such as J for the next session. I or Enter goes back to the box.

What you write and do not send stays in the box when you switch view or session, and is there when you open the session on a paired phone or in another browser ([What follows you between devices](../remote/what-follows-you.md)).

If the text changes on another device while you write here, the box keeps yours and says **Changed on another device.** Press **Use that text** to take the other one, or **Keep this text**. If you just write on, yours is the one kept.

On a phone the row under the conversation holds three things: **More for this message** (the +), the box and **Send**. The + opens **Attach a file**, **Saved prompts**, **Set aside this prompt** and, when there are some, **Prepared prompts**. While Claude works and the box is empty, the button at the right is **Interrupt**; once you write, it is **Send** again and **Interrupt** sits at the end of the line above the box.

## Speak a prompt

Press **Speak** (the microphone beside the box, or inside it on a phone; ⌘⇧U or Ctrl+Shift+U). What you say becomes text in the box: read it, change it, send it. Nothing is sent by itself.

- On a Mac, in a browser that recognises speech on the device: the button listens. A small panel shows the language and the words still settling. The browser asks for the microphone the first time, and may fetch the language once.
- In Safari, and in any browser that cannot do that: the button puts you in the box. Press the microphone key, or choose Edit, Start Dictation, and speak.
- On an iPhone: the button puts you in the box. Tap the microphone on the keyboard and speak.

While the button listens, Enter or **Stop listening** ends it and keeps the words; Esc takes back what you just said. If the microphone was refused, allow it for the page in the browser's site settings and press **Speak** again.

The same button is in To do's answers, a request's card, the helper, the master's chat and New session's first prompt.

Where the audio goes: Vitrine keeps no audio and sends none. With **Voice input** on **On this device** the button listens only where the browser recognises speech on the device itself. The system's own dictation follows the system's settings: on a Mac, Keyboard in System Settings says whether it stays on the Mac. **Also the browser’s own service** lets a browser send what you say to its maker; **Off** removes the button. **Voice languages** lists the languages you speak (Settings, **Sessions**).

## Attach a file

Press the + beside the box and choose **Attach a file**, or paste or drop it on the box: images, PDFs and text files up to 10 MB each. They go with the next message. While a file is on its way, it shows how much of it was sent. A file that did not get through, because the connection dropped, keeps its place above the box with **Try again**. To stop one that is still on its way, remove it. An iPhone's photo (HEIC) is turned into a JPEG for Claude when Vitrine runs on a Mac.

To take a file to another session, drag it over that session in the list and rest there for a moment: the session opens, and you drop the file on its box. The box says whose message it goes into. This also works in the list's dropdown when the list is folded, on the **Chat** tab, and on a line of To do or the Inbox that has a session.

Or drop the file right on the session in the list. It is attached to that session's next message without opening it, and the notice has **Undo**.

Without a mouse, open the other session and use **Attach a file** there.

## The terminal's own box

A session has one input box, Claude Code's. If text was typed in its terminal and not sent (on this Mac or from a phone), the chat says so under the box: "The terminal’s input box already holds unsent text (…). What you send is added to it, and both are sent together." Clear or send that text in the terminal first to keep the two apart.

## When the cache has expired

A session's prompt cache lives a short while. Past it, the next message reads the whole conversation again at full price. When that conversation is large (**Ask from**, 500,000 tokens by default), sending asks first: **Send with the cache expired?** Press **Send anyway** (or Enter again), **Compact first**, or **Back**. **Ask before a costly send** turns this off (Settings, **Sessions**).

## Answers waiting

Answers you gave from To do "with the next prompt" go with your next message; the box lists them above it ([To do and questions](../todo/to-do-and-questions.md)).

## Pictures in an answer

A picture Claude names in its answer, a plan or a report shows when Vitrine keeps the file. One that is elsewhere on the web shows as its words with a link, such as "picture at example.com": nothing is fetched from there until you open it.

## Notes under your prompt

Vitrine's hooks add short notes for the session to some prompts (reminders Claude reads, such as the session's open questions and action items). The chat folds them into one line under your prompt, such as "Vitrine added 2 notes for the session"; press it to read them. Your answers that went with the prompt always show. **Show the notes Vitrine’s hooks add** (Settings, **Sessions**) chooses **Folded**, **Always open** or **Hidden**.

Related: [Prepared and saved prompts](prepared-and-saved-prompts.md), [Answer permission prompts](answer-permission-prompts.md).
