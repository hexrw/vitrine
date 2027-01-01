# Self-compaction

A long session shortens its own conversation at a good moment and writes down where it is. How to, step by step, and what to do when it does not work: [Compaction and handoffs](../guide/sessions/compaction-and-handoffs.md), [Settings: Compaction](../guide/settings/compaction.md).

## How it works

Claude compacts its own long session at a good moment instead of waiting for Claude Code to do it: past a threshold, Vitrine's hooks remind Claude how full the context is; once the task at hand is finished (or Claude is about to wait on the person), Claude runs one command, `vitrine compact "<focus>"` with the handoff as a here-document; Vitrine saves the handoff, types `/compact <focus>` into the session after the turn ends, and the session-start hook gives the compacted session its handoff back. Claude Code's own automatic compaction stays as the last backstop.

| Part | Code | Owns |
|---|---|---|
| Where Claude Code compacts, how full the context is, the reminder rule, handoff paths | `src/core/compact.ts` | Reads of files and settings, and the handoff's write (`saveHandoff`); used by the hooks, the command and the server |
| Records | `src/core/compact-store.ts`, tables `compact_reminders`, `compact_requests` (migration 20) | The reminders sent, the compactions asked for and how far each got; who started each compaction (`whoCompacted`) |
| Hooks | `src/hooks/compact.ts`, called once from `src/cli/hook.ts` | The reminder (prompt, post-tool), the end-of-turn nudge (stop), the handoff given back (session-start after a compaction) |
| A long-living session | `src/core/long/memory.ts` ([long-living.md](long-living.md)) | Its handoffs in the store as well, given back from there, however old, also after `/clear` |
| Command | `src/cli/compact.ts` | `vitrine compact path`, `vitrine compact FOCUS [--continue]` with the handoff on standard input, `--save-only`, `--cancel`, `--status`, and the detached run (`--run ID`) |
| Skill | `skills/vitrine-compact/SKILL.md`, one line in `instructions.md` | When to compact, the one command with its here-document, the handoff's sections |
| Permission | `ALLOW_RULES` in `src/hooks/settings.ts` | `Bash(vitrine compact *)` in `permissions.allow`, written with the hooks (beside `Bash(vitrine wake *)`, [scheduling.md](scheduling.md)) |
| Activity | `src/server/call-routes.ts`, `web/src/lib/self-compact.ts`, `web/src/lib/session-state.ts` | The timeline's entries and the Context group's lines |

## Where Claude Code compacts by itself

Claude Code compacts automatically about 33k tokens below the session's auto-compact window: about 367k of the `auto` window of 400k, about 967k of a 1M window (its documentation; transcripts on a machine with a 1M window show automatic compactions at 967,120 to 972,058 `preTokens`). The window is, first that applies:

1. `CLAUDE_CODE_AUTO_COMPACT_WINDOW` (100k or more; `200k` and `1M` are read too);
2. the `--autocompact` flag (Vitrine cannot see it);
3. in a settings file, `modelSettings[<model>].autoCompactWindow` (what `/autocompact` saves), then `autoCompactWindow`; files in Claude Code's order: managed, local, project, user;
4. `auto`: 400k on models with a native 1M window (the Fable models, Opus 4.7 and later, Sonnet 5 and later, Haiku 5.5), 200k with `CLAUDE_CODE_DISABLE_1M_CONTEXT`, the model's window otherwise.

It is never more than the model's window. `DISABLE_AUTO_COMPACT`, `DISABLE_COMPACT` or `autoCompactEnabled: false` turn automatic compaction off; `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` moves it to a percentage of the window. Idle compaction (`idleCompaction`, on by default) also compacts a conversation left about an hour once it holds 200k tokens; a session resumed past 400k runs on a 1M window until it compacts. `compactPoint` follows these rules; `vitrine compact` and the hooks read the session's own environment. The server has only its own, so it takes the point the session's hooks found last, kept with the model in `compact.json`, when it is for the session's current model, and works it out from the folder's settings files otherwise (`sessionWindow`; the Context group says "about").

The reminders count in the same share Claude Code's status line shows (`used_percentage`, the context as a share of the auto-compact window), and so does the State section's Context group ("132k · 66% of 200k"), so one number means the same thing everywhere, whatever window a person chose.

## Settings

The Compaction group (`src/shared/settings-registry.ts`), on the Settings page and through `vitrine settings`:

