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
| The prompt box | Under the chat, "Message Claude…", its keys written under it; a send button |
| Interrupt | Beside the prompt box while Claude works, "Interrupt"; in the session's menus with its state actions, only while Claude works; Esc in the box |
| A card's choices | Above the prompt box, each a labelled button (Allow once, Always…, Deny… with its reason field, the answers and Send answers, the plan's mode, Approve and Keep planning… with its field); the same card in To do and the Activity panel |
| Accepting prompts by itself | Settings, Permission prompts; "Accept prompts by itself" in the session's menus next to Keep awake, with why it cannot be changed there when the setting decides; the card's countdown with Accept now and Don't accept; a shield on the row and the bar |

## The conversation from the transcript

`src/core/conversation.ts` turns transcript lines into items through `transcript.ts`'s `lineOf` (the board's own reading) and draws each tool by kind: a command with its output (folded after 12 lines), an edit as a unified diff from the result's `structuredPatch` (the old and new strings until the result comes), a write's text, a read's lines, a search, a fetch, a subagent (its own steps read from `<session>/subagents/agent-<id>.jsonl` when opened, found by its Agent call's id in the meta file), a task list, a plan, questions and their answers. Images a prompt or a result holds are served from the session's own transcript by the line's byte position, checked to be a line start in a file under Claude Code's projects folder.

It reads from near the end, far enough back for about 40 items (within 16 MB), and follows the file with a cursor; older items come a page at a time from a byte position, read back and not kept, with the results of their calls looked for up to 2 MB after the page. A result whose call lies before what the server holds comes as a `result` item the page puts on the call once an older page brings it. Per session at most 600 items (about 6 MB) are held, eight sessions, let go after 5 minutes unasked. Lines over 8 MB are glanced at (their first 64 kB), never parsed. Measured on a 285 MB transcript: the first open 15 ms, a cursor read under 1 ms, five older pages 44 ms.

The page (`web/src/features/chat/`) draws a window of rows anchored on a row's key: 80 at first, 60 more each time the top is reached (reading older pages as needed), the oldest let go past 400 while it follows the end. When the top of what is held is reached, the rows the step could not draw are owed and drawn the moment the older page brings them (`windowStart`, `growWindow` in `web/src/lib/conversation.ts`). Rows use `content-visibility: auto`, so a row drawn for the first time can change height; the browser's scroll anchoring is off, and the view holds the row being read (the first that starts inside it) in place itself whenever anything above it changes size, while it follows the end it keeps the end in view. Claude's text is Markdown through the app's sanitising renderer (`features/session/insights/markdown.tsx`), with a single line break kept as a break, as Claude Code's screen shows it (`hardBreaks` in `web/src/lib/conversation.ts`); everything else is text. Diffs open in the app's diff viewer, loaded on demand, with its own highlighting.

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

A read's output comes as Claude Code's numbered lines (`N<tab>text`, older `   N→text`; an empty line keeps only its number, since the server trims the tab after it; the numbers must follow one another): the numbers go in a gutter that stays in view as the code scrolls sideways and is never selected or copied, and the file's text is coloured by its name.

Colours: shiki 4 with its JavaScript regex engine (no WebAssembly), in a worker (`components/code-colours.worker.ts`), with a theme of its own (`THEME` in `lib/code.ts`): TextMate scopes map to eleven kinds of token (comment, keyword, string, constant, function, type, variable, property, tag, inserted, deleted), each a CSS token of `app.css` (`--code-<kind>`) in light and dark, so one colouring serves both themes and a theme switch changes them with no new work. Every token holds at least 4.5:1 on the code's surface (`--code-bg`) in both (`lib/appearance.test.ts`). In a shell command the command names, options, quoted strings, variables, pipes, redirections and `&&` take colours and plain arguments stay plain. About 36 languages; each grammar is a chunk the worker loads the first time a block in it is seen.

How it stays fast and still: a block shows its text plain at once; once it comes within 200 px of the screen (one shared `IntersectionObserver`), its colours are asked of the worker (`components/code-colours.ts`, one request per text, the last 400 answers kept, so a block drawn again is coloured before it paints). The answer is runs of text and a kind; the block lays them over the same text as spans with a class, in the same font and lines, so its height does not change (checked to the pixel in `tests/e2e/chat.e2e.ts`). Text is only ever set as text (`textContent`, text nodes, spans whose class comes from the theme's list; a run whose joined text does not spell the block's text exactly leaves it plain): markup in a transcript stays text. Above 5,000 lines or 200,000 characters a block stays plain, and so does a single line over 4,000 characters (minified files): more than any one item the server sends (40,000 characters). Measured on a conversation of 58 items (25 commands with their output, 25 fences in eight languages, a read, a write, an edit, a wide table, a 2,000-line TypeScript fence): the first colours 225 to 235 ms after Show (the view's code, the worker, the TypeScript grammar and those 2,000 lines); the worker colours 2,000 lines of TypeScript (152 kB) in 125 ms with its grammar to load and 45 ms after, a command in 13 ms; scrolling through 80 blocks, 54 coloured as they came, no task on the page's thread over 50 ms and no frame over 17 ms; every block the same height before and after its colours (0 px) at 1440, 1920 and 390 px, light and dark.

Copy is a button on the block's line, never over the code: shown on hover and on keyboard focus, always on a touch screen, reached by Tab, named for a screen reader by what it copies ("Copy the command"), saying "Copied" for a moment (and to a screen reader). It copies the text as it came (a read's lines without their numbers), never the colours.

