# Records, checks and hooks

For the person: a session writes down what its work is for, what it decided and how it checked the result, and hands over what only a person can do. How to read and answer that:

- [See what a session made, and say if it is right](../guide/sessions/see-what-a-session-made.md)
- [To do and questions](../guide/todo/to-do-and-questions.md)
- [Commands sessions run](../guide/commands/commands-sessions-run.md)

Below: the records and their commands, what a check says, how action items live and expire, what each hook adds to a session, and how recordings are made.

## The records

Each session also keeps a card: structured records the owner reads instead of the transcript. The task list, status, messages, commits, pull requests and test runs are not records; they are read from Claude Code's own transcript.

```bash
vitrine type bugfix                                   # or let the classifier pick it
vitrine icon --suggest                                # icons that fit, and the colours least used
vitrine icon lucide:shopping-cart --color teal        # its mark in lists, on the board, in pickers
vitrine goal "Removing a coupon updates the cart total"
vitrine criterion "The total drops" "Checkout shows the new total" --done-when "bun test tests/cart.test.ts passes"
vitrine verify "Cart test" --how test --result failed --cmd "bun test tests/cart.test.ts"
vitrine verify "Cart test" --how test --result passed --cmd "bun test tests/cart.test.ts" --meets c1
vitrine verify "Removed a coupon in Chrome" --how browser --result passed -e 12 \
  --at http://localhost:3000/cart/42 --step "Remove SAVE15" --expect "The total reads 35.70" \
  --check-yourself "Open /cart/42 on staging and remove SAVE15"
vitrine verify "Receipt email" --not-verified --why "no mail provider here"
vitrine verified                                      # how it was confirmed, to end a reply with
vitrine decision "Recompute on the server" --why "one source of truth"
vitrine decision "The ticket says every coupon fails; only percentage ones do" --finding   # a fact checked, not a choice
vitrine decision "The receipt rounds too" --out-of-scope --why "another ticket"   # seen and left
vitrine untracked "Raised the PHP memory limit" --where web-1:/etc/php/8.3/fpm/php.ini --undo "set it back to 256M"
vitrine question "Keep the old endpoint?" --default "keep it for one release" --option "Keep it" --option "Remove it"
vitrine action "Post the review reply on the pull request" --kind comment \
  --where https://github.com/acme/shop/pull/7 --key pr7-reply --draft - < reply.md
vitrine action a1 --draft "Thanks, fixed."           # a new version of a1, never a second item
vitrine action a1 done                                # the owner said it is done
vitrine action list                                   # what is open for the owner, and answers not delivered yet
vitrine answer q1 "Remove it" --session ID --next     # the owner answers, never a session: --now types it in, --next waits for their prompt
vitrine answer --withdraw q1 --session ID             # takes back an answer that still waits; the question opens again
vitrine answers --session ID                          # what the owner answered a session, newest first; changes nothing
vitrine action sweep                                  # expire, purge, then list what went stale
vitrine human "Approved dropping the old endpoint" --approved --asked --re q1
vitrine mark c2 met -e 14                             # state, evidence or a field of any record
vitrine shot qa.mjs --url http://localhost:3000/cart/42 -t "Cart total" --for c2   # publish as evidence
vitrine card                                          # the records and what the type still expects
vitrine section "Release notes" --summary "..."             # fill one of the project's sections
vitrine suggest "Run one test file per command." --what "Ran the whole test folder" --target project --from owner
vitrine suggest list                                  # this session's suggestions and their states; edit ID, withdraw ID
```

The task types and what each expects live in `src/core/task-types.ts`; the `vitrine-records` skill explains them to sessions. Each session and project has a mark: the icon the session picks for itself (the hooks ask once), or the owner chose with Change icon…, else its letter; sources, cache, the setting that turns fetching off and the sets' licences are in [docs/icons.md](icons.md). `vitrine ls` and `vitrine card` end with the same `missing:` line.

## How the work was confirmed

