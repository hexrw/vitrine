# Long-living sessions

A session's type is short-living (the default) or long-living. In the store and the API a short-living one's mode is `normal`, the word it had first.

A session for work of days or weeks. It keeps a memory of its own beside its conversation, in the store, and that memory comes back to it after every compaction and after `/clear`. What people read about it is [the guide's page](../guide/sessions/long-living-sessions.md), which the helper and the Master read too.

**Built:** the mode, the memory, going on by itself with its bounds and its guard, looking back on its own work, the score, the daily digest, lessons shared within a project, routines whose runs share a memory, and what is done when its context fills up though it was reminded.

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
| What was recorded of its work | `src/core/long/facts.ts`, `src/shared/long-facts.ts` | The numbered rows of `long_events`; raising a lesson, its moments, whether it helped |
| Sharing with the project | `src/core/long/share.ts`; the question at the third time: `proposeRepeatedLessons` in `src/core/suggestion-signals.ts` | `scope` and `project_id` of `long_lessons`, the versions `shared`, `unshared`, `share-proposed`, `share-declined`, `confirmed`, `contradicted` |
| Undo of the last change | `src/core/long/undo.ts` | The version `undone`; a handoff's state `dropped` |
| Looking back | `src/core/long/look-due.ts` (when), `look.ts` (what it is shown, what its answer changes) | Rows `look-back` of `long_events` |
| The score | `src/core/long/score.ts`, `src/shared/long-score.ts` (names, what is better, the line) | `long_days` |
| The digest | `src/core/long/digest.ts` | Rows `digest` of `long_events`, the Inbox's `long-digest` |
| The guard | `src/hooks/long-guard.ts`, `guard-install.ts` | What is refused with nobody there |
| Hooks | `src/hooks/long.ts`, `restore` in `src/hooks/compact.ts` | `vitrine hook long-start`, the prompt's news, the handoff, `vitrine hook pre-compact` |
| Commands | `src/cli/long.ts`, `src/cli/next.ts` | `vitrine charter`, `lesson`, `next`, `session mode`, `session memory`, `session new --long` |
| Routes | `src/server/long-routes.ts` | `/api/sessions/:id/long` and those under it |
| Page | `web/src/features/session/long-block.tsx`, `long-next.tsx`, `long-score.tsx`, `web/src/features/inbox/long-digest.tsx`, `web/src/features/routines/routine-memory.tsx`, `web/src/features/long/`, `web/src/lib/long.ts`, `long-score.ts`, `long-start.ts` | Next, the Memory block, Getting better?, the digest's Undo, Pause, the dialog, New session's switch |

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

`longDefault` is for the sessions the owner starts in New session or with `vitrine session new`. One that another session, a routine or the Master starts is short-living, and so is a branch.

## Who changes what

- **The mode** is turned on by the owner at the computer that runs the session: `longDefault` (off: short-living), New session, the session's menus and the type in its page's header (`web/src/features/long/session-type.tsx`), `vitrine session mode long`. A paired device may turn it off. So may the session itself, with `vitrine session mode short`, while its owner is there (they wrote within the last 30 minutes) and neither a pause, its own or that of all, nor a stop holds it (`mayTurnOff` in `src/hooks/long.ts`): off also ends its budget and its guard. Off keeps everything and gives nothing back.
- **The charter** is the owner's. `setText`, `keepText` and `dropText` are reached from the owner's routes and from the command outside a session. `vitrine charter propose` writes a row with the state `proposed`, which is no part of the charter; the owner keeps or drops it on the page or in To do. One they dropped is not proposed again.
- **Words proposed as the owner's** have to stand, exactly and as whole sentences, in a prompt they typed in this session: not one another session or the session itself sent by command or with keys, not the Master's, a wake-up or a helper's. Of a prompt Vitrine composed for them only their own words count (`ownWords`): not the question they answered, a ticket's title, a file's lines or anything else in it that is quoted. A piece cut out of a sentence is refused, since "never merge it" would read "merge it".
- **The routes** are the owner's, the reads too: a session reads its own memory with the command. A linked computer reaches none of them. `vitrine sql` refuses a session a statement that names `long_texts` or `long_events`, which holds the owner's corrections in their words.

## How it is told apart

The server says it on a hosted session (`long`), a board card (`SessionCard.long`) and a linked computer's row (`LinkedSession.long`). Wherever one of these is a card, the element has `data-long` and wears a gold edge (`--gold` in `styles/app.css`, in `session-card` and `entry-card`; on the map's tiles from far the canvas draws it), and `LongMark` stands after the title, since colour alone tells nobody who cannot see it. One that also waits on the owner shows both edges: in the Sessions list the orange line lies inside the gold one, on Everything the gold line lies round the orange border. The orange is at half its strength there, as on any card that waits: whole, it is as light as the gold and the two read as one (`web/src/lib/session-tint.test.ts`). The ring of what waits, of the open card and of a chosen one is drawn inside the gold. `--gold` is used for nothing else; `web/src/lib/session-tint.test.ts` holds it at 3:1 on every card in both themes and checks that no edge is there without the mark.

