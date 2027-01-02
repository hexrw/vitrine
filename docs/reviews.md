# Comments on a session's changes

The owner comments on lines of a session's diff, sends the comments as one prompt, and sees afterwards which of the lines changed and what changed since. How to, step by step: [Comment on a session's changes](../guide/sessions/comment-on-changes.md).

## Where it is

| File | Owns |
|---|---|
| `src/core/reviews.ts` | The reviews and their comments (tables `reviews`, `review_comments`), a comment's lines found in the version it is on, the one send, what changed since |
| `src/core/review-snapshot.ts` | What was looked at: a tree per repository, made and compared without touching the repository |
| `src/core/review-text.ts` | The prompt. Pure; also of `vitrine session review` |
| `src/server/review-routes.ts` | The routes |
| `src/cli/session.ts`, `reviewCommand` | `vitrine session review`, a session's comments on another session's changes |
| `web/src/lib/review.ts` | Which lines were taken, what they say, where a comment stands in a diff read later. Pure |
| `web/src/lib/glossary-review.ts` | The words |
| `web/src/api/review.ts` | The page's calls |
| `web/src/features/session/insights/review-*.tsx` | The composer, a comment, the bar and the last review; `review-tools.ts` is what they share |
| `web/src/features/session/insights/diff-viewer.tsx` | Lines taken with a mouse or a finger |
| `web/src/features/session/insights/steady.tsx` | A box among the lines that outlives the table it stands in |

## A review

A session has at most one draft (a unique index). The first comment begins it, and the last one deleted ends it. Its states are `draft`, `sending` and `sent`.

**Sending** claims the draft in one statement (`claimReview`), types the prompt by the path of the chat's own prompts (`promptSession`), then marks it sent. So a second press types nothing: it gets the first one's answer. A try that failed makes it a draft again with the reason in `why`. Comments begun meanwhile join it. A server that stopped in the middle leaves `sending`; the next start makes it a draft that says the prompt may have arrived (`settleReviews`).

**A comment** keeps the path, the side (`new`, or `old` for what was removed), its lines' numbers and words, and the blob of the version it is on. When the file changed while it was being read, the lines are looked for by their words (`findLines`); found nowhere, the comment keeps the words without a blob.

## What was looked at

The first comment of a draft takes a snapshot of every repository of the session: one git tree of its tip with the files not committed yet. It is taken then, and not at the send, so that what changes while the owner reads is part of "since".

The repository stays as it is: no commit, no ref, no stash, no change to its index or its objects. `GIT_INDEX_FILE` is a temporary one, and `GIT_OBJECT_DIRECTORY` is `<data>/reviews/<session>/objects`, with the repository's own objects as the alternate. What a read needs (the files as they are now) goes into a scratch folder that is removed at once. The same question asked while its answer is being read gets that answer, so the files are written once. A test lists the repository's files before and after.

Left out of the snapshot are large new files, a file git refuses (found by halves, so that it alone is missing) and new files past the 200 a diff lists. The page says how many, and what is asked with a snapshot just taken knows their names (`Look.missing`): none of them is called deleted, and a comment on one is `unknown`. A file git no longer follows is deleted, though it may lie there ignored. Removed files go by name alone: where a link took a folder's place, git refuses to look at what was in it.

The folder is in no backup, since its trees mean nothing without the repository. An empty file `kept-<review>` beside the objects says that a review's trees are there: after a restore there is none, so `compares` is false and the page offers no comparison, also once the next review has made the folder again. Removing the session for good removes the folder.

## What became of a comment

`git diff -U0` between the comment's blob and what the file holds now, per comment: `changed`, `beside` (within three lines), `same`, `gone` or `unknown`. A comment on a file that was deleted is `same` until the file is back. `lineNow` is where unchanged lines stand now. On the side `old`, `changed` means that the lines are back.

The page draws a comment under its lines only where the diff shows the same words at the number expected (`spotOf`), so a comment never stands at a line it is not about. One whose lines are not shown stands above the file's diff with the lines quoted. In "Since your last review" a comment whose lines changed belongs to the old side, the version it was written on. In one column it stands below the whole change (`belowChange`), so that what went and what came are read together. One that was sent and has no place among the lines comes after the diff.

The diff is asked again as the session goes on, also while a comment is being written. So the lines taken keep what they said (`Taken`), the box follows them by their words (`takenNow`), and the request names both. When they are gone the box stands over the diff and quotes them. The viewer keeps what is drawn until the new lines are ready; till then the boxes stand by the old text's own lines (`Commenting.notes`), and a press counts by them.

The viewer makes its whole table anew for every new text, and with it whatever stood among its lines. So a comment and the composer are drawn once each, in an element that moves from the old table to the new one (`Steady`, `Stand`). It keeps the words, the selection and the focus, and waits out of sight between the two, where the next key still reaches it and not the page's shortcuts.

Words outlive their box. The composer's are in the browser's storage until they are saved; those of comments being changed are in `review-tools.ts`, several at once, and the review is not sent while there are any. A comment that could not be saved says so in its composer. Where that is off the page, a toast says it and the words wait for the next try; where another one is open by then, the toast has Try again.

`GET /api/sessions/:id/review?brief=1` asks git nothing; the line of the Changes row uses it. The full answer and the list of files since a review are asked again at most every ten seconds while the session goes on, and only while the Changes are open.

## Who may

| Caller | May |
|---|---|
| The owner at the machine, a paired device | Everything |
| A Claude Code session | Nothing of it, reading included (`owner-table.ts`) |
| A linked computer | Nothing of it (`computer-may.ts`); a linked computer's session opens on its own computer |

`vitrine session review SESSION -m "PATH:FROM-TO words"` is a session's own way: what it read may be read by it today (`/diff`), and what it sends is a prompt by the path of `vitrine session prompt`, recorded with who sent it. The prompt begins with who it is from and that it is not the owner, and its words have `> ` before each line. Nothing of it is kept as the owner's comments.

## Tests

`tests/reviews.test.ts` (real git in temporary repositories: the draft, the send, since, moved lines, who is refused), `tests/review-text.test.ts` (the prompt), `tests/review-cli.test.ts` (the command, and a double press), `web/src/lib/review.test.ts` (the lines taken, where a comment stands), `tests/e2e/review.e2e.ts` (the whole way at a desk, and by touch at 393 px).
