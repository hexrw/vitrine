# The chat view

A session's conversation as a chat, beside its terminal. One process runs the session, as it always did: Claude Code in a terminal the session daemon owns (`docs/sessions.md`), or a terminal Vitrine does not run at all. The chat is a second view of it, built from what the transcript holds and what Claude Code's hooks say while it works; what the owner writes in it is typed into the terminal. Nothing is stored and the daemon is not involved beyond its existing calls.

| Part | Comes from |
|---|---|
| The conversation: prompts, Claude's text, tool calls and their results, compactions, `/clear`, mode and model changes, stops | The transcript, read as the page asks (`src/core/conversation.ts`) |
| The reply's lines while Claude writes | The `MessageDisplay` hook, posted to the server (`src/server/chat-live.ts`) |
| Whether Claude works or waits | Claude's status in its live session file, as everywhere in Vitrine |
| Permission prompts, questions, plan approval as cards | A held `PermissionRequest` hook |
| Sending a prompt, a slash command, Esc | The daemon's `prompt` and `send` calls (hosted sessions only) |

## Where it shows

- The Sessions page: Chat | Terminal in the session's bar (`T` switches; on the switch an arrow moves the focus at once, so Space right after picks that view). The terminal keeps running under the chat with its size, screen and scroll, hidden (`visibility: hidden`, `inert`), so switching never resizes the session's terminal. The choice is kept per browser (`vitrine.sessions.pane`); a browser that has not chosen follows the setting `sessionDefaultView` (Open a session on; default `chat`). The e2e seed sets it to `terminal`, where the Sessions page's specs work. On a phone only the other view's button shows.
- A session's page: a Conversation section, for any session whose transcript Vitrine can read, hosted or not. Show asks for the conversation at once (`askConversation` in `web/src/api/chat.ts`, the read the view makes) while the view's code loads, and draws the view as soon as that code is in: imported by hand, not through `lazy()` and Suspense, which held it back 300 ms and asked for the conversation only then. Measured on a 29 MB transcript with 267 subagents: the first row 0.33 s after Show before, the conversation answered in 3 to 12 ms.
- To do and the Activity panel's Waiting group: the same card when a request is held (`features/chat/held-request.tsx`), the dialog read from the screen otherwise (`docs/sessions.md`, "Answering questions from the board").
- The Inbox gets nothing: it holds what happened, never what waits (`docs/inbox.md`); To do already lists the dialogs sessions wait on.

Every control has a visible label where a person looks for it, and works by mouse alone and by keys alone (Tab, the arrows, Space, Enter, Esc):

| Control | Where |
|---|---|
| Chat \| Terminal | The session's bar (the words Chat and Terminal); "Show the chat" or "Show the terminal" in the session's menus (the row's right-click and "more" menus, the bar's menu, the palette), under the ways to open it, with its key `T` on the open session; `T` |
| The prompt box | Under the chat, "Message Claude…", its keys written under it (with `@ a file · / a command`, so the menus are found); a send button; Attach a file beside it; Skip to the message box among the page's first stops |
| The rows | One Tab stop, entered at the newest row (or the row last read with the keys); ↑ ↓ Home End between rows, Tab through the row's own controls and on to the box |
| Opening a call | The call's line: a chevron after its words at rest, turned when open, the pointer on hover; Enter or Space on it |
| Find in the conversation | The Sessions page: a search button in the session's bar while the chat shows, the session's menus and the palette, `S`; the session page: Find beside Hide; ⌘F or Ctrl+F with the focus in the chat; Esc closes it |
| Hide the list | The Sessions page: the button at the start of the session's bar, the session's menus and the palette, `L` (`docs/sessions.md`) |
| Interrupt | Beside the prompt box while Claude works, "Interrupt"; in the session's menus with its state actions, only while Claude works; Esc in the box |
| A card's choices | Above the prompt box, each a labelled button (Allow once, Always…, Deny… with its reason field, the answers and Send answers, the plan's mode, Approve and Keep planning… with its field); the same card in To do and the Activity panel |
| Accepting prompts by itself | Settings, Permission prompts; "Accept prompts by itself" in the session's menus next to Keep awake, with why it cannot be changed there when the setting decides; the card's countdown with Accept now and Don't accept; a shield on the row and the bar |

## The conversation from the transcript

`src/core/conversation.ts` turns transcript lines into items through `transcript.ts`'s `lineOf` (the board's own reading) and draws each tool by kind: a command with its output (folded after 12 lines), an edit as a unified diff from the result's `structuredPatch` (the old and new strings until the result comes), a write's text, a read's lines, a search, a fetch, a subagent (its own steps read from `<session>/subagents/agent-<id>.jsonl` when opened, found by its Agent call's id in the meta file), a task list, a plan, questions and their answers. Images a prompt or a result holds are served from the session's own transcript by the line's byte position, checked to be a line start in a file under Claude Code's projects folder.

It reads from near the end, far enough back for about 40 items (within 16 MB), and follows the file with a cursor; older items come a page at a time from a byte position, read back and not kept, with the results of their calls looked for up to 2 MB after the page. A result whose call lies before what the server holds comes as a `result` item the page puts on the call once an older page brings it. Per session at most 600 items (about 6 MB) are held, eight sessions, let go after 5 minutes unasked. Lines over 8 MB are glanced at (their first 64 kB), never parsed. Measured on a 285 MB transcript: the first open 15 ms, a cursor read under 1 ms, five older pages 44 ms.

The page (`web/src/features/chat/`) draws a window of rows anchored on a row's key: 80 at first, 60 more each time the top is reached (reading older pages as needed), the oldest let go past 400 while it follows the end. When the top of what is held is reached, the rows the step could not draw are owed and drawn the moment the older page brings them (`windowStart`, `growWindow` in `web/src/lib/conversation.ts`). Rows use `content-visibility: auto`, so a row drawn for the first time can change height; the browser's scroll anchoring is off, and the view holds the row being read (the first that starts inside it) in place itself whenever anything above it changes size, while it follows the end it keeps the end in view. Opening or closing a call, or Show all on an output (whatever says `aria-expanded` in the rows), holds the row clicked where it was, also at the end, where following the end would push it up by what it opened (seen 4 of 4 on a large conversation: the opened block ended just above the view); the view then stops following the end and Jump to the end shows while the end is out of view. The view's own moves to hold a row are told apart from the person's scrolling by the position it set. Claude's text is Markdown through the app's sanitising renderer (`features/session/insights/markdown.tsx`), with a single line break kept as a break, as Claude Code's screen shows it (`hardBreaks` in `web/src/lib/conversation.ts`); everything else is text. Diffs open in the app's diff viewer, loaded on demand, with its own highlighting.

