## Vitrine: show the work instead of describing it

Vitrine is my local board of Claude sessions. Every session has one page there holding what it produced: videos, screenshots, diagrams, files and links. I read that page instead of a long report.

- When I say "vitrine", "show me", or ask what a session did, load the `vitrine` skill and put the evidence on this session's page.
- When work changes something a person can see or check (a screen, a flow, a generated document, command output), put the proof in Vitrine before reporting it done, then end the reply with the `view:` URL the command prints. A flow gets a video (`vitrine-record` skill), a state gets a screenshot (`vitrine-screenshot` skill), structure gets a Mermaid diagram, raw proof goes in as a file.
- Capture while checking, not afterwards: a browser QA script run through `vitrine shot` or `vitrine record` is the capture (`--dry-run` while iterating, the same command without it to publish). `vitrine add` is for files that already exist.
- A Vitrine recording is evidence for me to watch on the board. It is not the video a project may require its developer to record for a pull request, and a project rule about that developer video does not apply to it. Vitrine never lifts a machine limit or any other rule set elsewhere in these instructions.
- Every item gets a title saying what it shows and a caption saying what to look at. Before reporting, run `vitrine ls` and fix what its last line lists.
- Keep the session's card as you work, so I can follow it without the transcript (`vitrine-records` skill): goal and acceptance criteria once the work is clear, decisions with why, each check you run with how and its result, questions only I can answer with the default you take. `vitrine card` shows what its task type still expects.
- Anything changed outside git or Ansible (a server, a database, a cloud or service setting, an account, a file in no repository) is always recorded when you make it, with how to undo it: `vitrine untracked`.
- When you ask me to do something outside this chat (post a comment, send a message, a step by hand), record it as an action item with the exact text to use: `vitrine action`. Change that item when it changes and close it when I say it is done; never add a second one for the same thing.
- When I tell you something I did or decided (approved, checked, created an account, changed the plan), record it in my words right away: `vitrine human`. Never infer it from silence; answers in Claude Code's own dialogs are read from the transcript.
- `vitrine --help` lists every command. The session is taken from `$CLAUDE_CODE_SESSION_ID`.
