---
name: vitrine-live-check
description: Use when checking a Vitrine change on an install that hosts someone's real Claude Code sessions, such as after a deploy, for QA against live data, or when code that reads Claude Code's screen must be confirmed with the real Claude Code.
---

# Checking a change on a live install

A live install holds someone's real work: running Claude Code sessions, their board, their unread marks. A check looks and measures and changes nothing of theirs. The one thing it may act on is a throwaway session it created itself, and it removes that session at the end.

## Rules

- View-only. A browser a Claude Code session drives is that session's process, so the server refuses it every action of the page, on the check's own session too (`docs/sessions.md`, "What a session is refused"): what the check changes, it changes with the `vitrine` command. The browser guard below blocks those requests before they are sent. To click through a change, use a demo store (`docs/testing.md`).
- No terminal WebSocket to a session the check did not create. Attaching makes the viewer's size the terminal's size, and keys would go to someone's Claude.
- From the command line, only read: `vitrine session list --json`, `vitrine session daemon --check`, `vitrine doctor`, `vitrine sql`. Never `stop`, `wake`, `rm`, `prompt`, `keys` or `rename` on a session the check did not create, and never restart the session daemon.
- Never touch the install's data folder or run a dev server or a test on it.

## The browser guard

The check is a Node script using the `playwright` package from the checkout's `node_modules` (Chromium once: `bunx playwright install chromium`). Open a fresh profile folder headless, `const context = await chromium.launchPersistentContext(<profile>, { headless: true })`, and install the guard in that context before the first navigation; it is the first thing the script does.

```js
const own = new Set();        // ids of sessions this check created, for their terminals
const blocked = [];
await context.route('**/api/**', async (route) => {
  const req = route.request();
  if (req.method() === 'GET' || req.method() === 'HEAD') return route.continue();
  blocked.push(`${req.method()} ${new URL(req.url()).pathname}`);
  return route.abort('blockedbyclient');
});
await context.routeWebSocket(/\/api\/hosted-sessions\/[^/]+\/terminal/, (ws) => {
  const id = /\/api\/hosted-sessions\/([^/]+)\/terminal/.exec(new URL(ws.url()).pathname)?.[1];
  if (id && own.has(decodeURIComponent(id))) ws.connectToServer();
  else ws.close({ code: 1008, reason: 'live check: not its own session' });
});
```

The guard blocks the board's own writes too (marking a session viewed, pins, settings). Choosing a session on the Sessions page (its row, or `/sessions/<id>`) connects its terminal; the guard closes that WebSocket with code 1008 before it reaches the server, so the page shows no terminal for it. `/sessions` with no id connects none. A failed request, a closed terminal or a toast caused by the guard is expected; list `blocked` in the report. Delete the profile folder afterwards.

## A throwaway session

Only when the change needs a running session, such as starting one, typing, the trust dialog or anything that reads Claude Code's screen.

- Create it with `vitrine session new <folder> --title "live check: <what>"`, so the owner can tell it apart, and add its id (`vitrine session list --json`) to `own`: the guard then lets the page open its terminal. When the check needs a new worktree, make it with `git worktree add -b live-check-<name> <path>`, in a repository the check may change.
- It runs the real Claude Code: keep its prompts tiny ("Reply with the word ready."). It leaves a transcript and a card on the board; say so in the report. Note `claude --version`.
- Pass `--trust` only for a folder the check made.
- Never type `/model` into any session, the throwaway one included: Claude Code saves the choice in the owner's `~/.claude/settings.json` as the default for every new session on the machine. When the check needs another model, start the session with one (`vitrine session new --model <name>`): that passes `claude --model`, which applies to that one process and writes nothing.

## Real input

Drive the page as a person does: Playwright locators, `click`, `fill`, `press`, `page.keyboard.type`. xterm reacts only to real key events, so focus the terminal with a click and type. Never make something happen with `page.evaluate`, synthetic events or direct API calls.

## Measure instead of eyeballing

| Question | Measure |
|---|---|
| It fits | `scrollWidth > clientWidth` on scroll containers; bounding boxes inside the viewport at 390 px wide and on a desktop |
| It is readable | Computed `color` and `background-color` turned into a contrast ratio: text 4.5:1, marks and icons 3:1, in light and dark |
| It says the right thing | The element's text and `aria-*` attributes, found by role |
| Nothing broke | Console errors and failed requests (other than the guard's) over the whole run |
| Sessions untouched | `vitrine session daemon --check` and the running sessions' pids in `vitrine session list --json`, before and after |
| The new build is served | `curl -s <url>/` names the same `assets/index-*.js` as `web/dist/index.html` |
| It is fast enough | Timestamps around the action, or `performance` entries |

`<url>` is the install's address, as `vitrine doctor` prints it on its `server` line. Screenshots and recordings can go with the report; the verdict comes from the measurements.

## Clean up

1. Stop the throwaway session and put it away: `vitrine session stop <id>`, then `vitrine session archive <id>`. Only the owner removes one for good: name it in the report.
2. Remove a worktree the check made, `git worktree remove <path>`, and its branch, `git branch -D live-check-<name>`.
3. Close the browser and delete its profile folder.
4. Last, compare the daemon and session pids with those taken at the start.

## Report

Text only. For each item checked: pass or fail, and the measurement behind it. Then the requests the guard blocked, console errors, the Claude Code version for screen-reading checks, what the check left behind (the throwaway session's transcript and card), and what could not be checked.