### Code

Code shows as a block (`components/code-block.tsx`): a line naming it (Command, Output, the lines read, Text written, Input, Task given, a fence's tag as written) with Copy, then the code, which scrolls inside the block (long lines sideways, a call's parts after 20rem, a fence after 32rem), never the page. The same block draws every Markdown fence in the app.

| Block | Language (`lib/code.ts`) |
|---|---|
| A command | shell |
| A fence | its tag's first word (`ts`, `bash`, `json`, `ts title="x"`); unknown or none: plain |
| A file written, a file read | its name, then its extension (`Dockerfile`, `.zshrc`, `tsconfig.json` as JSON with comments) |
| A tool's input | JSON |
| An output that parses as a JSON object or array (up to 100 kB) | JSON |
| Anything else (a command's output, a task given) | plain |

A read's output comes as Claude Code's numbered lines (`N<tab>text`, older `   N→text`; an empty line keeps only its number, since the server trims the tab after it; the numbers must follow one another): the numbers go in a gutter that stays in view as the code scrolls sideways and is never selected or copied, and the file's text is coloured by its name. What Claude Code adds for Claude at the start or end of a result (`<system-reminder>…</system-reminder>`, one line or several; a memory file's read starts with one saying how old it is) is left out of the code and shown above it as a quiet line ("Claude Code’s note to Claude: …", `readParts` in `lib/code.ts`). The line after the server's cut may have lost its number to the cut, and a line its number to the redaction (`auth:` ending the line before takes the next line's number as its value): both keep their place, the first with no number, the second with the next one.

Colours: shiki 4 with its JavaScript regex engine (no WebAssembly), in a worker (`components/code-colours.worker.ts`), with a theme of its own (`THEME` in `lib/code.ts`): TextMate scopes map to eleven kinds of token (comment, keyword, string, constant, function, type, variable, property, tag, inserted, deleted), each a CSS token of `app.css` (`--code-<kind>`) in light and dark, so one colouring serves both themes and a theme switch changes them with no new work. Every token holds at least 4.5:1 on the code's surface (`--code-bg`) in both (`lib/appearance.test.ts`). In a shell command the command names, options, quoted strings, variables, pipes, redirections and `&&` take colours and plain arguments stay plain. About 36 languages; each grammar is a chunk the worker loads the first time a block in it is seen.

How it stays fast and still: a block shows its text plain at once; once it comes within 200 px of the box it scrolls in (one `IntersectionObserver` per box that marks itself `data-code-root`, the chat's scroller, and one for the window: a margin on the window alone stops at the scroller's clip, so a clipped block coloured only once in view), its colours are asked of the worker (`components/code-colours.ts`, one request per text, the last 400 answers kept, so a block drawn again is coloured before it paints). The answer is runs of text and a kind; the block lays them over the same text as spans with a class, in the same font and lines, so its height does not change (checked to the pixel in `tests/e2e/chat.e2e.ts`). Text is only ever set as text (`textContent`, text nodes, spans whose class comes from the theme's list; a run whose joined text does not spell the block's text exactly leaves it plain): markup in a transcript stays text. Above 5,000 lines or 200,000 characters a block stays plain, and so does a single line over 4,000 characters (minified files): more than any one item the server sends (40,000 characters). Measured on a conversation of 58 items (25 commands with their output, 25 fences in eight languages, a read, a write, an edit, a wide table, a 2,000-line TypeScript fence): the first colours 225 to 235 ms after Show (the view's code, the worker, the TypeScript grammar and those 2,000 lines); the worker colours 2,000 lines of TypeScript (152 kB) in 125 ms with its grammar to load and 45 ms after, a command in 13 ms; scrolling through 80 blocks, 54 coloured as they came, no task on the page's thread over 50 ms and no frame over 17 ms; every block the same height before and after its colours (0 px) at 1440, 1920 and 390 px, light and dark.

Copy is a button on the block's line, never over the code: shown on hover and on keyboard focus, always on a touch screen, reached by Tab, named for a screen reader by what it copies ("Copy the command"), saying "Copied" for a moment (and to a screen reader). It copies the text as it came (a read's lines without their numbers), never the colours.

Width: the column grows to the setting `chatWidth` (Chat width, in Appearance): Narrow 46rem (the column before), Wide 64rem (the default: a 120-column command line and its output fit with room), Wider 84rem, Full (the pane). Claude's prose keeps 74ch (`.chat-prose`) and a prompt 46rem whatever the setting; code, output, diffs and tables take the column. It never grows past its pane, and on the Sessions page at 1440 px the list beside the pane leaves the column 738 px, less than Wide: the setting's description says so, and Hide the list (`L`) gives the chat the list's room (column 688, 976, 1,110 and 1,110 px for the four widths, measured; `docs/sessions.md`).

A result that is JSON on one line (an object or an array, up to 100 kB, more than a line or two laid out) shows laid out with two spaces, and Copy takes it so (`prettyJson` in `lib/code.ts`). An edit's diff keeps the diff viewer's drawing under a line like a code block's: its changes in words and Copy, which takes the unified diff; the viewer's syntax colours are the code theme's kinds (its highlight.js classes mapped to the `--code-*` tokens in `app.css`, for every diff in the app).

Jump to the end floats over the conversation's corner from 640 px; on a phone, where the column takes the whole width, it sits beside the prompt box instead, over no text. A session Vitrine runs with nothing said yet says where to write ("Write to Claude in the box below").

