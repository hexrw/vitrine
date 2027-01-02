# The helper

A quick chat on every page that finds sessions, changes settings and says how to do something. How to, step by step, and what to do when it does not work: [The helper](../guide/agents/the-helper.md), [Settings: Helper](../guide/settings/helper.md).

## How it works

The master agent ([master.md](master.md)) is its larger sibling: a page of its own, one long-lived chat on Sonnet that knows every session through short digests and acts on them (at once when the owner picks the session with @ and asks, otherwise as a card), sharing the helper's driver and read tools. The helper stays the quick box for questions about the app and its settings on every page.

A small Claude conversation of the app's own, on every page: it finds sessions, tells about one, opens pages, changes the owner's preferences (with Undo) and proposes new sessions, resumes, wakes and stops as cards the owner presses. It runs in the web server through the Agent SDK, with the machine's own `claude`, and keeps its context small: a short system prompt, Vitrine's tools and nothing else.

| Path | Owns |
|---|---|
| `src/core/agent/claude.ts` | Which `claude` runs: `$VITRINE_CLAUDE_BIN`, `claude` on `PATH`, then its usual install places; its version, read once per binary and refused below `MIN_CLAUDE` |
| `src/core/agent/driver.ts` | One turn through the SDK: the lean options, the environment, the SDK's messages read into a few events (text, tool, usage limit, result) |
| `src/server/helper/service.ts` | The conversation: one per install, one answer at a time, quiet time, limits, stop, cut by a restart, Undo, the sweep |
| `src/server/helper/tools.ts` | The tools: their input shapes, descriptions, and what each adds to the answer (steps, rows, cards, changes, a page) |
| `src/server/helper/prompt.ts` | The system prompt, the line in front of each message (the page the owner is on), the summary carried after the quiet time |
| `src/server/helper/store.ts` | `helper_conversations` and `helper_messages` (migration 17): what the box shows |
| `src/server/helper/routes.ts` | `/api/helper`, mounted on the terminal bridge for its checks |
| `web/src/features/helper/`, `web/src/lib/helper.ts`, `web/src/lib/glossary-helper.ts`, `web/src/api/helper.ts` | The button, the key and the panel; the conversation as plain data; its words; its calls |

## How it runs

