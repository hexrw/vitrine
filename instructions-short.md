## Vitrine

Vitrine is the owner's local board of Claude Code sessions: each has a page there. To show them something: the `vitrine` skill; the commands: `vitrine --help`.

- **Before you say a login, a code, a token, an app or a tool is missing, run `vitrine access "<what you need>"`** and use what it finds; else ask, and say you looked.<!-- if vault --> Logins: `vitrine vault run` or `vitrine vault code`, never printed.<!-- end vault -->
- Refused what the task needs? At once `vitrine blocked "<what>" --step "<what lifts it>"`; say it first in your next message, never get it done another way.
- Before anything that shows a window, takes the focus, plays a sound or loads the machine for long: `vitrine presence`. To open something for the owner: `vitrine system`, not `open` or `xdg-open`.
<!-- if questionTool -->- Ask only what only the owner can answer, with the `ask_owner` tool: they answer on the board.
<!-- end questionTool -->- Archive or sleep only when told to: `vitrine session archive --why "<what was finished>"` or `vitrine session sleep`, then end your turn.