Keys: the rows follow the feed pattern (`role="feed"`, each message an `article`), one Tab stop (`components/one-tab-stop.ts`): Tab enters at the row last read with the keys, else the newest, never 80 rows up; ↑ ↓ Home End move between the rows drawn (a code block's own scroller keeps its arrows); Tab walks the row's own controls (a call's line, Copy, Show all) and leaves for the box. Measured from the Chat switch: 4 Tabs to the newest row (the bar's Activity, Full window and more first), 2 more to the box; Skip to the message box is a first stop of the page.

### Find

The browser's own find sees only the rows drawn (80 to 400 of them, and none of the pages not read yet), so the chat has its own, over the whole transcript (`features/chat/chat-find.tsx`; the server's `findInConversation` in `src/core/conversation.ts`, `GET /api/sessions/:id/conversation/find?q=&before=`):

- The server reads the transcript back from its end, 4 MB at a time, at most 64 MB an answer, and searches the bytes for the words as the transcript's JSON writes them (a quote as `\"`; ASCII letters in either case, other letters as typed); each line that holds them is read as items, and those a person reads (a prompt, Claude's text, a call's line, an output) that hold them are found, newest first, at most 20, each with the words around it and where its line ends. Nothing is kept. The page asks on by itself from where an answer stopped until 20 are found or 8 answers (512 MB) were read, then offers Find earlier; each answer blocks the server about 60 ms.
- A place among the rows the page holds is shown there: the window takes it in, the row comes to the middle of the view with the focus and a ring for a moment. One further back opens under its result with the items before it (one older page, `?before=<its line's end>`), calls openable as in the conversation; the conversation itself stays where it was.
- Measured on a 285 MB transcript (synthetic, 40,000 commands with their output): 58 ms per 64 MB answer, the whole file in 5 answers and about 250 ms, server memory flat (138 MB); in the browser, Enter to the answer 300 to 350 ms, the items around the very first prompt 60 ms.
- What it cannot do: match across a line break the transcript stores as `\n` with a query typed as a space, find words a redaction took out, or find inside a subagent's own transcript.

### Attachments

A file picked with Attach a file (the paperclip beside Send, by mouse or Tab and Enter), pasted into the box or dropped on it is sent to the server at once (`POST /api/hosted-sessions/:id/chat/attachments`, on the bridge with the terminal token; its bytes as the body, its name in `X-Vitrine-Name`) and shows above the box with its picture or mark, name and size, and Remove (which deletes it); a refused one says why there. Sent, the message is what was written followed by each attachment as `@path` (quoted when the path has a space) and a space, which Claude Code reads as any file a prompt names; Send waits while one is still on its way. The space matters: Claude Code opens its own file menu while a path after @ is typed, and that menu took the Enter, leaving the prompt in its box; the space after the last path closes it. Checked with Claude Code 2.1.346 on Haiku in a throwaway folder and store: a 5.2 MB PNG attached from the box took 35 ms to keep, and with the space the prompt went and Claude answered its colour; without it the prompt stayed in Claude Code's input. A prompt whose last word is an @path typed by hand gets the same space (`closesMenu`).

