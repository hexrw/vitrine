# Questions for the owner

Answer what a session asks you, and change an answer later. How to, step by step, and what to do when it does not work: [To do and questions](../guide/todo/to-do-and-questions.md), [Plans and questions](../guide/chat/plans-and-questions.md), [Answer what waits, one by one](../guide/todo/answer-one-by-one.md).

## How it works

A session asks the owner what only they can answer, with what they need to decide without the transcript: a longer description, options with a tooltip and an explanation each, and pictures, diagrams and tables. It asks through Vitrine's `ask_owner` tool or `vitrine question`; either way the question is one question record (`docs/data-and-sync.md`, "Work records"), answered from To do, the session's page, the Inbox or the chat, and the answer goes back to the session.

## The record

A question record keeps its own fields in `data` (`src/core/records.ts`, checked in `src/core/question-rich.ts`, the limits in `RICH_LIMITS`):

| Field | What | Limit |
|---|---|---|
| `text` | The question: one decision | 2,000 characters |
| `defaultAction` | What the session does if nobody answers | 8,000 |
| `detail` | A longer description, Markdown | 4,000 |
| `options` | The answers offered, labels in order | 10, each 200 |
| `choices` | Per option, same labels and order: `tip` (one line), `detail` (Markdown), `attachments` | tip 150, detail 2,000, 3 attachments |
| `multiple` | Several options may be picked | |
| `freeText` | The owner may write their own answer (absent: yes) | |
| `attachments` | Material for the question as a whole | 6 |
| `remember` | What the session notes for its later self ("A late answer", below) | 1,500 |
| `wentOn` | What it did without the answer, and why | 1,000 |

`remember` and `wentOn` are `{ text, at }`, written by the session's own command and tool alone (`src/core/late-answers.ts`): no input of a record sets them.

An attachment is one of:

- `item`: an item of the question's own session page, by id. An item of another session, or one in the trash, is refused, naming it. Read back, it carries the item as it is now (`item`, null once deleted or trashed).
- `mermaid`: a diagram's source (8,000 characters).
- `table`: `columns` and `rows` of text cells (8 columns, 20 rows, 200 characters a cell; short rows are padded).

Each refusal says which part and why (`choices[0].tip: one line`, `attachments: item #12 is another session's; attach only items of this session's page`).

Every server answer that carries a question gets the fields through `getRecord` and `listRecords`: To do, the Inbox, the session's card, the answer routes and the chat's cards. The types are `QuestionRecord`, `QuestionChoice` and `QuestionAttachment` in `src/shared/types.ts`; all optional, so a card that does not know them shows the question as before.

## Files

`askQuestions` (`src/core/questions.ts`) is the one path for the command and the tool. A file a question names must be inside the session's folder (its working folder, symbolic links resolved) and at most 10 MB (the chat's attachments' limit, `ATTACHMENT_MAX`). A `.mmd` file becomes a Mermaid attachment and a `.csv` or `.tsv` file a table; anything else must be an image, a PDF or text by its bytes, and is published to the session's page as `vitrine add` would, then attached by item id; a file named more than once in one call (at the question and under its options) is published once. Everything is checked before anything is published or stored: one refused part asks nothing. A file elsewhere can be published with `vitrine add` first and attached by its id.

## `vitrine question`

```sh
vitrine question "Where should the cart total go?" --default "keep it under the items" \
  --detail "Wide screens leave the right side empty; both mockups are attached." \
  --attach shots/cart-today.png --diagram flow.mmd --table sizes.csv \
  --option "Sidebar" --tip "Always visible on wide screens" \
    --explain "The total stays in view while scrolling." --option-attach shots/sidebar.png \
  --option "Under the items" --tip "Where it is today" \
  --multiple --wait 60
```

`--detail` takes Markdown, or `-` for standard input. `--attach` takes an item id (`41` or `#41`) or a file; `--diagram` a Mermaid file or `-`; `--table` a CSV or TSV file. `--tip`, `--explain` and `--option-attach` describe the `--option` before them (one tip and one explanation each). `--options-only` leaves out the owner's own answer. `--wait SECONDS` (1 to 100) prints the answer when the owner gives it in time, else that the answer will arrive as a prompt.

