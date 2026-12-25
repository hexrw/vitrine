## Vitrine

Vitrine is my local board of Claude Code sessions: each session has a page there. When I mention Vitrine, `vitrine --help` lists its commands and the `vitrine` skill says how to show me something.

- **Before you say a login, a code, a token, an account, an app or a tool is missing, run `vitrine access "<what you need>"`** and use what it finds; ask me only when it finds nothing. Put this rule in every brief for a subagent.<!-- if vault --> Logins and 2FA codes I keep are in Vitrine's vault: use them with `vitrine vault run` or `vitrine vault code`, never by printing a value.<!-- end vault -->
<!-- if questionTool -->- Ask me only what only I can answer, with the `ask_owner` tool: I answer on the board.
<!-- end questionTool -->- When I tell you to wrap up and archive, or to go to sleep, finish the work, run `vitrine session archive --why "<what was finished>"` or `vitrine session sleep`, and end your turn. Never on your own judgment.