A check (`vitrine verify`) says how it was confirmed, in one word the owner reads: **Ran** (`--how test` or `command`), **Seen** (`browser`, or `screen` for an app, a simulator or a terminal), **Read only** (`code`: reasoned from the code, nothing ran) or **Not checked** (`--not-verified --why "..."`, stored as blocked so no older build shows it as passed). The rest is optional and the session chooses what fits: the exact command (`--cmd`), the place (`--at`), the steps to reproduce (`--step`, in order) and what should happen (`--expect`), what the owner can do in a minute to see it (`--check-yourself`), how it was seen failing before the fix (`--red`, shown as "watched failing first", as is a check whose earlier run was recorded as failed), and, when a usual field does not apply, why (`--na "..."`). `vitrine mark vN` fills any of them in later; `vitrine criterion --done-when` says what will show a criterion is met, and `vitrine verify ... --meets c1,c2` marks the criteria a passed check meets: the card and the page then name that check on each criterion's line, or the owner's own check, or say "met, without a check" (nothing is refused). `vitrine verified` prints the checks as a block to end a reply with: Verified (and how), what did not pass, Not checked (and why), Check it yourself (shortest first), Left out and the view line.

Two marks tell decisions apart: `--finding` for a fact checked against the code, the data or the logs before the work builds on it, and `--out-of-scope` for what was seen on the way and deliberately left. The card and the session's page list Findings first, then the other decisions, then Left out; `vitrine verified` lists what was left out too, until it is marked reversed.

Nothing is required. `vitrine card` and `vitrine ls` add up to three suggestions under "worth a look": a visible change in a feature or bugfix with no capture, steps or check-it-yourself line; a bugfix whose passing check does not repeat the failing one; a criterion met with no check behind it; work reported done on read-only checks where something could run. A reason given with `--na` silences them. They apply only to sessions that started once the store ran a build with this (the `checksSince` setting), and are said once more, at most, when the summary is set, after a pull request is opened, and at session start.

On the session's Overview the entry **Verified** has them, one line first (what was confirmed and how, what did not pass, what was not checked): each check with its word, its command (marked when the transcript shows it running), its place, its steps and expected result, its capture and its check-it-yourself line with a copy button; then what was not checked and why. **Looks right** and **Not right** (with a note) save the owner's word as what they did, and the session hears it at its next prompt. A check the session says the owner did (`vitrine human --checked`, from what they said in the chat) shows as its report, "The session says you checked it: looks right", and counts as theirs once they press **Confirm** beside it; **That is not what I said** takes it back and tells the session. Until then the session still waits for their check, and neither its card nor `vitrine verified` calls it checked. Board cards show the state (Verified, Read only, Checked by you, Reported as checked by you, Not right); the filter **Waiting for your check** on Everything and the same group on the To do page list the sessions reported done that the owner has not looked at.

## Action items

When a session needs the owner to do something outside the conversation (post a comment, send a message, do a step by hand, review or approve something, provide something), it records an action item: a title in the imperative, a kind (`--kind manual`, `comment`, `message`, `review`, `provide`), where (`--where`, a URL or a place), to whom (`--to`), the exact text to use (`--draft`, kept as written; `-` reads standard input) and why (`--why`). One item per thing: `vitrine action a1 ...` changes it, and a `--key` given again (in the same session, or another session of the same ticket) updates the item that has it instead of adding one; a new item prints the session's other open ones. Every change is a new version; earlier ones stay readable.

Open action items and open questions expire `todoExpiryDays` (Settings, default 30) after their last change, and leave the list for the closed view; closed action items and expired questions go for good after the trash's retention. The server sweeps at start and every hour; `vitrine action sweep` does the same by hand. When the owner prompts a session whose open items nobody changed for `todoRemindAfterDays` (default 3, 0 never), Vitrine's prompt hook tells it so in one line, at most once a day, with `vitrine action list` to list them, so the session closes or updates them. Records of fact (decisions, checks, what the owner did, changes outside version control) never expire.