`--remember` is the session's note to its later self, or `-` for standard input. On a question it asked before, `vitrine question q7 remember "..."` adds or replaces the note and `vitrine question q7 went-on "..."` says that it went on without the answer; both take `-`. `vitrine action q7` prints a question whole, its notes included.

`--looked`: the session ran `vitrine access` in the last 30 minutes, for the check below.

### The access check

A question that reads like a missing login, password, code, token, account, app or tool is searched for first, with the search of `vitrine access` for the session (docs/access.md, "When a session asks"; `src/cli/ask-check.ts`, the same for `ask_owner`). This runs whatever the vault's state. A thing found that gives what is asked (a vault entry or a connection for a login, a command or a skill for a tool): the first ask is not recorded (exit status 4; the tool's answer says so) and lists what was found with the commands to use it. Nearly the same ask again within 30 minutes, or one with `--looked` after the session's own search, is recorded, its detail ending with "Vitrine found N things that might cover this; the session says they do not: <names>". Only other things found (partial matches): recorded at once, with "Vitrine found N things that might be related: <names>". Nothing found adds "Vitrine was searched: nothing matches."; with a part the ask concerns not searched, "Nothing matches in what Vitrine searched." and why: "The vault is locked: it was not searched.", "The vault is off: it was not searched.", for an ask for mail "Reading mailboxes is off: they were not searched." (docs/access.md, "When a session asks"). A question offering options, or beginning by asking leave or a choice ("may I", "should I", "which", "do you want", "is it ok"), is a decision and is recorded at once, whatever words it holds. Any other question is not searched.

## `ask_owner`

`vitrine mcp` (`src/cli/mcp.ts`) is a stdio MCP server with one tool, `ask_owner`: up to four questions per call, each with `question`, `default`, `detail`, `options` (`label`, `tip`, `explain`, `attachments`), `multiple`, `options_only`, `attachments` (`item`, `path`, `mermaid` or `table`, with a `title`) and `remember` (as `--remember`), and beside them an optional `looked` (as `--looked`). A question the access check turns back is left out of the call and said in its answer; the others are asked and waited for as usual. Every string, count and size is limited in its schema and checked again by the server. Its description (about 50 words) and one line of instructions are all a session loads until the model looks the tool up.

The session is `CLAUDE_CODE_SESSION_ID` in the server's environment: Claude Code starts one server per session and sets it there. Nothing in the tool's input names a session (an unknown field is refused), and a process without the variable is refused.

## The wait

A call records its questions and waits up to `questionWaitSeconds` (default 75, at most 100), with a progress notification every 15 seconds when the call carries a progress token. Claude Code moves a tool call still running after two minutes to the background, where its result is not proven to arrive, so the wait stays well under that.

While a call waits, a row in `question_waits` (record, until when) says so, and pages show it as `waitingUntil`. An answer the owner gives meanwhile is held for the call (`delivery.wait = held`, state `waiting`, not typed into the terminal even when sent now) and the call takes it (`wait = taken`, state `delivered`): the tool returns it, and no prompt carries it. When the wait ends, its rows go first and held answers are taken after, so an answer given at the last moment is either returned or travels the usual way. If the call is cancelled or its process dies, an answer it held waits for the session's next prompt.

Answered in time, the tool returns `q3 (record …), "…": the owner answered: …`. Not answered, it returns:

> Recorded as q3; the owner has not answered yet. Continue with your stated default or end your turn; the answer will arrive as a prompt.

A later answer goes the usual way (`src/core/answers.ts`): typed into a hosted session now, or with the next prompt.

## A late answer

An answer may come hours after the question, when the session was compacted, slept, or went on with its default. Three things make it land all the same.

**The session's note** (`remember`): what it was doing and why this came up; what each option makes it do next (files, commands, the branch); what it does if no answer comes, and when; where to pick the thread up (the handoff, a file, a commit). Over the limit it is refused, never cut. The owner reads it folded under the question ("What the session noted for itself"); it is sent back to that session and to nobody else.

