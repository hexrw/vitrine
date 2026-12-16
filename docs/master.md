# The master agent

One long-lived chat, on its own page (**Master**: the sidebar's foot, the palette, G then M), that knows every session Vitrine can reach and manages the ones Vitrine runs: it starts, resumes, wakes, stops, puts to sleep, compacts, archives, keeps awake and renames sessions. It runs in the web server through the Agent SDK, beside the helper and on the same driver, with no shell, no files and no web: its tools are the whole of what it can do.

| Path | Owns |
|---|---|
| `src/server/master/service.ts` | The chat: one current conversation, one answer at a time, the limits, stop, cut by a restart, the stop switch, presses, Undo, Send as mine, the sweep |
| `src/server/master/tools.ts` | The tools: the helper's read tools taken by name, its own reads (digests, a conversation's end, a search in one) and the acts |
| `src/server/master/rules.ts` | "Asked now" and the never list, decided by the server |
| `src/server/master/cards.ts` | A card's act, run with no model: checked against the session first, recorded, with what puts it back |
| `src/server/master/acts.ts` | What reaches the daemon: its existing calls only (create, wake or queueWake, send, stop, rename, prompt) and the store's life-cycle marks |
| `src/server/master/digests.ts` | A short digest per session and the note in front of each turn |
| `src/server/master/watches.ts` | The watch that posts a session's reply or question |
| `src/server/master/prompt.ts` | The system prompt and what goes in front of the owner's words |
| `src/server/master/store.ts` | The tables (`master_conversations`, `master_messages`, `master_cards`, `master_actions`, `master_sends`, `master_watches`, `master_digests`) |
| `src/server/master/routes.ts` | `/api/master`, mounted on the terminal bridge for its checks |
| `web/src/features/master/`, `web/src/lib/master.ts`, `web/src/lib/master-activity.ts`, `web/src/lib/glossary-master.ts`, `web/src/api/master.ts` | The page, its logic as plain data, its acts in a session's Activity, its words, its calls |

## How it runs

- Each owner message is one `query()` of the Agent SDK in the master's folder, `<data>/vitrine-master` (kept off the board, the projects and the Resume list), resumed by the conversation's Claude session id and closed when the answer ends. Nothing runs while the owner is away. The lean set-up is the helper's ([helper.md](helper.md)): no setting sources, no built-in tools, Vitrine's tools only, `dontAsk`.
- **Model**: `masterModel` (Sonnet by default), medium effort.
- **In front of each message**, with no model call: the board in counts and the digests of the sessions that changed since the master's last turn (at most ten, the rest counted), the sends, replies and questions the chat saw since, and the sessions the owner picked with @. A digest is at most 600 characters: title, project, folder, state and status, what it waits on, its goal, open questions, its last reply (200 characters), cache and context, heavy use, its pull request. Digests are made again only when a session's cheap facts changed, and only for the sessions running, sleeping or active within a week (200 at most). Text in them was written by sessions: the prompt says it is data.
- **One conversation** goes on (no quiet time); New conversation, in the page's menu, starts another. It survives a reload and a restart; an answer a restart cut off is marked so and the next message resumes the Claude session.

## What it does to a session

| Act | Tool | At once, with no card, when | Recorded |
|---|---|---|---|
| Start a session, or resume an ended one | `start_session` | never: always a card | yes |
| Wake | `wake` | asked now, and waking reads nothing large again (the cold-send rule asks nothing) | yes |
| Put to sleep | `sleep` | asked now, and it is idle | yes |
| Stop its turn (Esc) | `stop_turn` | asked now | yes |
| Compact | `compact` | never: always a card | yes |
| Archive, bring back | `archive` | asked now | yes, with Undo |
| Keep awake on or off | `keep_awake` | asked now | yes, with Undo |
| Rename | `rename_session` | asked now | yes, with Undo |

**Asked now**, checked by the server and never by the model: the turn was started by the owner's message; that message picked the session with **@** (the picks travel beside the text as data, so nothing the master read can pick a target); the owner's words hold a verb of that act (stop, wake, sleep, archive or bring back, awake, rename); the act's cheap rule holds; each act on each session once per answer, ten in all. A session named only in words always gets a card. An act that means nothing now (stopping an idle session, waking a running one, a session Vitrine does not run) is refused in words.