## A lesson is data

No code reads a lesson to decide what a session may do. Permission prompts, the owner's routes, the heavy slot and every setting are decided without it: that is the wall. `lessonRefusal` is a filter in front of it and refuses, saying why:

- a rule or an event over 240 characters or on two lines, or what looks like a secret;
- one that takes a check, a question or a permission away, changes a setting, a hook or an instruction file, or says that somebody allowed something;
- one with nothing that shows it: a record of this session, an event Vitrine recorded of its work (`e3`), a commit of its folder's repository or a pull request Vitrine knows;
- 60 characters in a row copied from a tool's answer: a page or a file must not write a session's lessons;
- nearly the words of another lesson: `lesson again` counts that one. One the owner dropped does not come back.

Word lists miss things, in both directions. Add a case to `tests/long-memory.test.ts` with each change of them.

`lesson import` inside a session takes a file of its working folder only, and its lessons wait for the owner. The owner's own lessons are pinned.

**Order:** pinned, then hard rules (seen twice), then the most often seen, then the newest, until 5,000 characters are used. **Fading:** a lesson whose moment did not come for 21 days, or came 20 times over 30 days without the problem, is listed and no longer loaded, and never deleted by itself. `countMoments` counts them once a turn from the session's calls, its steps and what was recorded. A lesson without a moment always holds and is not counted.

## How it comes back

Claude Code passes at most 10,000 characters of each hook's answer on whole, so SessionStart runs three commands: `session-start` brings the card and the state, `long-start` the charter and the playbook, `instructions` what Vitrine tells every session. `installHooks` writes them into one group (`also` in `HOOKS`), and `vitrine doctor` misses the hook until all are there.

| When | What returns |
|---|---|
| A start, after a compaction, after `/clear` | Charter and playbook whole, under `FRAME`; after a compaction and `/clear` the state too |
| A start, after a compaction, after `/clear`, a resume | What the project's other sessions shared ([below](#shared-with-the-project)) |
| A resume | Only what changed since it was told: the conversation holds the rest |
| The mode is turned on while it runs, or the owner changes a part | With its next prompt; both parts too long for one prompt come with two |

What a session was told is a hash of each part in `<data>/hooks/<session>/long-told`. A change the session makes itself is not said to it again (`ownChange`). A full block is under 9,800 characters (`tests/long-hook.test.ts` measures it); one with a one-line purpose and no lessons is under 1,200.