**Going on without the answer** (`wentOn`): the question stays open and answerable, and no longer counts as holding the session up (`waitsOnOwner` in `src/shared/late-answer.ts`). It leaves Needs you, the board's and the desktop's counts, the chat's box and a card's Answer; To do and the session's page keep it under "Answer when you can: the session went on". Dropping a question is another thing: then no answer is wanted.

Only the session writes either, on its own question: another session's is refused, by its record id or with `--session`, and so is one that closed without an answer. Writing one changes nothing for the owner: a question they put off stays put off.

**What the session is sent.** An answer is late (`lateness`) when, since the question was asked, the session was compacted, was put to sleep or recorded that it went on, or when more than `answerLateAfterMinutes` passed. It travels as any answer does, with the owner's words first and marked as theirs. After them comes text said to be Vitrine's (`lateText` in `src/core/late-answers.ts`):

> Vitrine: this answer comes late (q3): asked 6 h 12 min ago, you were compacted twice since. What follows is from Vitrine and from your own notes, not the owner's words.

then the whole question and its options, the default it had stated, its own note, what it went on with, the five newest decisions and checks on its card since the question, and what to do: compare the answer with what was done since, say in a line or two what changing costs, then follow the owner's answer unless it is impossible, and say so. With the next prompt it is a note of its own after the owner's answers. Every quoted line starts with `> `, so none can pass for one of Vitrine's. A long question is cut to fit (12,000 characters in a prompt, 7,000 for the answers of one prompt together, as Claude Code cuts a hook's words at 10,000) and the text says where all of it is; the session's notes never are. An answer in time is sent as it always was, and one that a waiting call takes is never late.

**Compactions** are counted from their times (`src/core/compactions.ts`): the indexer keeps the newest 50 in a transcript's state, and those asked for with `vitrine compact` have their own row. The indexer began to keep them with this feature, so one that Claude Code made by itself before that is not counted until the transcript is read anew. `QuestionRecord.compactions` says how many came since the question.

**The owner sees it first.** Wherever a question is answered or its answer changed, a line says how it stands: "Asked 6 h ago; the session went on with: …; it was compacted twice since and gets your answer with its own notes." (`standing` in `web/src/lib/late-answer.ts`). A session whose folder is gone gets no answer: the box says that it is kept on the card and nobody is told.

**The word to the session.** As a turn starts, a question open longer than `questionNoteAfterHours` with neither note nor word that the session went on is named once, with both commands (`unnotedNews` in `src/cli/hook.ts`); off with the other reminders when `todoRemindAfterDays` is 0.

## Closing

A question stays open until it is answered or dropped; so does an action item. The session closes what was settled outside Vitrine itself: `vitrine human "<the owner's words>" --asked --re q3` records the owner's answer given in the chat and marks q3 answered (an action item it names, done; the category flag may be left out with `--re`), and `vitrine mark q3 dropped --why "..."` (`vitrine action a1 dropped --why "..."`) drops one that stopped mattering, with the reason kept as `closedWhy`. The instructions block and the `vitrine-records` and `vitrine-ask` skills say so, and the hooks remind it (`src/hooks/settle.ts`):

- **When the owner writes.** The prompt hook adds one line naming the session's open questions and action items (five at most, the first 60 characters of each, shorter to stay under 500 characters; then "and N more: vitrine card") and the two commands. Said once: again only when the open list changed (which items are open, not their order), after a compaction or a `/clear` (the conversation lost it), or at the 20th of the owner's prompts with the same list. An item named before since the last compaction is named by its short name alone (`q1`), a new one with its text. Nothing when nothing is open, on a prompt carrying an answer given in Vitrine, on one the master agent typed, or in a subagent. The memory is the session's `open-note.json` in the hooks' state (the list, the items named with their text, the prompts since); session-start empties it on a compaction or `/clear`.
- **At the end of a turn.** Once a turn, and only when the session recorded the owner's words this turn (`vitrine human`) while a question older than them is still open, the stop hook names those questions; not twice in a row for the same questions (`settle-stop-last`, emptied on a compaction or `/clear`). Not while a stop hook already made the turn go on. Claude Code goes on with the turn after a Stop hook's context, so each such note costs the session one more reply; open items that only grow old are left to the prompt's once-a-day reminder (`todoRemindAfterDays`).