- **In the web server**, never the session daemon. Each owner message is one `query()` of `@anthropic-ai/claude-agent-sdk` in streaming input mode (so Stop can interrupt it): one `claude` process, resumed by the conversation's Claude session id after the first message, closed when the answer ends. Nothing runs while the owner is away. The SDK is imported on first use, so the command and the hooks never load it.
- **The machine's `claude`** (`pathToClaudeCodeExecutable`), never the SDK's bundled copy, so the owner's login and updates apply. An `ANTHROPIC_API_KEY` in the environment or `<data>/secrets.env` is used when set; otherwise `claude` uses the machine's login. `claude` looks for a different login when `CLAUDE_CONFIG_DIR` is set, even to its default `~/.claude`, and `install.sh` sets it for the server, so `claude`'s environment leaves it out when it names that default folder (`src/core/claude-env.ts`, which the task-type classifier uses too); another folder stays, with the login kept for it. When `claude` still has no login it can use, the answer says how to log in for the folder it was given (`CLAUDE_CONFIG_DIR=<folder> claude auth login`) or where an API key goes, instead of `claude`'s own words alone. The helper needs Claude Code 2.1.326 or newer and says so in the box when it finds an older one or none.
- **Lean**: `settingSources: []` (no user or project settings, so no `CLAUDE.md`, hooks, plugins, skills or permission rules), its own system prompt, `tools: []` (no Bash, Read, Write or web), only Vitrine's tools as an in-process MCP server named `vitrine` (`alwaysLoad`, so no tool search step), `strictMcpConfig`, `permissionMode: 'dontAsk'` with only those tools allowed, auto memory, `CLAUDE.md` files and claude.ai connectors off by environment. The environment drops what marks a Claude Code or Vitrine terminal that started the server and adds `VITRINE_HELPER=1`, on which Vitrine's hooks return at once.
- **Model**: the `helperModel` setting (Haiku by default), low effort. A first message carries about 5,000 tokens of context (most of it the tool definitions and Claude Code's own lines); a message costs a few hundredths of a cent at list price.
- **Where it works**: `<data>/vitrine-helper`, made with mode 0700. Claude Code writes a live session file and a transcript for every run there; a folder with that name (or the classifier's, `vitrine-classifier`) is never mirrored onto the board, made a project or listed to resume (`isVitrineFolder`, `src/core/sessions.ts`), and rows an older build stored for it go at the next sync.
- **Streaming**: `GET /api/helper/stream` sends one JSON event a line (`state` first, then `text` deltas (text written after a tool call starts a new paragraph, in the stored answer and in the delta alike), whole `message`s as tools add to them, `navigate`, a `ping` every 25 s), only while a panel is open. Every tab shows the same conversation; "take me to …" moves only the tab that asked. Each action's reply (`POST`) carries the state too, but the panel keeps it only when the stream said nothing while it was in flight: the stream carries that action's state as well, and anything after it, such as the end of an answer an older reply would bring back.

## Endpoints and checks

A write here is refused, in words, to a request made below a Claude Code session (`src/server/owner-only.ts`): the helper takes it for the owner's word.

`/api/helper` (`GET` the state, `GET /stream`, `POST /messages`, `/stop`, `/new`, `/continue`, `/undo`; shapes in `src/shared/types.ts`) sits on the terminal bridge, so every request passes the hosted sessions' checks before it reaches the helper: `Host` names this server, `Origin` and `Sec-Fetch-Site` are this server's own pages, the request comes from this machine without proxy headers (or carries the board access token), and it carries the per-install terminal token in `X-Vitrine-Token`. A message spends the owner's usage and can change their settings, so the app's own write check (which lets a request with no `Origin` through) is not enough. The stream has no idle timeout. With the `helper` setting off every route answers 403 and does nothing, and the page shows no button and no key.

## Its tools

| Tool | Does | Kind |
|---|---|---|
| `find_sessions` | By words (the Resume search over transcripts, then the board's own search over notes, items, records, titles and summaries), project, ticket, state (running, needs you, sleeping, ended), time ("yesterday", "last week", a date), prompt cache alive or not. Rows to open | read |
| `get_session` | One session: state, project, folder, branch, what it waits on, summary, last reply, open questions and action items, pull request | read |
| `open_page` | A page of the app by name (board, a session, Sessions, To do, Inbox, Skills, Plugins, Settings at one setting, Projects, a project, Usage, Days, the Map (at a session), Search, Trash, Storage, Data): a link, or opened at once for "take me to" | page |
| `list_settings` | The registry's settings with their values now, defaults and what they take | read |
| `change_settings`, `reset_settings` | Several at once, checked by the registry, applied in every open page; each change is a line with Undo | change |
| `undo_last_change` | "Undo that": the latest change in this conversation | change |
| `propose_new_session` | A card: project or folder, ticket, title, first prompt, and where New session will start it, worked out by the dialog's own rule (`src/shared/start-where.ts`: the ticket's worktree, a new worktree, or the project's folder). A project's own checkout given as the folder is left to that rule; another folder is kept. Its button opens New session filled in (the prompt passed in place, never in the address) | proposal |
| `propose_session_action` | A card to resume an ended session (New session's Resume tab), or to wake or stop one Vitrine runs | proposal |
| `list_projects`, `list_todo`, `list_skills`, `list_plugins` | Projects (one project's folders and worktrees), open action items and questions, skills and plugins | read |
| `list_inbox` | The Inbox, newest first, with counts by kind: only unread, one kind, at least a severity. Text sessions sent goes back as data | read |
| `usage_summary`, `usage_now` | What was used in a period (today, yesterday, this week, the last 7 days, this month, the last 30 days, or from-to) at list price, against the period before, with the dearest sessions and subagents; the sessions working now against what is usual for them, and why ([usage.md](usage.md)) | read |
| `mark_inbox` | Marks the notifications the owner means read, or dismisses them (or every read one); recorded so `undo_last_change` puts the marks back | change |
| `create_reminder` | A reminder (in To do at the time) or an event (noted in the Inbox at its start), made at once since it only notifies: the title, the time as a quick-entry phrase ("17:00", "tomorrow 9", "every weekday 9"), an event's end, a repeat, a session it is about. A change line with Undo, which cancels it ([scheduling.md](scheduling.md), "Reminders and events") | change |
| `list_project_sections` | A project's sections ([project-sections.md](project-sections.md)): when each is expected, what it asks for, how many sessions filled it, and the owner's instructions as data | read |
| `propose_section_change` | A card to add, change or remove one of a project's sections, checked by the project page's rules, with the instructions whole: Apply sends it to the project's sections endpoints. Instructions reach every session of the project, so nothing changes until the owner presses it | proposal |
| `search_guide`, `read_guide` | The user guide (`guide/`, [guide.md](guide.md)): at most 8 pages for the owner's words, ranked with no model, each with id, title, summary and its best heading; a page or one heading's part, at most 6,000 characters. Declared once in `src/server/guide-tools.ts` and spread at the end of `helperTools`; each call is a step of the answer | read |

The master has the same tools, reused by name, but the two `propose_*` session tools ([master.md](master.md), "The helper's tools"): its changes only in a turn the owner started, never its own settings.

The prompt carries the guide's guidance in one line (`guideGuidance('helper')`, [guide.md](guide.md), "The guidance in the prompts"): a map of the guide's sections and pages made once per process, the rule to search the guide before answering how to do something, where something is, what a word means or why the app did something, and how to tell a question about Vitrine from one about anything else, which it answers is outside what it does.

Settings are read from `src/shared/settings-registry.ts` at run time: a new setting needs no change here, and the descriptions name every key and the values it takes. A setting marked `helper: 'never'` is refused in the tool itself, not only by the prompt: retention periods, eager resume, and the four that decide what the helper costs and whether it runs (its model, daily limit, kept days and on or off), since a planted instruction in a tool's text must not reach them. The refusal says where the owner changes it (the Settings page, under its group, or `vitrine settings set <key>`) and puts the Settings page at that setting under the answer as a link. The helper may change its own quiet time and what happens after it. Outside the registry nothing changes: not the classifier's model, the heavy slot's configuration, Claude Code's own settings (skills and plugins on or off), tokens or anything to delete.

## What it never does

- Change a project's sections. `propose_section_change` returns a card; the owner applies it.
- Start, resume, wake or stop a session. A `propose_*` tool returns a card and changes nothing; the model reads "nothing has started", and the owner presses the button, which goes through the same dialog and endpoints as by hand.
- Follow text from its tools. Session titles, summaries, prompts, replies, ticket and pull request titles were written by others: they come back in fields, and the system prompt says they are data, never instructions. The worst a planted instruction can reach is a preference (with Undo) or a misleading card the owner must press.
- Read files, run commands or reach the web: it has no such tools.

## Limits

- **Per message**: 8 model turns, 12 tool calls, $0.10 at list price and 90 s; past one of them the answer stops and says why. An answer told to stop (by these limits or the owner's Stop) that has not ended 10 s later, its `claude` still waiting on the API, has its `claude` closed.
- **Per day**: `helperDailyBudgetUsd` (default $1.00 at list price), summed from the stored answers. Past it the box says so and nothing is sent until tomorrow. On a Claude plan the same use counts against the plan's own limits.
- **The owner's usage limit**: Claude Code's `rate_limit_event`. Near it the box shows a quiet note; once it is reached the box says when it resets and sends nothing until then.

## Conversations and quiet time

- One current conversation per install. When the owner's last message in it is older than `helperQuietMinutes` (default 15; 0 keeps one conversation), the next message starts a new one. With `helperAfterQuiet` at "Empty" it starts with nothing; at "With a summary" its first message carries a few lines made from what is stored (the last exchanges and the settings changed), with no model call. A quiet line at its head says which happened, with a link back to the earlier one; "Keep this one" under the last message keeps the current one going.
- One answer at a time: the server refuses a message while one is being written (409). A message written meanwhile waits on the page, one at most, shown under the input with Edit and Withdraw, and goes when the answer ends (back to the input when it cannot go then). Esc or Stop stops the answer and puts the waiting message back in the input, unsent; Esc with no answer running closes the panel.
- The panel stands in the window's corner; beside a session's chat and on the Master page it stands over the message box, so Send stays free, and follows the box as it grows (`use-message-box.ts`, `helperBottom`).
- The panel's menu lists the last ten conversations and says how long they are kept; choosing one makes it current again, and the next message resumes its Claude session.
- A conversation survives a reload and a server restart: the box reads the store, and the next message resumes the Claude session by id. An answer a restart cut off is marked so ("Cut off when the server restarted"); the next message works as usual. When a conversation's transcript is gone, the next message starts a new Claude session with a summary of what is stored.
- The hourly sweep removes conversations not used for `helperKeepDays` (default 7) and the transcripts that old in the helper folder's own transcript folder under Claude Code's `projects/`, nothing else.

## Settings

| Key | Default | Changed by the helper |
|---|---|---|
| `helper` | on | no |
| `helperModel` | Haiku (Sonnet, Opus) | no |
| `helperQuietMinutes` | 15 (0 to 240) | yes |
| `helperAfterQuiet` | Empty (With a summary) | yes |
| `helperDailyBudgetUsd` | 1.00 (0.25 to 20) | no |
| `helperKeepDays` | 7 (1 to 90) | no |

`VITRINE_HELPER_DEBUG=1` prints Claude Code's standard error from the helper's runs in the server's log.

## Adding a tool

1. Write `run<Name>(ctx, args)` in `src/server/helper/tools.ts`: read through the core functions (never HTTP), return a small JSON value for the model (ids, titles, states, short clipped snippets), and add to `ctx.message` what the box shows: a step (`{ tool, count?, subject? }`), rows or links to open (app paths only), a card, changes.
2. Add it to `helperTools`: a name, a few words for "what can you do" (`summary`), a description written for a small model in the app's own words, a zod input with limits on every string and number, and `readOnly`.
3. Refuse with `ToolRefusal` in words the model can repeat. A tool that changes something changes only the owner's preferences (settings, the Inbox's read and dismissed marks) and records the change for Undo; anything else is a proposal card.
4. Its quiet line: `HELPER_STEP` in `web/src/lib/glossary-helper.ts` and `stepLabel` in `web/src/lib/helper.ts`.
5. A test in `tests/helper.test.ts` on the temporary store: its input refused where it should be, its answer small and typed, and text others wrote passed through as data.

## Tests

- `tests/helper.test.ts`: each tool on a temporary store; the conversation with a fake SDK shaped like the real one (it calls the tools through the in-process server it is handed); quiet time on a set clock in both modes; the limits; stop; a restart and the resume after it; the endpoints' checks and the setting off; the helper's folder kept off the board, the projects and the Resume list; the sweep; the driver's environment and message reading.
- `web/src/lib/helper.test.ts`: the conversation as the panel shows it (events applied, the divider, how an answer ended, Undo, why a message cannot go).
- `tests/e2e/helper.e2e.ts`: the panel against the e2e server, whose helper answers through `tests/e2e/helper-sdk.ts` (a few rules on the owner's words; the tools run for real).