| Key | Default | Meaning |
|---|---|---|
| `compactReminders` | on | Self-compaction: off, no reminders (the command still works) |
| `compactRemindAt` | 60 (%) | The first reminder, as a share of the auto-compact window: 240k of the 400k `auto` window, 600k of a 1M one; 20 to 95 |
| `compactRemindEvery` | 10 (%) | One more reminder each time the context grows by this much more of the window; 5 to 50 |
| `compactContinue` | on | With `--continue`, the compacted session is prompted "Continue from the handoff."; off, it waits for the person |
| `compactHandoffDir` | empty | Where handoffs go (below) |

60% leaves Claude 36 points of the window (144k of 400k, 360k of 1M) to finish the task at hand before Claude Code would compact by itself.

## Reminders

`vitrine hook prompt` (UserPromptSubmit) and `vitrine hook post-tool` (PostToolUse on Bash, file edits and MCP tools) run `compactNote` after their own work; post-tool is what reaches a session that works on its own for a long time without a prompt. `vitrine hook stop` (Stop) is the one event self-compaction adds to what `vitrine hooks install` writes: at the end of a turn, once per step, when a reminder went out in this count and Claude has not run `vitrine compact` since, it tells Claude to compact now if the task at hand is finished or the person is next, and otherwise to end the turn as it meant to (Claude Code goes on with the turn when a Stop hook adds context). It says nothing when a stop hook already made the turn go on (`stop_hook_active`) or while background work runs (`background_tasks`), and reads only `compact.json` until then. With the cheapest model a reminder that came in the middle of a task was often forgotten by the end of it; the nudge comes at exactly the moment a compaction fits. A subagent's calls (`agent_id`) and a `claude -p` started inside another session are left out.