Width: the column grows to the setting `chatWidth` (Chat width, in Appearance): Narrow 46rem (the column before), Wide 64rem (the default: a 120-column command line and its output fit with room, on a 1440 px screen the Sessions page's chat pane is narrower than that anyway), Wider 84rem, Full (the pane). Claude's prose keeps 74ch (`.chat-prose`) and a prompt 46rem whatever the setting; code, output, diffs and tables take the column.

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

- `POST /api/hosted-sessions/:id/chat/prompt {text}` types the text and Enter through the daemon's `prompt` call: a sleeping session wakes first (its life cycle's queue), one that works queues it as typing would ("Waits its turn" until the transcript shows it), one waiting on a dialog is refused. Slash commands go as typed.
- `POST .../chat/stop` sends Esc (the box's Interrupt and the menus'; "Stop" stays the session's own).
- `GET .../chat/draft` reads what is typed in Claude Code's own input box from the screen (the daemon's `draft`), so the box can say that its text would be added to it.
- `POST .../chat/draft/take` takes that text out of Claude Code's box: Ctrl+U a line at a time (it drops the line the cursor is on, or the break before it), reading the box after each press, until it is empty or three presses change nothing; `{draft, cleared}`.

The box: Enter sends, Shift+Enter adds a line, the up arrow at the start steps through earlier prompts (sent here, then the transcript's), Esc interrupts while Claude works.

Interrupted before it answered, Claude Code puts the prompt back in its own input box (measured with 2.1.345; it may have written the prompt to the transcript first), and the next prompt typed there is added to it. So when Claude stops working, or just after an Interrupt from the chat, the chat reads the draft; when it is what was sent from this box lately (the newest prompts joined, white space aside, `restoredPrompts` in `web/src/lib/conversation.ts`), it takes it back into the box: "Interrupted before Claude answered: your message is back here, to change or send again." Anything else in Claude Code's box stays there; the box's note about it carries Move it here, which takes it into the box. In the terminal view nothing is taken: the prompt waits in the terminal's input, as Claude Code leaves it.

## What this route cannot do

- Token by token text: lines come as Claude Code draws them, often a paragraph at a time. Thinking is not shown while it runs.
- Start a turn in a session Vitrine does not run: its chat reads, streams and answers cards, but cannot type. Run it in Vitrine (New session, Resume) to write to it.
- Attachments and `@` completion (slice 3): a typed `@path` works, as in the terminal.
- After `/clear` the view follows the session's new transcript; what came before is in the previous one.

## Files and tests

| File | Does |
|---|---|
| `src/core/conversation.ts` | The transcript as items, the cursor, older pages, a subagent's items, images |
| `src/server/chat-live.ts` | Lines as drawn, the held requests and their decisions |
| `src/server/chat-routes.ts` | The reads, the hooks' intake, the bridge's writes |
| `src/hooks/chat-hooks.ts` | The `http` hooks in `settings.json`, the hook secret |
| `src/shared/chat.ts` | Which drawn messages the transcript does not hold yet |
| `src/core/auto-accept.ts`, `src/shared/never-accept.ts` | Accepting prompts by itself: the verdict, the never list, the switch, the record and its Inbox notification |
| `web/src/features/chat/` | The view, its rows, the prompt box, the cards, the switch, the session page's section |
| `web/src/lib/session-menu.ts` | The chat's entries among a session's menu entries (`showChat`/`showTerminal` with `terminals.view` T, `interrupt` with `terminals.interrupt` Esc, `autoAccept`), drawn by every session menu and the palette; `features/terminal/session-menu.tsx` runs each one's function (`view`, `interrupt`, `autoAccept` of the Sessions page's actions) |
| `web/src/lib/conversation.ts`, `chat-cards.ts`, `glossary-chat.ts`, `web/src/api/chat.ts` | The page's logic, words and calls |
| `web/src/lib/code.ts`, `web/src/components/code-block.tsx`, `code-colours.ts`, `code-colours.worker.ts` | Code: languages, a read's numbers, Copy, the size limit and the theme; the block; the worker and its client |
| `web/src/features/chat/auto-accept-mark.tsx`, `web/src/lib/auto-accept.ts`, `web/src/features/settings/words-editor.tsx` | The shield and count, the Activity entries, the Never accept list editor |

Tests: `web/src/lib/code.test.ts` (languages, numbered lines, what Copy takes, the limit, the theme's kinds), `web/src/lib/appearance.test.ts` (Chat width's attribute and rules, the code tokens' contrast), `tests/conversation.test.ts`, `tests/chat-live.test.ts`, `tests/chat-routes.test.ts`, `tests/chat-hooks.test.ts`, `tests/chat-reconcile.test.ts`, `tests/auto-accept.test.ts`, `web/src/lib/auto-accept.test.ts`, `web/src/lib/conversation.test.ts`, `web/src/lib/session-menu.test.ts`, `web/src/lib/menus.test.ts`, `web/src/lib/chat-cards.test.ts`, `tests/e2e/chat.e2e.ts` (the switch, a streamed reply, send, queue, interrupt, the view and Interrupt from the bar's and the row's menus; the fake `claude`'s `work N` turn takes Esc, and puts nothing back in its input, so the take-back is checked with the real Claude Code; a long conversation read back from its top, and on the session's page asked for once, before the view's code has come; code: a command coloured as shell without changing height, Copy by Tab and by mouse with the exact text, markup in an output and a fence kept as text, an unknown fence plain, a long line scrolling inside its block, Chat width moving the column at 1920 px while the prose keeps its measure) and `tests/e2e/chat-cards.e2e.ts` (each card, one resolved from the terminal's side, To do, a session Vitrine does not run, the countdown with Don't accept, one accepted by itself and one the never list keeps), with the hooks posted by the test.