The server (`src/core/attachments.ts`) keeps each in `<data>/attachments/<hosted session id>/` (folders 0700, files 0600) under a name it makes (`20261212-101500-ab12cd34.png`: when, eight random letters, the kind's extension), never from the name sent, which is only shown. What is kept is told by its bytes: an image (PNG, JPEG, GIF, WebP), a PDF, or text (UTF-8 without NUL bytes, keeping a known extension such as `.md`, else `.txt`), at most 10 MB (the whole upload is read and dropped past that, 413); anything else is refused (415). Images are served back for the conversation (`GET /api/chat/attachments/:hosted/:name`, the conversation's checks) as their own image type with `nosniff` and a sandboxing CSP; nothing else is served, and a name that is not one the server makes is not looked for. Kept 30 days: the hourly sweep (`sweepAttachments`, `src/server/serve.ts`) deletes a file older than that (by its file's time) unless the transcript of its hosted session's Claude session still names it, which is what a conversation shows it from; a file still named is kept and its time set to now, so the transcript, read a megabyte at a time, is searched again only 30 days later. A session Vitrine no longer knows takes its old files with it, and an emptied folder goes. In the conversation a prompt's `@path`s that name such files are drawn as attachments (an image's picture opening it whole, a file's name) apart from its words (`attachmentsIn` in `lib/attachments.ts`).

### State strips

Above the box, one quiet line each for what runs for the session now, from what Claude Code keeps for it (the Activity panel's State, `src/core/session-state.ts`, read through the same calls query the panel uses, so the two share one request): work in the background ("2 in the background: Start the dev server, watch the log"), subagents and teammates running ("A subagent works: Review the cart"), an active goal ("Goal: All cart tests pass"). Ended work, a goal met or cleared, and a session with none of these show nothing (`chatStrips` in `lib/chat-strips.ts`). No usage-limit line: an interactive session's transcript does not carry the limits (`docs/sessions.md`, "State": the status line's `rate_limits` is not given to Vitrine, replies' `quotaLimits` were empty when seen).

## The hooks

`vitrine hooks install` writes two `http` hooks beside Vitrine's command hooks (`src/hooks/chat-hooks.ts`), each in a group of its own, posting to the server on this machine:

```json
"MessageDisplay": [{ "hooks": [{ "type": "http", "url": "http://127.0.0.1:4747/api/hooks/MessageDisplay", "headers": { "X-Vitrine-Hook": "<secret>" }, "timeout": 2 }] }],
"PermissionRequest": [{ "hooks": [{ "type": "http", "url": "http://127.0.0.1:4747/api/hooks/PermissionRequest", "headers": { "X-Vitrine-Hook": "<secret>" }, "timeout": 600 }] }]
```

The port is the server's (`VITRINE_PORT`, `config.json`); a server that listens only beyond this machine gets none (they would never reach it). The header is the marker: installing again changes nothing but a new port or secret, `vitrine hooks uninstall` removes exactly these entries. `vitrine hooks` lists them as `MessageDisplay (chat), PermissionRequest (chat)`.

What the hooks reference (https://code.claude.com/docs/en/hooks) says and this relies on:

- `MessageDisplay` "Runs while an assistant message streams to the screen [...] each time a batch of newly completed lines is ready to render, the hook runs once with those lines"; input `turn_id`, `message_id` ("not the API `msg_…` id, so it can't be correlated with transcript message ids"), `index`, `final`, `delta` ("The newly completed lines since the prior batch [...] Always whole lines, except the final batch"). "Claude Code holds each batch until your hook returns", so the server answers at once with an empty body, which leaves the text as it is. "If the hook fails or times out, Claude Code displays the original text [...] and notes the failure only in debug output, not in the session."
- `PermissionRequest` "Runs when Claude Code is about to ask you for permission to use a tool"; input `tool_name`, `tool_input`, `permission_suggestions`; the decision `{ behavior, updatedInput, updatedPermissions, message, interrupt }`, where "`AskUserQuestion` and `ExitPlanMode` need [`updatedInput`]" and "A hook can echo one of the `permission_suggestions` it received as its own `updatedPermissions` output."
- `http` hooks: `headers` "Additional HTTP headers as key-value pairs"; "2xx with an empty body: success, equivalent to exit code 0 with no output"; a connection failure is a non-blocking error; "a `command`, `http`, or `mcp_tool` hook can run for 600 seconds [...] When [it] reaches its timeout, Claude Code cancels it and discards its output."

Only these two are installed. Measured with Claude Code 2.1.345 and the server stopped: a turn takes as long as with it running, and `MessageDisplay` and `PermissionRequest` failing show nothing anywhere, while `UserPromptSubmit`, `PostToolUse` and `Stop` `http` hooks print "hook failed: connect ECONNREFUSED" in the terminal and write `hook_non_blocking_error` lines into the transcript. So whether a turn runs comes from Claude's status, not from hooks, and a server that is down (a deploy, a stopped install) changes nothing in any session.

### The intake

`POST /api/hooks/:event` (`src/server/chat-routes.ts`) takes a request only from this machine (a loopback peer, no proxy headers, a loopback name in Host), never from a page (no `Origin`, no `Sec-Fetch-*` header, which browsers always send), with the per-install hook secret in `X-Vitrine-Hook` (`<data>/hooks/token`, 0600, made on first use), for a session whose `transcript_path` is `<session_id>.jsonl` in a folder of Claude Code's projects folder, not one of Vitrine's own (the helper's, the classifier's). Anything else that passes the checks is answered at once with nothing. A body over 4 MB is left unread.

An `http` hook cannot read a file, and an environment variable in its header would have to be in every `claude`'s environment, which sessions Vitrine does not start lack; so the secret is written into `settings.json` as the header's value. That file is readable by the owner's processes (and, at its usual 0644, by other accounts on the machine). The secret keeps out what can make a request but not read the owner's files: another site in the browser, a proxy or service that forwards requests to localhost. What gets through can only draw lines into the chat and hold a card the owner answers; it never runs anything, and a card answered goes back to whoever asked.

### Lines and the transcript

The server keeps, per session, the newest six messages as drawn (64 k characters each, the end kept; a batch seen again is dropped, a batch missed marks the message cut and where the whole part starts), at most 64 sessions. The page gets them as `live` events (`GET /api/sessions/:id/chat/events`). The hook's message id is not the transcript's, so the page matches by text (`src/shared/chat.ts`): a drawn message has landed once a text block of the transcript written since it began holds its text, white space aside (a cut one by its whole end). It goes in the same render the block appears, so nothing shows twice; one the transcript never gets (a reply cut by Esc) goes once Claude has been idle 15 s. Measured: the five-paragraph reply's lines reach the chat in the same 25 ms sample as the browser terminal's, or one sample earlier, and its final text equals the transcript's character for character. In `-p` runs and the Agent SDK, `MessageDisplay` "runs once per assistant message", so their text comes whole.

### Whether the hooks work

No call from a session says nothing by itself: what the server heard lives in its memory, so every session's first turn after a server start has had none yet, and none comes while Claude Code shows one of its own dialogs. So the chat says why replies come a block at a time only from what the server knows, `GET /api/chat/hooks` (`chatHooksNow` in `src/server/chat-routes.ts`):

- Each hook as Claude Code's `settings.json` holds it, read on each ask (`chatHooksState` in `src/hooks/chat-hooks.ts`): `here` (posting to this server's address, `hookBase(listenHost(), listenPort())`, with this install's secret), `missing`, `elsewhere` (another address: a port changed since the install) or `secret` (another install's secret); the file's problem when it is not settings.
- When the server started, the last hook call from any session, and the last call from this machine refused for its secret (`ChatLive.heard`).

The page decides with that and the session's own `heardAt` (`lib/hooks-note.ts`); the note sits under the conversation (`features/chat/hooks-note.tsx`):

| Case | The chat says | Shown |
|---|---|---|
| All well, or Claude has not written since the server started | Nothing | |
| `MessageDisplay` not in the settings | "…Vitrine's chat hooks are not in Claude Code's settings." with Install the chat hooks | While Claude works |
| It posts elsewhere, or carries another secret | The address, or that this server refuses it, with Install the chat hooks | While Claude works |
| The settings cannot be read; the server listens beyond this machine | Why | While Claude works |
| In place, yet Claude's text written since the server started (5 s or more ago) came without any call from the session | "Claude wrote its last reply without calling Vitrine's hook…" | Until a call comes |

Every note links to Settings, Chat hooks (`/settings?q=Chat hooks`, `features/settings/chat-hooks-section.tsx`): each hook's state and the file, Install the chat hooks, the command for a terminal (`vitrine hooks install`, with Copy), what the server heard since it started, and what else keeps a reply whole (an older Claude Code, `disableAllHooks` or managed hooks only, another settings folder). Install the chat hooks (`POST /api/hosted-sessions/chat/hooks/install`, the bridge's checks and the terminal token) writes only these two hooks, as `vitrine hooks install` writes them, through the same settings edit (a backup before the first change); it refuses for a server that listens beyond this machine. A session already running calls them from its next reply on: checked with Claude Code 2.1.346, a `MessageDisplay` hook added to the settings while a session ran was called on its next reply, so "restart the session" is never the step. Not knowable from here: a hook that times out (2 s) or fails in Claude Code shows only in its debug log.

## The held request

One per session (`src/server/chat-live.ts`). The server keeps the hook's request open and shows a card; the terminal shows its own dialog at the same time, and the first answer counts. It ends:

| How | When |
|---|---|
| answered | The owner answers a card: the hook gets the decision |
| elsewhere | Claude Code cancels the hook (the dialog answered in the terminal: the request aborts at once), Claude's status leaves `waiting` after it said so (read every 2 s), or another request comes for the session |
| expired | 585 s pass (the hook's timeout is 600 s): the hook gets nothing and the dialog stays |
| lost | The server stops: every held hook gets nothing; Claude Code's dialog stays. The page that showed the card says "Vitrine restarted: answer in the terminal", with the screen answering of question dialogs where it applies |

Lines drawn after a request do not end it: the text of the very message that made the call can be drawn after its `PermissionRequest` (a one-line text shows only when its message ends; seen with a plan), and a background subagent asks while the main conversation goes on.

The decision for each answer (`ChatAnswer`, `POST /api/hosted-sessions/chat/requests/:request` with the terminal token):

| Answer | Decision |
|---|---|
| Allow once | `{ behavior: "allow" }` |
| Always | `{ behavior: "allow", updatedPermissions: [<suggestion n>] }`: exactly the suggestion Claude Code sent, chosen by index, never a rule built from the request. The card says what it does and where it is saved (`localSettings` is `.claude/settings.local.json`) |
| Deny | `{ behavior: "deny", message? }`: the reason is what Claude reads |
| Questions | `{ behavior: "allow", updatedInput: { ...tool_input, answers } }`, keyed by each question as asked; a multi-select's labels joined by ", " |
| Approve a plan | `{ behavior: "allow", updatedInput: tool_input, updatedPermissions: [{ type: "setMode", mode, destination: "session" }] }`, mode `auto`, `acceptEdits` or `default` |
| Keep planning | `{ behavior: "deny", message }`: Claude reads what to change |

Checked with the real Claude Code: allow once ran the command ("Allowed by PermissionRequest hook"); always wrote `Bash(python3 -c 'print\(8*8\)')` to `.claude/settings.local.json` and the same call next was not asked; a denial's reason was quoted back by Claude; two questions, one multi-select, gave the dialog's own result (`toolUseResult` `questions`, `answers`); a plan approved into accept edits switched the mode and its edit ran unasked; a plan sent back with what to change got it as the tool's result.

In `auto` mode most calls never reach `PermissionRequest`: the classifier decides (a harmless command and `rm -rf` of a project folder both ran unasked; its refusals are `PermissionDenied` events, not installed). Questions and plan approval still come as cards.

## Accepting prompts by itself

So a session nobody watches does not stand still, the server can answer a held permission request itself with Allow once (`{ behavior: "allow" }`, never an Always rule). Off by default: Settings, Permission prompts (`src/core/auto-accept.ts`, `src/shared/never-accept.ts`).

| Setting | Takes |
|---|---|
| `autoAccept` | `nothing` (default), `edits` (Edit, MultiEdit, Write, NotebookEdit), `edits-commands` (those and Bash, PowerShell), `everything` (any tool) |
| `autoAcceptWaitSeconds` | 0 to 600, default 20: how long the card waits for the owner first |
| `autoAcceptSessions` | `hosted` (default: every session Vitrine runs), `switched` (only those switched on), `all` (also sessions Vitrine does not run) |
| `autoAcceptNever` | The owner's own words, up to 50: a request whose command (else file path, else input) holds one always waits |

Never accepted, whatever the setting: questions (`AskUserQuestion`), plan approval (`ExitPlanMode`), and a request that matches the built-in list (`NEVER_ACCEPT`), checked on the command and on the file path:

| Id | Waits when it |
|---|---|
| `delete-recursive` | deletes a folder and what it holds (`rm -r`/`-R`/`--recursive`, `find -delete`, `find -exec rm`, `git clean`, `Remove-Item -Recurse`) |
| `force-push` | force-pushes (`git push --force`, `--force-with-lease`, `-f`, `+branch`) |
| `remote-history` | deletes or rewrites branches on a remote (`git push --delete`, `-d`, `:branch`, `--mirror`, `--prune`) |
| `sudo` | runs as another user (`sudo`, `doas`) |
| `download-to-shell` | runs a download in a shell (`curl`/`wget` piped to `sh`, `bash`, `zsh`; `sh <(curl …)`; `eval "$(curl …)"`) |
| `outside-home` | writes a file outside the home folder (an edit tool's path, resolved against the session's folder) |
| `credentials` | touches credentials (`~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.netrc`, `~/.git-credentials`, `~/.config/gh`, `~/.docker/config.json`, `~/.kube/config`, `~/.npmrc`, `~/.pypirc`, keychains, the `security` command's writes and reads) |
| `shell-profile` | changes the files every shell starts with (`~/.zshrc`, `~/.zprofile`, `~/.zshenv`, `~/.zlogin`, `~/.bashrc`, `~/.bash_profile`, `~/.bash_login`, `~/.profile`, fish's `config.fish`) |

The patterns match the command's words, not look-alikes: `rm -f build.log`, `git push -u origin feat`, `git commit -m "force push later"`, `grep -rn "sudo" docs`, `curl -o x.tgz … && tar xzf x.tgz` and a `.zshrc` inside a project all pass. `tests/auto-accept.test.ts` holds each pattern and its look-alikes.

How it runs:

- The verdict is taken when the request arrives (`ChatLive` option `auto`), with the settings of that moment. An accepted one carries `auto: { at, rule }`; the card counts down ("Accepted by itself in 19 s", the rule in words) with Accept now (the owner's Allow once) and Don't accept (`POST /api/hosted-sessions/chat/requests/:request/keep`, bridge checks and terminal token: that request then waits for a person). One the list holds says why (`autoNever`). The owner answering first, in the card or the terminal, ends it as usual. A wait past the hold accepts 1 s before the hold ends.
- The switch: `PUT /api/hosted-sessions/:id/auto-accept {on}` (bridge checks, terminal token), table `auto_accept_switches`. It takes the session's exact id, never a prefix or a Claude session id, and refuses on (409) while the setting accepts nothing. "Accept prompts by itself" in the session's menus, next to Keep awake: turning it on asks once, naming the session and what it will answer after how long ("Accept prompts by itself for “Fix the cart”? It will answer: file edits and new files, after 20 s."); turning it off does not ask. While the setting accepts nothing the entry is no switch but the way to that setting (`/settings?q=Accept by themselves`), saying so; when the setting covers every session it is ticked and disabled. The row and bar show a shield while it is on, with how many the session had accepted.
- Who switched it: each change is kept (`auto_accept_changes`: session, on or off, `who` page or request, `via` row, bar, palette or key, `client`), shows in the session's Activity ("Accept prompts by itself: switched on · from its row’s menu · Chrome 131") and goes to the server's log (`vitrine: Accept prompts by itself on for “Fix the cart” (<id>), asked by a page, its row’s menu (Chrome 131)`). A page is told from a request without one by Origin and Sec-Fetch-Site; the page sends where it was asked for (`X-Vitrine-Via`) and `X-Vitrine-Automated: 1` when a program drives the browser (`navigator.webdriver`). No command switches it.
- The record: an answer accepted by itself ends `auto` with its rule, is kept in `auto_accepts` (session, hosted session, time, tool, target, rule), shows in the session's Activity ("Accepted by itself", "Wrote <path> · file edits") and counts on its row, and raises one Inbox notification per session per day, folded by key (`auto-accepted:<session>:<day>`, kind `auto-accepted`, info: "Accepted 2 permission prompts by itself today").
- It runs in the server, so it works with no page open. With the server down nothing changes: the hook fails silently and Claude Code's dialog waits as before.
- The helper cannot change these settings.

Checked with the real Claude Code (accept file edits and commands, wait 5 s): a Write was accepted after 5.3 s ("Allowed by PermissionRequest hook") and the session went on; `rm -rf build-old` kept waiting with the list's reason and the folder stayed; a question kept waiting; the record, the count and the Inbox notification followed.

## Sending

Hosted sessions only (`chatBridgeRoutes`, on the terminal bridge with its checks and the terminal token):

- `POST /api/hosted-sessions/:id/chat/prompt {text}` types the text and Enter through the daemon's `prompt` call: a sleeping session wakes first (its life cycle's queue), one that works queues it as typing would ("Waits its turn" until the transcript shows it), one waiting on a dialog is refused. Slash commands go as typed, also one in no list. A running session's screen is read first (the daemon's `read`): while it shows a screen of Claude Code's own in place of its input box (below), the route answers 409 and types nothing, since the text would go into that screen.
- `POST .../chat/stop` sends Esc (the box's Interrupt and the menus'; "Stop" stays the session's own).
- `GET .../chat/draft` reads what is typed in Claude Code's own input box from the screen (the daemon's `draft`), so the box can say that its text would be added to it.
- `POST .../chat/draft/take` takes that text out of Claude Code's box: Ctrl+U a line at a time (it drops the line the cursor is on, or the break before it), reading the box after each press, until it is empty or three presses change nothing; `{draft, cleared}`.

The box: Enter sends, Shift+Enter adds a line, the up arrow at the start steps through earlier prompts (sent here, then the transcript's), Esc interrupts while Claude works.

### Asking before a costly send

While the session's prompt cache is gone and its context is larger than `coldSendAt` (Settings, Sessions, "Ask from", default 500,000 tokens; "Ask before a costly send" turns it off), the send does not go at once (`features/chat/cold-confirm.tsx`; the rule is `coldSend` in `src/shared/cold-send.ts`, with its table in `tests/cold-send.test.ts`). The send button turns, in place, into Send anyway, Compact first (the session's own Compact, from its menu's entry: the dialog for a focus) and Back, and the line under the box, where the keys are named, says what it costs: "Cache expired: all 571k tokens will be read again. Enter again sends it." (on a phone that line sits over the end of the conversation, so the box keeps its height); its tooltip says why in a sentence. Enter asks the same, a second Enter sends, Esc goes back; clicked, the focus goes to Send anyway. The text, its attachments and the answers that ride along with the prompt stay as they were until it is sent; nothing is a modal. Gone means the cache expired, or the session sleeps (a resumed Claude Code session builds its request anew and reads everything again, whatever the cache's clock says); a cache nothing says anything about never asks, nor does a context not known. The figure is the session's context (`HostedSession.context`, the one the rows and the bar show). Over the terminal the same rule shows a notice with Compact and Dismiss (`features/terminal/cold-notice.tsx`), which never takes the keys and goes once a message is sent (the session works), when dismissed (until the cache or the context changes), or when the condition ends. To do's answer box says a cold send's cost in the same words, from the same rule (`src/shared/answers.ts` asks `coldSend`): it offers Send with the next prompt first whenever the cache is not known to be warm, a sleeping session's included.

### The draft

What is written in the box and not sent, where the caret was, and the files attached and kept by the server stay the session's draft in this browser (`localStorage` `vitrine.chat.drafts`, `web/src/lib/chat-draft.ts`): the box reads it each time it is drawn and writes it on every change, so it is there after Chat → Terminal → Chat (the chat view is not drawn while the terminal shows), another session opened and this one again, Hide the list and a reload. Each hosted session has its own (the view is drawn anew per session, the box per hosted id), and the session's page shows the same one. Sending or emptying the box leaves nothing; a draft not changed for 30 days, and all but the 50 most recent, are dropped. An image kept by the server shows its picture again from `GET /api/chat/attachments/:hostedId/:name`. It is never typed into the terminal's own input, and that input's text is not read into it (Move it here does that, on request). A file still being sent when the view goes is kept by the server but not in the draft.

### What goes with the next prompt

Answers the owner gave from To do, the board or a card "for the next prompt" (`src/core/answers.ts`) wait until the session's next prompt, when Vitrine's prompt hook adds them to it as context Claude reads once (`takeForPrompt`, `answersContext`). Above the box, while any wait (`features/chat/next-prompt.tsx`, `lib/next-prompt.ts`, the session's `answersQuery`): "Your next prompt carries 2 answers", how they go, and each one: its question's short name with when it was asked and answered, the question and the answer in full (folded past 4 lines or 320 characters, Show all), a failed send's reason, and Edit, Withdraw and Send now. Send now's line says what it costs (the cache expired, or the session wakes: `sendNowPlan`, as To do says it); its hint says that the other answers waiting go with it, since Send now types a prompt and the hook adds them to it. The list scrolls inside itself past 40% of the window (22rem at most) and can be folded (Hide them).

After the prompt, the conversation shows what went with it: Claude Code writes a `UserPromptSubmit` hook's `additionalContext` as an attachment line (`hook_additional_context`, `hookEvent` UserPromptSubmit) right after the prompt's, and the conversation reads it as a `context` note under the prompt ("Sent with this prompt: your answers to q1, q3", or "Added to this prompt by a hook"), with Show what Claude read. Other hooks' words come the same way (Vitrine's reminders of what the owner changed, another tool's notes); what they will say is decided by each hook when the prompt is submitted, so it shows after, not before. The attachments in the box show in the box; prompts waiting their turn show in the conversation.

Elsewhere a person prompts the session: the terminal view's bar keeps its mark of answers waiting, which opens the same answers (To do's list, `features/answers/waiting-answers.tsx`), the Sessions list's row its count, the session's page its list. In the fake `claude` of the tests, a folder holding `.prompt-hook` runs Vitrine's prompt hook on each prompt and writes the turn (`tests/fake-claude-prompt.ts`).

### Writing: @ files and the / menu

The box offers, as it is typed, in a menu over it (`features/chat/composer-menu.tsx`, logic in `lib/composer.ts`):

- **A file after @** (an @ that starts a word, so an address is left alone): the files and folders whose names start with what follows the last /, listed from the session's folder, or from the path typed after `@/` or `@~/`, by the folder completion New session uses (`GET /api/hosted-sessions/folders?path=&files=1`, on the bridge: files too, names only, never read; hidden ones only after a dot; at most 50). A folder chosen goes on into it (`@src/`), a file ends with a space; a name with a space is put in quoted (`@"docs/my notes.md"`). Claude Code reads the file when the prompt arrives, as a typed `@path`.
- **A command after a / at the very start**: Claude Code's own commands as Claude Code 2.1.346 lists them for a session (`lib/slash-commands.ts`, read from the Agent SDK's `supportedCommands()` with an empty settings folder: its built-ins and its own skills, its servers' internal ones left out), then the skills that load in the session's folder, from the Skills page's reader (`GET /api/skills`: managed, personal, the account's, plugins', and the project's whose checkout holds the folder; those turned off, kept out of the / menu, or losing to another of their name are left out; one named as a built-in gives way to it), each with its description and what it takes. Filtered as typed: names that start with it, then names holding it, then (from three characters) descriptions holding it. A command chosen is put in with a space for its arguments; a second Enter sends it.

Keys: ↑ ↓ choose (the box keeps the focus; `aria-activedescendant` names the option), Enter or Tab puts the choice in, Esc closes the menu (and interrupts nothing) until another word is typed; a click puts it in. The menu takes the app's glass, as its other menus do, and stays inside the pane: measured over the box at 390, 1440 and 1920 px, from typing / or @ to the menu 6 to 31 ms (the skills come in with the Skills page's answer a moment later the first time).

A command that, typed alone, opens a screen of its own in the terminal (below) carries "Opens in the terminal" in the menu (`screen` in `lib/slash-commands.ts`). The SDK's list leaves those out (it is for programs, which cannot use a screen), so they are added from Claude Code's `/help` Commands tab: `/help`, `/status`, `/resume`, `/permissions`, `/hooks`, `/login`, `/theme`, `/export`, `/rewind`, `/memory`, `/ide`, `/plugin`, `/add-dir`, `/stats`, with `/config`, `/model`, `/mcp` and `/usage` marked among the SDK's. The list is fixed to one Claude Code release; a command typed by hand that is in no list shows "Not in the list: Enter sends it to Claude Code as typed" and goes as typed. To refresh it for a new release: start a turn through the Agent SDK (as `src/core/agent/` does) with `CLAUDE_CONFIG_DIR` set to a new empty folder, so no skill or plugin of the machine's is listed, and print `supportedCommands()` (name, description, argument hint); write them into `BUILT_IN_COMMANDS` in the order given, leaving out the ones of Claude Code's own servers; then open each command missing from it in a throwaway session's terminal (its `/help`, Commands tab, lists them) and mark `screen: true` on those that replace the input box with a screen of their own, capturing that screen into `tests/claude-screens/` as below. Bump the release named in `lib/slash-commands.ts` and here.

Interrupted before it answered, Claude Code puts the prompt back in its own input box (measured with 2.1.345; it may have written the prompt to the transcript first), and the next prompt typed there is added to it. So when Claude stops working, or just after an Interrupt from the chat, the chat reads the draft; when it is what was sent from this box lately (the newest prompts joined, white space aside, `restoredPrompts` in `web/src/lib/conversation.ts`), it takes it back into the box: "Interrupted before Claude answered: your message is back here, to change or send again." Anything else in Claude Code's box stays there; the box's note about it carries Move it here, which takes it into the box. In the terminal view nothing is taken: the prompt waits in the terminal's input, as Claude Code leaves it.

### Claude Code's own screens

Many slash commands (`/config`, `/model`, `/resume`, `/permissions`, `/login`...) open a screen of their own in place of Claude Code's input box: a list, a form or a picker the chat cannot draw. Checked with Claude Code 2.1.346 for `/config`, `/status`, `/help`, `/resume`, `/model`, `/permissions`, `/hooks`, `/mcp`, `/theme`, `/usage`, `/stats`, `/export`, `/rewind`, `/memory`, `/ide`, `/plugin`, `/add-dir` (screens in `tests/claude-screens/`, a folder and the account's details replaced):