Both follow `todoRemindAfterDays`: 0 turns them off with the other reminders about open items.

Without the session: archiving a session, or removing a hosted session for good, drops its open questions and action items as Vitrine with the reason ("the session was archived", "the session was removed"); unarchiving leaves them closed, and the owner can reopen one. An open item of a session that has ended (Claude Code no longer runs it and Vitrine holds it in no sleep to resume) shows "Its session has ended" on To do and the session's page, with Drop first; nothing is dropped for that by itself.

Wherever a closed item shows, its line says how it was settled, from the record (`settledBy`): in Vitrine (an answer given there, Mark done, Drop), in the chat (closed by `vitrine human --re`, kept as `closedVia: chat` in its data), by the session (with its reason), dropped because the session was archived or removed (`closedVia: archived`, the reason in `closedWhy`), or expired. A change of state forgets the last closing's reason.

## Changing an answer

The owner may change an answer its session has heard (`changeAnswer`, `src/core/changed-answers.ts`). The session is told; it cannot un-know the first answer, and what it did with it stays done until it redoes it. So the pages say "Change answer", never that an answer is taken back.

- **State.** The question stays `answered` and keeps its `closedAt`. `answer` is the one that stands, `earlier` those before it (oldest first: the words, when, from where), `change` when and why, `answerFrom` where it was given (`page`, `phone`, `computer`, `master`, `command`, `claude`). All of it is in the record's `data`; each change is a version too.
- **Told how.** As any answer: `delivery` starts again, `sending` for now, `waiting` for the next prompt. Now, one prompt:

  > Vitrine: the owner changed their answer to your question q3 (record …), "…". Go by the new answer. Work done on the one before may need redoing: check it, and say what you redo and what cannot be undone. Their answer before: "…". Why they changed it: "…". Their new answer: …

  With the next prompt, the hook's note says the same of that question. The page offers now or the next prompt for a session that runs; for one asleep, exited or archived the default is the next prompt, whatever its cache, and **Wake it and tell it** is a choice (`changePlan` in `web/src/lib/change-answer.ts`).
- **Once.** Each press carries an id, kept with the change: the same id again answers as the first did, changes nothing and sends nothing, after a restart too.
- **Still waiting.** An answer the session has not heard is edited or withdrawn, not changed. A changed answer that waits can be edited; withdrawn, the answer before it stands again with how it had travelled, and the question does not open.
- **Reopened and answered anew**, it is a new answer, not a change.

| What | Changed? |
|---|---|
| A question on record, answered in Vitrine, in the chat, or marked answered | yes |
| A question of Claude Code's own card (AskUserQuestion) | yes; its first change makes its record, with its options, the first answer and its call (`ask` in `data`) |
| A question closed without an answer (dropped, expired) | no: `no-answer` |
| A permission | no, `acted`: the command ran, or it did not |
| A plan | no, `plan`: the session went on from it; stop it and write what to do |
| Any, with the session on another computer or its folder gone | no: `moved`, `folder` |
| An action item marked done | Reopen |

`givenAnswers` lists what the owner answered a session, newest first: its closed questions, the questions of Claude Code's own cards, and the permissions and plans decided there (from the transcript, `activity_decisions`), each with why it cannot be changed (`AnswerFixed`) or null.

Where: the list on a session's Overview ("You answered", with a search), under the answered cards of the chat (Claude Code's own and `ask_owner`'s), To do's Closed view (by session, kind and search) and the menu of an answered question; the same on a phone. `vitrine answers` lists them and changes nothing. The Master lists them (`list_answers`) and proposes a change as a card the owner presses (docs/master.md). The needs-you panel has none of it: it holds what waits.

Only the owner changes an answer: a session is refused, its own questions included, a paired device may as it may answer, a linked computer needs Work.

## The card

One component draws a question for the owner: `QuestionAnswerBox` (`web/src/features/answers/answer-box.tsx`), under a title its place draws. It shows on To do, on the session's page (its open questions at the top and the Conversation section's chat), above the chat's box of a hosted session (`web/src/features/chat/chat-questions.tsx`) and in a board card's Answer. What it shows is decided in `web/src/lib/question-card.ts`; its words are `QUESTION_CARD` in `web/src/lib/glossary-todo.ts`. A question without supporting material looks as before.

