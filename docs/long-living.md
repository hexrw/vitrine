# Long-living sessions

A session for work of days or weeks. It keeps a memory of its own beside its conversation, in the store, and that memory comes back to it after every compaction and after `/clear`. What people read about it is [the guide's page](../guide/sessions/long-living-sessions.md), which the helper and the Master read too.

**Built:** the mode and the memory. **Not built yet:** nothing prompts such a session to go on by itself, it has no queue, no look back at its own work, no score, no budget and no guard on what it may do unattended. Columns in the tables below that nothing writes are there for these.

| Part | Code | Owns |
|---|---|---|
| Limits, order, fading, the moments' words | `src/shared/long.ts` | One rule for the store, the hooks, the command and the page |
| Whose memory, the mode, the charter, the handoffs | `src/core/long/memory.ts` | `long_memories`, `long_texts` |
| The playbook | `src/core/long/lessons.ts`; the words refused: `lessonLoosens` in `src/shared/rule-words.ts` | `long_lessons`, `long_lesson_versions` |
| Quotes of the owner, copies from tools | `src/core/long/quotes.ts` | Reads of the session's transcript |
| What shows a lesson | `src/core/long/proof.ts` | Records, commits, pull requests |
| The words it comes back under | `src/core/long/words.ts` | `FRAME`, the whole block, what changed |
| Hooks | `src/hooks/long.ts`, `restore` in `src/hooks/compact.ts` | `vitrine hook long-start`, the prompt's news, the handoff |
| Commands | `src/cli/long.ts` | `vitrine charter`, `lesson`, `session mode`, `session memory`, `session new --long` |
| Routes | `src/server/long-routes.ts` | `/api/sessions/:id/long` and those under it |
| Page | `web/src/features/session/long-block.tsx`, `web/src/features/long/`, `web/src/lib/long.ts`, `long-start.ts` | The Memory block, the dialog, New session's switch |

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

## Tests

`tests/long-memory.test.ts` (whose it is, charter, refusals, order, quotes), `long-hook.test.ts` (each start, sizes, the prompt's news), `long-routes.test.ts` (the routes, who may, To do), `long-cli.test.ts` (heavy: runs the command), `web/src/lib/long.test.ts`, `tests/e2e/long.e2e.ts`.