| What | Found |
|---|---|
| Claude's status | `waiting`, `waitingFor` "dialog open", in the live file within about 100 ms of Enter, until the screen closes |
| The screen | The input box is gone; the panel starts under a line of `▔`, its title (or a row of tabs: "Settings  Status   Config   Usage   Stats") on the next line, its key line at the foot ("↑/↓ to navigate · enter to save · esc to cancel"; a key bound in Esc's place shows instead, such as "n to close") |
| Esc | Closes each without choosing anything; `/config` needs two while its search has the focus |
| Not screens | `/doctor` is a prompt (a turn); `/agents` prints that its wizard was removed |

How the chat tells (detection comes from what the session shows, never from the command's name alone):

- **Claude's status** says `waiting` for "dialog open" (any of Claude Code's own dialogs, `/login` included), or `waiting` for anything else with no card for it after 1.5 s (a permission prompt while the hooks are not installed).
- **The screen**, read through the daemon's `read` call (`GET /api/hosted-sessions/:id/chat/screen`, `src/core/screen-dialog.ts`): no input box, and a `▔` panel or a key line at its foot. It gives the title and what to call it (a tabbed panel's first tab), the key line, and whether Esc leaves it choosing nothing: yes for a slash command's panel and the question dialog, never for the folder trust question (Esc there is "No, exit") or a permission prompt (Esc answers no). The page reads it every 1.5 s while Claude waits with no card, and every 0.5 s for 8 s after a slash command left the box; an answer read before that stretch began is not used.
- A command sent from the box in the last 15 s lends its name ("/status") until the screen gives the real one.

