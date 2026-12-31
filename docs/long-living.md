# Long-living sessions

A session for work of days or weeks. It keeps a memory of its own beside its conversation, in the store, and that memory comes back to it after every compaction and after `/clear`. What people read about it is [the guide's page](../guide/sessions/long-living-sessions.md), which the helper and the Master read too.

**Built:** the mode, the memory, and going on by itself with its bounds and its guard. **Not built yet:** a look back at its own work, a score, a daily digest, lessons shared between sessions, and routines that share a memory. Columns in the tables below that nothing writes are there for these.

| Part | Code | Owns |
|---|---|---|
| Limits, order, fading, the moments' words | `src/shared/long.ts` | One rule for the store, the hooks, the command and the page |
| Whose memory, the mode, the charter, the handoffs | `src/core/long/memory.ts` | `long_memories`, `long_texts` |
| The playbook | `src/core/long/lessons.ts`; the words refused: `lessonLoosens` in `src/shared/rule-words.ts` | `long_lessons`, `long_lesson_versions` |
| Quotes of the owner, copies from tools | `src/core/long/quotes.ts` | Reads of the session's transcript |
| What shows a lesson | `src/core/long/proof.ts` | Records, commits, pull requests |
| The words it comes back under | `src/core/long/words.ts` | `FRAME`, the whole block, what changed |
| What is left | `src/core/long/queue.ts` | `long_queue` |
| When it goes on, waits, stops | `src/core/long/keep.ts` (the rule), `keep-store.ts`, `stop-words.ts`, `keep-view.ts`, `src/shared/long-keep.ts`, `long-words.ts` | `long_events`, `state` and `options` of `long_memories`, entries of kind `long` in `schedules` |
| The clock | `src/server/long/keeper.ts` | What it types, the Inbox notice, the guard's file |
| The guard | `src/hooks/long-guard.ts`, `guard-install.ts` | What is refused with nobody there |
| Hooks | `src/hooks/long.ts`, `restore` in `src/hooks/compact.ts` | `vitrine hook long-start`, the prompt's news, the handoff |
| Commands | `src/cli/long.ts`, `src/cli/next.ts` | `vitrine charter`, `lesson`, `next`, `session mode`, `session memory`, `session new --long` |
| Routes | `src/server/long-routes.ts` | `/api/sessions/:id/long` and those under it |
| Page | `web/src/features/session/long-block.tsx`, `long-next.tsx`, `web/src/features/long/`, `web/src/lib/long.ts`, `long-start.ts` | Next, the Memory block, Pause, the dialog, New session's switch |

## The three parts

| | Charter | Playbook | State |
|---|---|---|---|
| Answers | Why am I here, what may I do | What did I learn about my own work | Where does the work stand |
| Written by | The owner. A session only proposes | The session; the owner edits, pins, drops | The session, with `vitrine compact` |
| Holds | Its purpose, the owner's words (one text a sentence, dated), its bounds, what to do when nothing is left | A line a lesson: the rule, what happened, its moment, how often it was seen, what shows it | The last handoff; 40 are kept |
| At most | 4,000 characters; a longer one is refused, never cut | 5,000 characters loaded, 60 lessons kept | About 7,800 characters come back whole |

The children hang on the memory's id, so only `long_memories` names a session. That one row follows the conversation (`followMemory`):

- after `/clear` the new conversation in the same terminal takes it over, and after a rewind the copy that goes on;
- a branch, and another conversation resumed in the terminal, have none: two sessions writing one playbook would fight;
- a move to a linked computer takes all of it along; removing the session for good removes it.

`longDefault` is for the sessions the owner starts in New session or with `vitrine session new`. One that another session, a routine or the Master starts is a normal one, and so is a branch.

## Who changes what

- **The mode** is turned on by the owner at the computer that runs the session: `longDefault` (off), New session, the session's menus, `vitrine session mode long`. A session and a paired device may turn it off. Off keeps everything and gives nothing back.
- **The charter** is the owner's. `setText`, `keepText` and `dropText` are reached from the owner's routes and from the command outside a session. `vitrine charter propose` writes a row with the state `proposed`, which is no part of the charter; the owner keeps or drops it on the page or in To do. One they dropped is not proposed again.
- **Words proposed as the owner's** have to stand, exactly and as whole sentences, in a prompt they typed in this session: not one another session or the session itself sent by command, not the Master's, a wake-up or a helper's. A piece cut out of a sentence is refused, since "never merge it" would read "merge it".
- **The routes** are the owner's, the reads too: a session reads its own memory with the command. A linked computer reaches none of them. `vitrine sql` refuses a session a statement that names `long_texts`.

## A lesson is data

No code reads a lesson to decide what a session may do. Permission prompts, the owner's routes, the heavy slot and every setting are decided without it: that is the wall. `lessonRefusal` is a filter in front of it and refuses, saying why:

- a rule or an event over 240 characters or on two lines, or what looks like a secret;
- one that takes a check, a question or a permission away, changes a setting, a hook or an instruction file, or says that somebody allowed something;
- one with nothing that shows it: a record of this session, a commit of its folder's repository or a pull request Vitrine knows;
- 60 characters in a row copied from a tool's answer: a page or a file must not write a session's lessons;
- nearly the words of another lesson: `lesson again` counts that one. One the owner dropped does not come back.

Word lists miss things, in both directions. Add a case to `tests/long-memory.test.ts` with each change of them.

`lesson import` inside a session takes a file of its working folder only, and its lessons wait for the owner. The owner's own lessons are pinned.

**Order:** pinned, then hard rules (seen twice), then the most often seen, then the newest, until 5,000 characters are used. **Fading:** a lesson whose moment did not come for 21 days, or came 20 times over 30 days without the problem, is listed and no longer loaded. Nothing counts moments yet, so none fades.

## How it comes back

Claude Code passes at most 10,000 characters of each hook's answer on whole, so SessionStart runs two commands: `session-start` brings the card and the state, `long-start` the charter and the playbook. `installHooks` writes both into one group (`also` in `HOOKS`), and `vitrine doctor` misses the hook until both are there.

| When | What returns |
|---|---|
| A start, after a compaction, after `/clear` | Charter and playbook whole, under `FRAME`; after a compaction and `/clear` the state too |
| A resume | Only what changed since it was told: the conversation holds the rest |
| The mode is turned on while it runs, or the owner changes a part | With its next prompt; both parts too long for one prompt come with two |

What a session was told is a hash of each part in `<data>/hooks/<session>/long-told`. A change the session makes itself is not said to it again (`ownChange`). A full block is under 9,800 characters (`tests/long-hook.test.ts` measures it); one with a one-line purpose and no lessons is under 1,200.

A normal session's handoff still comes from its file, at most 12 hours old. A long-living one's comes from the store, however old, unless a newer file is there.

## Going on by itself

The server's clock (`src/server/long/keeper.ts`, on the scheduler's tick, every 15 s) has a long-living session go on while work is left. It gathers the facts, one plain function decides (`decideKeep` in `src/core/long/keep.ts`), and what is decided is one prompt through the daemon's queue, a compaction asked for again, or a stop. `tests/long-keep.test.ts` has every row of both tables below.

