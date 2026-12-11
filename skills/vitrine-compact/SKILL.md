---
name: vitrine-compact
description: Use when a Vitrine note says the context is getting full, or the person asks for a handoff or to compact. Writes a handoff for this session, then has Vitrine compact the session once the turn has ended, and continue from the handoff when more approved work is queued.
---

# Hand off, then compact

Claude Code's compaction summary loses detail. Write a handoff first: after the compaction Vitrine gives it back to the session, and it shows on the session's page.

## When

- Only once the task at hand is finished and verified, or you are about to wait on the person; between two tasks of an approved list is such a moment. Never mid-edit, mid-migration, mid-deploy, or between the steps of one task: a full context costs less than a lost thread.
- Collect the results of running subagents and background tasks first; what is not collected is lost.
- When the note says Claude Code's own compaction is near and work is left: write or update the handoff now as a checkpoint and keep working. It comes back after any compaction.

## 1. Write the handoff

`vitrine compact path` prints its file (and makes the folder). Write exactly there. After the compaction this file and a short summary are all that is left, so make it complete: facts, absolute paths, exact ids and commands. Leave out sections that do not apply.

```markdown
# Handoff: <the task in a few words>
## Goal          what the person wants, acceptance criteria, scope, links and ids
## State         repository, branch, worktree, commits, uncommitted changes, pull requests, what runs (servers, jobs, subagents)
## Done          each item with how it was verified
## In progress   exactly where it stopped
## Decisions     each with its reason and what was rejected
## Instructions  what the person asked for or corrected, verbatim where wording matters; approvals and their scope
## Findings      how things work, causes, dead ends
## Next          ordered; the first step startable without re-reading anything
## Open          questions, blockers, promises made
## References    files with lines, commands, URLs
```

## 2. Compact

```bash
vitrine compact "<one-line focus for the summary>" [--continue]
```

- `--continue` only when more work the person already approved is queued; without it the session waits for them after compacting.
- In a Vitrine terminal or a herdr pane it schedules the compaction: end the turn in one line (the handoff's path, compaction scheduled) and start nothing new. Vitrine types `/compact <focus>` once the turn has ended.
- Anywhere else it says it cannot type there: give the person the handoff's path and ask them to run `/compact <focus>`.
- `vitrine compact --cancel` takes back one not typed yet; `vitrine compact --status` shows the latest.