What the chat shows (`lib/screen-notice.ts`, `features/chat/screen-notice.tsx`), above the box in the card's place: "“Select model” is open in the terminal" (or "Claude Code shows a screen of its own in the terminal" while it is not named), that the chat cannot show it, its keys there, that what is written waits in the box; Show the terminal (on the session's page, Open the terminal, a link to `/sessions/<id>?pane=terminal`), and Close it (Esc) where Esc leaves it. Esc in the box does the same while it shows. Enter keeps the text in the box and says "Not sent: your message stays here until the screen in the terminal closes."; the server refuses one sent anyway (409, above). The question dialog adds the board's answer box.

A command sent from the chat whose screen opens (status "dialog open" within 15 s of sending) makes the Sessions page show the terminal by itself, with the focus in it, under a line "Shown for /status, sent from the chat. The chat comes back once it closes." and Back to the chat; the chat comes back by itself, with the focus in its box, once Claude no longer waits. That view is not kept as the browser's choice. Why by itself: a person who sends `/model` or `/login` from the chat wants to use that screen, which only the terminal can draw and which takes their keys; leaving them on a chat that says "go to the terminal" is one click more every time, and the way back is on the same line. Measured with the real Claude Code (Haiku, a test daemon): from Enter in the box to the terminal shown 0.8 to 1.3 s (`/status`, `/config`, `/help`); each closed from the box with Esc (`/config` with two).