### Next: what is left

`vitrine next` is the session's own list of steps (`long_queue`). `workLeft` is the one rule for "work is left":

- a step is open and nothing it waits for is: neither the question or action item it names (`--waits q3`), nor the teammate's task (`--waits team:1a2b3c4d`, [teams.md](teams.md)), nor its time (`--until`). The started one comes first, then the order;
- without any step, an open criterion of the card stands for one: the session is asked once for the next step or for the check;
- all steps wait for the owner: it stops. All wait, one of them for a time or for a teammate: it waits;
- nothing at all: it waits. The first five steps come back with the memory.

### What the clock does

The first that holds:

| State | What it does |
|---|---|
| Archived, on the move, running elsewhere, paused, working, in a dialog, put to sleep by its owner, on a goal of Claude Code's own, or its owner cut its last response off | Nothing |
| The computer just woke; a draft in its box; the owner wrote, typed or changed a chat draft in the last 10 minutes; quiet hours; permissions that ask for nothing without the owner's tick; no guard installed | Waits |
| A usage limit | Waits for the reset and 3 minutes more, so that Claude Code's own going on comes first. Another account that became the active one counts |
| A bound is reached | Stops |
| Its compaction was given up | Asks for it again from the same handoff, while that is under 12 hours old |
| Its own work runs in the background | Waits; asks it to look after 50 minutes, three times in a row at most. After that it holds nothing back |
| A wake-up it asked for is to come | Waits |
| A step is left | Prompts, 2 minutes after the turn ended, at most once in 10 minutes and `longNudgesPerDay` times a day |

