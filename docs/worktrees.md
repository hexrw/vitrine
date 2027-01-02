# Worktrees

Every git worktree of a project gets one word that says whether it can go, and can be removed from its line; and a session is told when another one changes the same files. Vitrine makes worktrees for sessions ([sessions.md](sessions.md), "Worktrees"); this page is about those that are there.

| Part | Code |
|---|---|
| The word, a pure function | `src/core/worktree-verdict.ts` |
| Reading them | `src/core/worktrees.ts`, over `worktree-git.ts` (git), `worktree-sessions.ts` (who works there), `worktree-forge.ts` (pull requests), `worktree-size.ts` (`du`) |
| Removing one, making it again | `src/core/worktree-remove.ts` |
| The setup command, the removals of the last hour | `src/core/worktree-setup.ts`, rows of `settings` that are no setting (`worktreeSetup:<project>`, `worktreesRemoved`) |
| Who else changes the same files | `src/core/worktree-overlaps.ts`, the clock in `src/server/worktree-watch.ts`, the line after an edit in `src/hooks/overlap.ts` |
| Routes | `src/server/worktree-routes.ts` |
| The command | `src/cli/worktrees.ts`, its lines in `src/core/worktree-lines.ts` |
| The page | `web/src/features/worktrees/`, `web/src/lib/worktrees.ts`, words in `src/shared/worktree-words.ts` and `web/src/lib/glossary-worktrees.ts` |

## The word

Wrong towards caution: what is not known for certain is never safe.

| Word | When |
|---|---|
| Safe to remove | Every commit is on the main branch, or in a pull request the forge says is merged; no changed, untracked or lost ignored file; nobody in it |
| Has work | Commits that are not merged, changed or untracked files, ignored files that are nowhere else, or a rebase, merge or bisect under way: it says which |
| In use | A session runs in it or sleeps with it as its folder, a holder of the heavy slot runs something there, git keeps it locked, or git did something there in the last 15 minutes and no session is known in it (a subagent's worktree is new, clean and on main's own commit) |
| Unknown | It could not be read, holds submodules, or has commits of which nobody could say whether they were merged |

- **The main branch** is `origin`'s default branch as last fetched, together with the local branch of its name; without a remote, `main`, `master` or what the main checkout has checked out. A commit on either is merged. Nothing here fetches.
- **Merged by a squash or a rebase.** git cannot tell. When the owner has a page's list open, here or on a paired device (`POST /api/worktrees/merged`, refused to a session and to a linked computer), `gh pr list --state=merged --head=<branch>` is asked for each branch with commits of its own, at most 25, and a pull request counts only when the worktree is on the commit it was merged with or on an earlier one. Answers are kept for 10 minutes. Without `gh`, without its login, or on another forge the word is Unknown with the reason, and a merged pull request the board knows of is named as a hint. A repository without a remote has no pull requests, so its commits are work.
- **Ignored files** go with a worktree and git does not say so. Those a tool makes again (`BUILT` in `worktrees.ts`: `node_modules`, `dist` and the like), links, and files that are the same byte for byte in the main checkout are no loss; any other is named (`.env.local`).
- **Stashes** made on its branch are counted and told. They belong to the repository and stay.

## Reading

- Only projects Vitrine knows, by their main checkouts on this computer (`project_roots`); a checkout with nothing in `.git/worktrees` starts no git at all. At most 40 worktrees of one checkout are read, four at a time.
- Every command goes through `gitRead` ([sessions.md](sessions.md), "What a session is refused"): it takes no lock, writes no index, starts no hook, filter or file watcher of the repository, and has 10 seconds. An answer that was cut counts as none.
- **Sizes** are counted only where they are shown (Storage, the dialog), one `du` at a time with 30 seconds, and kept for 10 minutes. The folders a tool makes again are named apart.
- The list is read when it opens and after a change made there, not on every change of the board.

## Removing one

The owner's, on this computer: a session, a paired device and a linked computer are refused (`owner-table.ts`, `mac-only.ts`, `computer-may.ts`), and there is no command for it.

- The worktree is read again just before. When its `mark` (its commit, its branch, its changed and ignored files) is not that of what was shown, the removal is refused.
- Never the main checkout, nor one that is in use or could not be read, whatever is ticked.
- What is lost is ticked piece by piece: commits, changed files, ignored files, each listed by name. `git worktree remove` gets `--force` only for changed files that were ticked. It and the branch's deletion run none of the repository's hooks and filters, as the reading before them.
- Its branch stays. **Delete the branch too** is offered only when it is known to be merged, and done only while the branch is still on that commit.
- **Undo** makes it again at the same path, on its branch, for an hour: `git worktree add`, as of its last commit, with the repository's hooks and filters as for a new one. Changed files, ignored files and packages do not come back. With its branch deleted there is no undo.
- Sessions that worked there keep their records. Where one resumes afterwards is in [sessions.md](sessions.md).

## The setup command

One line a project's new worktree needs first, such as `npm ci`, set under the project's worktrees. New session shows it for a new worktree, to be copied. **Vitrine does not run it**: an install is heavy, the heavy slot holds the commands of sessions ([slot.md](slot.md)), and the server starts no heavy command of its own.

## Who else changes the same files

- The server reads, for each worktree with a live session (one that runs or sleeps), the names of its changed and untracked files and those of its commits that are not on the main branch. Names, never content. Commits of a branch whose pull request the board knows as merged do not count. At most 20 worktrees of a checkout and 300 files of each.
- Every 4 minutes, and 5 seconds after a session's turn ends, though not twice within 45 seconds. Where fewer than two worktrees of a project have a live session, no git is started.
- Each session's row, its page and its tooltip say with whom it shares files. `GET /api/worktrees/overlaps` has all of it.
- The names are kept in `<data>/worktrees/changing.json`, which `vitrine hook post-tool` reads after a file edit, so no hook process is added and none runs git: when another worktree changes that file, the session is told in one line, once for each file. A file older than 20 minutes says nothing.
- `vitrine worktrees --conflicts` reads it anew and lists every file.

## The command

`vitrine worktrees [--project NAME] [--conflicts] [--json]` reads git and the store itself, so it works with the server down. A session may run it; GitHub is asked only when a person does.

## Tests

`tests/worktree-verdict.test.ts`, `worktrees.test.ts`, `worktree-remove.test.ts`, `worktree-overlaps.test.ts`, `worktree-routes.test.ts` and `worktree-lines.test.ts` play git (`tests/worktrees-fake.ts`) and start nothing. `tests/worktrees-git.test.ts` uses the real git in a repository of its own, `tests/worktrees-command.test.ts` the command, and `tests/e2e/worktrees.e2e.ts` the page.
