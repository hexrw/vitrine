# Where the owner writes from

Each of the owner's messages keeps where it was written: the desktop app, a browser on this computer, the iPhone app, a paired device, a linked computer, a terminal. The owner sees it on the message, a session can ask, and it hears it unasked when it changes. How to, step by step: [Where you write from](../guide/chat/where-you-write-from.md).

| Path | Owns |
|---|---|
| `src/server/sent-from.ts` | The decision, of a route's request and of a terminal's WebSocket |
| `src/shared/sent-from.ts` | The words: a place in a sentence, the one word of `--from`, the line for a session |
| `src/shared/sent-hint.ts` | What a page may say of itself; apart, as the first load needs it |
| `src/core/sent-from.ts` | What is kept, what was typed in a terminal, the last place |
| `src/hooks/sent-from.ts` | The line with a prompt |
| `web/src/lib/sent-from.ts`, `web/src/components/sent-mark.tsx` | The page's hint; the mark on a message |

## What decides it

| Kind (`SentKind`) | The sure sign |
|---|---|
| `device` | The paired device's cookie (check 7 of the gate), with its name. Phone, tablet or computer by its browser's user agent |
| `phone-app` | A paired device whose user agent has `VitrineApp/<version>`, which the iPhone app adds ([ios.md](ios.md)) |
| `computer` | A linked computer's key, with its name |
| `desktop` | A direct request of this computer whose user agent has `VitrineDesktop/<version>` (`user_agent` in `desktop/src-tauri/src/rules.rs`) |
| `browser` | A direct request of this computer whose user agent names a browser |
| `here` | This computer, and no more is known |
| `terminal` | Typed in a terminal outside Vitrine, in `vitrine session attach`, or sent by a command outside every session |

Anyone else, such as a request from outside with the board's token, is nobody this can name: nothing is kept.

**The page's hint.** With each write a page sends `X-Vitrine-From`, and a terminal's WebSocket `?from=`: `desktop` (the app's start script was there), `narrow` (under 640 px), `touch`. It is believed only where nothing surer speaks: a paired device stays that device whatever it claims. `desktop` counts only on this computer and only when the user agent names no browser, which is how an app from before its own word is told; on Linux, where that web view calls itself Safari, such an app is `here`. `narrow` is kept beside the kind and makes no other place of it. `touch` tells an iPad, whose browser calls itself a Mac.

## Where it is kept

All prompts of the owner's meet in `session_sends`, where the chat and the prompt hook already found who sent one ([sessions.md](sessions.md#sent-by-command)). Its column `sent_from` holds the place as small JSON; of the words there is only the hash.

- **What Vitrine types for the owner**: the chat's prompt, a new session's or a branch's first one, an answer sent now, the answer to a blocker. `sendAsOwner` writes the row before it is typed, and forgets it when the daemon refuses.
- **Typed in a terminal.** The daemon does not know whose keys they are. The server notes on each Enter which view it came from (`noteTyped`, one row a session, written over); `vitrine session attach` notes `terminal`. The prompt hook then hears the words and keeps them with that place (`heardFrom`), when nothing that was sent has the same words. Enter inside a paste is none, and one that no prompt follows (a menu, a dialog) is no message.
- **In a terminal outside Vitrine** the prompt hook keeps `terminal` for a person's own `claude` (`CLAUDE_CODE_ENTRYPOINT` is `cli`, started from no session); a script's `claude -p` has none.
- **A word that types nothing**: an answer for the next prompt, a permission card, and a message to the Master or the helper count for the last place only, one row written over.
- **On the record**: a question's answer and a closed item carry `sentFrom`, a blocker `answerFrom`. Opened again, the place goes with the word.

A prompt with the owner's row is found in the transcript up to an hour after it was sent, as one may wait for a long turn. What is not the owner's has no place: another session's prompt, the Master's, a wake-up's, a routine's, Vitrine's own. Old messages have none either. Two messages typed in a terminal while the session works, from two places, may leave the first without one.

## Who reads it

- **The owner**: the mark beside the time in the chat (`ChatPromptItem.sentFrom`).
- **A session**: `vitrine presence` reads the store for the session it runs in and for the last place anywhere, which names no session. There is no way to ask for another one's, and no route for it. `--from` prints `desktop`, `browser`, `phone-app`, `phone`, `tablet`, `computer`, `terminal` or `unknown`: of the last message to this session, else of the last anywhere. `--json` has both under `wroteFrom`.
- **A paired device or a linked computer** reads it with the messages it may read.

The name and the kind are all there is: never an address, a token or a user agent. A name is cut to one line of 60 characters without quotes, since sessions read it.

## The line with a prompt

`changeNote` says one line when the place is another one than the session last heard, and at its first prompt from a phone; never twice, and never for a prompt that is not the owner's. What was last heard is the file `sent-from` among the hook's for the session ([dev/claude-setup.md](dev/claude-setup.md)), emptied at a compaction. The hook reads the store alone, so the server may be away, and a failure never fails the prompt. The setting `tellSentFrom` (Settings, Sessions; on, Mac-only) turns the line off and nothing else.

## Tests

`tests/sent-from.test.ts`: a case for each kind, the claim that is not believed, the words, a request of a paired phone to what is kept of it, the note only on a change. `tests/e2e/sent-from.e2e.ts`: from the message box to the mark, at a phone's width too, and `vitrine presence`.