A prompt is an entry of kind `long` in `schedules` with its run in `schedule_runs`, written before it is typed: a restart types nothing twice, and one tick starts one session. It begins with `[Vitrine · long-living` and says that it is no message and no approval of the owner's; `ownerTyped` leaves such words out wherever the owner's are read.

**The one gate:** everything the clock types asks `mayNudge` right before: the session's own reasons, then `mayStartByItself('nudge', now, plan)`, the gate every start nobody pressed passes ([scheduling.md](scheduling.md#held-while-the-machine-is-under-load)). While this machine is under load, or the rest of the plan's 5-hour window is kept for the owner (`planKeepFrom`), the session waits and goes on by itself after; it does not stop for either. The page says which (`load`, `plan-share` in `KEEP_WORDS`); the Inbox tells a load once for all that waits (`start-held`), and the plan's share once for each session and window (`plan-held`). A reason to hold back that is not this session's alone belongs in that gate.

### When it stops

Each stop is told once in the Inbox (`long-stopped`) with what to do.

| Stops when | Goes on when |
|---|---|
| Every step waits for the owner | One is settled |
| The day's budget is used, its own or that of all | The next day, or the budget is raised |
| The week's use runs `longWeekAhead` points ahead of the week | The pace is back |
| Two prompts that no work followed, or three last replies that say the same | The owner writes, or the steps change |
| One command failed in three turns and has not gone through since | The same |
| Login, billing or model | The owner writes, or types in it (`/login`) |
| Three compactions failed | One happened, or the owner writes |
| Two prompts could not be typed | The owner writes |

**Go on** on its page ends any of them. Work is an edit, a commit, a push, a pull request, a helper started, a record on the card, or a step closed with its proof; reading is not. A prompt whose turn the computer's sleep or the server broke off counts neither way. With its cache still warm and no handoff since its last work, a session is asked for one before it stops; it sleeps two minutes later unless its owner is there.

**The budget** counts the turns the owner did not start: the runs of its prompts and of the wake-ups it set, each from the session's whole spend where it began to where the owner next wrote. A run that goes on over midnight is split there. The hooks tell the session at 80 % and when it is used; a turn the owner started is never held back. The bounds on the plan count only a reading of the limits under two hours old, so the server reads them every 30 minutes while a session goes on.

**Paused** (`Pause` for one, `longPaused` for all) also holds the wake-ups it set, as quiet hours and a used budget do. After the computer slept a long-living session is carried on by this clock and not by `afterSleep`; while it is about to go on, the idle rule leaves it running and Keep awake counts it as working.

### The guard

Merging, deploying or publishing, a force-push, deleting a branch or files outside its folder, and writing to people are refused until the owner ticks each, unless they wrote within the last 30 minutes. `vitrine hook pre-tool` asks `longGuard` (`src/hooks/long-guard.ts`) before every Bash command. It reads one small file the server writes (`<data>/hooks/long-guard.json`) and when the owner last wrote, never the store, and knows commands by the same reading of a shell line as the heavy slot's. The project's own deploy commands are a list beside the ticks.

It is a filter and no wall: a script hides any command, and tools that are not Bash are not seen. The wall is Claude Code's permission mode, so a session with Bypass permissions or Don't ask does not go on by itself before its owner allows that for it.

Claude Code calls the hook on Bash only while the heavy slot is on or a session is long-living: making the first one adds it to `settings.json` where Vitrine's hooks are installed (`guardEdit`), and an install keeps it while there is one. Without it nothing goes on by itself, and the page says what to run.

The ticks, the budget and the bounds are the owner's, at the computer that runs the session. Steps and a pause are the owner's from a phone too. A session is refused all of these routes, and `--pause` and `--go-on` in the command.

## Tests

`tests/long-memory.test.ts` (whose it is, charter, refusals, order, quotes), `long-hook.test.ts` (each start, sizes, the prompt's news), `long-routes.test.ts` (the routes, who may, To do), `long-cli.test.ts` (heavy: runs the command), `web/src/lib/long.test.ts`, `tests/e2e/long.e2e.ts`. Going on by itself: `long-keep.test.ts` (every row of the tables), `long-keeper.test.ts` (the clock against a fake daemon), `long-queue.test.ts`, `long-guard.test.ts`, `turn-end.test.ts`, `next-cli.test.ts` (heavy).
