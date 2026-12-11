# Self-compaction

Claude compacts its own long session at a good moment instead of waiting for Claude Code to do it: past a threshold, Vitrine's hooks remind Claude how full the context is; once the task at hand is finished (or Claude is about to wait on the person), Claude writes a handoff and runs `vitrine compact`; Vitrine types `/compact <focus>` into the session after the turn ends, and the session-start hook gives the compacted session its handoff back. Claude Code's own automatic compaction stays as the last backstop.

| Part | Code | Owns |
|---|---|---|
| Where Claude Code compacts, how full the context is, the reminder rule, handoff paths | `src/core/compact.ts` | Pure reads of files and settings; used by the hooks, the command and the server |
| Records | `src/core/compact-store.ts`, tables `compact_reminders`, `compact_requests` (migration 20) | The reminders sent, the compactions asked for and how far each got; who started each compaction (`whoCompacted`) |
| Hooks | `src/hooks/compact.ts`, called once from `src/cli/hook.ts` | The reminder (prompt, post-tool), the end-of-turn nudge (stop), the handoff given back (session-start after a compaction) |
| Command | `src/cli/compact.ts` | `vitrine compact path`, `vitrine compact FOCUS [--continue]`, `--cancel`, `--status`, and the detached run (`--run ID`) |
| Skill | `skills/vitrine-compact/SKILL.md`, one line in `instructions.md` | When to compact, the handoff's sections, the command |
| Activity | `src/server/call-routes.ts`, `web/src/lib/self-compact.ts`, `web/src/lib/session-state.ts` | The timeline's entries and the Context group's lines |

## Where Claude Code compacts by itself

Claude Code compacts automatically about 33k tokens below the session's auto-compact window: about 367k of the `auto` window of 400k, about 967k of a 1M window (its documentation; transcripts on a machine with a 1M window show automatic compactions at 967,120 to 972,058 `preTokens`). The window is, first that applies:

1. `CLAUDE_CODE_AUTO_COMPACT_WINDOW` (100k or more; `200k` and `1M` are read too);
2. the `--autocompact` flag (Vitrine cannot see it);
3. in a settings file, `modelSettings[<model>].autoCompactWindow` (what `/autocompact` saves), then `autoCompactWindow`; files in Claude Code's order: managed, local, project, user;
4. `auto`: 400k on models with a native 1M window (the Fable models, Opus 4.7 and later, Sonnet 5 and later, Haiku 5.5), 200k with `CLAUDE_CODE_DISABLE_1M_CONTEXT`, the model's window otherwise.

It is never more than the model's window. `DISABLE_AUTO_COMPACT`, `DISABLE_COMPACT` or `autoCompactEnabled: false` turn automatic compaction off; `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` moves it to a percentage of the window. Idle compaction (`idleCompaction`, on by default) also compacts a conversation left about an hour once it holds 200k tokens; a session resumed past 400k runs on a 1M window until it compacts. `compactPoint` follows these rules; `vitrine compact` and the hooks read the session's own environment, the server its own (the Context group says "about").

The reminders count in the same share Claude Code's status line shows (`used_percentage`, the context as a share of the auto-compact window), so one number means the same thing everywhere, whatever window a person chose.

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
- The text is fixed apart from its numbers, about 300 characters: how full the context is and of what; not to stop mid-task for it; as soon as the task at hand is finished and verified, and before a turn ends to wait on the person, compact the session (load the `vitrine-compact` skill and follow it). The near one says to write or update the handoff now as a checkpoint and keep finishing the task. The end-of-turn nudge is about 400 characters.
- It never fails or blocks a prompt or a tool call: an error is logged (`<data>/hooks/errors.log`) and the hook's own answer goes out as before.

## The command

`vitrine compact path` prints the file the session's handoff goes to and makes the folder. `vitrine compact "<one-line focus>" [--continue]`:

1. Takes the session's newest handoff in the folder from the last two hours (or `--handoff FILE`; `--no-handoff` to go without) and adds a copy to the session's page as a text item, "Handoff before compaction", in a Handoffs section.
2. Records a request, unless the session has one still open (refused, so one compaction never runs twice).
3. Where it can type:
   - **A Vitrine terminal** (`$VITRINE_TERMINAL` names a record running this Claude session): it starts a detached run (`vitrine compact --run <id>`) and tells Claude to end its turn in one line.
   - **A herdr pane** (`$HERDR_PANE_ID`, `herdr` on PATH): the same, the run typing through herdr's own `herdr agent wait <pane> --until idle --until done` and `herdr agent prompt <pane> TEXT --wait`.
   - **Anywhere else**: it says it cannot type into this terminal, and tells Claude to give the person the handoff's path and ask them to run `/compact <focus>`; the request is recorded as asked.
4. `--cancel` takes back a request not typed yet (and stops its run); `--status` lists the latest.

The run is a process of its own rather than part of the server or the daemon: it outlives the turn and the `vitrine` that started it, needs neither the web server nor a newer session daemon, and works the same with herdr. It claims its request with an update only one process can win. In a Vitrine terminal it waits until Claude has been idle for 3 s (the turn ended), types `/compact <focus>` through the daemon's `prompt` call, waits for the compaction in the transcript, and with `--continue` (and `compactContinue` on) waits for idle again and prompts "Continue from the handoff.". It gives up, recording why, when the session is not idle within an hour, when nothing takes the `/compact` up within 90 s, when no compaction follows within 15 minutes, or when the session stopped while it waited: one the owner stopped or archived, the idle rule put to sleep, or whose Claude ended is left alone; one asleep only because the daemon stopped is woken by the same `prompt` call, which goes through the daemon's wake queue as an answer sent now does. The daemon's `prompt` refuses while Claude waits on a question. `VITRINE_COMPACT_IDLE_MS`, `_SETTLE_MS`, `_WAIT_MS` and `_TAKEN_UP_MS` shorten these for tests.

## Handoffs

The folder: `$VITRINE_HANDOFF_DIR` (a project's Claude Code settings can set it in their `env`), else the `compactHandoffDir` setting, else `.claude/handoffs`; a relative path counts from the project's main checkout, so a worktree's handoffs outlive it, and `~` is the home folder. The default folder gets a `.gitignore` of `*`. The name is `<YYYY-MM-DD>-<HHMM>-<first 8 of the session id>.md` in local time.

After a compaction Claude Code runs SessionStart with `source: "compact"`, and a SessionStart hook's `additionalContext` reaches the compacted conversation. `vitrine hook session-start` then gives back the handoff the session's last `vitrine compact` named, else the newest file in the folder whose name ends with `-<first 8 of the id>.md` or holds the whole id (handoffs other tools wrote that way are read too), written in the last 12 hours, each version of the file once. Claude Code passes at most 10,000 characters of a hook's context whole (longer, it saves the text to a file and passes a 2,000-character preview), so a handoff over about 7,800 characters is given as its start and its path, with a line saying to read the whole file first.

## In the activity

The calls answer (`GET /api/sessions/:id/calls`) carries `selfCompact` with every answer: the setting, the reminders, the requests and each compaction the transcript records joined to the request it carried out (`whoCompacted`): by Claude through `vitrine compact` (a request Vitrine typed whose compaction came then), by someone typing `/compact` (at Claude's request when an asked-for request with the same focus came first), or by Claude Code itself (`trigger: auto`). The state reader keeps the newest 20 compactions with the focus from the `/compact` line Claude Code writes after one (`SessionContext.history`); with the state, the route adds the auto-compact window and where Claude Code compacts in it (`autoWindow`, `autoAt`).

- The Activity panel lists each compaction among the tool calls by its time: who started it, the focus, the context before and after, "continued from the handoff", and a Handoff link to the session's page (`#handoffs`). Requests scheduled, under way, not done (with why), cancelled or left to the person show too, and reminders as quiet lines.
- The State's Context group adds a scheduled compaction (and says so in its summary), who made the last one with its focus, the handoff, where Claude Code compacts by itself and the reminders (from what, how many, the last).
- The session's page holds each handoff as a text item in its Handoffs section.

## Compatibility

Nothing in the session daemon changes: the run uses the daemon's existing `prompt` call and reads the store and Claude's live files. `vitrine hooks install` (which `install.sh` runs) adds one hook to `settings.json`: Stop, `vitrine hook stop`; an older binary given `hook stop` does nothing. The server's new fields are optional (`src/shared/types.ts`). Migration 20 only adds two tables.