The To do page that lists them: [web.md](web.md#to-do-the-frame).

## The hooks

`install.sh` adds Vitrine's hooks and allow rules to `settings.json`; [What it changes on your machine](../README.md#what-it-changes-on-your-machine) lists each one and what it is for, and `vitrine hooks install --plan` prints what an install would change. The command hooks are marked by their command (`<bin>/vitrine hook ...`), so running it again changes nothing and `--uninstall` removes only them and exactly those rules; the heavy slot's go in only while "Coordinate heavy commands" is on ([Heavy commands](slot.md)). The file keeps its formatting and every other setting; the first change keeps `settings.json.vitrine-backup`, which uninstalling removes. `vitrine hooks` shows them, `vitrine hooks install|uninstall` (or `remove`) changes them by hand. The chat view's `http` hooks, `MessageDisplay` and `PermissionRequest`, post to this install's server with a secret of its own (`<data>/hooks/token`); a server that is down makes them fail silently and changes nothing in any session ([docs/chat.md](chat.md)).

| Event | Does | Adds to the session |
|---|---|---|
| `SessionStart` (start, resume, after compaction) | A typed session's short card: type, goal, what waits for the owner, what is still expected; once per session, the card's suggestions on how the work was confirmed; then, typed or not, the session's open action items and questions nobody changed for a week, to confirm with the owner; and its project's sections with your instructions and how to fill them ([Project sections](project-sections.md)). After a compaction, the session's handoff ([Self-compaction](compaction.md)) | About 200 to 350 characters for the card, nothing for a session without a type; at most 300 each for the suggestions and the week-old items; the sections' block about 650 characters plus their instructions (at most 4,000), nothing for a project without sections; the handoff whole up to about 7,800 characters, else its start and its path |
| `UserPromptSubmit` | First, on a prompt the master agent typed (its record matches the prompt within ten minutes, once): that it is the master's and not the owner's, nor their approval; on one carrying the master's first line with no record: that Vitrine has no record of sending it ([docs/master.md](master.md)). Adds, once, the owner's answers that wait for this session's next prompt, and marks delivered an answer the prompt carries. On a real prompt, starts the classifier detached; again on later real prompts while no run found a type, three runs at most. Says once what the owner changed on the session's action items and questions in To do ("a2 done by the owner: ..."), once which expire within three days, and once each "Looks right" or "Not right" the owner gave its checks and each report of their check they confirmed or took back. When the owner's own prompt reads as a correction, a word asking the session to suggest the standing preference its instructions lack, twice at most, an hour apart ([docs/improvements.md](improvements.md)) | The answers that waited, each with its question, in full, only when some wait. Otherwise nothing; the next prompt or tool call after a run found a type says so once, about 300 characters; at most 300 for each note, only when something changed |
| `UserPromptSubmit` and `PostToolUse` past Remind from | Self-compaction's reminder, at each step, naming the one `vitrine compact` command; nothing while a compaction is scheduled ([Self-compaction](compaction.md)) | About 400 characters, once per step |
| `PostToolUse` on Bash, file edits and MCP tools | After a call that looks like a change outside git or Ansible (a local file in a place that matters, ssh or scp to a host, cloud CLIs with write verbs, database writes, `gh api` or `curl` writes, MCP tools that write), a reminder to record it, once per target. Once per session, after `gh pr create`, `gh pr ready` or `glab mr create`, the card's suggestions on how the work was confirmed, or how to record a check when there is none, and the project's sections still owed (said once, here or after `vitrine summary`), with the improvements' end-of-work line, once | About 200 characters per new target; at most 300 for the pull request note; about 150 for the sections; about 230 for the improvements' line |
| `PostToolUseFailure` on Bash | At the third failure of the same command in a session, a word asking it to suggest the fix if future sessions would hit it too; once per session ([docs/improvements.md](improvements.md)) | About 280 characters, once |
| `PermissionDenied` | Nothing to the session: what auto mode refused is kept, as what the other hooks find refused is ([blocked.md](blocked.md)) | |
| `PreCompact`, before Claude Code compacts by itself | For a long-living session, or a run of a routine that keeps a memory: what the summary must keep and where the last handoff is ([docs/long-living.md](long-living.md#before-claude-code-compacts-by-itself)) | At most about 5,000 characters, for the summary only; nothing for any other session |
| `Stop` | Past Remind from, when a reminder went unanswered (no `vitrine compact` since), once per step: compact now, without asking, if the task at hand is done or the person is next, else end the turn as meant. Never while a stop hook already continued the turn, while background work runs, or while a compaction is scheduled | About 480 characters, once per step; nothing otherwise |
| `PreToolUse` on Bash and Monitor, while the never-run list has a line | Refuses a command on the list in every permission mode, Bypass included ([The never-run list](chat.md#the-never-run-list)) | About 330 characters when it refuses; nothing otherwise |
| `PreToolUse` on Bash and Monitor, while the heavy slot is on | A heavy command (a dev server, an end-to-end run, a test run, a build, an install, a deploy) gets a slot while one is free and is refused, with what to do, once other sessions hold every slot ([Heavy commands](slot.md)) | About 900 characters when it grants or refuses; nothing for a light command or the holder's next ones |
| `PreToolUse` on AskUserQuestion, while `questionTool` is on | Refuses Claude Code's own question tool with one line pointing at `ask_owner`, only while `questionToolOnly` is on ([Questions for the owner](questions.md)) | One line when it refuses; nothing otherwise |
| `SessionEnd`, while the heavy slot is on | Frees the slot the ending session held, unless kept | Nothing |

The rules are tables in `src/hooks/rules.ts`, conservative on purpose: files in a git or Ansible repository, scratch and temp files, local dev servers and read-only commands get nothing, and a local file counts only in a place that matters (system and service settings, another user's files, dotfiles and app settings in the home folder, mounted or synced volumes), never in a work or backup folder. An untracked record covers what its `--where` names and the paths beneath it; `--where` takes several places separated by commas. No hook blocks a session; failures go to `data/hooks/errors.log`.

The classifier is one `claude -p` call with the model from `VITRINE_CLASSIFIER_MODEL` (default `haiku`), using the Claude Code login already on the machine. It runs with hooks turned off, no tools, MCP servers, skills or `CLAUDE.md`, saves no session, and sets the type as the classifier, which never overrides the agent or the owner. When nothing fits, or the prompt is a quick question, the session is left without a type, and a later real prompt tries again (three runs at most, never once the agent or the owner set the type). `--section NAME` groups items under a heading on the page, such as "Before" and "After". The server watches `~/.claude/sessions` for sessions and their state (working, waiting on you, idle, ended) and pushes every change to open pages.

## Screenshots and recordings

`record` and `shot` run a Playwright script, so a QA script can be the capture: its `console.log` output prints in the command's output, `--profile DIR` keeps a login between runs, `--nav-timeout` and `--action-timeout` give a slow dev server time, `--read-only` aborts every request that is not GET, HEAD or OPTIONS and lists them after the run (method and path), for recording against a shared or live environment, and `--dry-run` runs everything, publishes nothing and keeps the captures in a temp folder. Iterate with `--dry-run`, then run the same command without it.

A recording shows what the script does without help from it. The script's `step()` texts are subtitles in a band above the page, so the video is the viewport plus the band and no subtitle covers the page. A pointer glides to each click, hover and drag; every action waits `--pace` (450 ms) for it. Each press leaves a ripple where it lands (a double ring for a double-click, amber for a right-click) and outlines its target. A field being typed into gets a ring, and Enter, Escape, Tab, arrows and shortcuts show as key caps. `callout(target, text, { title })` dims the page around one element or several and shows a card about them; a small spot comes as a magnified close-up with its targets outlined. All of it works in frames and under a strict Content-Security-Policy, never takes a click, and is left out of `shot()` stills. `--no-pointer`, `--no-marks` and `--no-band` turn each part off; without ffmpeg (or with `--raw`) the subtitles are drawn over the page's bottom instead. How it is made: [docs/architecture.md](architecture.md#recordings).

## Upkeep

| Upkeep | Does |
|---|---|
| `vitrine doctor` | Checks folders, store (its schema's number, and how many read marks, drafts, asks and links between sessions it keeps: counts, never their words), server, built UI, Claude Code (its version, and whether it is new enough), Bun, Node, ffmpeg and Playwright, Vitrine's hooks (what `vitrine hooks install` writes, naming any that are missing), the project sections' files (missing, too long, or of no section), and what this session's page lacks; says how many requests the server refused under a foreign Host or Origin since it started, and for which names, and which routes and background tasks took it the most time |
| `vitrine reindex` | Gives images stored before thumbnails existed their thumbnail and size |
| `vitrine sync` | Reads Claude Code's live session files once |
| `vitrine sync --providers` | Reads pull requests and tickets from GitHub, GitLab and Jira once (`--all`: every one, not only what is due) |
| `vitrine import-history` | Adds past sessions from Claude Code transcripts (`--days 30`) |
| `vitrine backup [file]` | Writes one archive: a manifest, a consistent copy of the database, every stored file and the projects' folders (`data/projects/`, the project sections' instructions). Safe while the server runs. `--into <folder> --keep <number>` names the archive itself and keeps only the newest ones there, for a backup on a schedule |
| `vitrine restore <file>` | Restores an archive into an empty store (`--force` replaces one, keeping it in `data/before-restore-<time>/`); migrates older archives. Stop the server first |
| `vitrine sql "SELECT ..."` | One read-only statement on the store (`--json`) |
| `vitrine issue-keys [project] [prefix]` | The ticket keys each project's own issues go by; sets one, `none` or `auto` |