- **Description**: Markdown through the chat's renderer, open up to 400 characters (`FOLD_AT`) and folded behind Show more beyond.
- **Attachments**, in the session's order: a picture at the card's width and at most 320 px tall, which a press enlarges in a dialog (Escape closes it and returns focus); a video that plays in place; a Mermaid diagram drawn as the session page draws diagrams; a table; any other file as a link to it; an item no longer on the session's page as one quiet line, never a broken picture.
- **How it stands** once its answer comes late, and the session's own notes, folded (`session-notes.tsx`, "A late answer" above).
- **The wait and the default**: while a call of the session waits (`waitingUntil`), one line with the seconds left; then "Meanwhile: …" with what the session does until the owner answers.
- **Options**: a tooltip on hover and on keyboard focus (also read with the option, and shown under it on touch screens), and More under an option opens its explanation and attachments. With `multiple`, checkboxes and one answer: the picked labels in the session's order, joined by commas, then the owner's own words after a semicolon (`composeAnswer`). With `freeText` false, the field is gone and a picked option is the answer; otherwise an option fills the field as before.

Markdown, Mermaid, the dialog and the table load with the first card that has any (`loadQuestionRich` in `web/src/lazy.ts`); until then the description shows as plain text.

## Settings

| Setting | Default | What |
|---|---|---|
| `questionTool` | on | `vitrine hooks install` registers `ask_owner` and adds AskUserQuestion to the PreToolUse hook; off, it takes both out. The instructions block names `ask_owner` only while it is on, and is written again at once when it is switched |
| `questionToolOnly` | off | The PreToolUse hook refuses Claude Code's own AskUserQuestion with one line pointing at `ask_owner` (or `vitrine question`). Read when the hook runs, so it takes effect at once. Off, AskUserQuestion runs as before, hosted sessions' dialogs answered through the held PermissionRequest hook |
| `questionWaitSeconds` | 75 | How long `ask_owner` waits, 10 to 100 |
| `answerLateAfterMinutes` | 30 | From when an answer is late by its time alone, 1 to 1,440 |
| `questionNoteAfterHours` | 2 | When a session is told, once, to note what it will need for an open question or to say that it went on, 0 (never) to 168 |
| `remindAfterMinutes` | 15 | An open question, or a waiting dialog, is told again after this many minutes; 0 never ([inbox.md](inbox.md), "Told again") |
| `remindLastHours` | 4 | And a last time after this many hours; 0 no last time |

## Registration

`vitrine hooks install`, which `install.sh` runs, adds a user-scope MCP entry named `vitrine` that starts `<bin> mcp`, through Claude Code's own command (`claude mcp add --scope user vitrine -- <bin> mcp`), which writes it into `mcpServers` of `~/.claude.json` (`$CLAUDE_CONFIG_DIR/.claude.json` when that is set to another folder than `~/.claude`; a variable that names the default folder is dropped for the command, as for a hosted session, because Claude Code would otherwise write a second `.claude.json` inside `~/.claude` that a session started without the variable never reads). It reads that file to decide: an entry already starting `<bin> mcp` is left alone, so installing again changes nothing; another one is removed and added again; with `questionTool` off and `composio` off too, and on `vitrine hooks uninstall`, it is removed (`claude mcp remove --scope user vitrine`). The same entry relays the tools of Composio's apps (docs/composio.md, "Tools in Claude Code"), so it stays while either setting is on; with `questionTool` off, `vitrine mcp` lists no `ask_owner` and refuses a call to it. Without a `claude` command it says so and changes nothing. It also writes the allow rule `mcp__vitrine__ask_owner` into `permissions.allow` of `settings.json`, so a question for the owner never waits behind a permission prompt; uninstall removes it. Subagents inherit the server; the `vitrine-ask` skill tells sessions to ask from the main session only.

`vitrine doctor` says on its `question tool` line whether the setting is on (and, with it off and Composio on, that the entry stays for the apps), whether the entry is there and starts an existing binary with `mcp`, and whether Claude Code's own tool is refused; its `hooks` line expects the PreToolUse hook on AskUserQuestion while `questionTool` is on.