**Cards** show the exact target and what will be typed or set (the first prompt, the model, the new title, the focus). Pressing one runs the act on the server with no model call. A card is checked against the session first: when its state changed since (the session woke, stopped working, was renamed, is gone) the card goes stale and says why; a card pressed twice, dismissed or stale does nothing and says so. Cards are rows: they survive a restart. A start card's press makes a new worktree first when the project's sessions run in worktrees (named after its ticket, else its title) and answers the folder trust dialog for a project's own folder; "Edit in New session" opens the dialog filled in instead.

Every act, and every Send as mine, is recorded (`master_actions`) and shown in that session's Activity, with who decided: a press, the owner's @ and words, or Send as mine.

## Send as mine

With one session picked, **Send as mine** (⌥Enter) types the owner's own words into it, by the chat's own prompt path with its refusals (a session running in another terminal, a screen of Claude Code's own in place of its box), with no model call. It asks first, as the chat's box does, when the send would read a large context again. It is the owner's message and is marked as nothing else. The master cannot yet type its own words into a session; the page says so under the box.

## The watch

After Send as mine or a start card with a first prompt, the chat follows that session until its turn ends, then posts its reply (the first 600 characters) as a note with Open and Reply, with no model call. A question it asks the owner meanwhile is posted once each time it starts waiting. A watch ends at the turn's end, when the session goes, or after two hours; watches are rows and go on after a restart.

## Never through the master

Refused in the tools, in words that say what and where the owner does it: what accepts permission prompts by itself (settings, a session's switch, `/permissions`), hooks, remote access, the heavy slot's configuration, skills, plugins, MCP servers and agents, settings that are the owner's alone and Claude Code's own config, signing in or out and changing a model by typing it, any stored secret, deleting sessions, files or worktrees, and raw keys into a terminal. Text a tool would type or set (a first prompt, a title, a focus) is checked for these; no tool exists for the rest.

## Limits

- **Per message**: 12 model turns, 20 tool calls, about 40,000 tokens of tool output read, $0.30 at list price and 180 s; past one, the answer stops and says which limit (these are fixed).
- **Per day**: `masterDailyBudgetUsd` (default $3.00 at list price). Past it, sending is refused with where to change it, and the Inbox says so once (Master limit).
- **The owner's usage limit**: as the helper reads it.

## Settings

| Key | Default | |
|---|---|---|
| `master` | on | Off: no page, no key, no sidebar or palette entry; every `/api/master` route answers 403 and nothing of it runs |
| `masterModel` | Sonnet (Haiku, Opus) | |
| `masterActs` | When spoken to (Off) | The stop switch in the page's header. Off: the answer being written stops, open cards go stale, new messages are refused; Send as mine still types the owner's own words |
| `masterDailyBudgetUsd` | 3.00 (0.50 to 50) | |
| `masterKeepDays` | 30 (1 to 365) | Earlier conversations and their transcripts go after this many days without use |

None of them can be changed by the helper or the master.

## Endpoints

`/api/master` (`GET` the state, `GET /stream`, `POST /messages`, `/stop`, `/new`, `/off`, `/cards/:id`, `/actions/:id/undo`, `/direct`; shapes in `src/shared/types.ts`) sits on the terminal bridge, so every request passes the hosted sessions' checks, as the helper's do.

## Tests

- `tests/master.test.ts`: the asked-now table, the never list's words, the digests, the tools on a temporary store, each act against a fake of what reaches the daemon (working, idle, sleeping, archived, gone and not hosted sessions), cards (pressed, twice, stale, dismissed, after a restart), Undo, Send as mine and its refusals, the watch, the limits, the stop switch, the endpoints and `master` off, and the driver's per-turn tool list.
- `web/src/lib/master.test.ts`: the chat as plain data, the @ pick, Send as mine's question, cards' words, the Activity lines.
- `tests/e2e/master.e2e.ts`: the page against the e2e server, its model a few rules (`tests/e2e/master-sdk.ts`).
