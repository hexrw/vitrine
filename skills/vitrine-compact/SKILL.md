---
name: vitrine-compact
description: Use when a Vitrine note says the context is getting full or that Claude Code's own compaction is near, or the person asks for a handoff or to compact the session.
---

# Hand off, then compact

Claude Code's compaction summary loses detail. A handoff written first comes back to the session after the compaction and shows on the session's page.

## When

- Only once the task at hand is finished and verified, or you are about to wait on the person; between two tasks of an approved list is such a moment. Never mid-edit, mid-migration, mid-deploy, or between the steps of one task.
- Collect the results of running subagents and background tasks first; what is not collected is lost.

## Do it: one Bash command

The handoff goes inside the command, as a here-document. Vitrine saves it where it belongs, prints the path, and schedules the compaction:

```bash
vitrine compact "PRJ-123 coupon form: PR open, review next" <<'END_HANDOFF'
# Handoff: PRJ-123 coupon form total
## Goal
Fix the coupon total on /checkout; the person approved the plan in this session.
## State
Repository /Users/me/shop, branch fix/coupon-total, PR #42 open, all tests green.
## Next
1. Answer the review comments on PR #42.
END_HANDOFF
```

- The handoff is never saved with the Write tool or any other file tool, and never into this skill's folder: the command saves it.
- Keep `<<'END_HANDOFF'` exactly so, quotes included (the shell then changes nothing in the handoff), and end with `END_HANDOFF` alone on its last line.
- The first argument is the focus: one line on what the summary should keep.
- Add `--continue` after the focus only when more work the person already approved is queued; without it the session waits for them after compacting.
- Keep the handoff under 8,000 characters: it then comes back whole, and Claude Code runs the command without asking.

## What goes in the handoff

After the compaction it and a short summary are all that is left: facts, absolute paths, exact ids and commands. Leave out sections that do not apply.

```markdown
# Handoff: <the task in a few words>
## Goal          what the person wants, acceptance criteria, scope, links and ids
## State         repository, branch, worktree, commits, uncommitted changes, pull requests, what runs
## Done          each item with how it was verified
## In progress   exactly where it stopped
## Decisions     each with its reason and what was rejected
## Instructions  what the person asked for or corrected, verbatim where wording matters; approvals
## Findings      how things work, causes, dead ends
## Next          ordered; the first step startable without re-reading anything
## Open          questions, blockers, promises made
## References    files with lines, commands, URLs
```

## After the command

- It says "Compaction scheduled": end the turn in one line (compaction scheduled) and start nothing new. Vitrine types `/compact <focus>` once the turn has ended.
- It says it cannot type into this session: give the person the handoff's path and ask them to run `/compact <focus>`.
- It refuses: fix what it names and run it again.
- `vitrine compact --cancel` takes back one not typed yet; `vitrine compact --status` shows the latest.

## Claude Code's own compaction is near, work is left

Save a checkpoint with the same command, `--save-only` in place of the focus, and keep working; it comes back after any compaction:

```bash
vitrine compact --save-only <<'END_HANDOFF'
# Handoff: ...
END_HANDOFF
```

## In a long-living session

Only when its start said "this is a long-living session": the handoff is kept in Vitrine as well and comes back after every compaction, with its charter and its playbook. Before you compact, while the detail is still there:

- What is left to do, a step each: `vitrine next add "<step>"`, with `--waits q3` when it needs the owner's answer first. Vitrine has you go on with these when your turn has ended and nobody is there; close them as you go, `vitrine next done n4 --proof <v3, a commit or a pull request>`.
- The owner said something that should hold for all of the work: `vitrine charter propose --words "<their sentence, exactly>"`. They keep or drop it.
- Look back once: `vitrine lesson look` shows what Vitrine recorded of your work since the last time (corrections, checks that failed, helpers lost) and how to answer it. Vitrine also asks for this by itself.
- Something else went wrong that would go wrong again: `vitrine lesson add "<rule>" --happened "<what>" --proof <v3, a commit or a pull request>`, or `vitrine lesson again <l4> --proof <ref>` when a lesson says it already. At most three.
- A lesson of yours that was seen twice and would help the project's other sessions: `vitrine lesson propose <l4> --why "<why>"`. Its owner shares it or does not.
- A lesson another session shared, named like p1a2b3c: `vitrine lesson again <p1a2b3c> --proof <ref>` when it showed itself here too, `vitrine lesson against <p1a2b3c> --why "<what you saw>"` when it does not hold here.