## What this route cannot do

- Token by token text: lines come as Claude Code draws them, often a paragraph at a time. Thinking is not shown while it runs.
- Start a turn in a session Vitrine does not run: its chat reads, streams and answers cards, but cannot type. Run it in Vitrine (New session, Resume) to write to it.
- After `/clear` the view follows the session's new transcript; what came before is in the previous one.

## Files and tests

| File | Does |
|---|---|
| `src/core/conversation.ts` | The transcript as items, the cursor, older pages, a subagent's items, images |
| `src/server/chat-live.ts` | Lines as drawn, the held requests and their decisions |
| `src/server/chat-routes.ts` | The reads, the hooks' intake, the bridge's writes |
| `src/hooks/chat-hooks.ts` | The `http` hooks in `settings.json`, the hook secret |
| `src/shared/chat.ts` | Which drawn messages the transcript does not hold yet |
| `src/core/screen-dialog.ts`, `web/src/lib/screen-notice.ts`, `features/chat/screen-notice.tsx` | A screen of Claude Code's own read from the terminal; what the chat says about it; the notice. Tests: `tests/screen-dialog.test.ts` on the real screens in `tests/claude-screens/` (capture a new release's with `vitrine session read <id>` while the screen shows, and replace the folder and the account's details), `web/src/lib/screen-notice.test.ts`, the screen step of `tests/e2e/chat.e2e.ts` (the fake `claude` draws `/status` and `/model` panels) |
| `src/core/auto-accept.ts`, `src/shared/never-accept.ts` | Accepting prompts by itself: the verdict, the never list, the switch, the record and its Inbox notification |
| `web/src/features/chat/` | The view, its rows, the prompt box, the cards, the switch, the session page's section |
| `web/src/lib/session-menu.ts` | The chat's entries among a session's menu entries (`showChat`/`showTerminal` with `terminals.view` T, `interrupt` with `terminals.interrupt` Esc, `autoAccept`), drawn by every session menu and the palette; `features/terminal/session-menu.tsx` runs each one's function (`view`, `interrupt`, `autoAccept` of the Sessions page's actions) |
| `web/src/lib/conversation.ts`, `chat-cards.ts`, `glossary-chat.ts`, `web/src/api/chat.ts` | The page's logic, words and calls |
| `web/src/lib/code.ts`, `web/src/components/code-block.tsx`, `code-colours.ts`, `code-colours.worker.ts` | Code: languages, a read's numbers, Copy, the size limit and the theme; the block; the worker and its client |
| `web/src/features/chat/auto-accept-mark.tsx`, `web/src/lib/auto-accept.ts`, `web/src/features/settings/words-editor.tsx` | The shield and count, the Activity entries, the Never accept list editor |