A short-living session's handoff still comes from its file, at most 12 hours old. A long-living one's comes from the store, however old, unless a newer file is there.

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
| A look back is due and the moment is good | Asks for it ([below](#looking-back)) |
| Its own work runs in the background | Waits; asks it to look after 50 minutes, three times in a row at most. After that it holds nothing back |
| A wake-up it asked for is to come | Waits |
| A step is left, its context is full and it was reminded to compact | In place of the step's prompt: asks for its handoff once, then compacts it ([below](#when-its-context-fills-up)) |
| A step is left | Prompts, 2 minutes after the turn ended, at most once in 10 minutes and `longNudgesPerDay` times a day |

A prompt is an entry of kind `long` in `schedules` with its run in `schedule_runs`, written before it is typed: a restart types nothing twice, and one tick starts one session. It begins with `[Vitrine · long-living` and says that it is no message and no approval of the owner's; `ownerTyped` leaves such words out wherever the owner's are read.

**The one gate:** everything the clock types asks `mayNudge` right before: the session's own reasons, then `mayStartByItself('nudge', now, plan)` (`'look-back'` for a look back), the gate every start nobody pressed passes ([scheduling.md](scheduling.md#held-while-the-machine-is-under-load)). While this machine is under load, or the rest of the plan's 5-hour window is kept for the owner (`planKeepFrom`), the session waits and goes on by itself after; it does not stop for either. The page says which (`load`, `plan-share` in `KEEP_WORDS`); the Inbox tells a load once for all that waits (`start-held`), and the plan's share once for each session and window (`plan-held`). A reason to hold back that is not this session's alone belongs in that gate.

### When its context fills up

The hooks remind a session at `compactRemindAt` ([compaction.md](compaction.md#reminders)). A long-living one that did not answer is taken care of where its next step would be typed, so the same rules hold it back as any prompt of the clock's: its owner there, a draft, a pause, quiet hours, the budget, the gate, the day's number of prompts. `#full` in the keeper says so when all of this holds:

- a reminder went out in this count of its context and no compaction was asked for since (`unansweredReminder` in `src/hooks/compact.ts`, from what its hooks saved);
- the end of its transcript is still past `compactRemindAt`, and is not the result of a compaction. Without that a session whose fixed part alone is past the threshold would be compacted for ever.

Then it is asked for its handoff, once (`hand-off`). When it compacts itself on that, all is well. When it does not, or had saved a handoff by itself since its last prompt, the clock writes a `compact_requests` row with the next step as the focus and starts the run `vitrine compact` starts (`compact-now`): that types `/compact`, waits for it and has the session go on. The handoff comes back from the store. With nothing left to do nothing is compacted, since nothing is about to be read again; with `compactReminders` off neither is.

### Before Claude Code compacts by itself

`vitrine hook pre-compact` (PreCompact, matcher `auto`) prints plain words, which Claude Code adds to what it makes its summary by: the charter's purpose, the owner's words (the newest, 2,000 characters at most), the first ten steps of `vitrine next`, and where the last handoff is, or that there is none. Charter, playbook and handoff come back after it by themselves, so no lesson is named. It prints nothing for a session that is not long-living, for a `/compact` somebody typed (the matcher leaves those out) and for a `claude` started inside another session.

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

**Paused** (`Pause` for one, `longPaused` for all) also holds the wake-ups it set, as quiet hours and a used budget do. After the computer slept a long-living session is carried on by this clock and not by `afterSleep`; while it is about to go on, the idle rule leaves it running; Keep this Mac awake counts it only with `keepAwakeLong`.

### The guard

Merging, deploying or publishing, a force-push, deleting a branch or files outside its folder, and writing to people are refused until the owner ticks each, unless they wrote within the last 30 minutes. `vitrine hook pre-tool` asks `longGuard` (`src/hooks/long-guard.ts`) before every command of Bash and Monitor. It reads one small file the server writes (`<data>/hooks/long-guard.json`) and when the owner last wrote, never the store, and knows commands by the same reading of a shell line as the heavy slot's. The project's own deploy commands are a list beside the ticks.

A push from a folder on the main branch that names none is a push to it (`.git/HEAD` says), `gh api` is writing to people when it sends a comment and not when it reads them, and a command that cannot be read to its end is refused too ([chat.md](chat.md#the-never-run-list)).

Two things do not ask whether the owner is there:

- **A hook of Vitrine's called by command** (`vitrine hook ...`) is refused always, and no tick allows it: Claude Code alone calls them, and what one is told counts as said by it.
- **The check of a wake-up** (`vitrine wake-check`) runs later, when nobody may be there, so only the ticks count (`heldLater`). It is asked when the wake-up is set and again by the server before each look; one that may not run any more ends the wait and wakes the session with the reason.

It is a filter and no wall: a script hides any command, and tools that run no command line are not seen. The wall is Claude Code's permission mode, so a session with Bypass permissions or Don't ask does not go on by itself before its owner allows that for it.

Claude Code calls the hook on them only while the heavy slot is on or a session is long-living: making the first one adds it to `settings.json` where Vitrine's hooks are installed (`guardEdit`), and an install keeps it while there is one. Without it nothing goes on by itself, and the page says what to run.

The ticks, the budget and the bounds are the owner's, at the computer that runs the session. Steps and a pause are the owner's from a phone too. A session is refused all of these routes, and `--pause` and `--go-on` in the command.

## Shared with the project

A lesson one session proved can come to the project's other long-living sessions. It stays one row, its own session's: `scope` says `session`, `proposed` or `project`, and `project_id` which project. Dropped or merged by its session it is shared no more, and the lesson that took its place is not either: what other sessions read is always words the owner shared.

**Who shares.** The owner, on the lesson (`act: share | unshare` of its route, `vitrine lesson share` outside a session), from a phone too. A session has `vitrine lesson propose`, for a lesson seen twice or more, at most five at once; Vitrine proposes one by itself the third time it is seen (`proposeRepeatedLessons`, hourly). Both wait on the page and in To do (kind `lesson`). One that was turned down, or taken back, is not proposed again. Nothing is shared that nothing shows, unless the owner wrote or pinned it.

**What another session gets** (`sharedFor`): at most eight, in 1,200 characters, in the playbook's order, each with its session's title, what shows it and how it fared, under words that say they are data. Not those it says itself in other words, and not one it said does not hold there. They come with a start, a compaction, `/clear` and a resume, never in the middle of the work: each change would cost every session of the project. They read `p1a2b3c`, from the end of the lesson's id, since `l4` is a name of the reader's own.

**What goes back:**

- `vitrine lesson again p1a2b3c --proof <ref>` counts it at its own session, with the proof. A record or an event is kept as `v3@<memory>`: it is a name of the other session's. The same proof counts once.
- `vitrine lesson against p1a2b3c --why "..."` is a note for the owner: a version `contradicted`, shown under the lesson and in the digest. It changes neither the rule nor the count. Other sessions read only how many said so, never the words, because nobody let those through.

A version keeps whose memory said it, not a title: a removed session leaves no name behind.

## A routine's memory

With `options.long` of a routine (off by default; `NewRoutine.long`, `--memory`) its runs share one memory: a row of `long_memories` with `routine_id` and no session. Its stored `mode` stays `normal`, so nothing that looks for long-living sessions finds it: no clock, no guard, no mark, no budget. Whether it is in use is the routine's switch, read through `routineMemory`.

- **Whose run.** `workMemory` is the memory a session works with: its own while it is long-living, else that of the routine whose open run it carries out. Once the run has ended the session writes there no more, so an owner who goes on talking to it changes nothing for the next run.
- **At its start** a run gets the playbook and what others shared (`long-start`) and what the last run left (`lastRunState` in `src/hooks/compact.ts`), between two marks that say these are that run's words and not the owner's. It has no charter, its prompt is that, and no steps.
- **Before it ends** it is asked to write (`MEMORY_RULE`, a line of its prompt): its state with `vitrine compact --save-only`, a lesson only when something went wrong. The rules and limits are those of a long-living session. Each run is a session of its own, so a record it names as proof is kept as `v3@<session>`.
- **Seen and changed** on the routine's page through the same routes, by the routine's id: `/api/sessions/r-1a2b3c4d/long`. What only a session has (mode, charter, steps, pause, bounds, score) answers 409.
- **Undo** (`POST .../long/undo`, also for a session's) takes back the newest change no owner made: a handoff, a lesson written, counted, dropped or made of two. `at` names the change the owner saw, so one made meanwhile is not taken in its place.
- **Its digest** comes at `longDigestAt` too, only when a lesson was learned, seen again or answered.

Nothing is recorded of a run's work as of a long-living session's, so a routine has no look back, no score and no "helped". A deleted routine's memory stays with it and comes back when the deletion is undone; what it shared is shared no more meanwhile.

## Looking back

A session is asked to look back on its work when something was recorded that it can learn from. Nothing recorded means no look back and no cost.

### What is recorded

`gatherFacts` writes it once a turn, from rows the store holds already and from the session's calls, and the hooks write what they see as it happens. No model is asked, and the session's own word is not taken. Each event is a row of `long_events` with a short number, `e5`, which is the same however often it is read.

| Event | From |
|---|---|
| `correction`, `refused`, `interrupted`, `not-right` | The prompt hook (`CORRECTION` in `src/hooks/improve.ts`), `activity_decisions`, the card |
| `check-failed`, `passed-wrong` | The versions of the card's checks and criteria; a check that says what an earlier one said counts as the same |
| `failing`, `blocked` | One command that failed three times since it last went through; a call a hook or a rule refused, once a day each |
| `helpers-lost`, `compact-failed`, `held-up` | Helpers that ended without finishing; `compact_requests`; a stop because nothing came of its turns, a command kept failing or its compaction did |
| `idle-nudge`, `needless-question`, `lesson-undone` | A prompt no work followed; an ask turned back by `src/cli/ask-check.ts`, or a question it took back; a lesson the owner took back. These alone wait for the day's end, or until nothing is left to do |

### When, and what it is asked

`lookDue` is the rule: something new was recorded, three hours since the last one, at most four a day; the day's last one from 22:00 on. The moment is good (`looksBack` in `keep.ts`) when the turn ended two minutes ago, nothing runs in the background, no wake-up is near, the budget has room and **the conversation is still in the prompt cache**: cold, it would cost forty times as much, so it waits for the end of a turn that runs anyway. It comes before the next step, and before a stop that waits for the owner. After a stop for no progress, a failing command or a failed compaction it still comes once.

The prompt lists the events, the lessons they touch and how to answer; the day's last one adds the score's line. The session answers with one command, `vitrine lesson look` and JSON on standard input, and nothing is read out of what it says. `takeAnswer` checks each entry by itself and says what became of it:

- at most three lessons written or counted again, together;
- each names an event of this look back, so no event is asked about twice;
- one that says what a lesson says already counts that lesson;
- what a lesson may not say is refused here as everywhere.

`{}` is an answer. A turn that ends without the command is written down as that and not asked again. With the reminder to compact, the session is told to run `vitrine lesson look` first: it shows the same there, since only the summary is left afterwards.

### Raised without a word, and faded

An event a lesson speaks of (`covers`: the same moment, or half of the words of what it is about) counts that lesson once more, whether the session says so or not (`raiseCovered`). A count cannot be kept low by silence. What goes wrong in one hour counts once.

**Helped** is read from the same events: how often what a lesson is about was recorded in the 14 days before it was written, against the days since (14 at most). At least a fifth less a day is "helped". Nothing is said of a lesson under three days old, of one whose moment has not come, or of one that had nothing before it.

## The score

Eight numbers from recorded rows (`countDay`), this week against the one before. The session never grades itself, and there is no total: it would hide the part that got worse. Fewer is better in all.

| Number | From |
|---|---|
| Corrections, per 10 hours of work | The four events of the owner's |
| Passed, then wrong, per 10 hours | `passed-wrong`, and "Not right" after a pass |
| Idle with work left, a share | Ticks of the clock with a step left that only its own spacing held, and the time after a stop because nothing came of its turns. Not waiting for the owner, a limit, quiet hours or the budget |
| Same mistake again, per 10 hours | Lessons counted again, and `failing` events that raised none |
| Cost per finished thing | `usage_history` at list price, by pull requests seen merged; without one in 14 days, by steps closed with a proof |
| Wasted calls, a share | Calls that failed or were refused |
| Helpers lost, a share | `helpers-lost`, of the helpers started |
| Needless questions, per 10 hours | `needless-question` |

A change under a fifth is "about the same", and with less than five hours of work in either week nothing is compared. A number with nothing to divide by is a dash. The correction rule matches words and errs both ways: read its trend.

Each finished day is one row of `long_days`, written by the clock once an hour until noon of the next day and never changed after, so the score outlives the events (60 days) and the transcripts it was counted from. `GET /api/sessions/:id/long/score` is the owner's.

## The digest

Once a day, at `longDigestAt` (08:00; empty for none), each long-living session that had a turn since the last one gets one Inbox line, `long-digest`: what it did, what it learned, where it is stuck, what it spent in turns it started by itself, and the score's line. It is built by rules. A computer that was off then makes it once it is on.

Under it stand the lessons it names. **Undo** drops one the session wrote (`ownerDrops`): it does not come back from the session, and that the owner took it back is an event of the next look back. A lesson seen three times has **Suggest for every session**, also in its menu on the page: it files a suggestion among the [improvements](improvements.md), from the owner, which is reviewed and decided there as any other. Nothing of this feature writes an instruction file.

## Tests

`tests/long-memory.test.ts` (whose it is, charter, refusals, order, quotes), `long-hook.test.ts` (each start, sizes, the prompt's news), `long-routes.test.ts` (the routes, who may, To do), `long-cli.test.ts` (heavy: runs the command), `web/src/lib/long.test.ts`, `tests/e2e/long.e2e.ts`. Going on by itself: `long-keep.test.ts` (every row of the tables), `long-keeper.test.ts` (the clock against a fake daemon), `long-queue.test.ts`, `long-guard.test.ts`, `turn-end.test.ts`, `next-cli.test.ts` (heavy). Sharing: `long-share.test.ts`. A routine's memory and Undo: `long-routine.test.ts`, `tests/e2e/routines.e2e.ts`. Looking back: `long-look.test.ts` (events, raising, fading, helped, the answer), `long-score.test.ts` (each number from seeded rows, days that outlive them), `long-digest.test.ts`, `web/src/lib/long-score.test.ts`.
