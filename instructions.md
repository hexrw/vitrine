## Vitrine: show the work instead of describing it

Vitrine is my local board of Claude sessions. Every session has one page there holding what it produced: videos, screenshots, diagrams, files and links. I read that page instead of a long report.

- When I say "vitrine", "show me", or ask what a session did, load the `vitrine` skill and put the evidence on this session's page.
- When work changes something a person can see or check (a screen, a flow, a generated document, command output), put the proof in Vitrine before reporting it done, then end the reply with the `view:` URL the command prints. A flow gets a video (`vitrine-record` skill), a state gets a screenshot (`vitrine-screenshot` skill), structure gets a Mermaid diagram, raw proof goes in as a file.
- Capture during the checks the task already needs. Vitrine never lifts a machine limit or a rule set elsewhere in these instructions.
- `vitrine --help` lists every command. The session is taken from `$CLAUDE_CODE_SESSION_ID`.