- The context's size is the newest main-conversation reply's usage (input, cache writes, cache reads), or a newer compaction's `postTokens`, read from the transcript's last 256 KB (4 MB at most). Below 20k tokens the hook reads nothing else.
- Level 0 below `compactRemindAt`; level 1 past it; one more per further `compactRemindEvery` points. A reminder goes out when the level rises, and once more ("near") within 10 points of where Claude Code compacts (or of the window when automatic compaction is off). A drop below 70% of the last reading (a compaction, `/clear`) starts the levels over; after a compaction the first reply's reading (system prompt, tools, instructions and the summary, rebuilt) sets them without a reminder, so a context whose fixed part alone is past the threshold is not told to compact again at once. So with the defaults and a 400k window: at 240k, 280k, 320k and 327k ("near"), never on every prompt.
- Each reminder is claimed once per session and level (`<data>/hooks/<session>/compact-<epoch>-<level>`, and `compact-stop-<epoch>-<level>` for the nudge), so two hooks running at once send it once. The nudge counts as a reminder in the Activity panel.
- While a compaction of the session is scheduled or under way (a request `waiting` or `compacting`), neither the reminders nor the nudge say anything: the `vitrine compact` call that schedules it often brings the next step, and the turn then ends.
- The text is fixed apart from its numbers, about 400 characters, and opens with the words a line of `instructions.md` names ("Vitrine note: this session's context is getting full"): how full the context is and of what; not mid-task; once the task at hand is finished and verified, and before a turn ends to wait on the person, compact the session without asking: load the `vitrine-compact` skill and run its one command, `vitrine compact "<focus>"` with the handoff as a here-document. The near one says to save the handoff now as a checkpoint (`vitrine compact --save-only` with the handoff as a here-document) and keep finishing the task. The end-of-turn nudge is about 480 characters and names the same command. The cheapest model sometimes declines a note that came in tool or hook output "rather than from you" and offers to compact if asked; the line every session reads at its start, among what the owner asks of it ("without asking"), and "the person set Vitrine up for this" in the nudge answer that.
- Only a session Vitrine can type `/compact` into gets that text: one in a Vitrine terminal (`$VITRINE_TERMINAL`, running this session) or a herdr pane (`$HERDR_PANE_ID`, with herdr on PATH). The hook reads where it runs from the environment it inherits from the session, with `compactPlace` (`src/core/compact.ts`), the function `vitrine compact` decides with: one read of the store at most, no network call. Any other session (plain `claude` in a terminal of the person's own) gets, at the same thresholds and levels, a note of the same opening that says why Vitrine cannot type into it and asks it to save its handoff with `vitrine compact --save-only` (the here-document the skill shows) once the task at hand is done (at once when near), then give the person the handoff's path and ask them to run `/compact <focus>` themselves, the path the `vitrine-compact` skill gives for "cannot type into this session". Its end-of-turn nudge is in the same form, and a handoff of the session saved since the reminder answers it as a request would.
- It never fails or blocks a prompt or a tool call: an error is logged (`<data>/hooks/errors.log`) and the hook's own answer goes out as before.

A long-living session that answers none of them is compacted by Vitrine's clock, and before Claude Code compacts one by itself a PreCompact hook says what the summary must keep: [long-living.md](long-living.md#when-its-context-fills-up).

## The command

`vitrine compact path` prints the file the session's handoff goes to and makes the folder. `vitrine compact "<one-line focus>" [--continue]`, the form the skill shows:

```bash
vitrine compact "PRJ-123 coupon form: PR open, review next" --continue <<'END_HANDOFF'
# Handoff: PRJ-123 coupon form total
...
END_HANDOFF
```

1. Refuses, saying why, when the session has a request still open (so one compaction never runs twice).
2. Takes the handoff with the command and saves it itself at the rule's path (below), printing `Handoff saved: <path> (N lines)`: from standard input, which a here-document with a quoted delimiter fills byte for byte (the shell expands nothing in it), or `--handoff-file FILE` for a file Claude already has in the working folder or the handoffs folder (copied; a file anywhere else is refused, since the allow rule below would otherwise let a session read any file onto the board). Claude never writes the handoff with a file tool, so no file permission of Claude Code's is involved. With no handoff it refuses in one line saying how to pass one, unless `--no-handoff`; an empty one, or one over 50 kB, is refused. Standard input that is a terminal, empty (Claude Code's Bash tool gives `/dev/null`), or left open with nothing on it for 3 s (`VITRINE_COMPACT_STDIN_MS`) counts as none. The handoff goes on the session's page as a text item, "Handoff before compaction", in a Handoffs section.
3. Where it can type:
   - **A Vitrine terminal** (`$VITRINE_TERMINAL` names a record running this Claude session): it starts a detached run (`vitrine compact --run <id>`) and tells Claude to end its turn in one line.
   - **A herdr pane** (`$HERDR_PANE_ID`, `herdr` on PATH): the same, the run typing through herdr's own `herdr agent wait <pane> --until idle --until done` and `herdr agent prompt <pane> TEXT --wait`.
   - **Anywhere else**: it says it cannot type into this terminal, and tells Claude to give the person the handoff's path and ask them to run `/compact <focus>`; the request is recorded as asked.
4. `--cancel` takes back a request not typed yet (and stops its run); `--status` lists the latest.

`vitrine compact --save-only` with a handoff saves it the same way and schedules nothing: the checkpoint the near reminder asks for, given back after any compaction, Claude Code's own included.

The run is a process of its own rather than part of the server or the daemon: it outlives the turn and the `vitrine` that started it, needs neither the web server nor a newer session daemon, and works the same with herdr. It claims its request with an update only one process can win. In a Vitrine terminal it waits until the turn has been over for 3 s, types `/compact <focus>` through the daemon's `prompt` call, waits for the compaction in the transcript, and with `--continue` (and `compactContinue` on) waits for idle again and prompts "Continue from the handoff.". It gives up, recording why, when the session is not idle within an hour, when nothing takes the `/compact` up within 90 s, when no compaction follows within 15 minutes, or when the session stopped while it waited: one the owner stopped or archived, the idle rule put to sleep, or whose Claude ended is left alone; one asleep only because the daemon stopped is woken by the same `prompt` call, which goes through the daemon's wake queue as an answer sent now does. The daemon's `prompt` refuses while Claude waits on a question.

The turn is over when Claude's live file says `idle`, or when it says `shell` (a command of the session runs in the background: a server, a watcher) and the transcript ends with a finished reply (`src/core/turn-end.ts`). Everywhere else `shell` reads as working, so a session that keeps a server up would otherwise never be compacted. `VITRINE_COMPACT_IDLE_MS`, `_SETTLE_MS`, `_WAIT_MS` and `_TAKEN_UP_MS` shorten these for tests.

## Permissions

Running `vitrine compact` must not stop at a permission prompt, since nobody may be there to answer it. What Claude Code 2.1.345 does with `vitrine compact "<focus>" <<'END_HANDOFF' ... END_HANDOFF` in its Bash tool, checked with the real Claude Code (`claude -p` on the cheapest model with project settings only, and hosted sessions as below):

| Mode | Without a rule | With `Bash(vitrine compact *)` in `permissions.allow` |
|---|---|---|
| Manual (`default`) | asks ("This command requires approval") | runs |
| Accept edits | asks: only file edits and `mkdir`, `touch`, `rm`, `rmdir`, `mv`, `cp`, `sed` in the working folder go through | runs |
| Auto | runs (the classifier allows it) | runs; narrow rules stay in force in auto mode, and a matching rule skips the classifier |
| A command over 10,000 characters | | Manual asks all the same: Claude Code's parser gives up ("Parser aborted ... over-length") and no rule matches; its documentation says such commands always ask. Auto ran it |

The here-document is matched as part of the one command (Claude Code's separators, `&&`, `;`, `|`, newlines, are not split inside it, and here-documents are not redirect targets it checks). So `vitrine hooks install` (which `install.sh` runs) writes one rule beside the hooks, `"permissions": { "allow": ["Bash(vitrine compact *)"] }` in `~/.claude/settings.json`, added at the end of the list once, and `uninstall` removes exactly that string (and the list or object it leaves empty); `Bash(vitrine wake *)` goes beside it the same way, for a session that asks to be woken with a handoff ([scheduling.md](scheduling.md)). The skill keeps the handoff under 8,000 characters, which keeps the command under the parser's limit and the handoff whole when it is given back. The other `vitrine` commands get no rule: auto mode, Claude Code's starting mode for interactive sessions since 2.1.283, lets them through, and in Manual mode a person is there to answer.

When a prompt cannot be avoided (a person removed the rule, an `ask` or `deny` rule matches, an over-long handoff in Manual mode), the session waits at that one prompt for the Bash call; the turn has not ended, so the end-of-turn nudge does not fire, and each reminder and nudge is claimed once per step, so none repeats behind it.

## In a session without a terminal

A session through the Agent SDK has `$VITRINE_TERMINAL` too, so `vitrine compact` finds it as any hosted session. The detached run asks the daemon whether it is idle (`statusNow` in `src/cli/hosted-status.ts`: no turn, no message waiting, no held request) instead of reading Claude's live file, and `/compact <focus>` goes in as a message through `prompt`. That it finished is read from the transcript's `compact_boundary`, as in a terminal; a `/compact` whose turn ended with none is given up on as not taken up. The reminders and the menu's Compact are the same.

## From a session's menu

The owner compacts a session Vitrine runs from its row's menu, the terminal bar's or the palette: Compact asks for an optional one-line focus, then `POST /api/hosted-sessions/:id/compact` types `/compact <focus>` (or `/compact` alone) through the daemon's `prompt` call at once, as the command's run does once the turn has ended. So it is offered only while Claude is idle: while it works or waits on a question the line would be taken as typed input, and while it does not run it would wake it. The menu says why it is disabled, and the endpoint answers 409 with the same reason; both read `compactBlock` in `src/shared/compact-now.ts`. A compaction already scheduled by `vitrine compact` refuses it too. No request is recorded: the transcript's compaction shows as typed with `/compact`. Tests: `tests/lifecycle.test.ts`, `web/src/lib/session-menu.test.ts`, `tests/e2e/menus.e2e.ts`.

## Start fresh from the handoff

`POST /api/hosted-sessions/:id/fresh` (`src/server/fresh.ts`) starts a new session that reads another's handoff in place of its conversation. The owner presses it in the session's menus, the palette or its page's Context block, and a dialog says first what the new session will and will not know (`features/fresh/`). It is offered where the session wrote a handoff with `vitrine compact` (`handoffAt` of its record, from the store).

- **Which handoff:** the newest of the last request's file and the handoffs folder (`newestHandoff` in `src/core/fresh.ts`), whatever its age. With none, 409 in words.
- **How it starts:** in the same folder, as the same kind, with the same start options and model, by the rules of Branch (`startsAs` and `modelOf` in `src/server/branch.ts`): a device's never looser than the defaults.
- **Its first prompt** (`freshPrompt`) names the session it goes on from, the handoff's path to read first, its card, the goal and the criteria not met yet, and says that the handoff approves nothing in the owner's name. A wake-up asked for with `--as fresh` begins with the same lines (`freshLines`; [scheduling.md](scheduling.md)).
- **The link** is a `session_sends` row of the kind `fresh`, by the new one's hosted record, since that has no Claude session yet. `continuedIn` and `continuedFrom` of `GET /api/sessions/:id` give each page its line, and `continuedIn` of the record the row's, until something is typed into the old one again. A fresh wake-up records none.
- **Who may:** the owner here or on a paired device, and a linked computer that may start sessions. A session is refused; it has `vitrine wake --as fresh`.

The old session is only read: nothing is typed into it, and it is neither stopped nor archived. Tests: `tests/fresh.test.ts`, `tests/fresh-route.test.ts`, `tests/e2e/tool-calls.e2e.ts`.

## How often

`compactions` of `GET /api/sessions/:id` counts a session's compactions, with the time of the last: the times the indexer keeps from the whole transcript, Claude Code's own among them, joined with those of `vitrine compact`'s requests (`compactionsOf` in `src/core/compactions.ts`). The newest 50 are kept, so from there the page says "at least".

## Handoffs

The folder: `$VITRINE_HANDOFF_DIR` (a project's Claude Code settings can set it in their `env`), else the `compactHandoffDir` setting, else `.claude/handoffs`; a relative path counts from the project's main checkout, so a worktree's handoffs outlive it, and `~` is the home folder. The default folder gets a `.gitignore` of `*`. The name is `<YYYY-MM-DD>-<HHMM>-<first 8 of the session id>.md` in local time. The default stays in `.claude/handoffs` although Claude Code guards `.claude` folders and asks before its file tools write outside the working folder (a worktree's handoffs go to the main checkout): `vitrine compact` writes the file itself, so neither applies. A file named like a handoff anywhere else, such as a skill's folder, is never read: only this folder and the path a request names are.

After a compaction Claude Code runs SessionStart with `source: "compact"`, and a SessionStart hook's `additionalContext` reaches the compacted conversation. `vitrine hook session-start` then gives back the handoff the session's last `vitrine compact` named, else the newest file in the folder whose name ends with `-<first 8 of the id>.md` or holds the whole id (handoffs other tools wrote that way are read too), written in the last 12 hours, each version of the file once. Claude Code passes at most 10,000 characters of a hook's context whole (longer, it saves the text to a file and passes a 2,000-character preview), so a handoff over about 7,800 characters is given as its start and its path, with a line saying to read the whole file first.

## In the activity

The calls answer (`GET /api/sessions/:id/calls`) carries `selfCompact` with every answer: the setting, the reminders, the requests and each compaction the transcript records joined to the request it carried out (`whoCompacted`): by Claude through `vitrine compact` (a request Vitrine typed whose compaction came then), by someone typing `/compact` (at Claude's request when an asked-for request with the same focus came first), or by Claude Code itself (`trigger: auto`). The state reader keeps the newest 20 compactions with the focus from the `/compact` line Claude Code writes after one (`SessionContext.history`); with the state, the route adds the session's auto-compact window and where Claude Code compacts in it (`autoWindow`, `autoAt`, from `sessionWindow`), the window the Context group counts the context in; the model's own window (`window`, from Claude Code's model list) is what an older server sends instead.

- The Activity panel lists each compaction among the tool calls by its time: who started it, the focus, the context before and after, "continued from the handoff", and a Handoff link to the session's page (`#handoffs`). Requests scheduled, under way, not done (with why), cancelled or left to the person show too, and reminders as quiet lines.
- The State's Context group adds a scheduled compaction (and says so in its summary), who made the last one with its focus, the handoff, where Claude Code compacts by itself and the reminders (from what, how many, the last).
- The session's page holds each handoff as a text item in its Handoffs section.

## Compatibility

Nothing in the session daemon changes: the run uses the daemon's existing `prompt` call and reads the store and Claude's live files. `vitrine hooks install` (which `install.sh` runs) adds one hook to `settings.json`, Stop (`vitrine hook stop`; an older binary given `hook stop` does nothing), and the allow rule `Bash(vitrine compact *)`. A session that loaded the skill before the handoff moved into the command and runs `vitrine compact "<focus>"` alone is refused with the one line that says how to pass the handoff. The server's new fields are optional (`src/shared/types.ts`). Migration 20 only adds two tables.