Tests: `web/src/lib/code.test.ts` (languages, numbered lines, what Copy takes, the limit, the theme's kinds), `web/src/lib/appearance.test.ts` (Chat width's attribute and rules, the code tokens' contrast), `tests/conversation.test.ts`, `tests/chat-live.test.ts`, `tests/chat-routes.test.ts`, `tests/chat-hooks.test.ts`, `tests/chat-reconcile.test.ts`, `tests/auto-accept.test.ts`, `web/src/lib/auto-accept.test.ts`, `web/src/lib/conversation.test.ts`, `web/src/lib/session-menu.test.ts`, `web/src/lib/menus.test.ts`, `web/src/lib/chat-cards.test.ts`, `web/src/lib/chat-draft.test.ts` (a draft per session, its caret and files, emptied, too old or malformed), `tests/e2e/chat.e2e.ts` (a draft kept through Terminal, another session, Hide the list and a reload, gone once sent or cleared; the switch, a streamed reply, send, queue, interrupt, the view and Interrupt from the bar's and the row's menus; the fake `claude`'s `work N` turn takes Esc, and puts nothing back in its input, so the take-back is checked with the real Claude Code; a long conversation read back from its top, and on the session's page asked for once, before the view's code has come; code: a command coloured as shell without changing height, Copy by Tab and by mouse with the exact text, markup in an output and a fence kept as text, an unknown fence plain, a long line scrolling inside its block, Chat width moving the column at 1920 px while the prose keeps its measure) and `tests/e2e/chat-cards.e2e.ts` (each card, one resolved from the terminal's side, To do, a session Vitrine does not run, the countdown with Don't accept, one accepted by itself and one the never list keeps), with the hooks posted by the test.
